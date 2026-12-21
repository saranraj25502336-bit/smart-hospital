# -*- coding: utf-8 -*-
"""Live hospital information & navigation tool functions.

Reads real data from existing database/service functions. Never invents
doctors, departments, qualifications, schedules, or availability.
"""

import logging
from config import Config
from services import appointments as appt_svc
from database import (
    get_all_doctors,
    get_doctor_by_id,
    get_doctor_schedules,
    get_departments_for_doctor,
)

logger = logging.getLogger(__name__)

# Verified routes/features present in app.py and templates/base.html
DASHBOARD_GUIDANCE = {
    'appointments': {
        'feature': 'Appointments',
        'path': '/appointments',
        'guide_en': (
            'Open Appointments from the top navigation bar (/appointments). '
            'You can book a new visit, view upcoming appointments, reschedule, or cancel. '
            'I can also help you book, check, reschedule, or cancel right here in chat.'
        ),
        'guide_ta': (
            'மேல் மெனுவில் உள்ள Appointments (/appointments) பகுதியைத் திறக்கவும். '
            'புதிய சந்திப்பைப் பதிவு செய்யலாம், மாற்றலாம் அல்லது ரத்து செய்யலாம். '
            'இங்கேயே என்னிடம் பேசியும் பதிவு செய்யலாம்.'
        ),
    },
    'dashboard': {
        'feature': 'Patient Dashboard',
        'path': '/dashboard',
        'guide_en': (
            'Your Patient Dashboard (/dashboard) shows your profile, medical records, '
            'prescriptions, upcoming appointments, and notifications.'
        ),
        'guide_ta': (
            'உங்கள் Patient Dashboard (/dashboard) பகுதியில் உங்கள் சுயவிவரம், '
            'மருத்துவப் பதிவுகள், மருந்துச் சீட்டுகள் மற்றும் சந்திப்புகள் தெரியும்.'
        ),
    },
    'queue': {
        'feature': 'Live Queue',
        'path': '/my-queue',
        'guide_en': (
            'Open Live Queue (/my-queue) to see your active check-in token, '
            'department queue status, and estimated turn.'
        ),
        'guide_ta': (
            'Live Queue (/my-queue) பகுதியில் உங்கள் டோக்கன் எண் மற்றும் '
            'வரிசை நிலையைப் பார்க்கலாம்.'
        ),
    },
    'records': {
        'feature': 'Medical Records & Prescriptions',
        'path': '/dashboard',
        'guide_en': (
            'Your medical records and prescriptions are available inside your '
            'Patient Dashboard (/dashboard) after logging in.'
        ),
        'guide_ta': (
            'உள்நுழைந்த பிறகு Patient Dashboard (/dashboard) பகுதியில் '
            'உங்கள் மருத்துவப் பதிவுகள் மற்றும் மருந்துச் சீட்டுகளைப் பார்க்கலாம்.'
        ),
    },
    'pharmacy': {
        'feature': 'Pharmacy',
        'path': '/pharmacy',
        'guide_en': (
            'Prescriptions sent by your doctor are handled by the hospital pharmacy desk '
            'during working hours. You can view your prescriptions on your dashboard.'
        ),
        'guide_ta': (
            'மருத்துவர் வழங்கிய மருந்துச் சீட்டுகள் மருத்துவமனை மருந்தகத்தில் கிடைக்கும். '
            'உங்கள் மருந்துச் சீட்டுகளை Dashboard-இல் பார்க்கலாம்.'
        ),
    },
    'hospital_map': {
        'feature': '3D Hospital Map',
        'path': '/hospital',
        'guide_en': (
            'Open 3D Hospital (/hospital) from the top menu to explore departments and directions.'
        ),
        'guide_ta': (
            'துறைகளையும் வழிகளையும் பார்க்க மேல் மெனுவில் உள்ள 3D Hospital (/hospital) பகுதியைத் திறக்கவும்.'
        ),
    },
    'profile': {
        'feature': 'Patient Profile',
        'path': '/dashboard',
        'guide_en': (
            'Your profile details and photo upload are on your Patient Dashboard (/dashboard).'
        ),
        'guide_ta': (
            'உங்கள் சுயவிவர விவரங்கள் மற்றும் புகைப்பட பதிவேற்றம் Patient Dashboard (/dashboard) பகுதியில் உள்ளது.'
        ),
    },
}

_DAY_NAMES = ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')


