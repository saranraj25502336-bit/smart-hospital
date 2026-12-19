# -*- coding: utf-8 -*-
"""Shared appointment service.

Both the normal booking form and the voice receptionist call this module.
It is the single place that validates a slot and writes an appointment, so
the two channels can never behave differently or skip validation.

All checks (doctor, schedule, slot alignment, past slots, conflicts) run on
the server and the insert runs inside one transaction in
``database.book_appointment_atomic``.
"""

import logging
import re
import uuid
from datetime import datetime, timedelta

from config import Config
from database import (
    book_appointment_atomic,
    get_all_departments,
    get_appointment_by_id,
    get_booked_times,
    get_booking_departments,
    get_doctor_by_id,
    get_doctor_schedules,
    get_doctors_for_department,
    get_doctor_leave_dates,
    _get_live_connection,
)
from modules.voice_booking_core import (
    available_slots,
    hospital_now,
    normalize_hhmm,
    parse_iso_date,
    schedule_windows,
    doctor_works_on,
)

logger = logging.getLogger(__name__)

ACTIVE_STATUSES = ('pending', 'approved')
CANCELLABLE_STATUSES = ('pending', 'approved')
RESCHEDULABLE_STATUSES = ('pending', 'approved')

MESSAGES = {
    'bad_date': 'Choose a valid appointment date.',
    'date_past': 'That date is in the past. Choose today or a later date.',
    'date_far': 'Appointments can be booked at most {days} days ahead.',
    'bad_time': 'Choose a valid appointment time.',
    'doctor_not_found': 'That doctor is not available.',
    'doctor_leave': 'That doctor is on leave on the selected date.',
    'date_not_working': 'The doctor does not work on the selected date.',
    'slot_not_available': 'That time slot is not available for the selected doctor.',
    'slot_taken': 'That time slot was just taken. Please choose another slot.',
    'slot_today_passed': 'That time has already passed today. Choose a later slot.',
    'duplicate': 'You already have an active appointment with this doctor at that time.',
    'db_error': 'Could not save the appointment. Please try again.',
    'not_found': 'Appointment not found.',
    'forbidden': 'You do not have access to this appointment.',
    'not_cancellable': 'This appointment cannot be cancelled.',
    'not_reschedulable': 'This appointment cannot be rescheduled.',
}


def _err(code, key=None, status=400, **kw):
    text = MESSAGES.get(key or code, code)
    try:
        text = text.format(**kw)
    except Exception:
        pass
    return {'ok': False, 'error': code, 'code': code, 'message': text, 'status': status}


def _now():
    return hospital_now()


def get_departments():
    """Active departments with their assigned doctor."""
    try:
        rows = get_booking_departments() or []
    except Exception as exc:
        logger.warning('Department list failed: %s', type(exc).__name__)
        rows = get_all_departments(active_only=True) or []
    return rows


def get_department_doctors(department_id):
    """Active doctors for a department, using the department->doctor link first."""
    try:
        dept = next((d for d in get_departments()
                     if int(d.get('department_id')) == int(department_id)), None)
    except Exception:
        dept = None
    if not dept:
        return None
    doctors = []
    assigned_id = dept.get('doctor_id')
    if assigned_id:
        doc = get_doctor_by_id(assigned_id)
        if doc and int(doc.get('is_active', 1) or 0) == 1:
            doctors.append(doc)
    if not doctors:
        for doc in get_doctors_for_department(department_id) or []:
            if int(doc.get('is_active', 1) or 0) == 1:
                doctors.append(doc)
    return doctors


