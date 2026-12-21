# -*- coding: utf-8 -*-
"""Safe appointment wrappers for the AI receptionist.

Reuses ``services.appointments`` and ``database.py`` directly — never
duplicates booking, locking, or validation logic.

Every appointment returned here carries its verified doctor department
(``Dr. Name — Department``) and its real active/past state from the database.
"""

import logging
import uuid
from datetime import datetime
from database import get_appointment_by_id, get_patient_appointments as db_get_patient_appointments
from modules.voice_booking_core import hospital_now, time_to_minutes
from services import appointments as appt_svc
from .hospital_service import format_doctor_label, resolve_doctor_department

logger = logging.getLogger(__name__)

ACTIVE_STATUSES = ('pending', 'approved')


def _is_past(row):
    """True when the appointment date/time is already before hospital now (IST)."""
    date_text = str(row.get('appointment_date') or '')[:10]
    try:
        date_obj = datetime.strptime(date_text, '%Y-%m-%d').date()
    except ValueError:
        return False
    now = hospital_now()
    if date_obj != now.date():
        return date_obj < now.date()
    appt_min = time_to_minutes(row.get('appointment_time'))
    if appt_min is None:
        return False
    return appt_min < (now.hour * 60 + now.minute)


def _serialize_appointment(row):
    if not row:
        return None
    status = str(row.get('status') or '').lower()
    past = _is_past(row)
    doctor_id = int(row['doctor_id']) if row.get('doctor_id') is not None else None
    dept_res = resolve_doctor_department(doctor_id) if doctor_id else {}
    dept_name = dept_res.get('department_name') or ''
    doctor_name = row.get('doctor_name') or ''
    return {
        'appointment_id': int(row.get('appointment_id')),
        'doctor_id': doctor_id,
        'doctor_name': doctor_name,
        'doctor_display_name': format_doctor_label(doctor_name, dept_name),
        'department_id': dept_res.get('department_id'),
        'department_name': dept_name,
        'department_missing': bool(dept_res.get('missing')),
        'department_ambiguous': bool(dept_res.get('ambiguous')),
        'specialization': row.get('specialization') or '',
        'appointment_date': str(row.get('appointment_date') or '')[:10],
        'appointment_time': str(row.get('appointment_time') or '')[:5],
        'status': status,
        'is_past': past,
        'is_active': status in ACTIVE_STATUSES and not past,
        'symptoms': row.get('symptoms') or '',
    }


def get_patient_appointments(authenticated_patient_id, include_past=False):
    """Return ONLY the authenticated patient's appointments.

    Without ``include_past`` only real upcoming pending/approved appointments
    are returned. Past appointments and cancelled/rejected/completed ones are
    returned only when ``include_past`` is True, each with its real status.
    """
    if not authenticated_patient_id:
        return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.', 'appointments': []}
    try:
        rows = db_get_patient_appointments(int(authenticated_patient_id)) or []
    except Exception as exc:
        logger.warning('get_patient_appointments failed: %s', type(exc).__name__)
        return {'ok': False, 'error': 'db_error', 'message': 'Unable to retrieve appointments right now.', 'appointments': []}
    items = [_serialize_appointment(r) for r in rows if r]
    upcoming = [a for a in items if a['is_active']]
    if not include_past:
        return {
            'ok': True,
            'appointments': upcoming,
            'all_count': len(items),
            'past_count': len(items) - len(upcoming),
        }
    return {'ok': True, 'appointments': items, 'all_count': len(items), 'past_count': len(items) - len(upcoming)}


def get_appointment_details(appointment_id, authenticated_patient_id):
    """Fetch one appointment only if owned by the authenticated patient."""
    if not authenticated_patient_id:
        return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.'}
    try:
        aid = int(appointment_id)
    except (TypeError, ValueError):
        return {'ok': False, 'error': 'invalid_id', 'message': 'Invalid appointment ID.'}
    try:
        row = get_appointment_by_id(aid)
    except Exception as exc:
        logger.warning('get_appointment_details failed: %s', type(exc).__name__)
        return {'ok': False, 'error': 'db_error', 'message': 'Unable to retrieve appointment details.'}
    if not row:
        return {'ok': False, 'error': 'not_found', 'message': 'Appointment not found.'}
    if int(row.get('patient_id')) != int(authenticated_patient_id):
        return {'ok': False, 'error': 'forbidden', 'message': 'You do not have access to this appointment.'}
    return {'ok': True, 'appointment': _serialize_appointment(row)}


def verify_saved_appointment(appointment_id, authenticated_patient_id, expected_doctor_id=None):
    """Read the appointment back from the database and verify it.

    Used after a write to confirm the committed state before the receptionist
    tells the patient anything.
    """
    if not authenticated_patient_id:
        return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.'}
    try:
        aid = int(appointment_id)
    except (TypeError, ValueError):
        return {'ok': False, 'error': 'invalid_id', 'message': 'Invalid appointment ID.'}
    try:
        row = get_appointment_by_id(aid)
    except Exception as exc:
        logger.warning('verify_saved_appointment failed: %s', type(exc).__name__)
        return {'ok': False, 'error': 'verification_failed',
                'message': 'The appointment could not be verified in the database right now.'}
    if not row:
        return {'ok': False, 'error': 'verification_failed',
                'message': 'The saved appointment was not found in the database.'}
    if int(row.get('patient_id')) != int(authenticated_patient_id):
        return {'ok': False, 'error': 'forbidden', 'message': 'You do not have access to this appointment.'}
    if expected_doctor_id is not None:
        try:
            if int(row.get('doctor_id')) != int(expected_doctor_id):
                return {'ok': False, 'error': 'verification_failed',
                        'message': 'The saved appointment does not match the requested doctor.'}
        except (TypeError, ValueError):
            return {'ok': False, 'error': 'verification_failed',
                    'message': 'The saved appointment has no valid doctor record.'}
    return {'ok': True, 'verified': True, 'appointment': _serialize_appointment(row)}