def get_hospital_information():
    """Return verified hospital configuration & live department count."""
    name = getattr(Config, 'SMS_HOSPITAL_NAME', '') or 'MediCare AI Hospital'
    departments = []
    try:
        departments = get_available_departments()
    except Exception:
        departments = []
    return {
        'ok': True,
        'hospital_name': name,
        'hours': {
            'mon_fri': '8:00 AM - 8:00 PM',
            'saturday': '9:00 AM - 6:00 PM',
            'sunday': 'Emergency services only',
            'emergency': '24/7',
        },
        'emergency_number': '108',
        'phone': '+91-1800-123-4567',
        'address': '123 Healthcare Avenue, Medical District, New Delhi',
        'timezone': getattr(Config, 'HOSPITAL_TIMEZONE', 'Asia/Kolkata'),
        'department_count': len(departments),
        'facilities': [
            'Outpatient consultation in all active departments',
            'Appointment booking, reschedule and cancellation (chat, voice, or /appointments)',
            'Live token queue (/my-queue)',
            'Patient dashboard with medical records and prescriptions (/dashboard)',
            'Hospital pharmacy desk for doctor prescriptions',
            '3D Hospital map for directions (/hospital)',
            '24/7 emergency services (call 108)',
        ],
        'booking_max_days_ahead': int(getattr(Config, 'VOICE_BOOKING_MAX_DAYS_AHEAD', 30) or 30),
        'slot_minutes': int(getattr(Config, 'VOICE_SLOT_MINUTES', 30) or 30),
        'booking_note': (
            'Registered logged-in patients can book, view, reschedule, or cancel '
            'appointments directly through this chat or at /appointments.'
        ),
    }


def get_available_departments():
    """Retrieve real active departments from the hospital database."""
    try:
        rows = appt_svc.get_departments() or []
    except Exception as exc:
        logger.warning('get_available_departments failed: %s', type(exc).__name__)
        return []
    result = []
    seen = set()
    for row in rows:
        dept_id = row.get('department_id')
        if dept_id is None or dept_id in seen:
            continue
        seen.add(dept_id)
        result.append({
            'department_id': int(dept_id),
            'name': row.get('name') or '',
            'description': row.get('description') or '',
            'operating_hours': row.get('operating_hours') or '',
            'assigned_doctor_id': row.get('doctor_id'),
            'assigned_doctor_name': row.get('doctor_name') or '',
        })
    return result


def _doctor_departments(doctor_id):
    """Verified active departments linked to a doctor (both link sources)."""
    try:
        rows = get_departments_for_doctor(int(doctor_id)) or []
    except Exception as exc:
        logger.warning('_doctor_departments failed: %s', type(exc).__name__)
        return []
    out = []
    seen = set()
    for row in rows:
        dept_id = row.get('department_id')
        if dept_id is None or int(dept_id) in seen:
            continue
        if int(row.get('is_active', 1) or 0) != 1:
            continue
        seen.add(int(dept_id))
        out.append({'department_id': int(dept_id), 'name': row.get('name') or ''})
    out.sort(key=lambda d: d['department_id'])
    return out


def resolve_doctor_department(doctor_id, preferred_department_id=None):
    """Single source of truth for which department a doctor belongs to.

    Uses departments.doctor_id first, then the doctor_departments link.
    - One linked department -> that department.
    - Preferred department given and linked to the doctor -> that one.
    - Several linked departments and no usable preference -> ambiguous,
      the caller must ask the patient which department is meant.
    - No linked department -> missing, never invented.
    """
    try:
        doc_id = int(doctor_id)
    except (TypeError, ValueError):
        return {'ok': False, 'error': 'invalid_doctor_id', 'missing': True, 'ambiguous': False,
                'department': None, 'department_id': None, 'department_name': '', 'departments': []}
    departments = _doctor_departments(doc_id)
    base = {
        'ok': True,
        'doctor_id': doc_id,
        'departments': departments,
        'department': None,
        'department_id': None,
        'department_name': '',
        'missing': False,
        'ambiguous': False,
        'source': None,
    }
    if not departments:
        base['missing'] = True
        return base
    preferred = None
    if preferred_department_id is not None and str(preferred_department_id).strip() != '':
        try:
            preferred = int(preferred_department_id)
        except (TypeError, ValueError):
            preferred = None
    if preferred is not None:
        for dept in departments:
            if dept['department_id'] == preferred:
                base.update({
                    'department': dept,
                    'department_id': dept['department_id'],
                    'department_name': dept['name'],
                    'source': 'context',
                })
                return base
    if len(departments) == 1:
        dept = departments[0]
        base.update({
            'department': dept,
            'department_id': dept['department_id'],
            'department_name': dept['name'],
            'source': 'doctor',
        })
        return base
    base['ambiguous'] = True
    return base