def validate_slot(doctor_id, date_str, time_str, now=None, exclude_appointment_id=None):
    """Validate that a doctor can take a slot.

    Returns {'ok': True, 'doctor': row, 'date': date, 'time': 'HH:MM'}
    or an error dict from ``_err``.
    """
    now = now or _now()
    try:
        doctor_id = int(doctor_id)
    except (TypeError, ValueError):
        return _err('doctor_not_found')
    doctor = get_doctor_by_id(doctor_id)
    if not doctor or int(doctor.get('is_active', 1) or 0) != 1:
        return _err('doctor_not_found')

    d_obj = parse_iso_date(date_str)
    if not d_obj:
        return _err('bad_date')
    if d_obj < now.date():
        return _err('date_past')
    max_days = int(Config.VOICE_BOOKING_MAX_DAYS_AHEAD or 30)
    if d_obj > now.date() + timedelta(days=max_days):
        return _err('date_far', days=max_days)

    time_norm = normalize_hhmm(time_str)
    if not time_norm:
        return _err('bad_time')

    try:
        leave_dates = get_doctor_leave_dates(doctor_id) or []
    except Exception:
        leave_dates = []
    if d_obj.isoformat() in {str(x)[:10] for x in leave_dates}:
        return _err('doctor_leave')

    schedules = get_doctor_schedules(doctor_id) or []
    if not doctor_works_on(doctor, schedules, d_obj):
        return _err('date_not_working')

    # Slot alignment: the time must be one the schedule generates.
    step = int(Config.VOICE_SLOT_MINUTES or 30)
    step = max(10, min(step, 120))
    windows = schedule_windows(doctor, schedules, d_obj.weekday())
    target_min = int(time_norm[:2]) * 60 + int(time_norm[3:5])
    aligned = False
    for start, end in windows:
        cur = start
        while cur + step <= end:
            if cur == target_min:
                aligned = True
                break
            cur += step
        if aligned:
            break
    if not aligned:
        return _err('slot_not_available')

    if d_obj == now.date():
        cutoff = now.hour * 60 + now.minute + 15
        if target_min < cutoff:
            return _err('slot_today_passed')

    booked = get_booked_times(doctor_id, d_obj.isoformat()) or []
    booked_norm = set()
    for value in booked:
        norm = normalize_hhmm(value)
        if norm:
            booked_norm.add(norm)
    if exclude_appointment_id is not None:
        excluded = get_appointment_by_id(exclude_appointment_id)
        if (excluded and int(excluded.get('doctor_id')) == doctor_id
                and str(excluded.get('appointment_date')) == d_obj.isoformat()):
            current = normalize_hhmm(excluded.get('appointment_time'))
            if current:
                booked_norm.discard(current)
            elif target_min not in (None,):
                # The excluded appointment is the one being rescheduled.
                pass
    if time_norm in booked_norm:
        if exclude_appointment_id is None:
            return _err('slot_taken', status=409)
        # When rescheduling, only block if another appointment holds the slot.
        others = _booked_for_other(doctor_id, d_obj.isoformat(), exclude_appointment_id)
        if time_norm in others:
            return _err('slot_taken', status=409)

    return {'ok': True, 'doctor': doctor, 'date': d_obj, 'time': time_norm,
            'schedules': schedules}


def _booked_for_other(doctor_id, date_str, exclude_appointment_id):
    from database import Database
    rows = Database().fetch_all(
        "SELECT appointment_time FROM appointments "
        "WHERE doctor_id = %s AND appointment_date = %s "
        "AND status IN ('pending','approved') AND appointment_id <> %s",
        (int(doctor_id), date_str, int(exclude_appointment_id)),
    ) or []
    out = set()
    for row in rows:
        norm = normalize_hhmm(row.get('appointment_time'))
        if norm:
            out.add(norm)
    return out