def validate_booking_candidate(doctor_id, date_str, time_str):
    """Validate a candidate slot before asking the patient to confirm."""
    return appt_svc.validate_slot(doctor_id, date_str, time_str)


def create_appointment(authenticated_patient_id, booking_details, confirmed=False, request_id=None):
    """Create a real appointment inside the shared transactional service.

    Refuses unless ``authenticated_patient_id`` is present AND ``confirmed=True``.
    Only a committed row that reads back from the database is reported as booked.
    """
    if not authenticated_patient_id:
        return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.', 'status': 401}
    if not confirmed:
        return {
            'ok': False,
            'error': 'confirmation_required',
            'message': 'Please explicitly confirm the appointment details before booking.',
            'status': 400,
        }
    details = booking_details or {}
    doctor_id = details.get('doctor_id')
    date_str = details.get('date') or details.get('appointment_date')
    time_str = details.get('time') or details.get('appointment_time')
    symptoms = str(details.get('symptoms') or '').strip()[:400]

    result = appt_svc.book_for_patient(
        patient_id=int(authenticated_patient_id),
        doctor_id=doctor_id,
        date_str=date_str,
        time_str=time_str,
        symptoms=symptoms,
        request_id=request_id or uuid.uuid4().hex,
        actor_type='patient',
        channel='ai_receptionist',
    )
    if not result.get('ok'):
        return result
    appointment_id = result.get('appointment_id')
    verified = verify_saved_appointment(appointment_id, authenticated_patient_id, expected_doctor_id=doctor_id)
    if not verified.get('ok') or verified['appointment']['status'] not in ACTIVE_STATUSES:
        return {
            'ok': False,
            'error': 'verification_failed',
            'message': 'The booking could not be verified in the database. Please check your appointments list before trying again.',
            'status': 500,
            'appointment_id': appointment_id,
        }
    return {
        'ok': True,
        'appointment_id': appointment_id,
        'duplicate': bool(result.get('duplicate')),
        'verified': True,
        'appointment': verified['appointment'],
    }


def cancel_appointment(appointment_id, authenticated_patient_id, confirmed=False):
    """Cancel an owned appointment after explicit confirmation."""
    if not authenticated_patient_id:
        return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.', 'status': 401}
    if not confirmed:
        return {
            'ok': False,
            'error': 'confirmation_required',
            'message': 'Please confirm before cancelling your appointment.',
            'status': 400,
        }
    try:
        aid = int(appointment_id)
    except (TypeError, ValueError):
        return {'ok': False, 'error': 'invalid_id', 'message': 'Invalid appointment ID.', 'status': 400}
    result = appt_svc.cancel_for_patient(int(authenticated_patient_id), aid)
    if not result.get('ok'):
        return result
    verified = verify_saved_appointment(aid, authenticated_patient_id)
    if not verified.get('ok') or verified['appointment']['status'] != 'cancelled':
        return {
            'ok': False,
            'error': 'verification_failed',
            'message': 'The cancellation could not be verified in the database right now.',
            'status': 500,
            'appointment_id': aid,
        }
    return {
        'ok': True,
        'appointment_id': aid,
        'verified': True,
        'appointment': verified['appointment'],
    }


def reschedule_appointment(appointment_id, authenticated_patient_id, new_date, new_time, confirmed=False):
    """Reschedule an owned appointment after explicit confirmation."""
    if not authenticated_patient_id:
        return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.', 'status': 401}
    if not confirmed:
        return {
            'ok': False,
            'error': 'confirmation_required',
            'message': 'Please confirm before rescheduling your appointment.',
            'status': 400,
        }
    try:
        aid = int(appointment_id)
    except (TypeError, ValueError):
        return {'ok': False, 'error': 'invalid_id', 'message': 'Invalid appointment ID.', 'status': 400}
    result = appt_svc.reschedule_for_patient(int(authenticated_patient_id), aid, new_date, new_time)
    if not result.get('ok'):
        return result
    verified = verify_saved_appointment(aid, authenticated_patient_id)
    new_date_text = str(new_date or '')[:10]
    new_time_text = str(new_time or '')[:5]
    if (not verified.get('ok')
            or verified['appointment']['status'] not in ACTIVE_STATUSES
            or (new_date_text and verified['appointment']['appointment_date'] != new_date_text)
            or (new_time_text and verified['appointment']['appointment_time'] != new_time_text)):
        return {
            'ok': False,
            'error': 'verification_failed',
            'message': 'The new appointment time could not be verified in the database right now.',
            'status': 500,
            'appointment_id': aid,
        }
    appt = verified['appointment']
    return {
        'ok': True,
        'appointment_id': aid,
        'date': appt['appointment_date'],
        'time': appt['appointment_time'],
        'verified': True,
        'appointment': appt,
    }
