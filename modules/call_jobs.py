# -*- coding: utf-8 -*-
"""Persistent call queue for automatic appointment calls.

One row in `call_jobs` per appointment and call type. A unique key stops a
second approval from creating a second call. Jobs live in MySQL, so they
survive a Flask restart.

A job is claimed with a single atomic UPDATE (a worker token is written in the
same statement), so two workers can never send the same job twice.

Run the worker with `python scripts/call_worker.py`.
"""
import logging
import secrets
from datetime import datetime, timedelta

from config import Config
from database import Database, _get_pool, log_audit_row
from modules import callgate_service

logger = logging.getLogger(__name__)

PENDING = 'pending'
PROCESSING = 'processing'
INITIATED = 'initiated'
FAILED = 'failed'
CANCELLED = 'cancelled'

DONE_STATUSES = (INITIATED, FAILED, CANCELLED)

RINGING = 'ringing'
ANSWERED = 'answered'
ENDED = 'ended'

STATUS_LABELS = {
    PENDING: 'Waiting to call',
    PROCESSING: 'Calling now',
    INITIATED: 'Phone accepted',
    RINGING: 'Ringing',
    ANSWERED: 'Answered',
    ENDED: 'Call ended',
    FAILED: 'Failed',
    CANCELLED: 'Cancelled',
}

APPOINTMENT_APPROVED = 'appointment_approved'

_schema_ready = False

_CREATE_TABLE = """
CREATE TABLE IF NOT EXISTS call_jobs (
  call_id INT AUTO_INCREMENT PRIMARY KEY,
  appointment_id INT NOT NULL,
  patient_id INT NULL,
  phone_number VARCHAR(20) NOT NULL,
  call_type VARCHAR(30) NOT NULL DEFAULT 'appointment_approved',
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  attempt_count INT NOT NULL DEFAULT 0,
  provider_response TEXT NULL,
  error_message VARCHAR(500) NULL,
  worker_token VARCHAR(64) NULL,
  last_attempt_at DATETIME NULL,
  next_attempt_at DATETIME NULL,
  started_at DATETIME NULL,
  completed_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_call_job (appointment_id, call_type),
  INDEX idx_call_status (status),
  INDEX idx_call_created (created_at),
  INDEX idx_call_patient (patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
"""


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _conn():
    return _get_pool().get_connection()


def ensure_schema():
    """Create the call_jobs table once per process (migration also does this)."""
    global _schema_ready
    if _schema_ready:
        return
    try:
        conn = _conn()
        cursor = conn.cursor()
        cursor.execute(_CREATE_TABLE)
        conn.commit()
        cursor.close()
        conn.close()
        _schema_ready = True
    except Exception as exc:  # missing DB must not crash the app
        logger.warning('call_jobs schema check failed: %s', exc)


def _audit(action, call_id=None, details=''):
    try:
        log_audit_row('system', 0, action, 'call_job', call_id, details, '')
    except Exception:
        pass


def max_attempts():
    """One first try plus the configured retries."""
    return max(1, 1 + int(Config.CALLGATE_MAX_RETRIES))


def next_allowed_time(now=None):
    """Datetime of the next moment outside quiet hours."""
    now = now or datetime.now()
    hour = int(Config.CALLGATE_QUIET_END)
    candidate = now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(hours=hour)
    if candidate <= now:
        candidate += timedelta(days=1)
    return candidate


