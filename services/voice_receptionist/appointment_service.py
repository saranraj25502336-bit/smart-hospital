# -*- coding: utf-8 -*-
"""Safe appointment wrappers for the AI receptionist.

Reuses ``services.appointments`` and ``database.py`` directly — never
duplicates booking, locking, or validation logic.
"""

import logging
import uuid
from database import get_appointment_by_id, get_patient_appointments as db_get_patient_appointments
from services import appointments as appt_svc

logger = logging.getLogger(__name__)


def _serialize_appointment(row):
    if not row:
        return None
    return {
        'appointment_id': int(row.get('appointment_id')),
        'doctor_id': int(row.get('doctor_id')) if row.get('doctor_id') is not None else None,
        'doctor_name': row.get('doctor_name') or '',
        'specialization': row.get('specialization') or '',
        'appointment_date': str(row.get('appointment_date') or '')[:10],
        'appointment_time': str(row.get('appointment_time') or '')[:5],
        'status': str(row.get('status') or '').lower(),
        'symptoms': row.get('symptoms') or '',
    }


def get_patient_appointments(authenticated_patient_id, include_past=False):
    """Return ONLY the authenticated patient's appointments."""
    if not authenticated_patient_id:
        return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.', 'appointments': []}
    try:
        rows = db_get_patient_appointments(int(authenticated_patient_id)) or []
    except Exception as exc:
        logger.warning('get_patient_appointments failed: %s', type(exc).__name__)
        return {'ok': False, 'error': 'db_error', 'message': 'Unable to retrieve appointments right now.', 'appointments': []}
    items = [_serialize_appointment(r) for r in rows if r]
    if not include_past:
        active = [a for a in items if a['status'] in ('pending', 'approved')]
        return {'ok': True, 'appointments': active, 'all_count': len(items)}
    return {'ok': True, 'appointments': items, 'all_count': len(items)}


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


def validate_booking_candidate(doctor_id, date_str, time_str):
    """Validate a candidate slot before asking the patient to confirm."""
    return appt_svc.validate_slot(doctor_id, date_str, time_str)


def create_appointment(authenticated_patient_id, booking_details, confirmed=False, request_id=None):
    """Create a real appointment inside the shared transactional service.

    Refuses unless ``authenticated_patient_id`` is present AND ``confirmed=True``.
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
    if result.get('ok'):
        return {
            'ok': True,
            'appointment_id': result.get('appointment_id'),
            'duplicate': bool(result.get('duplicate')),
            'appointment': _serialize_appointment(result.get('appointment')),
        }
    return result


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
    if result.get('ok'):
        return {
            'ok': True,
            'appointment_id': result.get('appointment_id'),
            'appointment': _serialize_appointment(result.get('appointment')),
        }
    return result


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
    if result.get('ok'):
        return {
            'ok': True,
            'appointment_id': result.get('appointment_id'),
            'date': result.get('date'),
            'time': result.get('time'),
            'appointment': _serialize_appointment(result.get('appointment')),
        }
    return result
