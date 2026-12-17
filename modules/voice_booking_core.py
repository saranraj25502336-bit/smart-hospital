# -*- coding: utf-8 -*-
"""Voice appointment booking: conversation engine (no Flask, no SQL).

The engine owns every decision that touches real hospital data. The LLM only
extracts structured fields from what the receptionist said; it never decides
whether a patient exists, whether a slot is free or whether a booking worked.
All of those answers come from the repository (real database) methods.
"""

import copy
import hashlib
import hmac
import re
import secrets
import time
import uuid
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from config import Config


class RepoError(Exception):
    """The database could not be reached or the query failed."""


# ---------------------------------------------------------------------------
# Timezone / date / time helpers
# ---------------------------------------------------------------------------
WEEKDAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
WEEKDAYS_SHORT = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
WEEKDAYS_TA = ['திங்கட்கிழமை', 'செவ்வாய்க்கிழமை', 'புதன்கிழமை', 'வியாழக்கிழமை',
               'வெள்ளிக்கிழமை', 'சனிக்கிழமை', 'ஞாயிற்றுக்கிழமை']
MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
             'August', 'September', 'October', 'November', 'December']
MONTHS_TA = ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை',
             'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்']
MONTH_WORDS = {
    'jan': 1, 'january': 1, 'feb': 2, 'february': 2, 'mar': 3, 'march': 3,
    'apr': 4, 'april': 4, 'may': 5, 'jun': 6, 'june': 6, 'jul': 7, 'july': 7,
    'aug': 8, 'august': 8, 'sep': 9, 'sept': 9, 'september': 9,
    'oct': 10, 'october': 10, 'nov': 11, 'november': 11, 'dec': 12, 'december': 12,
}
TAMIL_RE = re.compile(r'[\u0B80-\u0BFF]')


def hospital_tz():
    try:
        return ZoneInfo(Config.HOSPITAL_TIMEZONE or 'Asia/Kolkata')
    except Exception:
        return ZoneInfo('Asia/Kolkata')


def hospital_now():
    return datetime.now(hospital_tz())


def parse_iso_date(value):
    if not value:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()[:10]
    if not re.match(r'^\d{4}-\d{2}-\d{2}$', text):
        return None
    try:
        return datetime.strptime(text, '%Y-%m-%d').date()
    except ValueError:
        return None


def resolve_date_text(text, today):
    """Best-effort date parser for deterministic fallback.

    Returns (date or None, ambiguous bool). Ambiguous expressions must be
    confirmed by the receptionist before booking.
    """
    if not text:
        return None, False
    t = str(text).lower().strip()

    # ISO date first
    m = re.search(r'\b(\d{4})-(\d{2})-(\d{2})\b', t)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3))), False
        except ValueError:
            return None, False

    # Tamil relative words
    if 'நாளை மறுநாள்' in t:
        return today + timedelta(days=2), False
    if 'நாளை' in t:
        return today + timedelta(days=1), False
    if 'இன்று' in t:
        return today, False

    if 'day after tomorrow' in t:
        return today + timedelta(days=2), False
    if 'tomorrow' in t:
        return today + timedelta(days=1), False
    if re.search(r'\btoday\b', t) or t in ('now', 'today'):
        return today, False

    # day month [year]
    m = re.search(r'\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)(?:\s+(\d{4}))?\b', t)
    if m and m.group(2) in MONTH_WORDS:
        day, month = int(m.group(1)), MONTH_WORDS[m.group(2)]
        year = int(m.group(3)) if m.group(3) else today.year
        try:
            d = date(year, month, day)
            if not m.group(3) and d < today:
                # "5 January" said in December means next year's date.
                d = date(year + 1, month, day)
            return d, False
        except ValueError:
            return None, False
    # month day [year]
    m = re.search(r'\b([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?\b', t)
    if m and m.group(1) in MONTH_WORDS:
        day, month = int(m.group(2)), MONTH_WORDS[m.group(1)]
        year = int(m.group(3)) if m.group(3) else today.year
        try:
            d = date(year, month, day)
            if not m.group(3) and d < today:
                d = date(year + 1, month, day)
            return d, False
        except ValueError:
            return None, False
    # dd/mm/yyyy or dd-mm-yyyy
    m = re.search(r'\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b', t)
    if m:
        day, month, year = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if year < 100:
            year += 2000
        try:
            return date(year, month, day), False
        except ValueError:
            return None, False

    # weekdays (English + Tamil)
    for idx, name in enumerate(WEEKDAYS_EN):
        if re.search(r'\b' + name.lower() + r'\b', t):
            delta = (idx - today.weekday()) % 7
            if delta == 0:
                delta = 7
            return today + timedelta(days=delta), True
    for idx, name in enumerate(WEEKDAYS_TA):
        if name in t:
            delta = (idx - today.weekday()) % 7
            if delta == 0:
                delta = 7
            return today + timedelta(days=delta), True
    return None, False


def normalize_time(value):
    """'10', '10 am', '10:30 pm', '22:15' -> 'HH:MM' or None."""
    if value is None:
        return None
    text = str(value).lower().strip()
    if not text:
        return None
    m = re.search(r'\b(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.)?\b', text)
    if not m:
        m = re.search(r'\b(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)\b', text)
        if m:
            hour, minute, suffix = int(m.group(1)), 0, m.group(2)
        else:
            return None
    else:
        hour, minute, suffix = int(m.group(1)), int(m.group(2)), m.group(3)
    if minute > 59:
        return None
    if suffix:
        if hour < 1 or hour > 12:
            return None
        suffix = suffix.replace('.', '')
        if suffix == 'pm' and hour != 12:
            hour += 12
        if suffix == 'am' and hour == 12:
            hour = 0
    if hour > 23:
        return None
    return '%02d:%02d' % (hour, minute)


def time_to_minutes(value):
    if value is None:
        return None
    if hasattr(value, 'seconds') and not isinstance(value, str):
        return value.seconds // 60
    if hasattr(value, 'hour') and hasattr(value, 'minute'):
        return value.hour * 60 + value.minute
    text = str(value).strip()
    m = re.match(r'^(\d{1,2}):(\d{2})', text)
    if m:
        return int(m.group(1)) * 60 + int(m.group(2))
    return None