# ---------------------------------------------------------------------------
# Create
# ---------------------------------------------------------------------------
def create_call_job(appointment_id, patient_id, phone_number, call_type=APPOINTMENT_APPROVED):
    """Create (or keep) the single call job for this appointment and type.

    Returns {'created': bool, 'call_id': int|None, 'error': str|None}.
    A second approval returns the existing job with created=False and sends
    no new call.
    """
    ensure_schema()
    db = Database()
    appointment_id = int(appointment_id)

    existing = db.fetch_one(
        'SELECT call_id, status, attempt_count FROM call_jobs '
        'WHERE appointment_id = %s AND call_type = %s',
        (appointment_id, call_type))
    if existing:
        return {'created': False, 'call_id': existing['call_id'],
                'status': existing['status'], 'error': None}

    phone = callgate_service.normalize_indian_mobile(phone_number)
    if not phone:
        # Record the failure so staff can fix the patient phone number.
        conn = _conn()
        cursor = conn.cursor()
        try:
            cursor.execute(
                'INSERT INTO call_jobs (appointment_id, patient_id, phone_number, '
                'call_type, status, attempt_count, error_message, completed_at) '
                'VALUES (%s, %s, %s, %s, %s, 0, %s, NOW()) '
                'ON DUPLICATE KEY UPDATE call_id = call_id',
                (appointment_id, patient_id or None, str(phone_number or '')[:20],
                 call_type, FAILED, 'Invalid Indian mobile number for this patient.'))
            conn.commit()
            call_id = cursor.lastrowid
        finally:
            cursor.close()
            conn.close()
        _audit('call_job_invalid_phone', call_id, f'appointment {appointment_id}')
        return {'created': False, 'call_id': call_id, 'status': FAILED,
                'error': 'Invalid Indian mobile number for this patient.'}

    conn = _conn()
    cursor = conn.cursor()
    try:
        cursor.execute(
            'INSERT INTO call_jobs (appointment_id, patient_id, phone_number, '
            'call_type, status) VALUES (%s, %s, %s, %s, %s) '
            'ON DUPLICATE KEY UPDATE call_id = call_id',
            (appointment_id, patient_id or None, phone, call_type, PENDING))
        conn.commit()
        inserted = cursor.lastrowid
    finally:
        cursor.close()
        conn.close()

    job = db.fetch_one('SELECT call_id, status FROM call_jobs '
                       'WHERE appointment_id = %s AND call_type = %s',
                       (appointment_id, call_type))
    call_id = job['call_id'] if job else inserted
    # A repeated approval finds the existing row, so nothing new is queued.
    created = bool(job and job['status'] == PENDING and inserted == call_id)
    if created:
        _audit('call_job_created', call_id, f'appointment {appointment_id}')
    return {'created': created, 'call_id': call_id,
            'status': job['status'] if job else None, 'error': None}


# ---------------------------------------------------------------------------
# Read
# ---------------------------------------------------------------------------
def get_call_job(call_id):
    ensure_schema()
    return Database().fetch_one('SELECT * FROM call_jobs WHERE call_id = %s', (call_id,))


def list_call_jobs(doctor_id=None, limit=50, status=None):
    """Newest first. doctor_id limits the list to that doctor's appointments."""
    ensure_schema()
    sql = [
        'SELECT j.*, p.name AS patient_name, a.doctor_id, a.appointment_date,',
        '       d.name AS doctor_name',
        'FROM call_jobs j',
        'LEFT JOIN patients p ON j.patient_id = p.patient_id',
        'LEFT JOIN appointments a ON j.appointment_id = a.appointment_id',
        'LEFT JOIN doctors d ON a.doctor_id = d.doctor_id',
        'WHERE 1 = 1',
    ]
    params = []
    if doctor_id:
        sql.append('AND a.doctor_id = %s')
        params.append(doctor_id)
    if status:
        sql.append('AND j.status = %s')
        params.append(status)
    sql.append('ORDER BY j.call_id DESC LIMIT %s')
    params.append(int(limit))
    rows = Database().fetch_all(' '.join(sql), tuple(params))
    for row in rows:
        row['phone_masked'] = callgate_service.mask_phone(row.get('phone_number'))
        row['status_label'] = STATUS_LABELS.get(row.get('status'), row.get('status'))
    return rows


