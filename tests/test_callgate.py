# -*- coding: utf-8 -*-
"""Tests for the CallGate automatic call system.

No real phone call is made. No real patient record is changed: the call queue
uses an in-memory fake table and CallGate answers with a mock HTTP client.
"""
from datetime import datetime, timedelta

import pytest
import requests

from config import Config
from modules import call_jobs, callgate_service


# ---------------------------------------------------------------------------
# In-memory stand-in for the call_jobs table
# ---------------------------------------------------------------------------
class FakeStore:
    def __init__(self):
        self.jobs = {}
        self.next_id = 1

    def add(self, **fields):
        call_id = self.next_id
        self.next_id += 1
        row = {
            'call_id': call_id, 'appointment_id': None, 'patient_id': None,
            'phone_number': '', 'call_type': 'appointment_approved',
            'status': 'pending', 'attempt_count': 0, 'provider_response': None,
            'error_message': None, 'worker_token': None, 'last_attempt_at': None,
            'next_attempt_at': None, 'started_at': None, 'completed_at': None,
            'created_at': datetime.now(), 'updated_at': datetime.now(),
        }
        row.update(fields)
        self.jobs[call_id] = row
        return row


class FakeCursor:
    def __init__(self, store, dictionary):
        self.store = store
        self.dictionary = dictionary
        self.rowcount = 0
        self.lastrowid = 0
        self._rows = []

    def close(self):
        pass

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)

    def execute(self, sql, params=()):
        text = ' '.join(sql.split())
        params = tuple(params or ())
        self.rowcount, self._rows = 0, []

        if text.upper().startswith('CREATE TABLE'):
            return

        if text.startswith('INSERT INTO call_jobs'):
            appt, patient, phone, ctype = params[0], params[1], params[2], params[3]
            existing = [j for j in self.store.jobs.values()
                        if j['appointment_id'] == appt and j['call_type'] == ctype]
            if existing:
                self.lastrowid = 0
                return
            failed_insert = 'completed_at' in text
            row = self.store.add(
                appointment_id=appt, patient_id=patient, phone_number=phone,
                call_type=ctype,
                status=params[4] if failed_insert else params[4],
                error_message=params[5] if failed_insert else None,
                completed_at=datetime.now() if failed_insert else None)
            self.lastrowid = row['call_id']
            return

        if text.startswith('UPDATE call_jobs SET status = %s, worker_token = %s'):
            status, token = params[0], params[1]
            self.rowcount = 0
            for job in self.store.jobs.values():
                if job['status'] != 'pending':
                    continue
                if job['attempt_count'] >= params[3]:
                    continue
                if job['next_attempt_at'] and job['next_attempt_at'] > datetime.now():
                    continue
                job.update(status=status, worker_token=token,
                           attempt_count=job['attempt_count'] + 1,
                           started_at=datetime.now(), last_attempt_at=datetime.now())
                self.rowcount += 1
                break
            return

        if 'attempt_count = 0' in text and 'UPDATE' in text:
            job = self.store.jobs.get(params[-1])
            if job:
                job.update(status='pending', attempt_count=0, error_message=None,
                           worker_token=None, next_attempt_at=None,
                           started_at=None, completed_at=None,
                           provider_response=None)
                self.rowcount = 1
            return

        if 'provider_response = %s' in text:
            job = self.store.jobs.get(params[-1])
            if job:
                job.update(status=params[0], provider_response=params[1],
                           error_message=params[2], worker_token=None,
                           next_attempt_at=params[3])
                if params[0] in ('initiated', 'failed'):
                    job['completed_at'] = datetime.now()
                self.rowcount = 1
            return

        if text.startswith('UPDATE call_jobs SET status = %s, error_message = %s'):
            job = self.store.jobs.get(params[2])
            if job:
                job.update(status=params[0], error_message=params[1],
                           worker_token=None, completed_at=datetime.now())
                self.rowcount = 1
            return

        if 'next_attempt_at = NULL WHERE status = %s' in text:
            for job in self.store.jobs.values():
                if job['status'] == params[1]:
                    job.update(status='pending', worker_token=None,
                               next_attempt_at=None)
                    self.rowcount += 1
            return

        if 'worker_token = %s AND status = %s' in text and text.startswith('SELECT'):
            self._rows = [job for job in self.store.jobs.values()
                          if job['worker_token'] == params[0]
                          and job['status'] == params[1]]
            return

        raise AssertionError(f'FakeCursor got an unknown statement: {text[:120]}')


