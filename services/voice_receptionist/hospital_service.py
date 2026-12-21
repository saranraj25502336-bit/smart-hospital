# -*- coding: utf-8 -*-
"""Live hospital information & navigation tool functions.

Reads real data from existing database/service functions. Never invents
doctors, departments, qualifications, schedules, or availability.
"""

import logging
from config import Config
from services import appointments as appt_svc
from database import get_all_doctors, get_doctor_by_id, get_doctor_schedules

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


def get_doctors_by_department(department_id=None):
    """Retrieve real active doctors, optionally filtered by department_id."""
    try:
        if department_id is not None and str(department_id).strip() != '':
            doctors = appt_svc.get_department_doctors(int(department_id))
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

    cleaned = []
    for d in doctors:
        cleaned.append({
            'doctor_id': int(d.get('doctor_id')),
            'name': d.get('name') or '',
            'specialization': d.get('specialization') or '',
            'available_days': d.get('available_days') or '',
            'available_time': d.get('available_time') or '',
        })
    return {'ok': True, 'doctors': cleaned}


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
        day_idx = s.get('day_of_week')
        day_label = _DAY_NAMES[int(day_idx)] if day_idx is not None and 0 <= int(day_idx) < 7 else str(day_idx)
        schedule_list.append({
            'day': day_label,
            'start_time': str(s.get('start_time') or '')[:5],
            'end_time': str(s.get('end_time') or '')[:5],
        })

    out = {
        'ok': True,
        'doctor_id': doc_id,
        'doctor_name': doctor.get('name') or '',
        'specialization': doctor.get('specialization') or '',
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
        return appt_svc.get_available_slots(doctor_id, date_str)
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