def call_status_by_appointment(appointment_ids):
    """Map appointment_id -> call job row (for dashboard badges)."""
    if not appointment_ids:
        return {}
    ensure_schema()
    placeholders = ','.join(['%s'] * len(appointment_ids))
    rows = Database().fetch_all(
        f'SELECT * FROM call_jobs WHERE appointment_id IN ({placeholders}) '
        'ORDER BY call_id DESC', tuple(appointment_ids))
    result = {}
    for row in rows:
        result.setdefault(row['appointment_id'], row)
    return result


def status_counts():
    ensure_schema()
    rows = Database().fetch_all(
        'SELECT status, COUNT(*) AS c FROM call_jobs GROUP BY status') or []
    return {row['status']: row['c'] for row in rows}


# ---------------------------------------------------------------------------
# Claim / finish
# ---------------------------------------------------------------------------
def claim_next_job(worker_token):
    """Atomically take one pending job. Returns the row, or None."""
    ensure_schema()
    conn = _conn()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            'UPDATE call_jobs SET status = %s, worker_token = %s, '
            'started_at = NOW(), last_attempt_at = NOW(), '
            'attempt_count = attempt_count + 1 '
            'WHERE status = %s AND attempt_count < %s '
            'AND (next_attempt_at IS NULL OR next_attempt_at <= NOW()) '
            'ORDER BY call_id LIMIT 1',
            (PROCESSING, worker_token, PENDING, max_attempts()))
        conn.commit()
        if cursor.rowcount == 0:
            return None
        cursor.execute(
            'SELECT * FROM call_jobs WHERE worker_token = %s AND status = %s',
            (worker_token, PROCESSING))
        return cursor.fetchone()
    finally:
        cursor.close()
        conn.close()


def finish_job(call_id, result):
    """Store the outcome of one attempt and decide whether to retry."""
    ensure_schema()
    db = Database()
    job = db.fetch_one('SELECT attempt_count, error_message FROM call_jobs '
                       'WHERE call_id = %s', (call_id,))
    attempts = int((job or {}).get('attempt_count') or 0)
    retryable = bool(result.get('retryable'))
    may_retry = retryable and attempts < max_attempts()

    if result.get('success'):
        status, next_at, error = INITIATED, None, None
    elif may_retry:
        status = PENDING
        next_at = datetime.now() + timedelta(seconds=max(1, int(Config.CALLGATE_RETRY_DELAY)))
        error = (result.get('error') or 'Call failed; will retry.')[:500]
    else:
        status, next_at = FAILED, None
        error = (result.get('error') or 'Call failed.')[:500]

    conn = _conn()
    cursor = conn.cursor()
    try:
        cursor.execute(
            'UPDATE call_jobs SET status = %s, provider_response = %s, '
            'error_message = %s, worker_token = NULL, next_attempt_at = %s, '
            'completed_at = CASE WHEN %s IN (%s, %s) THEN NOW() ELSE NULL END '
            'WHERE call_id = %s',
            (status, (result.get('response') or '')[:4000], error, next_at,
             status, INITIATED, FAILED, call_id))
        conn.commit()
    finally:
        cursor.close()
        conn.close()

    _audit(f'call_job_{status}', call_id, (error or '')[:200])
    return {'call_id': call_id, 'status': status, 'will_retry': may_retry,
            'attempt_count': attempts}


def requeue_job(call_id, by_label='staff'):
    """Put a failed or cancelled job back in the queue (admin action)."""
    ensure_schema()
    db = Database()
    job = db.fetch_one('SELECT * FROM call_jobs WHERE call_id = %s', (call_id,))
    if not job:
        return {'success': False, 'message': 'Call job not found.'}
    if job['status'] in (PENDING, PROCESSING):
        return {'success': False, 'message': 'This call is already in the queue.'}

    conn = _conn()
    cursor = conn.cursor()
    try:
        cursor.execute(
            'UPDATE call_jobs SET status = %s, attempt_count = 0, '
            'error_message = NULL, worker_token = NULL, next_attempt_at = NULL, '
            'started_at = NULL, completed_at = NULL, provider_response = NULL '
            'WHERE call_id = %s',
            (PENDING, call_id))
        conn.commit()
    finally:
        cursor.close()
        conn.close()
    _audit('call_job_requeued', call_id, f'by {by_label}')
    return {'success': True, 'message': 'Call job queued again.'}


