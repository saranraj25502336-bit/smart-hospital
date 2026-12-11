# -*- coding: utf-8 -*-
"""Smart queue management: token generation, FIFO + priority, waiting time."""
import random
from database import (
    create_queue_token, get_token_by_code, get_active_tokens_for_department,
    get_queue_count_before, update_token_status, create_queue_event_row,
    get_tokens_for_doctor_today, update_checkin_status, Database,
)

PREFIX_MAP = {
    'General Medicine': 'GEN', 'Cardiology': 'CARD', 'Orthopaedics': 'ORTH',
    'Paediatrics': 'PED', 'Neurology': 'NEUR', 'Dermatology': 'DERM',
    'ENT': 'ENT', 'Ophthalmology': 'OPHT', 'Emergency': 'ER',
}
CATEGORY_RANK = {
    'clinically prioritized': 0, 'priority': 0, 'followup': 1,
    'walkin': 2, 'regular': 3,
}


def dept_prefix(department_name):
    if not department_name:
        return 'GEN'
    name = str(department_name).strip()
    if name in PREFIX_MAP:
        return PREFIX_MAP[name]
    letters = ''.join(ch for ch in name if ch.isalpha())
    return (letters[:4] or 'GEN').upper()


def generate_token(department_id, department_name, patient_id, category='regular',
                   doctor_id=None, checkin_id=None, est_wait=None):
    """Create a unique department-prefixed token (retries on collision)."""
    prefix = dept_prefix(department_name)
    code = None
    for _ in range(6):
        seq = get_queue_count_before(department_id) + 1
        code = '{}-{:03d}'.format(prefix, seq)
        if not get_token_by_code(code):
            break
        code = '{}-{:03d}-{}'.format(prefix, seq, random.randint(10, 99))
        if not get_token_by_code(code):
            break
    token_id = create_queue_token(
        token_code=code, patient_id=patient_id, department_id=department_id,
        doc_id=doctor_id, checkin_id=checkin_id, category=category, est_wait=est_wait,
    )
    return get_token_by_code(code) or {'token_id': token_id, 'token_code': code}


def build_department_queue(department_id):
    """Active queue sorted by priority category then FIFO."""
    rows = get_active_tokens_for_department(department_id) or []
    for row in rows:
        row['category_rank'] = CATEGORY_RANK.get(row.get('queue_category'), 9)
    rows.sort(key=lambda r: (row_sort_key(r)))
    return rows


def row_sort_key(r):
    return (r['category_rank'], r.get('created_at') or '')


def build_doctor_day_queue(doctor_id):
    """Today's whole queue for one doctor, waiting patients first.

    Unlike ``build_department_queue`` this keeps completed/skipped tokens, so a
    patient who already checked in is still visible in the doctor console.
    """
    rows = get_tokens_for_doctor_today(doctor_id) or []
    rows.sort(key=lambda r: (
        BOARD_STATUS_ORDER.get(r.get('status'), 9),
        CATEGORY_RANK.get(r.get('queue_category'), 9),
        r.get('token_id') or 0,
    ))
    return rows


TOKEN_STATUSES = ('waiting', 'called', 'consulting', 'completed', 'skipped', 'cancelled')


def _token_payload(token):
    """JSON-safe copy of a token row (datetimes become strings)."""
    if not token:
        return None
    data = dict(token)
    for key, val in list(data.items()):
        if val is not None and not isinstance(val, (str, int, float, bool)) \
                and hasattr(val, 'strftime'):
            data[key] = val.strftime('%Y-%m-%d %H:%M:%S')
    return data


def call_next(department_id, doctor_id=None):
    """Advance to the next waiting patient.

    Always returns a JSON-ready dict with an explicit success flag, because
    every caller (doctor console, department console) checks ``success``.
    """
    if not department_id:
        return {'success': False, 'message': 'No department selected.', 'token': None}
    queue = build_department_queue(department_id)
    waiting = [r for r in queue if r.get('status') == 'waiting']
    if not waiting:
        return {
            'success': False,
            'message': 'No patients are waiting in this department right now.',
            'token': None,
        }
    nxt = waiting[0]
    update_token_status(nxt['token_id'], 'called', note='Next patient called')
    token = get_token_by_code(nxt['token_code']) or nxt
    payload = _token_payload(token)
    code = (payload or {}).get('token_code') or nxt.get('token_code')
    return {
        'success': True,
        'message': 'Now serving {}.'.format(code),
        'token': payload,
    }