def format_doctor_label(doctor_name, department_name=None):
    """Mandatory display format: Dr. [Name] — [Verified Department]."""
    name = str(doctor_name or '').strip()
    if name and not name.lower().startswith(('dr.', 'dr ')):
        name = 'Dr. ' + name
    dept = str(department_name or '').strip()
    if dept:
        return f'{name} — {dept}'
    return name


def doctor_view(row, preferred_department_id=None):
    """Public doctor record with verified department and display label."""
    doc_id = int(row.get('doctor_id'))
    res = resolve_doctor_department(doc_id, preferred_department_id=preferred_department_id)
    dept_name = res.get('department_name') or ''
    data_issue = None
    if res.get('missing'):
        data_issue = 'doctor_department_missing'
    elif res.get('ambiguous'):
        data_issue = 'doctor_multiple_departments'
    return {
        'doctor_id': doc_id,
        'name': row.get('name') or '',
        'specialization': row.get('specialization') or '',
        'available_days': row.get('available_days') or '',
        'available_time': row.get('available_time') or '',
        'department_id': res.get('department_id'),
        'department_name': dept_name,
        'departments': res.get('departments') or [],
        'department_missing': bool(res.get('missing')),
        'department_ambiguous': bool(res.get('ambiguous')),
        'display_name': format_doctor_label(row.get('name'), dept_name),
        'data_issue': data_issue,
    }


def get_doctors_by_department(department_id=None):
    """Retrieve real active doctors, optionally filtered by department_id."""
    preferred = None
    try:
        if department_id is not None and str(department_id).strip() != '':
            preferred = int(department_id)
            doctors = appt_svc.get_department_doctors(preferred)
            if doctors is None:
                return {'ok': False, 'error': 'department_not_found', 'doctors': []}
        else:
            doctors = [
                d for d in (get_all_doctors() or [])
                if int(d.get('is_active', 1) or 0) == 1
            ]
    except Exception as exc:
        logger.warning('get_doctors_by_department failed: %s', type(exc).__name__)
        return {'ok': False, 'error': 'db_error', 'doctors': []}

    cleaned = [doctor_view(d, preferred_department_id=preferred) for d in doctors]
    return {'ok': True, 'doctors': cleaned}


def find_doctor(query):
    """Find active doctors by name and return verified department labels."""
    text = str(query or '').strip().lower()
    if not text:
        return {'ok': True, 'doctors': [], 'message': 'No doctor name given.'}
    try:
        doctors = [
            d for d in (get_all_doctors() or [])
            if int(d.get('is_active', 1) or 0) == 1
        ]
    except Exception as exc:
        logger.warning('find_doctor failed: %s', type(exc).__name__)
        return {'ok': False, 'error': 'db_error', 'doctors': []}
    tokens = [t for t in text.replace('.', ' ').replace(',', ' ').split()
              if len(t) >= 3 and t not in ('dr', 'doctor', 'who', 'is', 'the', 'about', 'details')]
    matches = []
    for d in doctors:
        name = str(d.get('name') or '').lower()
        name_no_title = name[3:].strip() if name.startswith('dr.') else name
        if name_no_title and (name_no_title in text or (tokens and all(t in name_no_title for t in tokens))):
            matches.append(doctor_view(d))
    if not matches and tokens:
        for d in doctors:
            name = str(d.get('name') or '').lower()
            name_no_title = name[3:].strip() if name.startswith('dr.') else name
            if any(t in name_no_title.split() for t in tokens):
                matches.append(doctor_view(d))
    return {'ok': True, 'doctors': matches, 'count': len(matches)}