def record_call_event(event, phone_number):
    """Save a CallGate webhook event on the newest matching call job.

    CallGate sends call:ringing, call:started and call:ended. This is the only
    way to know that the phone really dialled and the patient answered.
    Returns the updated row, or None when no job matches.
    """
    ensure_schema()
    mapping = {'call:ringing': RINGING, 'call:started': ANSWERED, 'call:ended': ENDED}
    status = mapping.get(event)
    if not status or not phone_number:
        return None

    db = Database()
    normal = callgate_service.normalize_indian_mobile(phone_number) or str(phone_number)
    row = db.fetch_one(
        'SELECT call_id FROM call_jobs WHERE phone_number = %s '
        'ORDER BY call_id DESC LIMIT 1', (normal,))
    if not row:
        return None

    conn = _conn()
    cursor = conn.cursor()
    try:
        cursor.execute(
            'UPDATE call_jobs SET status = %s, '
            'provider_response = CONCAT(COALESCE(provider_response, \'\'), %s) '
            'WHERE call_id = %s',
            (status, f' | webhook {event} {datetime.now():%H:%M:%S}', row['call_id']))
        conn.commit()
    finally:
        cursor.close()
        conn.close()
    _audit(f'call_job_{status}', row['call_id'], event)
    return get_call_job(row['call_id'])


def requeue_stale_jobs():
    """Return jobs left in 'processing' by a crashed worker to the queue."""
    ensure_schema()
    conn = _conn()
    cursor = conn.cursor()
    try:
        cursor.execute(
            'UPDATE call_jobs SET status = %s, worker_token = NULL, next_attempt_at = NULL '
            'WHERE status = %s AND started_at < (NOW() - INTERVAL %s MINUTE)',
            (PENDING, PROCESSING, max(1, int(Config.CALLGATE_STUCK_MINUTES))))
        conn.commit()
        return cursor.rowcount
    finally:
        cursor.close()
        conn.close()


def cancel_job(call_id, reason):
    ensure_schema()
    conn = _conn()
    cursor = conn.cursor()
    try:
        cursor.execute(
            'UPDATE call_jobs SET status = %s, error_message = %s, '
            'worker_token = NULL, completed_at = NOW() WHERE call_id = %s',
            (CANCELLED, str(reason)[:500], call_id))
        conn.commit()
    finally:
        cursor.close()
        conn.close()
    _audit('call_job_cancelled', call_id, str(reason)[:200])


# ---------------------------------------------------------------------------
# Worker step
# ---------------------------------------------------------------------------
def process_pending_jobs(limit=5, worker_token=None):
    """Send up to `limit` pending jobs. Safe to call from several workers.

    Returns {'processed': int, 'initiated': int, 'failed': int, 'skipped': str|None}.
    """
    ensure_schema()
    summary = {'processed': 0, 'initiated': 0, 'failed': 0, 'skipped': None}

    if not Config.CALLGATE_ENABLED:
        summary['skipped'] = 'CALLGATE_ENABLED is 0'
        return summary

    if callgate_service.is_quiet_hour():
        summary['skipped'] = 'Quiet hours: no automatic calls now'
        return summary

    token = worker_token or f'w-{secrets.token_hex(6)}'
    for _ in range(max(1, int(limit))):
        job = claim_next_job(token)
        if not job:
            break
        result = callgate_service.place_call(job.get('phone_number'), job.get('call_type'))
        outcome = finish_job(job['call_id'], result)
        summary['processed'] += 1
        if outcome['status'] == INITIATED:
            summary['initiated'] += 1
        elif outcome['status'] in (FAILED, CANCELLED):
            summary['failed'] += 1
    return summary