def minutes_to_hhmm(minutes):
    if minutes is None or minutes < 0 or minutes >= 24 * 60:
        return None
    return '%02d:%02d' % (minutes // 60, minutes % 60)


def normalize_hhmm(value):
    mins = time_to_minutes(value)
    return minutes_to_hhmm(mins) if mins is not None else None


def format_date(lang, d):
    if isinstance(d, str):
        d = parse_iso_date(d)
    if not d:
        return ''
    if lang == 'ta':
        return '%s, %d %s %d' % (WEEKDAYS_TA[d.weekday()], d.day, MONTHS_TA[d.month - 1], d.year)
    return '%s, %d %s %d' % (WEEKDAYS_EN[d.weekday()], d.day, MONTHS_EN[d.month - 1], d.year)


def format_time(lang, hhmm):
    norm = normalize_hhmm(hhmm)
    if not norm:
        return ''
    hour, minute = int(norm[:2]), int(norm[3:5])
    suffix = 'AM' if hour < 12 else 'PM'
    disp = hour % 12 or 12
    if lang == 'ta':
        period = 'காலை' if hour < 12 else ('மதியம்' if hour < 17 else 'மாலை')
        return '%s %d:%02d மணி' % (period, disp, minute)
    return '%d:%02d %s' % (disp, minute, suffix)


# ---------------------------------------------------------------------------
# Doctor schedule + real slot generation
# ---------------------------------------------------------------------------
def _parse_days(value):
    if isinstance(value, (list, tuple, set)):
        raw = value
    else:
        raw = str(value or '').split(',')
    days = set()
    for item in raw:
        low = str(item or '').strip().lower()
        if not low:
            continue
        if low.isdigit():
            num = int(low)
            # Accept 1=Monday..7=Sunday or 0=Monday..6=Sunday
            if 1 <= num <= 7:
                days.add(num - 1)
            elif num == 0:
                days.add(0)
            continue
        for i, name in enumerate(WEEKDAYS_EN):
            if low.startswith(name.lower()[:3]):
                days.add(i)
                break
    return days


def _parse_window(text):
    """'09:00-17:00' or '9:00 AM - 5:00 PM' -> (start_min, end_min) or None."""
    if not text:
        return None
    parts = re.split(r'\s*(?:-|–|to)\s*', str(text).strip(), maxsplit=1)
    if len(parts) != 2:
        return None
    start = time_to_minutes(parts[0])
    end = time_to_minutes(parts[1])
    if start is None or end is None or end <= start:
        return None
    return start, end


def schedule_windows(doctor, schedules, weekday):
    """Available windows for one weekday. doctor_schedules wins; else doctors row."""
    windows = []
    for row in schedules or []:
        if weekday in _parse_days([row.get('week_day')]):
            start = time_to_minutes(row.get('start_time'))
            end = time_to_minutes(row.get('end_time'))
            if start is not None and end is not None and end > start:
                windows.append((start, end))
    if not windows:
        days = _parse_days(doctor.get('available_days')) if doctor.get('available_days') else set(range(5))
        if weekday in days:
            win = _parse_window(doctor.get('available_time'))
            if win:
                windows.append(win)
    return windows


def doctor_works_on(doctor, schedules, d):
    return bool(schedule_windows(doctor, schedules, d.weekday()))


def available_slots(doctor, schedules, d, booked_times, now, slot_minutes=None):
    """Real free slots: schedule windows minus pending/approved bookings minus past."""
    step = int(slot_minutes or Config.VOICE_SLOT_MINUTES or 30)
    step = max(10, min(step, 120))
    windows = schedule_windows(doctor, schedules, d.weekday())
    if not windows:
        return []
    booked = set()
    for t in booked_times or []:
        norm = normalize_hhmm(t)
        if norm:
            booked.add(norm)
    cutoff_min = None
    if d == now.date():
        cutoff_min = now.hour * 60 + now.minute + 15  # brief lead time
    elif d < now.date():
        return []
    slots = []
    for start, end in windows:
        cur = start
        while cur + step <= end:
            hhmm = minutes_to_hhmm(cur)
            if hhmm and hhmm not in booked and (cutoff_min is None or cur >= cutoff_min):
                slots.append(hhmm)
            cur += step
    return slots


def filter_by_period(slots, period):
    if not period:
        return list(slots)
    out = []
    for s in slots:
        hour = int(s[:2])
        if period == 'morning' and hour < 12:
            out.append(s)
        elif period == 'afternoon' and 12 <= hour < 17:
            out.append(s)
        elif period == 'evening' and hour >= 17:
            out.append(s)
    return out


# ---------------------------------------------------------------------------
# Matching
# ---------------------------------------------------------------------------
DEPT_SYNONYMS = {
    'heart': 'cardiology', 'cardiac': 'cardiology', 'cardiologist': 'cardiology',
    'cardio': 'cardiology', 'இதயம்': 'cardiology',
    'brain': 'neurology', 'neuro': 'neurology', 'neurologist': 'neurology',
    'nerve': 'neurology', 'நரம்பு': 'neurology',
    'bone': 'orthopaedics', 'ortho': 'orthopaedics', 'orthopedic': 'orthopaedics',
    'orthopedics': 'orthopaedics', 'orthopaedic': 'orthopaedics', 'fracture': 'orthopaedics',
    'எலும்பு': 'orthopaedics',
    'child': 'paediatrics', 'children': 'paediatrics', 'pediatric': 'paediatrics',
    'pediatrics': 'paediatrics', 'paediatric': 'paediatrics', 'pediatrician': 'paediatrics',
    'குழந்தை': 'paediatrics',
    'skin': 'dermatology', 'dermatologist': 'dermatology', 'derma': 'dermatology',
    'தோல்': 'dermatology',
    'ear': 'ent', 'nose': 'ent', 'throat': 'ent', 'ent': 'ent', 'காது': 'ent',
    'eye': 'ophthalmology', 'eyes': 'ophthalmology', 'ophthalmologist': 'ophthalmology',
    'ophthalmic': 'ophthalmology', 'கண்': 'ophthalmology',
    'general': 'general medicine', 'general medicine': 'general medicine',
    'general physician': 'general medicine', 'general doctor': 'general medicine',
    'physician': 'general medicine', 'gp': 'general medicine',
}


def _norm(text):
    return re.sub(r'[^a-z0-9\u0B80-\u0BFF ]+', ' ', str(text or '').lower()).strip()


def match_department(text, departments):
    if not text or not departments:
        return None
    raw = _norm(text)
    if not raw:
        return None
    # Replace synonyms before matching
    words = raw.split()
    expanded = raw
    for w in words:
        if w in DEPT_SYNONYMS:
            expanded += ' ' + DEPT_SYNONYMS[w]
    for phrase, target in DEPT_SYNONYMS.items():
        if ' ' in phrase and phrase in raw:
            expanded += ' ' + target
    best = None
    best_score = 0
    for dep in departments:
        name = _norm(dep.get('name'))
        if not name:
            continue
        if name == raw or name == _norm(text):
            return dep
        score = 0
        if name in expanded:
            score = len(name) + 5
        else:
            name_parts = [p for p in name.split() if len(p) > 2]
            if name_parts and all(p in expanded.split() for p in name_parts):
                score = len(name)
        if score > best_score:
            best_score = score
            best = dep
    return best


def match_doctors(text, doctors):
    """Return doctors whose name is mentioned, best match first."""
    if not text or not doctors:
        return []
    raw = _norm(text)
    if not raw:
        return []
    tokens = [t for t in raw.split() if len(t) >= 3 and t not in ('doctor', 'dr', 'doctors')]
    scored = []
    for doc in doctors:
        name = _norm(doc.get('name'))
        if not name:
            continue
        name_no_title = re.sub(r'^(dr|doctor)\s+', '', name).strip()
        score = 0
        if name and name in raw:
            score = 100 + len(name)
        elif name_no_title and name_no_title in raw:
            score = 90 + len(name_no_title)
        elif tokens:
            matched = [t for t in tokens if t in name_no_title.split()]
            if matched:
                score = 10 * len(matched)
                if len(matched) == len(name_no_title.split()):
                    score += 20
        if score > 0:
            scored.append((score, doc))
    scored.sort(key=lambda x: -x[0])
    return [d for _, d in scored]


# ---------------------------------------------------------------------------
# Spoken reply templates (English and Tamil)
# ---------------------------------------------------------------------------
MESSAGES = {
    'en': {
        'start': "Voice appointment booking. Tell me your registered name, and which department and date you want.",
        'greeting': "Hello. I can book an appointment for you. May I know your registered name?",
        'ask_name': "May I know your registered name?",
        'no_patient': "I could not find a registered patient with that name. Please register on the hospital website first, or tell me your registered name again.",
        'need_more_info': "I found more than one registered patient with that name. Please tell me your registered mobile number, or your patient ID.",
        'no_match_info': "I could not find a registered patient with those details. Please say your registered name and mobile number again.",
        'patient_found': "Thank you. I found your registered patient record.",
        'ask_department': "Which department? {depts}.",
        'dept_not_found': "I could not match that department. Please choose one: {depts}.",
        'no_doctor': "No doctor is assigned to {dept} right now. Please choose another department.",
        'ask_doctor': "Which doctor? {doctors}.",
        'doctor_not_found': "I could not find that doctor. Please say the doctor's name again.",
        'ask_date': "Which date? For example, tomorrow or {example}.",
        'date_past': "That date is in the past. Please give a date from today onward.",
        'date_far': "I can book up to {days} days ahead. Please choose an earlier date.",
        'date_not_working': "Dr. {doctor} is not available on {weekday}. The next available dates are {dates}.",
        'date_confirm': "Just to confirm, did you mean {date}?",
        'ask_time': "For {department}, available times on {date} are {slots}. Which time would you prefer?",
        'time_not_available': "{time} is not available on {date}. Available times are {slots}. Which time do you prefer?",
        'no_slots_date': "There are no free slots on {date}. The next available dates are {dates}. Please choose a date.",
        'no_slots_generic': "There are no free slots in the coming days. Please choose another date or doctor.",
        'confirm_summary': "Please confirm your appointment: {patient}, {department}, Dr. {doctor}, {date} at {time}. Say yes to confirm, or tell me what to change.",
        'confirm_retry': "The appointment is not confirmed yet. Say yes to confirm, or tell me what to change.",
        'ask_change': "What would you like to change?",
        'slot_taken': "{time} on {date} has just been taken. Available times are {slots}. Which time do you prefer?",
        'booking_success': "Your appointment has been successfully booked. Appointment ID {aid}. {patient}, {department}, Dr. {doctor}, {date} at {time}. Status: pending doctor approval.",
        'confirmation_sent': "A confirmation has been sent to your registered contact.",
        'booking_error': "Sorry, the appointment was not booked because the hospital database could not be reached. Your details are kept. Say yes to try again.",
        'doctor_unavailable': "That doctor is not available now. Please choose another doctor.",
        'unclear': "I did not catch that clearly. Please say it again.",
        'empty': "I did not hear anything. Press start listening and speak.",
        'done_hint': "This booking is complete. Say start again, or press New booking, to book another appointment.",
        'restart': "Okay, let us start again. Tell me your registered name, department and date.",
        'db_unavailable': "I cannot reach the hospital database right now. Please say it again in a moment.",
    },
    'ta': {
        'start': "குரல் சந்திப்பு பதிவு. உங்கள் பதிவு செய்த பெயர், எந்த பிரிவு, எந்த தேதி வேண்டும் என்று சொல்லுங்கள்.",
        'greeting': "வணக்கம். நான் உங்களுக்கு சந்திப்பு பதிவு செய்ய முடியும். உங்கள் பதிவு செய்த பெயர் என்ன?",
        'ask_name': "உங்கள் பதிவு செய்த பெயர் என்ன?",
        'no_patient': "அந்த பெயரில் பதிவு செய்த நோயாளி கிடைக்கவில்லை. முதலில் மருத்துவமனை இணையதளத்தில் பதிவு செய்யுங்கள், அல்லது பெயரை மீண்டும் சொல்லுங்கள்.",
        'need_more_info': "அந்த பெயரில் ஒன்றுக்கு மேற்பட்ட நோயாளிகள் உள்ளனர். உங்கள் பதிவு செய்த கைபேசி எண் அல்லது நோயாளி எண்ணைச் சொல்லுங்கள்.",
        'no_match_info': "அந்த விவரங்களில் பதிவு செய்த நோயாளி கிடைக்கவில்லை. உங்கள் பெயரையும் கைபேசி எண்ணையும் மீண்டும் சொல்லுங்கள்.",
        'patient_found': "நன்றி. உங்கள் பதிவு செய்த நோயாளி விவரம் கிடைத்தது.",
        'ask_department': "எந்த பிரிவு? {depts}.",
        'dept_not_found': "அந்த பிரிவு கிடைக்கவில்லை. இவற்றில் ஒன்றைத் தேர்ந்தெடுங்கள்: {depts}.",
        'no_doctor': "{dept} பிரிவில் இப்போது மருத்துவர் இல்லை. வேறு பிரிவைத் தேர்ந்தெடுங்கள்.",
        'ask_doctor': "எந்த மருத்துவர்? {doctors}.",
        'doctor_not_found': "அந்த மருத்துவர் கிடைக்கவில்லை. மருத்துவரின் பெயரை மீண்டும் சொல்லுங்கள்.",
        'ask_date': "எந்த தேதி? உதாரணமாக, நாளை அல்லது {example}.",
        'date_past': "அந்த தேதி ஏற்கனவே கடந்துவிட்டது. இன்று அல்லது அதற்குப் பிறகு ஒரு தேதியைச் சொல்லுங்கள்.",
        'date_far': "நான் {days} நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும். அதற்கு முந்தைய தேதியைத் தேர்ந்தெடுங்கள்.",
        'date_not_working': "{weekday} அன்று டாக்டர் {doctor} வரவில்லை. அடுத்த கிடைக்கும் தேதிகள்: {dates}.",
        'date_confirm': "நான் {date} என்று எடுத்துக்கொள்கிறேன். சரியா?",
        'ask_time': "{department} பிரிவில் {date} அன்று கிடைக்கும் நேரங்கள்: {slots}. எந்த நேரம் வேண்டும்?",
        'time_not_available': "{date} அன்று {time} கிடைக்கவில்லை. கிடைக்கும் நேரங்கள்: {slots}. எந்த நேரம் வேண்டும்?",
        'no_slots_date': "{date} அன்று இடம் இல்லை. அடுத்த கிடைக்கும் தேதிகள்: {dates}. வேறு தேதியைச் சொல்லுங்கள்.",
        'no_slots_generic': "அடுத்த நாட்களில் இடம் இல்லை. வேறு தேதி அல்லது மருத்துவரைத் தேர்ந்தெடுங்கள்.",
        'confirm_summary': "சந்திப்பை உறுதிப்படுத்துங்கள்: {patient}, {department}, டாக்டர் {doctor}, {date}, {time}. சரி என்றால் ஆம் என்று சொல்லுங்கள். மாற்ற வேண்டியதைச் சொல்லுங்கள்.",
        'confirm_retry': "சந்திப்பு இன்னும் உறுதியாகவில்லை. உறுதி செய்ய ஆம் என்று சொல்லுங்கள்.",
        'ask_change': "எதை மாற்ற வேண்டும்?",
        'slot_taken': "{date} அன்று {time} இப்போது பூர்த்தியாகிவிட்டது. கிடைக்கும் நேரங்கள்: {slots}. எந்த நேரம் வேண்டும்?",
        'booking_success': "உங்கள் சந்திப்பு வெற்றிகரமாக பதிவாகிவிட்டது. சந்திப்பு எண் {aid}. {patient}, {department}, டாக்டர் {doctor}, {date}, {time}. நிலை: மருத்துவர் ஒப்புதலுக்காகக் காத்திருக்கிறது.",
        'confirmation_sent': "உங்கள் பதிவு செய்த தொடர்புக்கு உறுதிப்படுத்தல் அனுப்பப்பட்டுள்ளது.",
        'booking_error': "மன்னிக்கவும், தரவுத்தளத்தை அணுக முடியாததால் சந்திப்பு பதிவாகவில்லை. உங்கள் விவரங்கள் பாதுகாக்கப்பட்டுள்ளன. மீண்டும் முயற்சிக்க ஆம் என்று சொல்லுங்கள்.",
        'doctor_unavailable': "அந்த டாக்டர் இப்போது இல்லை. வேறு மருத்துவரைத் தேர்ந்தெடுங்கள்.",
        'unclear': "அதைத் தெளிவாகக் கேட்கவில்லை. தயவுசெய்து மீண்டும் சொல்லுங்கள்.",
        'empty': "எதுவும் கேட்கவில்லை. கேட்பதைத் தொடங்கி பேசுங்கள்.",
        'done_hint': "சந்திப்பு முடிந்தது. புதிய பதிவுக்கு 'புதிதாக' என்று சொல்லுங்கள் அல்லது புதிய பதிவு பொத்தானை அழுத்துங்கள்.",
        'restart': "சரி, மீண்டும் தொடங்குவோம். உங்கள் பதிவு பெயர், பிரிவு, தேதி ஆகியவற்றைச் சொல்லுங்கள்.",
        'db_unavailable': "மருத்துவமனை தரவுத்தளத்தை இப்போது அணுக முடியவில்லை. சிறிது நேரம் கழித்து மீண்டும் சொல்லுங்கள்.",
    },
}


def msg(lang, key, **kwargs):
    table = MESSAGES.get(lang, MESSAGES['en'])
    template = table.get(key) or MESSAGES['en'].get(key) or ''
    try:
        return template.format(**kwargs)
    except Exception:
        return template


# ---------------------------------------------------------------------------
# Text intent helpers
# ---------------------------------------------------------------------------
AFFIRM_WORDS = ['yes', 'yeah', 'yep', 'confirm', 'confirmed', 'ok', 'okay', 'correct',
                'right', 'sure', 'proceed', 'book it', 'go ahead', 'that is right',
                'ஆம்', 'ஆமாம்', 'சரி', 'சரியே', 'உறுதி', 'செய்யுங்கள்', 'ஒப்புக்கொள்கிறேன்']
DENY_WORDS = ['no', 'nope', 'not correct', 'wrong', 'change', 'cancel', "don't", 'do not',
              'not that', 'இல்லை', 'வேண்டாம்', 'தவறு', 'மாற்று', 'சரியில்லை', 'வேண்டாம']
RESTART_WORDS = ['start again', 'start over', 'new booking', 'another booking', 'restart',
                 'புதிதாக', 'மீண்டும் தொடங்கு', 'புதிய பதிவு']


def _phrase_match(text, phrases):
    raw = _norm(text)
    if not raw:
        return False
    for phrase in phrases:
        p = _norm(phrase)
        if not p:
            continue
        if re.search(r'(^|\s)' + re.escape(p) + r'(\s|$)', raw):
            return True
    return False


def is_affirmative(text):
    return _phrase_match(text, AFFIRM_WORDS)


def is_negative(text):
    return _phrase_match(text, DENY_WORDS)


def is_restart(text):
    return _phrase_match(text, RESTART_WORDS)


def detect_reply_lang(choice, user_text):
    choice = (choice or 'auto').lower()
    if choice in ('ta', 'tamil', 'தமிழ் (tamil)'):
        return 'ta'
    if choice in ('en', 'english'):
        return 'en'
    return 'ta' if TAMIL_RE.search(user_text or '') else 'en'


def fallback_extract(text, ctx):
    """Deterministic field extraction used when the LLM is unavailable."""
    out = {'intent': 'provide_info'}
    t = (text or '').strip()
    low = t.lower()
    if is_restart(t):
        out['intent'] = 'restart'
        return out
    if is_affirmative(t) and len(_norm(t).split()) <= 4:
        out['intent'] = 'confirm'
    elif is_negative(t) and len(_norm(t).split()) <= 4:
        out['intent'] = 'deny'

    # Patient ID
    m = re.search(r'(?:patient\s*(?:id|number|no)?|id)\s*(?:is|=|:)?\s*(\d{1,10})', low)
    if m:
        out['patient_id'] = m.group(1)
    elif _phrase_match(low, ['verify', 'number']) and re.fullmatch(r'\D*(\d{3,10})\D*', low):
        out['patient_id'] = re.search(r'(\d{3,10})', low).group(1)

    # Phone (explicit prefix OR standalone 10-digit mobile number)
    m = re.search(r'(?:phone|mobile|number)\s*(?:is|=|:)?\s*(\+?\d[\d\s-]{6,14}\d)', low)
    if m:
        digits = re.sub(r'\D', '', m.group(1))
        if len(digits) >= 7:
            out['phone'] = digits
    elif re.search(r'\b(\d{5}[\s-]?\d{5})\b', low):
        out['phone'] = re.sub(r'\D', '', re.search(r'\b(\d{5}[\s-]?\d{5})\b', low).group(1))
    m = re.search(r'(?:last\s*(?:four|4)|கடைசி\s*நான்கு)[^\d]{0,20}(\d{4})\b', low)
    if m:
        out['phone_last4'] = m.group(1)

    # Time
    tm = re.search(r'\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)\b', low)
    if tm:
        hour = int(tm.group(1))
        minute = tm.group(2) or '00'
        suffix = tm.group(3).replace('.', '')
        if 1 <= hour <= 12:
            if suffix == 'pm' and hour != 12:
                hour += 12
            if suffix == 'am' and hour == 12:
                hour = 0
            out['time'] = '%02d:%s' % (hour, minute)
    elif re.search(r'\b\d{1,2}:\d{2}\b', low):
        m2 = re.search(r'\b(\d{1,2}:\d{2})\b', low)
        out['time'] = normalize_time(m2.group(1))
    elif re.search(r"\b(?:half past|quarter past)\s+(\d{1,2})\b", low):
        m3 = re.search(r"\b(half past|quarter past)\s+(\d{1,2})\b", low)
        hr = int(m3.group(2))
        mn = '30' if 'half' in m3.group(1) else '15'
        if 1 <= hr <= 7:
            hr += 12
        out['time'] = '%02d:%s' % (hr, mn)
    elif re.search(r"\b(\d{1,2})\s*(?:o'?clock)\b", low):
        hr = int(re.search(r"\b(\d{1,2})\s*(?:o'?clock)\b", low).group(1))
        if 1 <= hr <= 7:
            hr += 12
        out['time'] = '%02d:00' % hr
    if re.search(r'\b(morning|காலை)\b', low):
        out['time_period'] = 'morning'
    elif re.search(r'\b(afternoon|மதியம்)\b', low):
        out['time_period'] = 'afternoon'
    elif re.search(r'\b(evening|மாலை)\b', low):
        out['time_period'] = 'evening'

    # Date
    d, ambiguous = resolve_date_text(t, ctx.get('today') or hospital_now().date())
    if d:
        out['date'] = d.isoformat()
        out['date_is_ambiguous'] = bool(ambiguous)
        out['date_text'] = t

    # Department
    if ctx.get('departments'):
        dept = match_department(t, [{'department_id': n, 'name': n} for n in ctx['departments']])
        if dept:
            out['department'] = dept['name']
    # Doctor
    if ctx.get('doctors'):
        docs = match_doctors(t, [{'doctor_id': i, 'name': n} for i, n in enumerate(ctx['doctors'])])
        if docs:
            out['doctor_name'] = docs[0]['name']
    return out


# ---------------------------------------------------------------------------
# Extraction sanitising (never trust model output)
# ---------------------------------------------------------------------------
def sanitize_extraction(raw, ctx=None):
    out = {}
    if not isinstance(raw, dict):
        return out
    intent = str(raw.get('intent') or '').strip().lower()
    if intent in ('confirm', 'deny', 'restart', 'greeting', 'provide_info', 'other'):
        out['intent'] = intent
    for key in ('patient_name', 'department', 'doctor_name'):
        val = raw.get(key)
        if val is not None and str(val).strip() and str(val).strip().lower() not in ('null', 'none'):
            out[key] = str(val).strip()[:80]
    pid = raw.get('patient_id')
    if pid is not None and re.fullmatch(r'\d{1,10}', str(pid).strip()):
        out['patient_id'] = str(pid).strip()
    phone = raw.get('phone')
    if phone is not None:
        digits = re.sub(r'\D', '', str(phone))
        if 7 <= len(digits) <= 15:
            out['phone'] = digits
    p4 = raw.get('phone_last4')
    if p4 is not None:
        digits = re.sub(r'\D', '', str(p4))
        if len(digits) == 4:
            out['phone_last4'] = digits
        elif len(digits) > 4:
            out['phone'] = digits[-10:] if len(digits) >= 10 else digits
    date_val = raw.get('date')
    if date_val:
        d = parse_iso_date(date_val)
        if d:
            out['date'] = d.isoformat()
    date_text = raw.get('date_text')
    if date_text:
        out['date_text'] = str(date_text).strip()[:80]
    if raw.get('date_is_ambiguous') in (True, 'true', 'True', 1, '1'):
        out['date_is_ambiguous'] = True
    time_val = normalize_time(raw.get('time')) if raw.get('time') else None
    if time_val:
        out['time'] = time_val
    period = str(raw.get('time_period') or '').strip().lower()
    if period in ('morning', 'afternoon', 'evening'):
        out['time_period'] = period
    lang = str(raw.get('language') or '').strip().lower()
    if lang in ('en', 'ta'):
        out['language'] = lang
    return out


# ---------------------------------------------------------------------------
# Engine
# ---------------------------------------------------------------------------
STATE_VERSION = 4


class VoiceBookingEngine:
    """Patient-facing voice appointment booking.

    The LLM only extracts fields from what the patient said. Every decision
    about a patient record, doctor, slot and booking comes from the
    repository (real database) methods.
    """


    def __init__(self, repo, extractor=None):
        self.repo = repo
        self.extractor = extractor

    # ---------------- state helpers ----------------
    def new_state(self, lang='en'):
        return {
            'v': STATE_VERSION, 'lang': lang or 'en',
            'patient': None, 'verified': False, 'patient_query': None,
            'department_id': None, 'department_name': None,
            'doctor_id': None, 'doctor_name': None,
            'date': None, 'date_pending': False,
            'time': None, 'time_period': None, 'offered_slots': [],
            'stage': 'collect', 'request_id': None,
            'awaiting_correction': False, 'updated_at': int(time.time()),
        }

    def _clean_state(self, state):
        fresh = self.new_state((state or {}).get('lang'))
        if isinstance(state, dict) and state.get('v') == STATE_VERSION:
            for key in fresh:
                if key in state:
                    fresh[key] = state[key]
        return fresh

    def _is_expired(self, state):
        ttl = int(Config.VOICE_BOOKING_STATE_TTL or 1800)
        return (int(time.time()) - int(state.get('updated_at') or 0)) > ttl

    def _result(self, state, lang, reply, stage, code=None, booking=None, done=False):
        state['lang'] = lang
        state['updated_at'] = int(time.time())
        return {
            'reply': reply, 'reply_lang': lang, 'stage': stage,
            'code': code, 'booking': booking, 'done': done, 'state': state,
        }

    def _lang(self, state, choice):
        stored = state.get('lang') if state else None
        chosen = (choice or '').lower()
        if chosen in ('ta', 'tamil'):
            return 'ta'
        if chosen in ('en', 'english'):
            return 'en'
        return stored if stored in ('en', 'ta') else 'en'

    # ---------------- first greeting / reset ----------------
    def start(self, lang='en'):
        state = self.new_state(lang)
        return self._result(state, lang, msg(lang, 'start'), 'patient')

    def _departments(self):
        try:
            deps = self.repo.departments() or []
        except RepoError:
            deps = []
        return [d for d in deps if d.get('name')]

    def _doctors(self):
        try:
            docs = self.repo.doctors() or []
        except RepoError:
            docs = []
        out = []
        for d in docs:
            if d.get('is_active') is not None and int(d.get('is_active') or 0) == 0:
                continue
            out.append(d)
        return out

    def _extraction_context(self, state):
        today = hospital_now().date()
        deps = [d['name'] for d in self._departments()]
        docs = [d['name'] for d in self._doctors()]
        return {
            'today': today, 'now': hospital_now(), 'departments': deps, 'doctors': docs,
            'state': {
                'patient_known': bool(state.get('verified')),
                'patient_name_given': bool(state.get('patient_query')),
                'department': state.get('department_name'),
                'doctor': state.get('doctor_name'),
                'date': state.get('date'),
                'time': state.get('time'),
                'stage': state.get('stage'),
            },
        }

    # ---------------- main entry ----------------
    def handle_turn(self, state, text, lang_choice='auto', extractor=None, staff=None):
        """Handle one patient utterance. `staff` is accepted but ignored; this
        assistant is public and patient-facing."""
        text = (text or '').strip()
        prev = self._clean_state(state)
        if self._is_expired(prev):
            prev = self.new_state(prev.get('lang'))
        lang = self._lang(prev, lang_choice)
        if not text:
            return self._result(prev, lang, msg(lang, 'empty'), 'retry', code='empty')

        if is_restart(text):
            state = self.new_state(lang)
            return self._result(state, lang, msg(lang, 'restart'), 'patient')

        if prev.get('stage') == 'done':
            return self._result(prev, lang, msg(lang, 'done_hint'), 'done', code='done')

        choice_lower = (lang_choice or '').lower()
        if choice_lower in ('ta', 'tamil'):
            lang = 'ta'
        elif choice_lower in ('en', 'english'):
            lang = 'en'
        else:
            # Auto: follow the language the patient just spoke.
            if TAMIL_RE.search(text):
                lang = 'ta'
            elif re.search(r'[a-zA-Z]', text):
                lang = 'en'
            elif prev.get('lang') in ('en', 'ta'):
                lang = prev.get('lang')
        state = copy.deepcopy(prev)
        state['lang'] = lang

        ctx = self._extraction_context(state)
        ext = self._extract_with_context(text, ctx, extractor)
        intent = ext.get('intent') or 'provide_info'
        if intent == 'restart':
            state = self.new_state(lang)
            return self._result(state, lang, msg(lang, 'restart'), 'patient')
        if intent in ('other', 'greeting') and not any(
                ext.get(k) for k in ('patient_id', 'phone', 'phone_last4', 'patient_name',
                                     'department', 'doctor_name', 'date', 'date_text',
                                     'time', 'time_period')):
            if not state.get('verified') and not state.get('department_id') and not state.get('date'):
                return self._result(state, lang, msg(lang, 'greeting'), 'patient')
            intent = 'provide_info'

        # Affirmative / negative from the literal words too (Whisper can drop tone).
        if intent not in ('confirm', 'deny'):
            short = len(_norm(text).split()) <= 3
            if short and is_affirmative(text):
                intent = 'confirm'
            elif short and is_negative(text):
                intent = 'deny'

        try:
            return self._process(state, text, lang, ext, intent, ctx)
        except RepoError:
            return self._result(state, lang, msg(lang, 'db_unavailable'), 'error', code='db_unavailable')

    def _run_extractor(self, text, ctx, extractor=None):
        impl = extractor or self.extractor
        if impl is not None:
            try:
                raw = impl.extract(text, ctx)
                cleaned = sanitize_extraction(raw, ctx)
                if cleaned or isinstance(raw, dict):
                    return cleaned
            except Exception:
                pass
        return sanitize_extraction(fallback_extract(text, ctx), ctx)

    def _extract_with_context(self, text, ctx, extractor=None):
        ext = self._run_extractor(text, ctx, extractor)
        state_ctx = ctx.get('state') or {}
        bare = re.sub(r'[\s-]', '', text or '')
        # When a name matched several patients, a bare number is a patient ID or
        # the last four digits of the registered mobile number.
        if state_ctx.get('patient_name_given') and not state_ctx.get('patient_known'):
            if not ext.get('patient_id') and not ext.get('phone_last4') and not ext.get('phone'):
                if re.fullmatch(r'\d{4}', bare):
                    ext['phone_last4'] = bare
                elif re.fullmatch(r'\d{1,10}', bare) and len(bare) >= 2:
                    ext['patient_id'] = bare
        return ext

    # ---------------- conversation steps ----------------
    def _process(self, state, text, lang, ext, intent, ctx):
        today = ctx['today']
        now = ctx['now']

        # 1) Pending ambiguous date confirmation (e.g. "next Friday").
        if state.get('date_pending'):
            if intent == 'confirm' or (is_affirmative(text) and not is_negative(text)):
                state['date_pending'] = False
            elif intent == 'deny' or is_negative(text):
                state['date'] = None
                state['date_pending'] = False
                state['time'] = None
                state['offered_slots'] = []
                state['request_id'] = None
                if not (ext.get('date') or ext.get('date_text')):
                    return self._result(state, lang, msg(lang, 'ask_date',
                                                         example=self._example_date(lang, today)), 'date')
            else:
                new_d = self._date_from_ext(ext, today)
                if new_d:
                    state['date'] = new_d[0].isoformat()
                    state['date_pending'] = bool(new_d[1])
                    state['time'] = None
                    state['offered_slots'] = []
                    state['request_id'] = None
                if state.get('date_pending'):
                    d_show = parse_iso_date(state.get('date'))
                    return self._result(state, lang, msg(
                        lang, 'date_confirm', date=format_date(lang, d_show)), 'date')

        # 2) Rejected summary without a real change -> ask what to fix.
        has_updates = any(ext.get(k) for k in (
            'patient_id', 'phone', 'phone_last4', 'patient_name', 'department',
            'doctor_name', 'date', 'date_text', 'time', 'time_period'))
        if intent == 'deny' and not has_updates and state.get('stage') == 'confirm':
            state['stage'] = 'collect'
            state['request_id'] = None
            state['awaiting_correction'] = True
            return self._result(state, lang, msg(lang, 'ask_change'), 'collect')
        snapshot = self._field_snapshot(state)

        # 3) Identity: look up only registered patients, never create one.
        identity_notice = None
        match_row = None
        found_now = False
        if state.get('verified'):
            verified_patient = state.get('patient') or {}
            different = False
            if ext.get('patient_id') and str(ext['patient_id']) != str(verified_patient.get('patient_id')):
                different = True
            elif ext.get('patient_name') and not self._same_name(ext.get('patient_name'), verified_patient.get('name')):
                different = True
            elif ext.get('phone') or ext.get('phone_last4'):
                given = str(ext.get('phone') or ext.get('phone_last4') or '')[-4:]
                if given and given != str(verified_patient.get('phone_last4') or ''):
                    different = True
            if different:
                state['verified'] = False
                state['patient'] = None
                state['patient_query'] = None
                state['request_id'] = None
                if state.get('stage') == 'confirm':
                    state['stage'] = 'collect'
        if not state.get('verified'):
            if ext.get('patient_id'):
                rows = self.repo.find_patients(patient_id=ext['patient_id']) or []
                if len(rows) == 1:
                    match_row = self._minimal_patient(rows[0])
                else:
                    identity_notice = ('no_match_info', {}, 'no_match')
            elif ext.get('phone') or ext.get('phone_last4'):
                name_hint = ext.get('patient_name') or state.get('patient_query')
                if ext.get('phone'):
                    rows = self.repo.find_patients(phone=ext['phone'], name=name_hint) or []
                else:
                    rows = self.repo.find_patients(phone_last4=ext['phone_last4'], name=name_hint) or []
                rows = [r for r in rows if self._row_matches_phone(r, ext)]
                if len(rows) == 1:
                    match_row = self._minimal_patient(rows[0])
                elif len(rows) > 1:
                    identity_notice = ('need_more_info', {}, 'identify_required')
                else:
                    identity_notice = ('no_match_info', {}, 'no_match')
            elif ext.get('patient_name'):
                state['patient_query'] = ext['patient_name']
                rows = self.repo.find_patients(name=ext['patient_name']) or []
                if len(rows) == 1:
                    match_row = self._minimal_patient(rows[0])
                elif len(rows) > 1:
                    identity_notice = ('need_more_info', {}, 'identify_required')
                else:
                    state['patient_query'] = None
                    identity_notice = ('no_patient', {}, 'registration_required')
            elif state.get('patient_query'):
                rows = self.repo.find_patients(name=state['patient_query']) or []
                if len(rows) == 1:
                    match_row = self._minimal_patient(rows[0])
                elif len(rows) > 1:
                    identity_notice = ('need_more_info', {}, 'identify_required')
                else:
                    state['patient_query'] = None
                    identity_notice = ('no_patient', {}, 'registration_required')
        if match_row is not None:
            state['verified'] = True
            state['patient'] = match_row
            state['patient_query'] = None
            found_now = True

        # 4) Department + doctor.
        departments = self._departments()
        doctors = self._doctors()
        if ext.get('department'):
            dep = match_department(ext['department'], departments)
            if not dep:
                names = ', '.join(d['name'] for d in departments[:8])
                return self._result(state, lang, msg(lang, 'dept_not_found', depts=names), 'department')
            self._set_department(state, dep, departments, doctors)
        if ext.get('doctor_name'):
            matches = match_doctors(ext['doctor_name'], doctors)
            if not matches:
                return self._result(state, lang, msg(lang, 'doctor_not_found'), 'doctor')
            chosen = matches[0]
            doc_dept = self._department_for_doctor(chosen, departments)
            if state.get('department_id') and doc_dept and doc_dept['department_id'] != state['department_id']:
                self._set_department(state, doc_dept, departments, doctors)
            if state.get('doctor_id') != chosen.get('doctor_id'):
                state['doctor_id'] = chosen.get('doctor_id')
                state['doctor_name'] = chosen.get('name')
                state['time'] = None
                state['offered_slots'] = []
                state['request_id'] = None

        # 5) Date.
        new_d = self._date_from_ext(ext, today)
        if new_d:
            d_obj, ambiguous = new_d
            if state.get('date') != d_obj.isoformat():
                state['date'] = d_obj.isoformat()
                state['time'] = None
                state['offered_slots'] = []
                state['request_id'] = None
            state['date_pending'] = bool(ambiguous)
            if state['date_pending']:
                return self._result(state, lang, msg(
                    lang, 'date_confirm', date=format_date(lang, d_obj)), 'date')

        # 6) Time.
        if ext.get('time'):
            new_t = normalize_time(ext['time'])
            if new_t and state.get('time') != new_t:
                state['time'] = new_t
                state['offered_slots'] = []
                state['request_id'] = None
        if ext.get('time_period'):
            if state.get('time_period') != ext['time_period']:
                state['time_period'] = ext['time_period']
                state['request_id'] = None
                if not ext.get('time'):
                    state['time'] = None
                    state['offered_slots'] = []

        # A rejected summary with no real detail change asks what to fix.
        if intent == 'deny' and self._field_snapshot(state) == snapshot:
            state['stage'] = 'collect'
            state['request_id'] = None
            state['awaiting_correction'] = True
            return self._result(state, lang, msg(lang, 'ask_change'), 'collect')

        # 7) Readiness checks, one missing step at a time. Identity first.
        prefix = (msg(lang, 'patient_found') + ' ') if found_now else ''
        if not state.get('verified'):
            if identity_notice:
                key, kw, code = identity_notice
                res = self._result(state, lang, msg(lang, key, **kw), 'patient', code=code)
            else:
                res = self._result(state, lang, msg(lang, 'ask_name'), 'patient')
            if prefix:
                res['reply'] = prefix + res['reply']
            return res

        def finish(res):
            if prefix:
                res['reply'] = prefix + res['reply']
            return res

        if not state.get('department_id'):
            names = ', '.join(d['name'] for d in departments[:8])
            return finish(self._result(state, lang, msg(lang, 'ask_department', depts=names), 'department'))

        dep = next((d for d in departments if d.get('department_id') == state['department_id']), None)
        if not dep:
            state['department_id'] = None
            state['department_name'] = None
            state['request_id'] = None
            return finish(self._result(state, lang, msg(
                lang, 'ask_department', depts=', '.join(d['name'] for d in departments[:8])), 'department'))

        if not state.get('doctor_id'):
            dept_doctors = self._doctors_for_department(dep, doctors)
            if not dept_doctors:
                state['department_id'] = None
                state['department_name'] = None
                state['request_id'] = None
                return finish(self._result(state, lang, msg(lang, 'no_doctor', dept=dep.get('name')), 'department'))
            if len(dept_doctors) > 1:
                return finish(self._result(state, lang, msg(
                    lang, 'ask_doctor', doctors=', '.join(d['name'] for d in dept_doctors)), 'doctor'))
            state['doctor_id'] = dept_doctors[0].get('doctor_id')
            state['doctor_name'] = dept_doctors[0].get('name')

        doctor = next((d for d in doctors if d.get('doctor_id') == state['doctor_id']), None)
        if not doctor:
            state['doctor_id'] = None
            state['doctor_name'] = None
            state['request_id'] = None
            return finish(self._result(state, lang, msg(lang, 'doctor_unavailable'), 'doctor'))

        if not state.get('date'):
            return finish(self._result(state, lang, msg(
                lang, 'ask_date', example=self._example_date(lang, today)), 'date'))

        d_obj = parse_iso_date(state['date'])
        if not d_obj:
            state['date'] = None
            state['time'] = None
            state['request_id'] = None
            return finish(self._result(state, lang, msg(
                lang, 'ask_date', example=self._example_date(lang, today)), 'date'))
        if d_obj < today:
            state['date'] = None
            state['time'] = None
            state['offered_slots'] = []
            state['request_id'] = None
            return finish(self._result(state, lang, msg(lang, 'date_past'), 'date'))
        max_days = int(Config.VOICE_BOOKING_MAX_DAYS_AHEAD or 30)
        if d_obj > today + timedelta(days=max_days):
            state['date'] = None
            state['time'] = None
            state['offered_slots'] = []
            state['request_id'] = None
            return finish(self._result(state, lang, msg(lang, 'date_far', days=max_days), 'date'))

        schedules = self.repo.schedules(doctor['doctor_id']) or []
        if not doctor_works_on(doctor, schedules, d_obj):
            next_dates = self._next_available_dates(doctor, schedules, d_obj, now, limit=2)
            state['date'] = None
            state['time'] = None
            state['offered_slots'] = []
            state['request_id'] = None
            return finish(self._result(state, lang, msg(
                lang, 'date_not_working',
                doctor=doctor.get('name', '').replace('Dr. ', ''),
                weekday=WEEKDAYS_TA[d_obj.weekday()] if lang == 'ta' else WEEKDAYS_EN[d_obj.weekday()],
                dates=self._format_dates(lang, next_dates)), 'date'))

        # A repeated confirmation (for example after a client timeout) goes
        # straight to the idempotent booking call. The slot is now taken by
        # our own earlier request, so a slot re-check would hide the retry.
        if (intent == 'confirm' and state.get('stage') == 'confirm'
                and state.get('request_id') and state.get('time')):
            return finish(self._book(state, lang, dep, doctor, d_obj))

        booked = self.repo.booked_times(doctor['doctor_id'], d_obj.isoformat()) or []
        slots = available_slots(doctor, schedules, d_obj, booked, now)
        if not slots:
            next_dates = self._next_available_dates(doctor, schedules, d_obj, now, limit=2)
            state['date'] = None
            state['time'] = None
            state['offered_slots'] = []
            state['request_id'] = None
            if next_dates:
                return finish(self._result(state, lang, msg(
                    lang, 'no_slots_date', date=format_date(lang, d_obj),
                    dates=self._format_dates(lang, next_dates)), 'date'))
            return finish(self._result(state, lang, msg(lang, 'no_slots_generic'), 'date'))

        if state.get('time'):
            if state['time'] not in slots:
                bad_time = state['time']
                state['time'] = None
                state['request_id'] = None
                offered = self._pick_slots(slots, state.get('time_period'))
                state['offered_slots'] = offered
                return finish(self._result(state, lang, msg(
                    lang, 'time_not_available', date=format_date(lang, d_obj),
                    time=format_time(lang, bad_time),
                    slots=self._format_slots(lang, offered)), 'time', code='time_not_available'))
        else:
            offered = self._pick_slots(slots, state.get('time_period'))
            state['offered_slots'] = offered
            return finish(self._result(state, lang, msg(
                lang, 'ask_time', department=dep.get('name') or state.get('department_name') or '',
                date=format_date(lang, d_obj),
                slots=self._format_slots(lang, offered)), 'time'))

        # 8) Confirmation + booking.
        fields = self._summary_fields(state, dep, doctor, d_obj, lang)
        if intent == 'confirm' and state.get('stage') == 'confirm' and state.get('request_id'):
            return finish(self._book(state, lang, dep, doctor, d_obj))

        changed = state.get('stage') != 'confirm' or not state.get('request_id')
        if changed:
            state['request_id'] = uuid.uuid4().hex
        state['stage'] = 'confirm'
        state['awaiting_correction'] = False
        return finish(self._result(state, lang, msg(lang, 'confirm_summary', **fields), 'confirm'))

    # ---------------- helpers ----------------
    def _same_name(self, a, b):
        na, nb = _norm(a), _norm(b)
        if not na or not nb:
            return False
        if na == nb or na in nb or nb in na:
            return True
        ta = set(w for w in na.split() if len(w) > 2)
        tb = set(w for w in nb.split() if len(w) > 2)
        return bool(ta & tb)

    def _row_matches_phone(self, row, ext):
        stored = re.sub(r'\D', '', str(row.get('phone') or row.get('phone_last4') or ''))
        if not stored:
            return True
        if ext.get('phone'):
            given = re.sub(r'\D', '', str(ext['phone']))
            return stored.endswith(given[-10:]) or given.endswith(stored[-10:])
        if ext.get('phone_last4'):
            return stored.endswith(str(ext['phone_last4'])[-4:])
        return True

    def _field_snapshot(self, state):
        p = state.get('patient') or {}
        return (state.get('verified'), p.get('patient_id'), state.get('department_id'),
                state.get('doctor_id'), state.get('date'), state.get('time'))

    def _minimal_patient(self, row):
        p4 = re.sub(r'\D', '', str(row.get('phone_last4') or ''))
        if len(p4) < 4:
            phone = re.sub(r'\D', '', str(row.get('phone') or ''))
            p4 = phone[-4:] if len(phone) >= 4 else ''
        return {
            'patient_id': row.get('patient_id'),
            'name': row.get('name'),
            'phone_last4': p4[-4:] if len(p4) >= 4 else p4,
        }

    def _set_department(self, state, dep, departments, doctors):
        if state.get('department_id') == dep.get('department_id'):
            return
        state['department_id'] = dep.get('department_id')
        state['department_name'] = dep.get('name')
        state['doctor_id'] = None
        state['doctor_name'] = None
        state['time'] = None
        state['offered_slots'] = []
        state['request_id'] = None
        dept_docs = self._doctors_for_department(dep, doctors)
        if len(dept_docs) == 1:
            state['doctor_id'] = dept_docs[0].get('doctor_id')
            state['doctor_name'] = dept_docs[0].get('name')

    def _doctors_for_department(self, dep, doctors):
        if not dep:
            return []
        did = dep.get('doctor_id')
        if did:
            active = dep.get('doctor_active')
            if active is not None and int(active or 0) == 0:
                return []
            match = [d for d in doctors if d.get('doctor_id') == did]
            if match:
                return match
        return [d for d in doctors if d.get('department_id') == dep.get('department_id')]

    def _department_for_doctor(self, doctor, departments):
        for dep in departments:
            if dep.get('doctor_id') == doctor.get('doctor_id'):
                return dep
        for dep in departments:
            if dep.get('department_id') == doctor.get('department_id'):
                return dep
        return None

    def _date_from_ext(self, ext, today):
        if ext.get('date'):
            d = parse_iso_date(ext['date'])
            if d:
                return d, bool(ext.get('date_is_ambiguous'))
        if ext.get('date_text'):
            d, ambiguous = resolve_date_text(ext['date_text'], today)
            if d:
                return d, bool(ambiguous or ext.get('date_is_ambiguous'))
        return None

    def _example_date(self, lang, today):
        return format_date(lang, today + timedelta(days=2))

    def _format_dates(self, lang, dates):
        return '; '.join(format_date(lang, d) for d in dates)

    def _format_slots(self, lang, slots):
        return ', '.join(format_time(lang, s) for s in slots)

    def _pick_slots(self, slots, period, limit=4):
        preferred = filter_by_period(slots, period)
        chosen = preferred if preferred else list(slots)
        return list(chosen[:limit])

    def _next_available_dates(self, doctor, schedules, after_date, now, limit=2):
        found = []
        start = max(after_date + timedelta(days=1), now.date())
        for offset in range(0, 15):
            d = start + timedelta(days=offset)
            if not doctor_works_on(doctor, schedules, d):
                continue
            try:
                booked = self.repo.booked_times(doctor['doctor_id'], d.isoformat()) or []
            except RepoError:
                booked = []
            if available_slots(doctor, schedules, d, booked, now):
                found.append(d)
                if len(found) >= limit:
                    break
        return found

    def _summary_fields(self, state, dep, doctor, d_obj, lang):
        p = state.get('patient') or {}
        return {
            'patient': p.get('name') or '',
            'pid': p.get('patient_id'),
            'department': (dep or {}).get('name') or state.get('department_name') or '',
            'doctor': str((doctor or {}).get('name') or state.get('doctor_name') or '').replace('Dr. ', ''),
            'date': format_date(lang, d_obj),
            'time': format_time(lang, state.get('time')),
        }

    # ---------------- booking ----------------
    def _book(self, state, lang, dep, doctor, d_obj):
        patient = state.get('patient') or {}
        if not state.get('verified') or not patient.get('patient_id'):
            state['verified'] = False
            state['patient'] = None
            return self._result(state, lang, msg(lang, 'ask_name'), 'patient')
        try:
            res = self.repo.book(
                patient_id=patient.get('patient_id'),
                doctor_id=doctor.get('doctor_id'),
                appointment_date=d_obj.isoformat(),
                appointment_time=normalize_hhmm(state.get('time')),
                actor_type='patient_voice',
                actor_id=str(patient.get('patient_id')),
                request_id=state.get('request_id'),
            ) or {}
        except RepoError:
            res = {'ok': False, 'error': 'db_error'}

        if not res.get('ok'):
            error = res.get('error') or 'db_error'
            if error == 'slot_taken':
                state['time'] = None
                state['request_id'] = None
                state['stage'] = 'collect'
                schedules = self.repo.schedules(doctor['doctor_id']) or []
                booked = self.repo.booked_times(doctor['doctor_id'], d_obj.isoformat()) or []
                now = hospital_now()
                slots = available_slots(doctor, schedules, d_obj, booked, now)
                offered = self._pick_slots(slots, state.get('time_period'))
                state['offered_slots'] = offered
                if offered:
                    return self._result(state, lang, msg(
                        lang, 'slot_taken', date=format_date(lang, d_obj),
                        time=format_time(lang, res.get('time') or ''),
                        slots=self._format_slots(lang, offered)), 'time', code='slot_taken')
                next_dates = self._next_available_dates(doctor, schedules, d_obj, now, limit=2)
                state['date'] = None
                if next_dates:
                    return self._result(state, lang, msg(
                        lang, 'no_slots_date', date=format_date(lang, d_obj),
                        dates=self._format_dates(lang, next_dates)), 'date', code='slot_taken')
                return self._result(state, lang, msg(lang, 'no_slots_generic'), 'date', code='slot_taken')
            if error == 'doctor_not_found':
                state['doctor_id'] = None
                state['doctor_name'] = None
                state['request_id'] = None
                state['stage'] = 'collect'
                return self._result(state, lang, msg(lang, 'doctor_unavailable'), 'doctor')
            state['stage'] = 'confirm'
            return self._result(state, lang, msg(lang, 'booking_error'), 'error', code='booking_failed')

        appointment_id = res.get('appointment_id')
        record = None
        try:
            record = self.repo.appointment(appointment_id)
        except RepoError:
            record = None
        if not record:
            return self._result(state, lang, msg(lang, 'booking_error'), 'error', code='booking_failed')

        # Confirmation to the patient's registered contact (best effort, after commit).
        confirmation_sent = False
        try:
            confirmation_sent = bool(self.repo.send_confirmation(patient.get('patient_id'), record))
        except Exception:
            confirmation_sent = False

        appt_date = parse_iso_date(record.get('appointment_date')) or d_obj
        appt_time = normalize_hhmm(record.get('appointment_time')) or normalize_hhmm(state.get('time'))
        booking = {
            'appointment_id': record.get('appointment_id') or appointment_id,
            'patient_id': record.get('patient_id') or patient.get('patient_id'),
            'patient_name': record.get('patient_name') or patient.get('name') or '',
            'doctor_name': record.get('doctor_name') or doctor.get('name') or '',
            'department': dep.get('name') if dep else state.get('department_name'),
            'date': appt_date.isoformat(),
            'time': appt_time,
            'status': record.get('status') or 'pending',
        }
        fields = {
            'aid': booking['appointment_id'],
            'patient': booking['patient_name'],
            'pid': booking['patient_id'],
            'department': booking['department'] or '',
            'doctor': str(booking['doctor_name']).replace('Dr. ', ''),
            'date': format_date(lang, appt_date),
            'time': format_time(lang, appt_time),
        }
        reply = msg(lang, 'booking_success', **fields)
        if confirmation_sent:
            reply = reply + ' ' + msg(lang, 'confirmation_sent')
        new_state = self.new_state(lang)
        new_state['stage'] = 'done'
        new_state['verified'] = True
        new_state['patient'] = patient
        new_state['department_id'] = state.get('department_id')
        new_state['department_name'] = state.get('department_name')
        new_state['doctor_id'] = state.get('doctor_id')
        new_state['doctor_name'] = state.get('doctor_name')
        new_state['date'] = appt_date.isoformat()
        new_state['time'] = appt_time
        return self._result(new_state, lang, reply, 'done',
                            code='booked', booking=booking, done=True)
