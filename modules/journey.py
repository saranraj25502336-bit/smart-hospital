# -*- coding: utf-8 -*-
"""Patient journey: Booked -> Approved -> Checked-In -> Token Called -> Completed.

Single source of truth for the live 5-step progress bar shown on the patient
dashboard and the /my-queue page. Every state is derived from real rows.
"""
from database import Database, get_doctor_department_for_doctor
from modules import queue_management

STEPS = [
    ('booked', 'Booked'),
    ('approved', 'Approved'),
    ('checked_in', 'Checked-In'),
    ('called', 'Token Called'),
    ('completed', 'Completed'),
]


def _upcoming_appointment(patient_id):
    db = Database()
    row = db.fetch_one(
        "SELECT a.*, d.name AS doctor_name, d.specialization "
        "FROM appointments a LEFT JOIN doctors d ON a.doctor_id = d.doctor_id "
        "WHERE a.patient_id = %s AND a.status IN ('pending', 'approved') "
        "AND a.appointment_date >= CURDATE() "
        "ORDER BY a.appointment_date, a.appointment_time LIMIT 1",
        (patient_id,),
    )
    return row


def _latest_appointment(patient_id):
    db = Database()
    return db.fetch_one(
        "SELECT a.*, d.name AS doctor_name, d.specialization "
        "FROM appointments a LEFT JOIN doctors d ON a.doctor_id = d.doctor_id "
        "WHERE a.patient_id = %s "
        "ORDER BY a.appointment_date DESC, a.appointment_time DESC LIMIT 1",
        (patient_id,),
    )


def _today_checkin(patient_id):
    db = Database()
    return db.fetch_one(
        "SELECT c.*, dep.name AS department_name FROM checkins c "
        "LEFT JOIN departments dep ON c.assigned_department_id = dep.department_id "
        "WHERE c.patient_id = %s AND DATE(c.checkin_time) = CURRENT_DATE() "
        "ORDER BY c.checkin_id DESC LIMIT 1",
        (patient_id,),
    )


def _today_token(patient_id):
    db = Database()
    return db.fetch_one(
        "SELECT qt.*, dep.name AS department_name FROM queue_tokens qt "
        "LEFT JOIN departments dep ON qt.department_id = dep.department_id "
        "WHERE qt.patient_id = %s AND DATE(qt.created_at) = CURRENT_DATE() "
        "ORDER BY qt.token_id DESC LIMIT 1",
        (patient_id,),
    )


def _fmt_time(value):
    if not value:
        return ''
    try:
        return value.strftime('%H:%M')
    except AttributeError:
        text = str(value)
        return text[11:16] if len(text) >= 16 else text


def build(patient_id):
    """Build the journey view model for a patient."""
    appointment = _upcoming_appointment(patient_id)
    if not appointment:
        appointment = _latest_appointment(patient_id)
    checkin = _today_checkin(patient_id)
    token = _today_token(patient_id)

    token_status = (token or {}).get('status')
    checkin_status = (checkin or {}).get('checkin_status')

    booked_done = bool(appointment) or bool(checkin)
    approved_done = bool(checkin) or bool(appointment and appointment.get('status') == 'approved')
    checked_in_done = bool(checkin)
    called_done = token_status in ('called', 'consulting', 'completed')
    completed_done = token_status == 'completed' or checkin_status == 'completed'

    flags = [booked_done, approved_done, checked_in_done, called_done, completed_done]

    # Assigned department — shown as soon as the appointment is booked.
    department_name = (token or {}).get('department_name') or (checkin or {}).get('department_name')
    department_id = (token or {}).get('department_id') or (checkin or {}).get('assigned_department_id')
    doctor_dept = None
    if appointment and appointment.get('doctor_id'):
        try:
            doctor_dept = get_doctor_department_for_doctor(appointment['doctor_id'])
        except Exception:
            doctor_dept = None
    if not department_name and doctor_dept:
        department_name = doctor_dept.get('name')
    if not department_id and doctor_dept:
        department_id = doctor_dept.get('department_id')

    # Patients ahead + estimated wait for the live token.
    ahead = 0
    est_wait = (token or {}).get('est_wait_min')
    if token and token.get('department_id') and token_status in ('waiting', 'called', 'consulting'):
        try:
            queue = queue_management.build_department_queue(token['department_id'])
            for idx, item in enumerate(queue):
                if item.get('token_id') == token.get('token_id'):
                    ahead = idx
                    break
            if est_wait is None:
                est_wait = queue_management.estimate_wait_min(token['department_id'])
        except Exception:
            ahead = ahead or 0

    hints = {
        'booked': (
            '{} · {} {}'.format(
                (appointment or {}).get('doctor_name') or 'Walk-in visit',
                (appointment or {}).get('appointment_date') or '',
                _fmt_time((appointment or {}).get('appointment_time')),
            ).strip()
            if appointment else ('Checked in today' if checkin else 'Book an appointment')
        ),
        'approved': (
            'Confirmed by doctor' if (appointment or {}).get('status') == 'approved' or checkin
            else ('Awaiting doctor approval' if appointment else 'Book an appointment to begin')
        ),
        'checked_in': (
            'Checked in at {}'.format(_fmt_time((checkin or {}).get('checkin_time')))
            if checkin else ('Show QR at reception' if approved_done else 'Available after approval')
        ),
        'called': (
            'Token {}'.format(token_status.replace('_', ' ')) if token_status
            else ('Waiting in queue' if checked_in_done else 'Available after check-in')
        ),
        'completed': (
            'Consultation completed' if completed_done else 'After your consultation'
        ),
    }

    steps = []
    current_assigned = False
    for index, (key, label) in enumerate(STEPS):
        state = 'done' if flags[index] else 'pending'
        if not flags[index] and not current_assigned:
            state = 'current'
            current_assigned = True
        steps.append({'key': key, 'label': label, 'state': state, 'hint': hints.get(key, '')})

    return {
        'steps': steps,
        'appointment': appointment,
        'checkin': checkin,
        'token': token,
        'token_active': token_status in ('waiting', 'called', 'consulting'),
        'department_name': department_name,
        'department_id': department_id,
        'doctor_name': (appointment or {}).get('doctor_name'),
        'ahead': ahead,
        'est_wait': est_wait if est_wait is not None else 0,
        'qr_available': bool(
            appointment and appointment.get('status') == 'approved'
            and not completed_done
        ),
        'is_complete': completed_done,
    }