class FakeConn:
    def __init__(self, store):
        self.store = store

    def cursor(self, dictionary=False):
        return FakeCursor(self.store, dictionary)

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        pass


class FakeDatabase:
    """Replaces database.Database inside modules.call_jobs."""

    store = None

    def fetch_one(self, query, params=None):
        text = ' '.join(query.split())
        store = FakeDatabase.store
        if 'appointment_id = %s AND call_type = %s' in text:
            for job in store.jobs.values():
                if job['appointment_id'] == params[0] and job['call_type'] == params[1]:
                    return dict(job)
            return None
        if 'WHERE call_id = %s' in text:
            job = store.jobs.get(params[0])
            return dict(job) if job else None
        return None

    def fetch_all(self, query, params=None):
        return []


@pytest.fixture
def store(monkeypatch):
    fake = FakeStore()
    FakeDatabase.store = fake
    monkeypatch.setattr(call_jobs, 'Database', FakeDatabase)
    monkeypatch.setattr(call_jobs, '_conn', lambda: FakeConn(fake))
    monkeypatch.setattr(call_jobs, '_audit', lambda *a, **k: None)
    call_jobs._schema_ready = True
    monkeypatch.setattr(Config, 'CALLGATE_ENABLED', True)
    monkeypatch.setattr(Config, 'CALLGATE_BASE_URL', 'http://192.168.1.15:8084/api/v1')
    monkeypatch.setattr(Config, 'CALLGATE_USERNAME', 'hospital')
    monkeypatch.setattr(Config, 'CALLGATE_PASSWORD', 'secret-pass')
    monkeypatch.setattr(Config, 'CALLGATE_MAX_RETRIES', 2)
    monkeypatch.setattr(Config, 'CALLGATE_RETRY_DELAY', 1)
    monkeypatch.setattr(Config, 'CALLGATE_QUIET_START', 21)
    monkeypatch.setattr(Config, 'CALLGATE_QUIET_END', 8)
    return fake


class FakeResponse:
    def __init__(self, status_code=200, text='{"call":{"id":1}}'):
        self.status_code = status_code
        self.text = text


class FakeSession:
    """Stands in for requests.post / requests.get."""

    def __init__(self, response=None, error=None):
        self.response = response
        self.error = error
        self.calls = []

    def post(self, url, json=None, auth=None, timeout=None):
        self.calls.append({'url': url, 'json': json, 'auth': auth, 'timeout': timeout})
        if self.error:
            raise self.error
        return self.response


# ---------------------------------------------------------------------------
# Phone helpers
# ---------------------------------------------------------------------------
@pytest.mark.parametrize('raw,expected', [
    ('9876543210', '+919876543210'),
    ('098765 43210', '+919876543210'),
    ('+91 98765 43210', '+919876543210'),
    ('919876543210', '+919876543210'),
    ('+91-98765-43210', '+919876543210'),
])
def test_normalize_indian_mobile(raw, expected):
    assert callgate_service.normalize_indian_mobile(raw) == expected


@pytest.mark.parametrize('raw', ['', None, '12345', '1234567890', '+1 555 123 4567',
                                 'abcdefghij', '5876543210'])
def test_normalize_indian_mobile_rejects_bad_numbers(raw):
    assert callgate_service.normalize_indian_mobile(raw) is None


def test_mask_phone():
    assert callgate_service.mask_phone('+919876543210') == '+9198****3210'
    assert callgate_service.mask_phone('123') == '***'


# ---------------------------------------------------------------------------
# CallGate client
# ---------------------------------------------------------------------------
def test_place_call_success(monkeypatch, store):
    fake = FakeSession(response=FakeResponse(201, '{"call":{"status":"dialing"}}'))
    monkeypatch.setattr(callgate_service.requests, 'post', fake.post)

    result = callgate_service.place_call('+91 98765 43210')

    assert result['success'] is True
    assert result['status'] == 'initiated'
    assert result['phone'] == '+919876543210'
    assert result['http_status'] == 201
    assert fake.calls[0]['json'] == {'call': {'phoneNumber': '+919876543210'}}
    assert fake.calls[0]['auth'] == ('hospital', 'secret-pass')
    assert fake.calls[0]['url'].endswith('/api/v1/calls')
    assert fake.calls[0]['timeout'] == Config.CALLGATE_TIMEOUT


