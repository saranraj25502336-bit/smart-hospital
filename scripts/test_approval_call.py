# -*- coding: utf-8 -*-
"""End-to-end test: approve one appointment in the doctor panel and follow the call.

Steps:
  1. find the patient that owns the test phone number,
  2. book one new pending appointment for that patient,
  3. approve it with the doctor session (same route the doctor panel uses),
  4. wait for the call job, and print its row from MySQL,
  5. ask CallGate if a call is active (DELETE /calls -> 204) and end it.

Nothing is hidden: the script prints every answer it gets.
"""
import json
import os
import sys
import time
from datetime import datetime, timedelta

import requests

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from config import Config  # noqa: E402
from database import Database, book_appointment, get_appointment_by_id  # noqa: E402
import app as medicare_app  # noqa: E402

TEST_PHONE = sys.argv[1] if len(sys.argv) > 1 else '9894612592'


def main():
    db = Database()
    patient = db.fetch_one(
        "SELECT patient_id, name, phone FROM patients WHERE phone LIKE %s LIMIT 1",
        (f'%{TEST_PHONE[-10:]}%',),
    )
    if not patient:
        print(f'No patient has phone {TEST_PHONE}. Add the patient first.')
        return 1
    print(f'Patient: id={patient["patient_id"]} name={patient["name"]} phone={patient["phone"]}')

    doctor = db.fetch_one(
        "SELECT doctor_id, name FROM doctors WHERE is_active = 1 ORDER BY doctor_id LIMIT 1"
    )
    if not doctor:
        print('No active doctor.')
        return 1
    print(f'Doctor: id={doctor["doctor_id"]} name={doctor["name"]}')

    slot = (datetime.now() + timedelta(hours=2)).replace(second=0, microsecond=0)
    appointment_id = book_appointment(
        patient['patient_id'], doctor['doctor_id'],
        slot.strftime('%Y-%m-%d'), slot.strftime('%H:%M:%S'), 'CallGate end-to-end test')
    print(f'New appointment id={appointment_id} at {slot}')

    client = medicare_app.app.test_client()
    with client.session_transaction() as sess:
        sess['doctor_id'] = doctor['doctor_id']
        sess['doctor_name'] = doctor['name']

    response = client.post('/update-appointment-status',
                           json={'appointment_id': appointment_id, 'status': 'approved'})
    print(f'POST /update-appointment-status -> HTTP {response.status_code}')
    print(json.dumps(response.get_json(), indent=2, default=str))

    print('--- call_jobs row ---')
    row = None
    for _ in range(12):
        time.sleep(1)
        row = db.fetch_one(
            "SELECT call_id, appointment_id, patient_id, phone_number, call_type, status, "
            "attempt_count, provider_response, error_message, last_attempt_at, completed_at, "
            "created_at, updated_at FROM call_jobs WHERE appointment_id = %s", (appointment_id,))
        if row and row.get('status') in ('accepted', 'dialing', 'ringing', 'failed', 'skipped'):
            break
    print(json.dumps(row, indent=2, default=str))

    print('--- is a call active on the phone? ---')
    for wait in (2, 5):
        time.sleep(wait)
        try:
            check = requests.delete(f'{Config.CALLGATE_BASE_URL}/calls',
                                    auth=(Config.CALLGATE_USERNAME, Config.CALLGATE_PASSWORD),
                                    timeout=10)
        except requests.RequestException as exc:
            print(f'CallGate not reachable: {exc.__class__.__name__}')
            break
        if check.status_code == 204:
            print(f'DELETE /calls -> 204: a call was active on the phone (+{wait}s). The phone dialled.')
            break
        print(f'DELETE /calls -> {check.status_code}: no call on the phone (+{wait}s).')

    final = db.fetch_one(
        "SELECT call_id, status, attempt_count, error_message, updated_at "
        "FROM call_jobs WHERE appointment_id = %s", (appointment_id,))
    print('--- final call_jobs row ---')
    print(json.dumps(final, indent=2, default=str))
    print(f'Appointment {appointment_id} status now: '
          f'{(get_appointment_by_id(appointment_id) or {}).get("status")}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