def get_available_slots(doctor_id, date_str, now=None):
    """Real free slots for one doctor on one date."""
    now = now or _now()
    try:
        doctor_id = int(doctor_id)
    except (TypeError, ValueError):
        return {'success': False, 'message': MESSAGES['doctor_not_found']}, 400
    doctor = get_doctor_by_id(doctor_id)
    if not doctor or int(doctor.get('is_active', 1) or 0) != 1:
        return {'success': False, 'message': MESSAGES['doctor_not_found']}, 404
    d_obj = parse_iso_date(date_str)
    if not d_obj:
        return {'success': False, 'message': MESSAGES['bad_date']}, 400

    schedules = get_doctor_schedules(doctor_id) or []
    max_days = int(Config.VOICE_BOOKING_MAX_DAYS_AHEAD or 30)
    if d_obj < now.date():
        return {'success': True, 'date': d_obj.isoformat(), 'slots': [],
                'message': MESSAGES['date_past']}, 200
    if d_obj > now.date() + timedelta(days=max_days):
        return {'success': True, 'date': d_obj.isoformat(), 'slots': [],
                'message': MESSAGES['date_far'].format(days=max_days)}, 200

    try:
        leaves = {str(x)[:10] for x in (get_doctor_leave_dates(doctor_id) or [])}
    except Exception:
        leaves = set()
    if d_obj.isoformat() in leaves or not doctor_works_on(doctor, schedules, d_obj):
        return {'success': True, 'date': d_obj.isoformat(), 'slots': [],
                'doctor_name': doctor.get('name'),
                'message': MESSAGES['doctor_leave'] if d_obj.isoformat() in leaves
                else MESSAGES['date_not_working']}, 200

    booked = get_booked_times(doctor_id, d_obj.isoformat()) or []
    slots = available_slots(doctor, schedules, d_obj, booked, now)
    return {
        'success': True,
        'doctor_id': doctor_id,
        'doctor_name': doctor.get('name'),
        'date': d_obj.isoformat(),
        'slots': slots,
    }, 200


def book_for_patient(patient_id, doctor_id, date_str, time_str, symptoms='',
                     request_id=None, actor_type='patient', channel='web'):
    """Validate and create one appointment for an authenticated patient.

    Returns {'ok': True, 'appointment_id', 'duplicate', 'appointment'} or
    an error dict. Never trusts the frontend for availability.
    """
    if not patient_id:
        return _err('unauthorized', 'Please login first.', status=401)
    check = validate_slot(doctor_id, date_str, time_str)
    if not check.get('ok'):
        return check

    if not request_id:
        request_id = uuid.uuid4().hex
    request_id = re.sub(r'[^a-zA-Z0-9_-]', '', str(request_id))[:64]
    if not request_id:
        return _err('db_error', status=400)

    result = book_appointment_atomic(
        patient_id=int(patient_id),
        doctor_id=int(doctor_id),
        appointment_date=check['date'].isoformat(),
        appointment_time=check['time'],
        actor_type=actor_type,
        actor_id=str(patient_id),
        request_id=request_id,
        symptoms=symptoms or '',
        channel=channel,
    ) or {}

    if not result.get('ok'):
        error = result.get('error') or 'db_error'
        if error == 'slot_taken':
            return _err('slot_taken', status=409)
        if error == 'doctor_not_found':
            return _err('doctor_not_found', status=404)
        if error == 'duplicate_request':
            # A retry with the same request id: return the stored appointment.
            existing = _appointment_for_request(request_id)
            if existing:
                return {'ok': True, 'appointment_id': existing, 'duplicate': True,
                        'appointment': get_appointment_by_id(existing)}
        if error == 'in_progress':
            return _err('db_error', 'The booking is still being saved. Try again.', status=409)
        return _err('db_error', status=500)

    appointment_id = result.get('appointment_id')
    return {
        'ok': True,
        'appointment_id': appointment_id,
        'duplicate': bool(result.get('duplicate')),
        'appointment': get_appointment_by_id(appointment_id) if appointment_id else None,
    }


def _appointment_for_request(request_id):
    from database import Database
    row = Database().fetch_one(
        "SELECT appointment_id FROM voice_booking_requests WHERE request_id = %s",
        (str(request_id),),
    )
    return (row or {}).get('appointment_id')