def test_place_call_disabled(monkeypatch, store):
    monkeypatch.setattr(Config, 'CALLGATE_ENABLED', False)
    fake = FakeSession(response=FakeResponse(200))
    monkeypatch.setattr(callgate_service.requests, 'post', fake.post)

    result = callgate_service.place_call('9876543210')

    assert result['success'] is False
    assert result['status'] == 'skipped'
    assert 'CALLGATE_ENABLED' in result['error']
    assert fake.calls == []


def test_place_call_invalid_number(monkeypatch, store):
    fake = FakeSession(response=FakeResponse(200))
    monkeypatch.setattr(callgate_service.requests, 'post', fake.post)

    result = callgate_service.place_call('12345')

    assert result['success'] is False
    assert 'Invalid Indian mobile number' in result['error']
    assert fake.calls == []


def test_place_call_phone_offline(monkeypatch, store):
    fake = FakeSession(error=requests.ConnectionError('refused'))
    monkeypatch.setattr(callgate_service.requests, 'post', fake.post)

    result = callgate_service.place_call('9876543210')

    assert result['success'] is False
    assert result['retryable'] is True
    assert 'Cannot reach the CallGate phone' in result['error']
    # 1 try + 2 retries from CALLGATE_MAX_RETRIES
    assert len(fake.calls) == 3


def test_place_call_wrong_password(monkeypatch, store):
    fake = FakeSession(response=FakeResponse(401, 'unauthorized'))
    monkeypatch.setattr(callgate_service.requests, 'post', fake.post)

    result = callgate_service.place_call('9876543210')

    assert result['success'] is False
    assert result['retryable'] is False
    assert 'username or password' in result['error']
    assert len(fake.calls) == 1


def test_place_call_timeout(monkeypatch, store):
    fake = FakeSession(error=requests.Timeout())
    monkeypatch.setattr(callgate_service.requests, 'post', fake.post)

    result = callgate_service.place_call('9876543210')

    assert result['success'] is False
    assert result['retryable'] is True
    assert 'did not answer' in result['error']


def test_place_call_server_error_is_retryable(monkeypatch, store):
    fake = FakeSession(response=FakeResponse(503, 'busy'))
    monkeypatch.setattr(callgate_service.requests, 'post', fake.post)

    result = callgate_service.place_call('9876543210')

    assert result['success'] is False
    assert result['retryable'] is True
    assert result['http_status'] == 503


def test_configuration_problems(monkeypatch, store):
    monkeypatch.setattr(Config, 'CALLGATE_PASSWORD', '')
    problems = callgate_service.configuration_problems()
    assert any('CALLGATE_PASSWORD' in p for p in problems)


def test_quiet_hours(monkeypatch):
    monkeypatch.setattr(Config, 'CALLGATE_QUIET_START', 21)
    monkeypatch.setattr(Config, 'CALLGATE_QUIET_END', 8)

    class T:
        def __init__(self, hour):
            self.tm_hour = hour

    assert callgate_service.is_quiet_hour(T(22)) is True
    assert callgate_service.is_quiet_hour(T(3)) is True
    assert callgate_service.is_quiet_hour(T(10)) is False
    assert callgate_service.is_quiet_hour(T(20)) is False


# ---------------------------------------------------------------------------
# Queue
# ---------------------------------------------------------------------------
def test_create_call_job_once(store):
    first = call_jobs.create_call_job(11, 5, '9876543210')
    second = call_jobs.create_call_job(11, 5, '9876543210')

    assert first['created'] is True
    assert second['created'] is False
    assert first['call_id'] == second['call_id']
    assert len(store.jobs) == 1
    assert store.jobs[first['call_id']]['phone_number'] == '+919876543210'


def test_create_call_job_invalid_phone_marks_failed(store):
    result = call_jobs.create_call_job(12, 6, '12345')

    assert result['status'] == 'failed'
    row = list(store.jobs.values())[0]
    assert row['status'] == 'failed'
    assert 'Invalid Indian mobile number' in row['error_message']


def test_claim_next_job_marks_processing(store):
    created = call_jobs.create_call_job(13, 7, '9876543210')

    job = call_jobs.claim_next_job('worker-a')
    assert job['call_id'] == created['call_id']
    assert job['status'] == 'processing'
    assert job['attempt_count'] == 1
    # A second worker gets nothing: the job is already claimed.
    assert call_jobs.claim_next_job('worker-b') is None