def advance_status(token_id, status, note='', department_id=None):
    """Move one token to a new status and return a JSON-ready result."""
    status = (status or '').strip().lower()
    if status not in TOKEN_STATUSES:
        return {'success': False, 'message': 'Unknown queue status.'}
    update_token_status(token_id, status, note=note)
    create_queue_event_row(token_id, status, note or 'Status set to {}'.format(status))

    # A finished token closes its check-in, so the patient is free to check in
    # again for the next visit instead of being stuck on today's old token.
    if status in ('completed', 'skipped', 'cancelled'):
        try:
            row = Database().fetch_one(
                'SELECT checkin_id FROM queue_tokens WHERE token_id = %s', (token_id,))
            if row and row.get('checkin_id'):
                update_checkin_status(row['checkin_id'], 'completed')
        except Exception:
            pass

    return {
        'success': True,
        'message': 'Token marked {}.'.format(status),
        'token_id': token_id,
        'status': status,
    }


def _clock(value):
    if not value:
        return ''
    try:
        return value.strftime('%H:%M')
    except AttributeError:
        text = str(value)
        return text[11:16] if len(text) >= 16 else text


def mask_patient_name(name):
    """Show a queue-safe name: first name + last initial (e.g. 'Saran K.')."""
    parts = str(name or '').strip().split()
    if not parts:
        return 'Patient'
    if len(parts) == 1:
        return parts[0]
    return '{} {}.'.format(parts[0], parts[-1][0].upper())


BOARD_STATUS_ORDER = {
    'consulting': 0, 'called': 1, 'waiting': 2,
    'completed': 3, 'skipped': 4, 'cancelled': 5,
}


def build_today_board(department_id):
    """Every token issued today in one department — the shared live queue.

    Patients (and staff) all see the same board: now serving, who is waiting and
    who has already been served today. Patient names are masked.
    """
    if not department_id:
        return None
    db = Database()
    rows = db.fetch_all(
        "SELECT qt.token_id, qt.token_code, qt.status, qt.queue_category, "
        "qt.created_at, p.name AS patient_name, "
        "COALESCE(doc.name, depdoc.name) AS doctor_name "
        "FROM queue_tokens qt "
        "LEFT JOIN patients p ON qt.patient_id = p.patient_id "
        "LEFT JOIN doctors doc ON qt.doctor_id = doc.doctor_id "
        "LEFT JOIN departments dep ON dep.department_id = qt.department_id "
        "LEFT JOIN doctors depdoc ON dep.doctor_id = depdoc.doctor_id "
        "WHERE qt.department_id = %s AND DATE(qt.created_at) = CURRENT_DATE() "
        "ORDER BY qt.token_id",
        (department_id,),
    )

    tokens = []
    now_serving = None
    waiting = 0
    completed = 0
    doctor_name = None
    for row in rows or []:
        status = row.get('status')
        doctor_name = doctor_name or row.get('doctor_name')
        if status == 'waiting':
            waiting += 1
        elif status == 'completed':
            completed += 1
        if status in ('called', 'consulting') and not now_serving:
            now_serving = row.get('token_code')
        tokens.append({
            'token_id': row.get('token_id'),
            'token_code': row.get('token_code'),
            'status': status,
            'queue_category': row.get('queue_category'),
            'patient_name': mask_patient_name(row.get('patient_name')),
            'doctor_name': row.get('doctor_name'),
            'time': _clock(row.get('created_at')),
        })

    tokens.sort(key=lambda t: (BOARD_STATUS_ORDER.get(t.get('status'), 9), t.get('token_id') or 0))
    return {
        'department_id': department_id,
        'tokens': tokens,
        'now_serving': now_serving,
        'waiting': waiting,
        'completed': completed,
        'doctor_name': doctor_name,
        'total_today': len(tokens),
    }


def estimate_wait_min(department_id, avg_consult_min=15):
    """patients-ahead x average consultation duration (approximate)."""
    queue = get_active_tokens_for_department(department_id) or []
    ahead = len([r for r in queue if r.get('status') == 'waiting'])
    return round(ahead * avg_consult_min, 1)
