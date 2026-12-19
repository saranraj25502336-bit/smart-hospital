"""Tests for the shared appointment service and access control."""
from datetime import datetime, timedelta
from unittest.mock import MagicMock, patch

import pytest

from services import appointments as svc


def _future_monday(now=None):
    now = now or svc.hospital_now()
    d = now.date() + timedelta(days=1)
    while d.weekday() != 0:
        d += timedelta(days=1)
    return d


DOCTOR = {
    'doctor_id': 1, 'name': 'Dr. Rajesh Sharma', 'is_active': 1,
    'available_days': 'Monday,Tuesday,Wednesday,Thursday,Friday',
    'available_time': '09:00-12:00',
}


class TestSlotValidation:
    def _validate(self, date_str, time_str, booked=None, schedules=None, leave=None):
        with patch.object(svc, 'get_doctor_by_id', return_value=DOCTOR), \
             patch.object(svc, 'get_doctor_schedules', return_value=schedules or []), \
             patch.object(svc, 'get_booked_times', return_value=booked or []), \
             patch.object(svc, 'get_doctor_leave_dates', return_value=leave or []):
            return svc.validate_slot(1, date_str, time_str)

    def test_accepts_scheduled_free_slot(self):
        d = _future_monday()
        res = self._validate(d.isoformat(), '10:00')
        assert res['ok'] is True and res['time'] == '10:00'

    def test_rejects_past_date(self):
        d = svc.hospital_now().date() - timedelta(days=1)
        assert self._validate(d.isoformat(), '10:00')['code'] == 'date_past'

    def test_rejects_non_working_day(self):
        now = svc.hospital_now()
        sunday = now.date() + timedelta(days=1)
        while sunday.weekday() != 6:
            sunday += timedelta(days=1)
        assert self._validate(sunday.isoformat(), '10:00')['code'] == 'date_not_working'

    def test_rejects_unaligned_or_outside_slot(self):
        d = _future_monday()
        assert self._validate(d.isoformat(), '10:15')['code'] == 'slot_not_available'
        assert self._validate(d.isoformat(), '15:00')['code'] == 'slot_not_available'
        assert self._validate(d.isoformat(), 'not-a-time')['code'] == 'bad_time'

    def test_rejects_taken_slot(self):
        d = _future_monday()
        res = self._validate(d.isoformat(), '10:00', booked=['10:00:00'])
        assert res['ok'] is False and res['code'] == 'slot_taken' and res['status'] == 409

    def test_rejects_doctor_leave(self):
        d = _future_monday()
        res = self._validate(d.isoformat(), '10:00', leave=[d.isoformat()])
        assert res['ok'] is False and res['code'] == 'doctor_leave'

    def test_doctor_schedule_table_wins(self):
        d = _future_monday()
        rows = [{'week_day': 'Monday', 'start_time': '14:00:00', 'end_time': '16:00:00'}]
        assert self._validate(d.isoformat(), '14:00', schedules=rows)['ok'] is True
        assert self._validate(d.isoformat(), '10:00', schedules=rows)['code'] == 'slot_not_available'


class TestBookingService:
    def test_books_after_validation(self):
        d = _future_monday()
        with patch.object(svc, 'get_doctor_by_id', return_value=DOCTOR), \
             patch.object(svc, 'get_doctor_schedules', return_value=[]), \
             patch.object(svc, 'get_booked_times', return_value=[]), \
             patch.object(svc, 'get_doctor_leave_dates', return_value=[]), \
             patch.object(svc, 'book_appointment_atomic',
                          return_value={'ok': True, 'appointment_id': 55}) as book, \
             patch.object(svc, 'get_appointment_by_id',
                          return_value={'appointment_id': 55, 'status': 'pending'}):
            res = svc.book_for_patient(7, 1, d.isoformat(), '10:00', 'fever',
                                       channel='web')
        assert res['ok'] is True and res['appointment_id'] == 55
        kwargs = book.call_args.kwargs
        assert kwargs['patient_id'] == 7 and kwargs['appointment_time'] == '10:00'
        assert kwargs['actor_type'] == 'patient' and kwargs['channel'] == 'web'

    def test_never_calls_database_for_invalid_slot(self):
        d = _future_monday()
        with patch.object(svc, 'get_doctor_by_id', return_value=DOCTOR), \
             patch.object(svc, 'get_doctor_schedules', return_value=[]), \
             patch.object(svc, 'get_booked_times', return_value=['10:00']), \
             patch.object(svc, 'get_doctor_leave_dates', return_value=[]), \
             patch.object(svc, 'book_appointment_atomic') as book:
            res = svc.book_for_patient(7, 1, d.isoformat(), '10:00')
        assert res['ok'] is False and res['code'] == 'slot_taken'
        book.assert_not_called()

    def test_requires_patient(self):
        res = svc.book_for_patient(None, 1, '2030-01-07', '10:00')
        assert res['ok'] is False and res['status'] == 401


class _FakeCursor:
    def __init__(self, row):
        self.row = row
        self.executed = []
        self._last = None

    def execute(self, sql, params=None):
        self.executed.append((sql, params))
        up = sql.strip().upper()
        if up.startswith('SELECT APPOINTMENT_ID, PATIENT_ID'):
            self._last = self.row
        elif 'FROM APPOINTMENTS' in up and 'FOR UPDATE' in up:
            self._last = None

    def fetchone(self):
        return self._last

    def close(self):
        pass