def test_finish_job_initiated(store):
    created = call_jobs.create_call_job(14, 8, '9876543210')
    call_jobs.claim_next_job('w1')

    outcome = call_jobs.finish_job(created['call_id'],
                                  {'success': True, 'response': 'ok', 'retryable': False})

    assert outcome['status'] == 'initiated'
    row = store.jobs[created['call_id']]
    assert row['status'] == 'initiated'
    assert row['completed_at'] is not None


def test_failed_job_retries_then_stops(store):
    created = call_jobs.create_call_job(15, 9, '9876543210')
    call_id = created['call_id']

    # First failure: back to the queue.
    call_jobs.claim_next_job('w1')
    first = call_jobs.finish_job(call_id, {'success': False, 'error': 'offline',
                                          'retryable': True})
    assert first['status'] == 'pending'
    assert first['will_retry'] is True

    # Make the retry due now.
    store.jobs[call_id]['next_attempt_at'] = datetime.now() - timedelta(seconds=1)
    call_jobs.claim_next_job('w2')
    second = call_jobs.finish_job(call_id, {'success': False, 'error': 'offline',
                                           'retryable': True})
    assert second['status'] == 'pending'

    store.jobs[call_id]['next_attempt_at'] = datetime.now() - timedelta(seconds=1)
    call_jobs.claim_next_job('w3')
    third = call_jobs.finish_job(call_id, {'success': False, 'error': 'offline',
                                          'retryable': True})
    # CALLGATE_MAX_RETRIES=2 -> three attempts, then failed.
    assert third['status'] == 'failed'
    assert third['will_retry'] is False


def test_requeue_failed_job(store):
    row = store.add(appointment_id=16, patient_id=1, phone_number='+919876543210',
                    status='failed', attempt_count=3, error_message='offline')

    result = call_jobs.requeue_job(row['call_id'], 'admin')

    assert result['success'] is True
    assert store.jobs[row['call_id']]['status'] == 'pending'
    assert store.jobs[row['call_id']]['attempt_count'] == 0
    assert store.jobs[row['call_id']]['error_message'] is None


def test_requeue_job_ignores_pending(store):
    row = store.add(appointment_id=17, phone_number='+919876543210', status='pending')
    result = call_jobs.requeue_job(row['call_id'])
    assert result['success'] is False


def test_requeue_job_missing(store):
    assert call_jobs.requeue_job(999)['success'] is False


def test_worker_restart_returns_stuck_job_to_queue(store):
    row = store.add(appointment_id=18, phone_number='+919876543210',
                    status='processing', attempt_count=1,
                    started_at=datetime.now() - timedelta(hours=2))

    moved = call_jobs.requeue_stale_jobs()

    assert moved == 1
    assert store.jobs[row['call_id']]['status'] == 'pending'


def test_process_pending_jobs_sends_one_call(store, monkeypatch):
    monkeypatch.setattr(callgate_service, 'is_quiet_hour', lambda *a, **k: False)
    sent = []

    def fake_place(phone, call_type=None):
        sent.append(phone)
        return {'success': True, 'status': 'initiated', 'response': 'ok',
                'retryable': False, 'error': None, 'phone': phone}

    monkeypatch.setattr(callgate_service, 'place_call', fake_place)
    call_jobs.create_call_job(19, 2, '9876543210')

    summary = call_jobs.process_pending_jobs(limit=5)

    assert summary['processed'] == 1
    assert summary['initiated'] == 1
    assert sent == ['+919876543210']


def test_process_pending_jobs_skips_quiet_hours(store, monkeypatch):
    monkeypatch.setattr(callgate_service, 'is_quiet_hour', lambda *a, **k: True)
    call_jobs.create_call_job(20, 3, '9876543210')

    summary = call_jobs.process_pending_jobs(limit=5)

    assert summary['processed'] == 0
    assert 'Quiet hours' in summary['skipped']


def test_process_pending_jobs_disabled(store, monkeypatch):
    monkeypatch.setattr(Config, 'CALLGATE_ENABLED', False)
    summary = call_jobs.process_pending_jobs(limit=5)
    assert summary['skipped'] == 'CALLGATE_ENABLED is 0'