def _tx_appointment(patient_id, appointment_id, action):
    """Run an ownership-checked update in one transaction.

    ``action`` is a callable(conn, cursor, row) that performs the SQL and
    returns a result dict (without committing). This function commits on
    ok=True and rolls back otherwise.
    """
    conn = None
    cursor = None
    try:
        conn = _get_live_connection()
        try:
            conn.start_transaction()
        except Exception:
            conn.autocommit = False
        cursor = conn.cursor(dictionary=True, buffered=True)
        cursor.execute(
            "SELECT appointment_id, patient_id, doctor_id, appointment_date, "
            "appointment_time, status FROM appointments "
            "WHERE appointment_id = %s FOR UPDATE",
            (int(appointment_id),),
        )
        row = cursor.fetchone()
        if not row:
            conn.rollback()
            return _err('not_found', status=404)
        if int(row.get('patient_id')) != int(patient_id):
            conn.rollback()
            return _err('forbidden', status=403)
        result = action(conn, cursor, row)
        if result.get('ok'):
            conn.commit()
        else:
            conn.rollback()
        return result
    except Exception as exc:
        if conn is not None:
            try:
                conn.rollback()
            except Exception:
                pass
        logger.error('Appointment %s failed: %s', action, type(exc).__name__)
        return _err('db_error', status=500)
    finally:
        if cursor is not None:
            try:
                cursor.close()
            except Exception:
                pass
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def cancel_for_patient(patient_id, appointment_id):
    """Cancel an owned pending/approved appointment."""
    def action(conn, cursor, row):
        status = str(row.get('status') or '').lower()
        if status not in CANCELLABLE_STATUSES:
            return _err('not_cancellable', status=400)
        cursor.execute(
            "UPDATE appointments SET status = 'cancelled' "
            "WHERE appointment_id = %s AND patient_id = %s",
            (int(appointment_id), int(patient_id)),
        )
        # Close an open QR token so it cannot be used after cancellation.
        try:
            cursor.execute(
                "UPDATE appointment_qr_tokens SET is_revoked = 1 "
                "WHERE appointment_id = %s AND is_revoked = 0",
                (int(appointment_id),),
            )
        except Exception:
            pass
        return {'ok': True, 'appointment_id': int(appointment_id),
                'appointment': get_appointment_by_id(appointment_id)}
    return _tx_appointment(patient_id, appointment_id, action)


def reschedule_for_patient(patient_id, appointment_id, new_date, new_time):
    """Move an owned pending/approved appointment to a new free slot."""
    appt = get_appointment_by_id(appointment_id)
    if not appt:
        return _err('not_found', status=404)
    if int(appt.get('patient_id')) != int(patient_id):
        return _err('forbidden', status=403)
    if str(appt.get('status') or '').lower() not in RESCHEDULABLE_STATUSES:
        return _err('not_reschedulable', status=400)

    check = validate_slot(appt.get('doctor_id'), new_date, new_time,
                          exclude_appointment_id=appointment_id)
    if not check.get('ok'):
        return check

    def action(conn, cursor, row):
        if str(row.get('status') or '').lower() not in RESCHEDULABLE_STATUSES:
            return _err('not_reschedulable', status=400)
        # Lock the doctor row so two reschedules cannot claim the same slot.
        cursor.execute(
            "SELECT doctor_id FROM doctors WHERE doctor_id = %s FOR UPDATE",
            (int(row['doctor_id']),),
        )
        cursor.execute(
            "SELECT appointment_id FROM appointments "
            "WHERE doctor_id = %s AND appointment_date = %s AND appointment_time = %s "
            "AND status IN ('pending','approved') AND appointment_id <> %s FOR UPDATE",
            (int(row['doctor_id']), check['date'].isoformat(), check['time'],
             int(appointment_id)),
        )
        if cursor.fetchone():
            return _err('slot_taken', status=409)
        cursor.execute(
            "UPDATE appointments SET appointment_date = %s, appointment_time = %s, "
            "status = 'pending' WHERE appointment_id = %s AND patient_id = %s",
            (check['date'].isoformat(), check['time'],
             int(appointment_id), int(patient_id)),
        )
        return {'ok': True, 'appointment_id': int(appointment_id),
                'date': check['date'].isoformat(), 'time': check['time'],
                'appointment': get_appointment_by_id(appointment_id)}

    return _tx_appointment(patient_id, appointment_id, action)