class _FakeConn:
    def __init__(self, cursor):
        self.cursor_obj = cursor
        self.committed = False
        self.rolled_back = False

    def start_transaction(self):
        pass

    def cursor(self, **kwargs):
        return self.cursor_obj

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        pass


class TestCancelAndReschedule:
    def test_cancel_other_patients_appointment_forbidden(self):
        row = {'appointment_id': 5, 'patient_id': 99, 'status': 'pending'}
        cur = _FakeCursor(row)
        conn = _FakeConn(cur)
        with patch.object(svc, '_get_live_connection', return_value=conn):
            res = svc.cancel_for_patient(7, 5)
        assert res['ok'] is False and res['status'] == 403
        assert conn.rolled_back is True and conn.committed is False

    def test_cancel_own_appointment_updates_status(self):
        row = {'appointment_id': 5, 'patient_id': 7, 'status': 'pending'}
        cur = _FakeCursor(row)
        conn = _FakeConn(cur)
        with patch.object(svc, '_get_live_connection', return_value=conn), \
             patch.object(svc, 'get_appointment_by_id', return_value={'appointment_id': 5}):
            res = svc.cancel_for_patient(7, 5)
        assert res['ok'] is True and conn.committed is True
        sqls = ' '.join(s for s, _ in cur.executed)
        assert "status = 'cancelled'" in sqls

    def test_reschedule_other_patient_forbidden(self):
        with patch.object(svc, 'get_appointment_by_id',
                          return_value={'appointment_id': 5, 'patient_id': 99,
                                        'doctor_id': 1, 'status': 'approved',
                                        'appointment_date': '2030-01-07'}):
            res = svc.reschedule_for_patient(7, 5, '2030-01-14', '10:00')
        assert res['ok'] is False and res['status'] == 403

    def test_reschedule_updates_date_and_time(self):
        d = _future_monday()
        appt = {'appointment_id': 5, 'patient_id': 7, 'doctor_id': 1,
                'status': 'approved', 'appointment_date': d.isoformat(),
                'appointment_time': '09:00'}
        row = {'appointment_id': 5, 'patient_id': 7, 'doctor_id': 1, 'status': 'approved'}
        cur = _FakeCursor(row)
        conn = _FakeConn(cur)
        with patch.object(svc, 'get_appointment_by_id', return_value=appt), \
             patch.object(svc, 'get_doctor_by_id', return_value=DOCTOR), \
             patch.object(svc, 'get_doctor_schedules', return_value=[]), \
             patch.object(svc, 'get_booked_times', return_value=[]), \
             patch.object(svc, 'get_doctor_leave_dates', return_value=[]), \
             patch.object(svc, '_get_live_connection', return_value=conn), \
             patch.object(svc, '_booked_for_other', return_value=set()):
            res = svc.reschedule_for_patient(7, 5, d.isoformat(), '10:00')
        assert res['ok'] is True
        assert res['time'] == '10:00'
        assert conn.committed is True


class TestEndpointAccessControl:
    def test_patient_cannot_read_other_appointment(self, client):
        with client.session_transaction() as sess:
            sess['patient_id'] = 7
        with patch('app.get_appointment_by_id', return_value={
                'appointment_id': 5, 'patient_id': 99, 'doctor_id': 1}):
            resp = client.get('/api/appointment/5')
        assert resp.status_code == 403

    def test_my_appointments_only_returns_own(self, client):
        with client.session_transaction() as sess:
            sess['patient_id'] = 7
        with patch('app.get_patient_appointments', return_value=[{'appointment_id': 1}]):
            resp = client.get('/api/my-appointments')
        assert resp.status_code == 200
        assert resp.get_json()['appointments'] == [{'appointment_id': 1}]

    def test_reschedule_other_patient_forbidden(self, client):
        with client.session_transaction() as sess:
            sess['patient_id'] = 7
        with patch('app.appointment_service.reschedule_for_patient',
                   return_value={'ok': False, 'code': 'forbidden',
                                 'message': 'No access', 'status': 403}) as resched:
            resp = client.post('/reschedule-appointment', json={
                'appointment_id': 5, 'appointment_date': '2030-01-07',
                'appointment_time': '10:00'})
        assert resp.status_code == 403
        assert resched.call_args[0][0] == 7

    def test_doctor_cannot_update_other_doctors_appointment(self, client):
        with client.session_transaction() as sess:
            sess['doctor_id'] = 1
        with patch('app.get_appointment_by_id', return_value={
                'appointment_id': 5, 'doctor_id': 2, 'patient_id': 7, 'status': 'pending'}):
            resp = client.post('/update-appointment-status',
                               json={'appointment_id': 5, 'status': 'approved'})
        assert resp.status_code == 403

    def test_department_and_slot_endpoints(self, client):
        d = _future_monday()
        with patch.object(svc, 'get_departments', return_value=[
                {'department_id': 1, 'name': 'Cardiology', 'doctor_id': 1}]):
            r = client.get('/api/departments')
        assert r.status_code == 200 and r.get_json()['departments'][0]['name'] == 'Cardiology'
        with patch.object(svc, 'get_doctor_by_id', return_value=DOCTOR), \
             patch.object(svc, 'get_doctor_schedules', return_value=[]), \
             patch.object(svc, 'get_booked_times', return_value=[]), \
             patch.object(svc, 'get_doctor_leave_dates', return_value=[]):
            r2 = client.get('/api/doctors/1/slots?date=' + d.isoformat())
        assert r2.status_code == 200 and '10:00' in r2.get_json()['slots']
