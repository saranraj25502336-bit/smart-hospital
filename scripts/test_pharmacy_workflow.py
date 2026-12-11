# -*- coding: utf-8 -*-
"""End-to-end test of the doctor prescription + pharmacy workflow.

Run: python scripts/test_pharmacy_workflow.py
Creates one real (test) prescription, dispenses it partially and fully, and
checks stock, queue clearing, duplicate protection and access control.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import app
from database import Database

PATIENT_ID = 6
results = []


def check(name, condition, detail=''):
    results.append((name, bool(condition), detail))
    print(('PASS ' if condition else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def login_doctor(client):
    with client.session_transaction() as s:
        s['doctor_id'] = 1
        s['doctor_name'] = 'Dr. Rajesh Sharma'
    client.get('/doctor/patient/%s' % PATIENT_ID)
    with client.session_transaction() as s:
        return s.get('_csrf_token')


def login_pharmacist(client):
    r = client.post('/pharmacy-login', json={'email': 'pharmacist@medicare.ai', 'password': 'pharmacy123'})
    check('pharmacist login', r.status_code == 200 and r.get_json().get('success'), str(r.get_json()))
    client.get('/pharmacy')
    with client.session_transaction() as s:
        return s.get('_csrf_token'), s.get('pharmacist_id')


def main():
    db = Database()
    medicines = db.fetch_all("SELECT * FROM medicines ORDER BY medicine_id LIMIT 2")
    med1, med2 = medicines[0], medicines[1]
    batch1 = db.fetch_one("SELECT * FROM medicine_batches WHERE medicine_id=%s AND quantity_available>10", (med1['medicine_id'],))
    batch2 = db.fetch_one("SELECT * FROM medicine_batches WHERE medicine_id=%s AND quantity_available>10", (med2['medicine_id'],))
    if not (batch1 and batch2):
        print('Need seeded stock before running this test.')
        return 1
    stock1, stock2 = batch1['quantity_available'], batch2['quantity_available']

    doctor = app.test_client()
    csrf = login_doctor(doctor)

    # 1. Doctor saves a draft with two medicines.
    draft = doctor.post('/api/doctor/prescriptions', json={
        'csrf_token': csrf, 'patient_id': PATIENT_ID,
        'chief_complaint': 'Fever and sore throat for 3 days',
        'symptoms': 'Fever 101F, throat pain', 'diagnosis': 'Acute pharyngitis',
        'clinical_notes': 'No breathing difficulty',
        'follow_up_date': None,
        'vitals': {'bp': '120/80', 'pulse': '88', 'temp': '101'},
        'items': [
            {'medicine_id': med1['medicine_id'], 'medicine_name': med1['name'], 'strength': med1['strength'],
             'dosage': '1 tablet', 'route': 'Oral', 'frequency': '1-0-1', 'duration_days': 3, 'quantity': 6},
            {'medicine_id': med2['medicine_id'], 'medicine_name': med2['name'], 'strength': med2['strength'],
             'dosage': '1 tablet', 'route': 'Oral', 'frequency': '0-0-1', 'duration_days': 3, 'quantity': 3},
        ]
    })
    d = draft.get_json()
    check('save draft', draft.status_code == 200 and d.get('success'), str(d))
    rx_id, rx_no = d['prescription_id'], d['prescription_no']

    # 2. Finalize and check it lands in the pharmacy queue.
    fin = doctor.post('/api/doctor/prescriptions/%s/finalize' % rx_id,
                      json={'csrf_token': csrf, 'idempotency_key': 'finalize-%s' % rx_id})
    check('finalize', fin.get_json().get('success'), str(fin.get_json()))
    again = doctor.post('/api/doctor/prescriptions/%s/finalize' % rx_id,
                        json={'csrf_token': csrf, 'idempotency_key': 'finalize-%s-again' % rx_id})
    check('finalize is idempotent', again.get_json().get('already_finalized'), str(again.get_json()))

    row = db.fetch_one("SELECT * FROM prescriptions WHERE prescription_id=%s", (rx_id,))
    check('status is PENDING_PHARMACY', row['status'] == 'PENDING_PHARMACY', row['status'])
    check('linked to medical record', bool(row['record_id']))

    # 2b. Unauthorized access is refused.
    anon = app.test_client()
    check('anonymous pharmacy API blocked', anon.get('/api/pharmacy/prescriptions').status_code == 401)

    # 3. Pharmacist sees it in the pending queue.
    ph = app.test_client()
    pcsrf, pharmacist_id = login_pharmacist(ph)
    queue = ph.get('/api/pharmacy/prescriptions').get_json()['prescriptions']
    check('appears in pharmacy queue', any(r['prescription_id'] == rx_id for r in queue))

    # 3b. Cannot dispense before identity verification.
    no_verify = ph.post('/api/pharmacy/dispense', json={
        'csrf_token': pcsrf, 'prescription_id': rx_id,
        'items': [{'item_id': 0, 'batch_id': batch1['batch_id'], 'quantity': 1}]
    })
    check('dispense blocked before verification', no_verify.status_code == 403, no_verify.get_json().get('message'))

    # 4. Identify + verify the patient (phone last 4).
    ids = ph.get('/api/pharmacy/identify?method=id&value=%s' % PATIENT_ID).get_json()
    check('identify by patient ID', ids.get('success'), str(ids))
    verify = ph.post('/api/pharmacy/verify', json={'csrf_token': pcsrf, 'patient_id': PATIENT_ID, 'value': '0001'})
    check('verify second identifier', verify.get_json().get('success'), str(verify.get_json()))
    bad = ph.post('/api/pharmacy/verify', json={'csrf_token': pcsrf, 'patient_id': PATIENT_ID, 'value': '9999'})
    check('wrong identifier rejected', not bad.get_json().get('success'))

    items = db.fetch_all("SELECT * FROM prescription_items WHERE prescription_id=%s ORDER BY item_id", (rx_id,))
    item1, item2 = items

    # 5. Partial handover: all of item 1, one of item 2.
    part = ph.post('/api/pharmacy/dispense', json={
        'csrf_token': pcsrf, 'prescription_id': rx_id, 'idempotency_key': 'test-partial-%s' % rx_id,
        'items': [
            {'item_id': item1['item_id'], 'batch_id': batch1['batch_id'], 'quantity': item1['quantity']},
            {'item_id': item2['item_id'], 'batch_id': batch2['batch_id'], 'quantity': 1},
        ]
    })
    pd = part.get_json()
    check('partial dispense accepted', pd.get('success') and pd.get('status') == 'PARTIALLY_DISPENSED', str(pd))
    rx_now = db.fetch_one("SELECT * FROM prescriptions WHERE prescription_id=%s", (rx_id,))
    check('partial status stored', rx_now['status'] == 'PARTIALLY_DISPENSED', rx_now['status'])
    check('stock deducted once', db.fetch_one("SELECT quantity_available FROM medicine_batches WHERE batch_id=%s", (batch1['batch_id'],))['quantity_available'] == stock1 - item1['quantity'])
    check('outstanding item still pending', db.fetch_one("SELECT dispensed_qty FROM prescription_items WHERE item_id=%s", (item2['item_id'],))['dispensed_qty'] == 1)

    # 6. Duplicate submission must not deduct twice.
    dup = ph.post('/api/pharmacy/dispense', json={
        'csrf_token': pcsrf, 'prescription_id': rx_id, 'idempotency_key': 'test-partial-%s' % rx_id,
        'items': [
            {'item_id': item1['item_id'], 'batch_id': batch1['batch_id'], 'quantity': item1['quantity']},
            {'item_id': item2['item_id'], 'batch_id': batch2['batch_id'], 'quantity': 1},
        ]
    })
    check('duplicate handover blocked', dup.get_json().get('duplicate'))
    check('stock unchanged after duplicate', db.fetch_one("SELECT quantity_available FROM medicine_batches WHERE batch_id=%s", (batch1['batch_id'],))['quantity_available'] == stock1 - item1['quantity'])

    # 7. Finish the remaining quantity.
    finish = ph.post('/api/pharmacy/dispense', json={
        'csrf_token': pcsrf, 'prescription_id': rx_id, 'idempotency_key': 'test-final-%s' % rx_id,
        'items': [{'item_id': item2['item_id'], 'batch_id': batch2['batch_id'], 'quantity': item2['quantity'] - 1}]
    })
    fd = finish.get_json()
    check('final handover completes', fd.get('success') and fd.get('complete') and fd.get('status') == 'DISPENSED', str(fd))

    # 8. Queue cleared, history kept.
    queue_after = ph.get('/api/pharmacy/prescriptions').get_json()['prescriptions']
    check('cleared from active queue', not any(r['prescription_id'] == rx_id for r in queue_after))
    dispensed_row = db.fetch_one("SELECT * FROM prescriptions WHERE prescription_id=%s", (rx_id,))
    check('kept in permanent history', dispensed_row['status'] == 'DISPENSED' and bool(dispensed_row['dispensed_at']))
    check('all quantities dispensed', db.fetch_one("SELECT SUM(dispensed_qty) AS d, SUM(quantity) AS q FROM prescription_items WHERE prescription_id=%s", (rx_id,))['d'] == 6 + 3)

    # 9. Patient history and dashboard.
    patient = app.test_client()
    with patient.session_transaction() as s:
        s['patient_id'] = PATIENT_ID
        s['patient_name'] = 'Test Patient'
    dash = patient.get('/dashboard')
    check('patient dashboard shows prescription', rx_no in dash.get_data(as_text=True))
    errs = db.fetch_one("SELECT COUNT(*) AS c FROM dispensing_transactions WHERE prescription_id=%s", (rx_id,))
    check('dispensing history rows kept', errs['c'] == 2, str(errs))

    # 10. Existing pages still load.
    check('doctor console loads', doctor.get('/doctor').status_code == 200)
    check('pharmacy inventory loads', ph.get('/pharmacy/inventory').status_code == 200)
    check('pharmacy history loads', ph.get('/pharmacy/history').status_code == 200)
    check('pharmacy reports loads', ph.get('/pharmacy/reports').status_code == 200)
    check('pharmacy collect loads', ph.get('/pharmacy/collect').status_code == 200)

    print('\nPrescription used for this test: %s (id %s)' % (rx_no, rx_id))
    failed = [r for r in results if not r[1]]
    print('%d checks, %d failed' % (len(results), len(failed)))
    return 0 if not failed else 2


if __name__ == '__main__':
    sys.exit(main())
