# -*- coding: utf-8 -*-
"""Appointment approval integration and call-log access rules.

All database helpers and the CallGate client are patched: no real patient row
is changed and no real call is made.
"""
from unittest.mock import patch

import pytest

from config import Config

APPOINTMENT = {
    'appointment_id': 7,
    'patient_id': 3,
    'doctor_id': 1,
    'patient_phone': '9876543210',
    'status': 'pending',
    'doctor_name': 'Dr Test',
}


@pytest.fixture
def doctor_client(app):
    client = app.test_client()
    with client.session_transaction() as sess:
        sess['doctor_id'] = 1
        sess['doctor_name'] = 'Dr Test'
    return client


@pytest.fixture
def admin_client(app):
    client = app.test_client()
    with client.session_transaction() as sess:
        sess['admin_logged_in'] = True
        sess['admin_username'] = 'admin'
        sess['_csrf_token'] = 'test-csrf-token'
    return client


@pytest.fixture(autouse=True)
def calling_on(monkeypatch):
    monkeypatch.setattr(Config, 'CALLGATE_ENABLED', True)
    monkeypatch.setattr(Config, 'CALLGATE_SYNC_PROCESS', True)


def approve(client, appointment=None, status='approved'):
    appointment = dict(appointment or APPOINTMENT)
    with patch('app.get_appointment_by_id', return_value=appointment), \
         patch('app.update_appointment_status') as update, \
         patch('app.notifier.send_appointment_status_update') as notify, \
         patch('modules.call_jobs.create_call_job',
               return_value={'created': True, 'call_id': 11, 'status': 'pending'}) as create, \
         patch('modules.call_jobs.process_pending_jobs',
               return_value={'processed': 1, 'initiated': 1, 'failed': 0, 'skipped': None}) as process:
        response = client.post('/update-appointment-status',
                               json={'appointment_id': appointment['appointment_id'],
                                     'status': status})
    return response, update, notify, create, process


def test_approved_appointment_creates_one_call_job(doctor_client):
    response, update, notify, create, process = approve(doctor_client)

    assert response.status_code == 200
    body = response.get_json()
    assert body['success'] is True
    assert body['call_result']['status'] == 'processing'
    update.assert_called_once_with(7, 'approved')
    create.assert_called_once_with(7, 3, '9876543210')
    process.assert_called_once()
    # Existing email/SMS notification still runs.
    notify.assert_called_once()


def test_approved_appointment_sends_sms_with_new_status(doctor_client):
    """The SMS must carry 'approved', not the old 'pending' status."""
    response, update, notify, create, process = approve(doctor_client)

    assert response.status_code == 200
    sent = notify.call_args[0][0]
    assert str(sent.get('status')).lower() == 'approved'
    assert sent.get('patient_phone') == '9876543210'


def test_rejected_appointment_makes_no_call(doctor_client):
    response, update, notify, create, process = approve(doctor_client, status='rejected')

    assert response.status_code == 200
    assert response.get_json()['success'] is True
    create.assert_not_called()
    process.assert_not_called()
    notify.assert_called_once()


def test_second_approval_makes_no_second_call(doctor_client):
    already = dict(APPOINTMENT, status='approved')

    response, update, notify, create, process = approve(doctor_client, appointment=already)

    assert response.status_code == 200
    assert 'call_result' not in response.get_json()
    create.assert_not_called()


def test_call_disabled_still_approves(doctor_client, monkeypatch):
    monkeypatch.setattr(Config, 'CALLGATE_ENABLED', False)

    with patch('app.get_appointment_by_id', return_value=dict(APPOINTMENT)), \
         patch('app.update_appointment_status'), \
         patch('app.notifier.send_appointment_status_update'), \
         patch('modules.call_jobs.create_call_job') as create:
        response = doctor_client.post('/update-appointment-status',
                                      json={'appointment_id': 7, 'status': 'approved'})

    assert response.status_code == 200
    body = response.get_json()
    assert body['success'] is True
    assert body['call_result']['status'] == 'disabled'
    create.assert_not_called()