def get_doctor_schedule(doctor_id, date_str=None):
    """Return real schedule rows and optional available slots for one date."""
    try:
        doc_id = int(doctor_id)
    except (TypeError, ValueError):
        return {'ok': False, 'error': 'invalid_doctor_id', 'message': 'Invalid doctor ID.'}

    doctor = get_doctor_by_id(doc_id)
    if not doctor or int(doctor.get('is_active', 1) or 0) != 1:
        return {'ok': False, 'error': 'doctor_not_found', 'message': 'Doctor not found.'}

    try:
        raw_schedules = get_doctor_schedules(doc_id) or []
    except Exception as exc:
        logger.warning('get_doctor_schedule failed: %s', type(exc).__name__)
        raw_schedules = []

    schedule_list = []
    for s in raw_schedules:
        day_idx = s.get('week_day') if s.get('week_day') is not None else s.get('day_of_week')
        day_label = _DAY_NAMES[int(day_idx)] if isinstance(day_idx, int) and 0 <= day_idx < 7 else str(day_idx or '')
        if day_label == '' or (isinstance(day_idx, int) and not (0 <= day_idx < 7)):
            day_label = str(day_idx or '')
        schedule_list.append({
            'day': day_label,
            'start_time': str(s.get('start_time') or '')[:5],
            'end_time': str(s.get('end_time') or '')[:5],
            'source': 'doctor_schedules',
        })
    if not schedule_list and (doctor.get('available_days') or doctor.get('available_time')):
        window = str(doctor.get('available_time') or '')
        parts = window.split('-', 1) if '-' in window else []
        start_time = parts[0].strip() if parts else ''
        end_time = parts[1].strip() if len(parts) > 1 else ''
        for day in str(doctor.get('available_days') or '').split(','):
            day = day.strip()
            if day:
                schedule_list.append({
                    'day': day,
                    'start_time': start_time,
                    'end_time': end_time,
                    'source': 'doctors.available_days',
                })

    view = doctor_view(doctor)
    out = {
        'ok': True,
        'doctor_id': doc_id,
        'doctor_name': doctor.get('name') or '',
        'display_name': view['display_name'],
        'specialization': doctor.get('specialization') or '',
        'department_id': view['department_id'],
        'department_name': view['department_name'],
        'departments': view['departments'],
        'department_missing': view['department_missing'],
        'department_ambiguous': view['department_ambiguous'],
        'data_issue': view['data_issue'],
        'available_days': doctor.get('available_days') or '',
        'available_time': doctor.get('available_time') or '',
        'schedules': schedule_list,
    }
    if date_str:
        slots_resp, _ = get_available_slots(doc_id, date_str)
        out['date'] = slots_resp.get('date') or date_str
        out['slots'] = slots_resp.get('slots') or []
        if slots_resp.get('message'):
            out['slot_note'] = slots_resp.get('message')
    return out


def get_available_slots(doctor_id, date_str, department_id=None):
    """Retrieve real open appointment slots using the shared appointment service."""
    try:
        if (doctor_id is None or str(doctor_id).strip() == '') and department_id is not None:
            docs_resp = get_doctors_by_department(department_id)
            docs = docs_resp.get('doctors') or []
            if not docs:
                return {'success': False, 'message': 'No active doctor found for that department.', 'slots': []}, 404
            doctor_id = docs[0]['doctor_id']
        payload, status = appt_svc.get_available_slots(doctor_id, date_str)
        resolved_doc_id = (payload or {}).get('doctor_id') or doctor_id
        if isinstance(payload, dict) and resolved_doc_id:
            view = doctor_view({'doctor_id': resolved_doc_id, 'name': payload.get('doctor_name') or ''},
                               preferred_department_id=department_id)
            payload.update({
                'doctor_id': view['doctor_id'],
                'doctor_name': view['name'],
                'display_name': view['display_name'],
                'department_id': view['department_id'],
                'department_name': view['department_name'],
                'departments': view['departments'],
                'department_missing': view['department_missing'],
                'department_ambiguous': view['department_ambiguous'],
                'data_issue': view['data_issue'],
            })
        return payload, status
    except Exception as exc:
        logger.warning('get_available_slots failed: %s', type(exc).__name__)
        return {'success': False, 'message': 'Unable to check availability right now.', 'slots': []}, 500


def get_patient_dashboard_guidance(feature_name='', lang='en'):
    """Return verified navigation instructions for an existing portal feature."""
    low = str(feature_name or '').strip().lower()
    for key, info in DASHBOARD_GUIDANCE.items():
        if key in low or info['feature'].lower() in low:
            return {
                'ok': True,
                'feature': info['feature'],
                'path': info['path'],
                'guidance': info['guide_ta'] if lang == 'ta' else info['guide_en'],
            }
    return {
        'ok': True,
        'features': [
            {'feature': v['feature'], 'path': v['path']}
            for v in DASHBOARD_GUIDANCE.values()
        ],
        'guidance': (
            'நீங்கள் Appointments (/appointments), Dashboard (/dashboard), Live Queue (/my-queue), '
            'மற்றும் 3D Hospital (/hospital) ஆகியவற்றைப் பயன்படுத்தலாம்.'
            if lang == 'ta' else
            'You can use Appointments (/appointments), Patient Dashboard (/dashboard), '
            'Live Queue (/my-queue), and 3D Hospital (/hospital).'
        ),
    }