def test_call_failure_does_not_break_approval(doctor_client):
    with patch('app.get_appointment_by_id', return_value=dict(APPOINTMENT)), \
         patch('app.update_appointment_status'), \
         patch('app.notifier.send_appointment_status_update'), \
         patch('modules.call_jobs.create_call_job', side_effect=RuntimeError('db down')):
        response = doctor_client.post('/update-appointment-status',
                                      json={'appointment_id': 7, 'status': 'approved'})

    assert response.status_code == 200
    body = response.get_json()
    assert body['success'] is True
    assert body['call_result']['status'] == 'failed'


def test_unknown_status_is_rejected(doctor_client):
    with patch('app.get_appointment_by_id', return_value=dict(APPOINTMENT)), \
         patch('app.update_appointment_status') as update, \
         patch('modules.call_jobs.create_call_job') as create:
        response = doctor_client.post('/update-appointment-status',
                                      json={'appointment_id': 7, 'status': 'cancelled'})

    assert response.get_json()['success'] is False
    update.assert_not_called()
    create.assert_not_called()


def test_approval_needs_doctor_login(client):
    response = client.post('/update-appointment-status',
                           json={'appointment_id': 7, 'status': 'approved'})
    assert response.status_code in (302, 401)


def test_call_log_needs_login(client):
    assert client.get('/api/calls').status_code == 401
    assert client.get('/calls').status_code == 302


def test_doctor_sees_call_log(doctor_client):
    with patch('modules.call_jobs.list_call_jobs', return_value=[]) as listing:
        response = doctor_client.get('/api/calls')

    assert response.status_code == 200
    assert response.get_json()['success'] is True
    listing.assert_called_once()
    assert listing.call_args.kwargs['doctor_id'] == 1


def test_doctor_cannot_retry_a_call(doctor_client):
    with patch('modules.call_jobs.requeue_job') as requeue:
        response = doctor_client.post('/api/calls/5/retry',
                                      json={'csrf_token': 'x'})
    assert response.status_code == 403
    requeue.assert_not_called()


def test_admin_retry_needs_csrf(admin_client):
    app = admin_client.application
    old = app.config.get('WTF_CSRF_ENABLED')
    app.config['WTF_CSRF_ENABLED'] = True
    try:
        with patch('modules.call_jobs.requeue_job') as requeue:
            response = admin_client.post('/api/calls/5/retry', json={})
    finally:
        app.config['WTF_CSRF_ENABLED'] = old
    assert response.status_code == 403
    requeue.assert_not_called()


def test_admin_can_retry_a_failed_call(admin_client):
    with patch('modules.call_jobs.requeue_job',
               return_value={'success': True, 'message': 'queued'}) as requeue, \
         patch('modules.call_jobs.process_pending_jobs',
               return_value={'processed': 1, 'initiated': 1, 'failed': 0}):
        response = admin_client.post('/api/calls/5/retry',
                                     json={'csrf_token': 'test-csrf-token'})

    assert response.status_code == 200
    assert response.get_json()['success'] is True
    requeue.assert_called_once()


def test_webhook_needs_the_shared_secret(client, monkeypatch):
    monkeypatch.setattr(Config, 'CALLGATE_WEBHOOK_SECRET', 'right-secret')

    bad = client.post('/api/calls/webhook/wrong-secret',
                      json={'event': 'call:ringing', 'payload': {'phoneNumber': '+919894612592'}})
    assert bad.status_code == 403

    with patch('modules.call_jobs.record_call_event', return_value={'call_id': 2}) as record:
        good = client.post('/api/calls/webhook/right-secret',
                           json={'event': 'call:ringing',
                                 'payload': {'phoneNumber': '+919894612592'}})
    assert good.status_code == 200
    assert good.get_json()['matched'] is True
    record.assert_called_once_with('call:ringing', '+919894612592')


def test_webhook_without_secret_is_closed(client, monkeypatch):
    monkeypatch.setattr(Config, 'CALLGATE_WEBHOOK_SECRET', '')
    response = client.post('/api/calls/webhook/anything', json={'event': 'call:started'})
    assert response.status_code == 403


def test_admin_process_now(admin_client):
    with patch('modules.call_jobs.process_pending_jobs',
               return_value={'processed': 2, 'initiated': 2, 'failed': 0}):
        response = admin_client.post('/api/calls/process-now',
                                     json={'csrf_token': 'test-csrf-token'})

    assert response.status_code == 200
    assert 'Sent 2 call(s)' in response.get_json()['message']
