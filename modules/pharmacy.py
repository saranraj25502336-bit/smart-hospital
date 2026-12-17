# -*- coding: utf-8 -*-
"""Doctor prescriptions and pharmacy management.

Reuses the existing MediCare AI authentication (doctor session), patient
records (patients, medical_records, appointments, departments) and the
existing face recognition service. Adds the medicine catalogue, prescription
headers/items, batch stock, dispensing transactions and a pharmacist role.

Every stock change is written in one MySQL transaction with its dispensing
records, so stock and history can never disagree.
"""
import hashlib
import json
import random
import string
from datetime import datetime, timedelta
from functools import wraps

import bcrypt
import mysql.connector
from flask import (Blueprint, jsonify, redirect, render_template, request,
                   session, url_for)

from database import Database, _get_pool, get_patient_by_id, log_audit_row
from modules.security import csrf_required

pharmacy_bp = Blueprint('pharmacy', __name__)

# ---------------------------------------------------------------------------
# Lifecycle
# ---------------------------------------------------------------------------
DRAFT = 'DRAFT'
PENDING = 'PENDING_PHARMACY'
PREPARING = 'PREPARING'
READY = 'READY_FOR_COLLECTION'
PARTIAL = 'PARTIALLY_DISPENSED'
DISPENSED = 'DISPENSED'
CANCELLED = 'CANCELLED'

ACTIVE_STATUSES = (PENDING, PREPARING, READY, PARTIAL)
STATUS_LABELS = {
    DRAFT: 'Draft',
    PENDING: 'Pending pharmacy',
    PREPARING: 'Preparing',
    READY: 'Ready for collection',
    PARTIAL: 'Partially dispensed',
    DISPENSED: 'Dispensed',
    CANCELLED: 'Cancelled',
}


# ---------------------------------------------------------------------------
# Access control
# ---------------------------------------------------------------------------
def _is_pharmacist():
    # 0 means a signed-in administrator using the pharmacy, so compare to None.
    return session.get('pharmacist_id') is not None


def _is_staff():
    return bool(session.get('doctor_id') or session.get('admin_logged_in')
                or session.get('pharmacist_id'))


def pharmacist_required(api=False):
    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            if not _is_pharmacist():
                if api:
                    return jsonify({'success': False, 'message': 'Pharmacist login required.'}), 401
                return redirect(url_for('pharmacy.login'))
            return f(*args, **kwargs)
        return wrapper
    return decorator


def doctor_api_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if not session.get('doctor_id'):
            return jsonify({'success': False, 'message': 'Doctor login required.'}), 401
        return f(*args, **kwargs)
    return wrapper


def admin_api_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if not session.get('admin_logged_in'):
            return jsonify({'success': False, 'message': 'Admin login required.'}), 401
        return f(*args, **kwargs)
    return wrapper


def _audit(action, entity_type=None, entity_id=None, details=''):
    role = ('pharmacist' if session.get('pharmacist_id')
            else 'doctor' if session.get('doctor_id')
            else 'admin' if session.get('admin_logged_in') else 'system')
    user_id = session.get('pharmacist_id') or session.get('doctor_id') or 0
    try:
        log_audit_row(role, user_id, action, entity_type, entity_id, details,
                      (request.headers.get('X-Forwarded-For') or request.remote_addr or '')[:45])
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def _conn():
    return _get_pool().get_connection()


def _new_no(prefix):
    stamp = datetime.now().strftime('%Y%m%d')
    suffix = ''.join(random.choices(string.digits, k=4))
    return f'{prefix}-{stamp}-{suffix}'


def _fmt(value):
    if value is None:
        return ''
    if isinstance(value, (datetime,)):
        return value.strftime('%Y-%m-%d %H:%M')
    if hasattr(value, 'strftime'):
        try:
            return value.strftime('%Y-%m-%d')
        except Exception:
            return str(value)
    return str(value)


def _rx_items(prescription_id):
    db = Database()
    return db.fetch_all(
        "SELECT pi.*, m.generic_name, m.dosage_form "
        "FROM prescription_items pi LEFT JOIN medicines m ON pi.medicine_id = m.medicine_id "
        "WHERE pi.prescription_id = %s ORDER BY pi.item_id", (prescription_id,)
    ) or []


def _batch_options(medicine_id):
    db = Database()
    return db.fetch_all(
        "SELECT batch_id, batch_number, expiry_date, quantity_available "
        "FROM medicine_batches WHERE medicine_id = %s AND quantity_available > 0 "
        "AND expiry_date >= CURDATE() ORDER BY expiry_date ASC", (medicine_id,)
    ) or []


def get_patient_prescriptions(patient_id, limit=30):
    """Prescription history for the patient dashboard (with dispensed lines)."""
    db = Database()
    rows = db.fetch_all(
        "SELECT rx.*, d.name AS doctor_name, dep.name AS department_name, "
        "(SELECT dt.created_at FROM dispensing_transactions dt "
        " WHERE dt.prescription_id = rx.prescription_id ORDER BY dt.dispense_id DESC LIMIT 1) AS collected_at, "
        "(SELECT dt.pharmacist_name FROM dispensing_transactions dt "
        " WHERE dt.prescription_id = rx.prescription_id ORDER BY dt.dispense_id DESC LIMIT 1) AS pharmacist_name "
        "FROM prescriptions rx "
        "LEFT JOIN doctors d ON rx.doctor_id = d.doctor_id "
        "LEFT JOIN departments dep ON rx.department_id = dep.department_id "
        "WHERE rx.patient_id = %s AND rx.status <> %s "
        "ORDER BY rx.created_at DESC LIMIT %s",
        (patient_id, DRAFT, int(limit)),
    ) or []
    for row in rows:
        row['items'] = _rx_items(row['prescription_id'])
        row['status_label'] = STATUS_LABELS.get(row['status'], row['status'])
        row['created_at'] = _fmt(row.get('created_at'))
        row['collected_at'] = _fmt(row.get('collected_at'))
    return rows


def _rx_summary(row):
    row['created_at'] = _fmt(row.get('created_at'))
    row['finalized_at'] = _fmt(row.get('finalized_at'))
    row['status_label'] = STATUS_LABELS.get(row['status'], row['status'])
    return row


def _pending_list(limit=None, search=None, statuses=None):
    db = Database()
    statuses = statuses or ACTIVE_STATUSES
    ph = ','.join(['%s'] * len(statuses))
    sql = (
        "SELECT rx.*, p.name AS patient_name, p.patient_id, p.phone AS patient_phone, "
        "d.name AS doctor_name, dep.name AS department_name "
        "FROM prescriptions rx "
        "JOIN patients p ON rx.patient_id = p.patient_id "
        "LEFT JOIN doctors d ON rx.doctor_id = d.doctor_id "
        "LEFT JOIN departments dep ON rx.department_id = dep.department_id "
        f"WHERE rx.status IN ({ph}) "
    )
    params = list(statuses)
    if search:
        sql += ("AND (rx.prescription_no LIKE %s OR p.name LIKE %s OR p.phone LIKE %s "
                "OR CAST(p.patient_id AS CHAR) = %s) ")
        like = f'%{search}%'
        params += [like, like, like, search]
    sql += "ORDER BY rx.created_at ASC"
    if limit:
        sql += " LIMIT %s"
        params.append(int(limit))
    rows = db.fetch_all(sql, tuple(params)) or []
    for row in rows:
        _rx_summary(row)
        row['items'] = _rx_items(row['prescription_id'])
    return rows


def _low_stock():
    db = Database()
    return db.fetch_all(
        "SELECT m.medicine_id, m.name, m.strength, m.dosage_form, m.reorder_level, "
        "COALESCE(SUM(b.quantity_available), 0) AS stock "
        "FROM medicines m LEFT JOIN medicine_batches b ON b.medicine_id = m.medicine_id "
        "WHERE m.is_active = 1 GROUP BY m.medicine_id "
        "HAVING stock <= m.reorder_level ORDER BY stock ASC, m.name ASC"
    ) or []


# ---------------------------------------------------------------------------
# Pharmacist login
# ---------------------------------------------------------------------------
@pharmacy_bp.route('/pharmacy-login', methods=['GET', 'POST'])
def login():
    if request.method == 'POST':
        data = request.get_json(silent=True) or {}
        email = (data.get('email') or '').strip().lower()
        password = data.get('password') or ''
        if not email or not password:
            return jsonify({'success': False, 'message': 'Email and password are required.'})
        # Administrator credentials also open the pharmacy.
        import hmac as _hmac
        import os as _os
        admin_user = (_os.environ.get('ADMIN_USERNAME') or '').strip().lower()
        admin_pass = _os.environ.get('ADMIN_PASSWORD') or ''
        if (admin_user and admin_pass
                and _hmac.compare_digest(email, admin_user)
                and _hmac.compare_digest(password, admin_pass)):
            session.clear()
            session['pharmacist_id'] = 0
            session['pharmacist_name'] = 'Administrator'
            session['pharmacy_admin_access'] = True
            _audit('pharmacy_admin_login', 'pharmacist', 0)
            return jsonify({'success': True, 'message': 'Login successful'})

        db = Database()
        row = db.fetch_one(
            "SELECT * FROM pharmacists WHERE LOWER(email) = %s AND is_active = 1", (email,)
        )
        if not row or not row.get('password'):
            return jsonify({'success': False, 'message': 'Invalid email or password.'})
        try:
            ok = bcrypt.checkpw(password.encode('utf-8'), row['password'].encode('utf-8'))
        except ValueError:
            ok = False
        if not ok:
            return jsonify({'success': False, 'message': 'Invalid email or password.'})
        session.clear()
        session['pharmacist_id'] = row['pharmacist_id']
        session['pharmacist_name'] = row['name']
        _audit('pharmacist_login', 'pharmacist', row['pharmacist_id'])
        return jsonify({'success': True, 'message': 'Login successful'})
    return render_template('pharmacy_login.html')


@pharmacy_bp.route('/pharmacy-logout')
def logout():
    session.clear()
    return redirect(url_for('pharmacy.login'))


# ---------------------------------------------------------------------------
# Pages
# ---------------------------------------------------------------------------
@pharmacy_bp.route('/pharmacy')
@pharmacist_required()
def overview():
    db = Database()
    stats = db.fetch_one(
        "SELECT COUNT(*) AS total_today, "
        "SUM(status = 'PENDING_PHARMACY') AS pending, "
        "SUM(status = 'PREPARING') AS preparing, "
        "SUM(status = 'READY_FOR_COLLECTION') AS ready, "
        "SUM(status = 'PARTIALLY_DISPENSED') AS partial, "
        "SUM(status = 'DISPENSED') AS dispensed "
        "FROM prescriptions WHERE DATE(created_at) = CURDATE()"
    ) or {}
    for key in ('total_today', 'pending', 'preparing', 'ready', 'partial', 'dispensed'):
        stats[key] = int(stats.get(key) or 0)
    low = _low_stock()
    return render_template(
        'pharmacy_dashboard.html',
        stats=stats,
        pending=_pending_list(limit=12, statuses=(PENDING, PREPARING)),
        ready=_pending_list(limit=12, statuses=(READY, PARTIAL)),
        low_stock=low[:8],
        low_stock_count=len(low),
    )


@pharmacy_bp.route('/pharmacy/prescriptions')
@pharmacist_required()
def prescriptions_page():
    q = (request.args.get('q') or '').strip()
    status = (request.args.get('status') or '').strip().upper()
    statuses = (status,) if status in ACTIVE_STATUSES + (DISPENSED,) else ACTIVE_STATUSES
    return render_template('pharmacy_prescriptions.html', rows=_pending_list(search=q or None, statuses=statuses), q=q, status=status)


@pharmacy_bp.route('/pharmacy/prescription/<int:rx_id>')
@pharmacist_required()
def prescription_page(rx_id):
    db = Database()
    rx = db.fetch_one(
        "SELECT rx.*, p.name AS patient_name, p.age AS patient_age, p.gender, "
        "p.phone AS patient_phone, p.blood_group, p.allergies, "
        "d.name AS doctor_name, dep.name AS department_name "
        "FROM prescriptions rx JOIN patients p ON rx.patient_id = p.patient_id "
        "LEFT JOIN doctors d ON rx.doctor_id = d.doctor_id "
        "LEFT JOIN departments dep ON rx.department_id = dep.department_id "
        "WHERE rx.prescription_id = %s", (rx_id,)
    )
    if not rx:
        return redirect(url_for('pharmacy.prescriptions_page'))
    items = _rx_items(rx_id)
    for item in items:
        item['remaining'] = max(0, int(item['quantity']) - int(item['dispensed_qty'] or 0))
        item['batches'] = _batch_options(item['medicine_id']) if item['medicine_id'] else []
    verified = (session.get('pharmacy_verified') or {}).get('patient_id') == rx['patient_id']
    return render_template('pharmacy_prescription.html', rx=rx, items=items,
                           verified=verified, status_label=STATUS_LABELS.get(rx['status'], rx['status']))


@pharmacy_bp.route('/pharmacy/collect')
@pharmacist_required()
def collect_page():
    return render_template('pharmacy_collect.html')


@pharmacy_bp.route('/pharmacy/inventory')
@pharmacist_required()
def inventory_page():
    db = Database()
    meds = db.fetch_all(
        "SELECT m.*, COALESCE(SUM(b.quantity_available), 0) AS stock, "
        "MIN(CASE WHEN b.quantity_available > 0 THEN b.expiry_date END) AS next_expiry "
        "FROM medicines m LEFT JOIN medicine_batches b ON b.medicine_id = m.medicine_id "
        "GROUP BY m.medicine_id ORDER BY m.name, m.strength"
    ) or []
    batches = db.fetch_all(
        "SELECT b.*, m.name, m.strength, m.dosage_form FROM medicine_batches b "
        "JOIN medicines m ON b.medicine_id = m.medicine_id "
        "ORDER BY b.expiry_date ASC LIMIT 200"
    ) or []
    for med in meds:
        med['next_expiry'] = _fmt(med.get('next_expiry'))
    for b in batches:
        b['expiry_date'] = _fmt(b.get('expiry_date'))
        b['received_at'] = _fmt(b.get('received_at'))
    return render_template('pharmacy_inventory.html', meds=meds, batches=batches,
                           low_stock=_low_stock(),
                           today=datetime.now().date().isoformat())


@pharmacy_bp.route('/pharmacy/history')
@pharmacist_required()
def history_page():
    db = Database()
    rows = db.fetch_all(
        "SELECT dt.*, p.name AS patient_name, rx.prescription_no, d.name AS doctor_name "
        "FROM dispensing_transactions dt "
        "JOIN patients p ON dt.patient_id = p.patient_id "
        "JOIN prescriptions rx ON dt.prescription_id = rx.prescription_id "
        "LEFT JOIN doctors d ON rx.doctor_id = d.doctor_id "
        "ORDER BY dt.created_at DESC LIMIT 100"
    ) or []
    for r in rows:
        r['created_at'] = _fmt(r.get('created_at'))
        r['lines'] = db.fetch_all(
            "SELECT di.quantity, pi.medicine_name, CONCAT(pi.strength, ' ', pi.dosage) AS strength, "
            "mb.batch_number FROM dispensing_items di "
            "JOIN prescription_items pi ON di.prescription_item_id = pi.item_id "
            "LEFT JOIN medicine_batches mb ON di.batch_id = mb.batch_id "
            "WHERE di.dispense_id = %s", (r['dispense_id'],)
        ) or []
    return render_template('pharmacy_history.html', rows=rows)


@pharmacy_bp.route('/pharmacy/reports')
@pharmacist_required()
def reports_page():
    db = Database()
    daily = db.fetch_all(
        "SELECT DATE(created_at) AS day, COUNT(*) AS total, "
        "SUM(status = 'DISPENSED') AS dispensed, "
        "SUM(status IN ('PENDING_PHARMACY','PREPARING','READY_FOR_COLLECTION','PARTIALLY_DISPENSED')) AS active "
        "FROM prescriptions WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 14 DAY) "
        "GROUP BY DATE(created_at) ORDER BY day DESC"
    ) or []
    top = db.fetch_all(
        "SELECT pi.medicine_name, SUM(di.quantity) AS qty FROM dispensing_items di "
        "JOIN prescription_items pi ON di.prescription_item_id = pi.item_id "
        "GROUP BY pi.medicine_name ORDER BY qty DESC LIMIT 10"
    ) or []
    expired = db.fetch_all(
        "SELECT b.*, m.name FROM medicine_batches b JOIN medicines m ON b.medicine_id = m.medicine_id "
        "WHERE b.expiry_date < CURDATE() AND b.quantity_available > 0 ORDER BY b.expiry_date"
    ) or []
    for row in daily:
        row['day'] = _fmt(row.get('day'))
    for e in expired:
        e['expiry_date'] = _fmt(e.get('expiry_date'))
    totals = db.fetch_one(
        "SELECT COUNT(*) AS rx_total, SUM(status = 'DISPENSED') AS rx_done, "
        "SUM(status = 'CANCELLED') AS rx_cancelled FROM prescriptions"
    ) or {}
    return render_template('pharmacy_reports.html', daily=daily, top=top, expired=expired,
                           totals=totals, low_stock=_low_stock())


# ---------------------------------------------------------------------------
# Lookup APIs (read only)
# ---------------------------------------------------------------------------
@pharmacy_bp.route('/api/pharmacy/medicines')
@doctor_api_required
def api_medicines():
    q = (request.args.get('q') or '').strip()
    db = Database()
    if q:
        like = f'%{q}%'
        rows = db.fetch_all(
            "SELECT m.*, COALESCE(SUM(b.quantity_available), 0) AS stock "
            "FROM medicines m LEFT JOIN medicine_batches b ON b.medicine_id = m.medicine_id "
            "WHERE m.is_active = 1 AND (m.name LIKE %s OR m.generic_name LIKE %s OR m.brand_name LIKE %s) "
            "GROUP BY m.medicine_id ORDER BY m.name LIMIT 15", (like, like, like))
    else:
        rows = db.fetch_all(
            "SELECT m.*, COALESCE(SUM(b.quantity_available), 0) AS stock "
            "FROM medicines m LEFT JOIN medicine_batches b ON b.medicine_id = m.medicine_id "
            "WHERE m.is_active = 1 GROUP BY m.medicine_id ORDER BY m.name LIMIT 30")
    return jsonify({'success': True, 'medicines': rows or []})


@pharmacy_bp.route('/api/pharmacy/prescriptions')
@pharmacist_required(api=True)
def api_prescriptions():
    q = (request.args.get('q') or '').strip()
    status = (request.args.get('status') or '').strip().upper()
    statuses = (status,) if status in ACTIVE_STATUSES + (DISPENSED,) else ACTIVE_STATUSES
    return jsonify({'success': True, 'prescriptions': _pending_list(search=q or None, statuses=statuses)})


@pharmacy_bp.route('/api/pharmacy/prescription/<int:rx_id>')
@pharmacist_required(api=True)
def api_prescription(rx_id):
    db = Database()
    rx = db.fetch_one(
        "SELECT rx.*, p.name AS patient_name, p.age AS patient_age, p.phone AS patient_phone, "
        "d.name AS doctor_name, dep.name AS department_name "
        "FROM prescriptions rx JOIN patients p ON rx.patient_id = p.patient_id "
        "LEFT JOIN doctors d ON rx.doctor_id = d.doctor_id "
        "LEFT JOIN departments dep ON rx.department_id = dep.department_id "
        "WHERE rx.prescription_id = %s", (rx_id,)
    )
    if not rx:
        return jsonify({'success': False, 'message': 'Prescription not found.'}), 404
    items = _rx_items(rx_id)
    for item in items:
        item['remaining'] = max(0, int(item['quantity']) - int(item['dispensed_qty'] or 0))
        item['batches'] = _batch_options(item['medicine_id']) if item['medicine_id'] else []
    rx['items'] = items
    _rx_summary(rx)
    return jsonify({'success': True, 'prescription': rx,
                    'verified': (session.get('pharmacy_verified') or {}).get('patient_id') == rx['patient_id']})


@pharmacy_bp.route('/api/pharmacy/identify')
@pharmacist_required(api=True)
def api_identify():
    """Manual patient ID / phone / QR lookup. No medical details are returned."""
    method = (request.args.get('method') or 'id').strip().lower()
    value = (request.args.get('value') or '').strip()
    if not value:
        return jsonify({'success': False, 'message': 'Enter a patient ID, phone number or QR token.'})
    db = Database()
    patient = None
    if method == 'qr':
        qr = db.fetch_one("SELECT * FROM appointment_qr_tokens WHERE token_hash = %s", (value,))
        if not qr:
            return jsonify({'success': False, 'message': 'QR token not found.'})
        if qr.get('is_revoked'):
            return jsonify({'success': False, 'message': 'QR token is revoked.'})
        appt = db.fetch_one("SELECT * FROM appointments WHERE appointment_id = %s", (qr['appointment_id'],))
        if appt:
            patient = get_patient_by_id(appt['patient_id'])
    else:
        if value.isdigit():
            patient = get_patient_by_id(int(value))
        if not patient:
            patient = db.fetch_one(
                "SELECT * FROM patients WHERE phone = %s OR LOWER(email) = %s",
                (value, value.lower()))
    if not patient:
        return jsonify({'success': False, 'message': 'Patient not found.'})
    return jsonify({'success': True, 'patient': {
        'patient_id': patient['patient_id'],
        'name': patient['name'],
        'age': patient['age'],
        'phone': patient['phone'][-4:].rjust(4, '*'),
    }})


@pharmacy_bp.route('/api/pharmacy/verify', methods=['POST'])
@pharmacist_required(api=True)
@csrf_required
def api_verify():
    """Second identifier check before any medical details or dispensing."""
    data = request.get_json(silent=True) or {}
    patient_id = data.get('patient_id')
    value = (str(data.get('value') or '')).strip()
    if not patient_id or not value:
        return jsonify({'success': False, 'message': 'Patient ID and the second identifier are required.'})
    patient = get_patient_by_id(int(patient_id))
    if not patient:
        return jsonify({'success': False, 'message': 'Patient not found.'})
    phone = (patient.get('phone') or '').replace(' ', '')
    dob = str(patient.get('date_of_birth') or '')
    match = (value == phone[-4:] or value == phone
             or (dob and value == dob))
    if not match:
        _audit('pharmacy_verify_failed', 'patient', patient_id)
        return jsonify({'success': False, 'message': 'Second identifier does not match this patient.'})
    session['pharmacy_verified'] = {'patient_id': int(patient_id),
                                    'at': datetime.now().isoformat(timespec='seconds')}
    _audit('pharmacy_patient_verified', 'patient', patient_id)
    return jsonify({'success': True, 'message': 'Patient verified.'})


@pharmacy_bp.route('/api/pharmacy/face', methods=['POST'])
@pharmacist_required(api=True)
@csrf_required
def api_face():
    """Face identification using the existing InsightFace service.

    A match alone never releases medicine: the pharmacist must still pass the
    second identifier check on /api/pharmacy/verify.
    """
    data = request.get_json(silent=True) or {}
    if not data.get('image'):
        return jsonify({'success': False, 'message': 'No image data.'})
    try:
        from recognition_service import RecognitionService
        result = RecognitionService().recognize_from_base64(data['image'])
    except Exception as exc:
        return jsonify({'success': False, 'message': f'Face service error: {exc}'})
    if not result.success:
        return jsonify({'success': False, 'message': result.message or 'Face not recognised.'})
    patient = get_patient_by_id(result.patient_id)
    if not patient:
        return jsonify({'success': False, 'message': 'Patient not found.'})
    return jsonify({'success': True, 'patient': {
        'patient_id': patient['patient_id'],
        'name': patient['name'],
        'age': patient['age'],
        'phone': patient['phone'][-4:].rjust(4, '*'),
    }, 'confidence': result.confidence})


# ---------------------------------------------------------------------------
# Doctor: save draft / finalize prescription
# ---------------------------------------------------------------------------
def _clean_items(raw_items):
    items, errors = [], []
    for index, raw in enumerate(raw_items or [], start=1):
        name = (raw.get('medicine_name') or '').strip()
        try:
            qty = int(raw.get('quantity') or 0)
            days = int(raw.get('duration_days') or 0)
        except (TypeError, ValueError):
            errors.append(f'Row {index}: quantity and duration must be numbers.')
            continue
        dosage = (raw.get('dosage') or '').strip()
        frequency = (raw.get('frequency') or '').strip()
        if not name:
            errors.append(f'Row {index}: medicine name is required.')
        if not dosage or not frequency or days <= 0 or qty <= 0:
            errors.append(f'Row {index}: dosage, frequency, duration and quantity are required.')
        items.append({
            'medicine_id': raw.get('medicine_id') or None,
            'medicine_name': name,
            'strength': (raw.get('strength') or '').strip(),
            'dosage': dosage,
            'route': (raw.get('route') or '').strip(),
            'frequency': frequency,
            'duration_days': days,
            'quantity': qty,
            'instructions': (raw.get('instructions') or '').strip(),
            'notes': (raw.get('notes') or '').strip(),
        })
    if not items:
        errors.append('Add at least one medicine.')
    return items, errors


@pharmacy_bp.route('/api/doctor/prescriptions', methods=['POST'])
@doctor_api_required
@csrf_required
def api_save_draft():
    data = request.get_json(silent=True) or {}
    patient_id = data.get('patient_id')
    if not patient_id or not get_patient_by_id(int(patient_id)):
        return jsonify({'success': False, 'message': 'Patient not found.'}), 404
    items, errors = _clean_items(data.get('items'))
    if errors:
        return jsonify({'success': False, 'message': ' '.join(errors)}), 400

    doctor_id = session['doctor_id']
    rx_id = data.get('prescription_id')
    db = Database()
    fields = (
        (data.get('chief_complaint') or '').strip(),
        (data.get('symptoms') or '').strip(),
        (data.get('diagnosis') or '').strip(),
        (data.get('clinical_notes') or '').strip(),
        json.dumps(data.get('vitals') or {}),
        data.get('follow_up_date') or None,
    )

    if rx_id:
        existing = db.fetch_one("SELECT * FROM prescriptions WHERE prescription_id = %s", (rx_id,))
        if not existing:
            return jsonify({'success': False, 'message': 'Prescription not found.'}), 404
        if int(existing['doctor_id'] or 0) != int(doctor_id):
            return jsonify({'success': False, 'message': 'You cannot edit another doctor\'s prescription.'}), 403
        if existing['status'] != DRAFT:
            return jsonify({'success': False, 'message': 'Finalized prescriptions cannot be edited. Record a correction instead.'}), 409
        db.execute_query(
            "UPDATE prescriptions SET chief_complaint=%s, symptoms=%s, diagnosis=%s, "
            "clinical_notes=%s, vitals_json=%s, follow_up_date=%s WHERE prescription_id=%s",
            fields + (rx_id,))
        db.execute_query("DELETE FROM prescription_items WHERE prescription_id = %s", (rx_id,))
        prescription_id = int(rx_id)
        prescription_no = existing['prescription_no']
    else:
        doctor = db.fetch_one("SELECT d.*, dep.department_id FROM doctors d "
                              "LEFT JOIN departments dep ON dep.doctor_id = d.doctor_id "
                              "WHERE d.doctor_id = %s", (doctor_id,)) or {}
        prescription_no = _new_no('RX')
        db.execute_query(
            "INSERT INTO prescriptions (prescription_no, patient_id, doctor_id, appointment_id, "
            "department_id, chief_complaint, symptoms, diagnosis, clinical_notes, vitals_json, "
            "follow_up_date, allergies_snapshot, status) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (prescription_no, int(patient_id), doctor_id, data.get('appointment_id') or None,
             doctor.get('department_id'), fields[0], fields[1], fields[2], fields[3], fields[4],
             fields[5], (get_patient_by_id(int(patient_id)) or {}).get('allergies'), DRAFT))
        row = db.fetch_one("SELECT prescription_id FROM prescriptions WHERE prescription_no = %s", (prescription_no,))
        prescription_id = int(row['prescription_id'])

    for item in items:
        db.execute_query(
            "INSERT INTO prescription_items (prescription_id, medicine_id, medicine_name, strength, "
            "dosage, route, frequency, duration_days, quantity, instructions, notes) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (prescription_id, item['medicine_id'], item['medicine_name'], item['strength'],
             item['dosage'], item['route'], item['frequency'], item['duration_days'],
             item['quantity'], item['instructions'], item['notes']))
    _audit('prescription_draft_saved', 'prescription', prescription_id)
    return jsonify({'success': True, 'prescription_id': prescription_id,
                    'prescription_no': prescription_no, 'message': 'Draft saved.'})


@pharmacy_bp.route('/api/doctor/prescriptions/<int:rx_id>/finalize', methods=['POST'])
@doctor_api_required
@csrf_required
def api_finalize(rx_id):
    data = request.get_json(silent=True) or {}
    doctor_id = int(session['doctor_id'])
    conn = _conn()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT * FROM prescriptions WHERE prescription_id = %s FOR UPDATE", (rx_id,))
        rx = cur.fetchone()
        if not rx:
            conn.rollback()
            return jsonify({'success': False, 'message': 'Prescription not found.'}), 404
        if int(rx['doctor_id'] or 0) != doctor_id:
            conn.rollback()
            return jsonify({'success': False, 'message': 'This prescription belongs to another doctor.'}), 403
        if rx['status'] == CANCELLED:
            conn.rollback()
            return jsonify({'success': False, 'message': 'This prescription is cancelled.'}), 409
        if rx['status'] != DRAFT:
            conn.rollback()
            return jsonify({'success': True, 'already_finalized': True,
                            'message': 'Prescription is already in the pharmacy queue.',
                            'prescription_no': rx['prescription_no']})
        if data.get('idempotency_key'):
            cur.execute("SELECT prescription_id FROM prescriptions WHERE idempotency_key = %s",
                        (data['idempotency_key'],))
            if cur.fetchone():
                conn.rollback()
                return jsonify({'success': True, 'already_finalized': True,
                                'prescription_no': rx['prescription_no']})

        cur.execute("SELECT * FROM prescription_items WHERE prescription_id = %s ORDER BY item_id", (rx_id,))
        items = cur.fetchall()
        if not items:
            conn.rollback()
            return jsonify({'success': False, 'message': 'Add at least one medicine before finalizing.'}), 400

        summary = '; '.join(
            f"{i['medicine_name']} {i['strength'] or ''} {i['dosage'] or ''} "
            f"{i['frequency'] or ''} x {i['duration_days'] or '?'} days".strip()
            for i in items)

        cur.execute(
            "INSERT INTO medical_records (patient_id, symptoms, diagnosis, prescription, "
            "doctor_name, doctor_notes, doctor_id) VALUES (%s, %s, %s, %s, %s, %s, %s)",
            (rx['patient_id'], rx['symptoms'], rx['diagnosis'], summary,
             (session.get('doctor_name') or 'Doctor'), rx['clinical_notes'], doctor_id))
        record_id = cur.lastrowid
        cur.execute(
            "UPDATE prescriptions SET status = %s, record_id = %s, finalized_at = NOW(), "
            "idempotency_key = %s WHERE prescription_id = %s",
            (PENDING, record_id, data.get('idempotency_key') or hashlib.sha256(
                f'{rx_id}-{datetime.now().isoformat()}'.encode()).hexdigest(), rx_id))
        conn.commit()
    except Exception as exc:
        conn.rollback()
        return jsonify({'success': False, 'message': f'Could not finalize: {exc}'}), 500
    finally:
        cur.close()
        conn.close()
    _audit('prescription_finalized', 'prescription', rx_id, f'no={rx["prescription_no"]}')
    return jsonify({'success': True, 'prescription_no': rx['prescription_no'],
                    'message': f'Prescription {rx["prescription_no"]} sent to pharmacy.'})


# ---------------------------------------------------------------------------
# Pharmacy: status changes
# ---------------------------------------------------------------------------
@pharmacy_bp.route('/api/pharmacy/prescription/<int:rx_id>/status', methods=['POST'])
@pharmacist_required(api=True)
@csrf_required
def api_rx_status(rx_id):
    data = request.get_json(silent=True) or {}
    target = (data.get('status') or '').upper()
    db = Database()
    rx = db.fetch_one("SELECT * FROM prescriptions WHERE prescription_id = %s", (rx_id,))
    if not rx:
        return jsonify({'success': False, 'message': 'Prescription not found.'}), 404
    if target == PREPARING and rx['status'] == PENDING:
        db.execute_query("UPDATE prescriptions SET status=%s WHERE prescription_id=%s", (PREPARING, rx_id))
    elif target == READY and rx['status'] in (PENDING, PREPARING):
        missing = []
        for item in _rx_items(rx_id):
            remaining = int(item['quantity']) - int(item['dispensed_qty'] or 0)
            if remaining <= 0:
                continue
            stock = sum(int(b['quantity_available']) for b in _batch_options(item['medicine_id'])) \
                if item['medicine_id'] else 0
            if stock < remaining:
                missing.append(f"{item['medicine_name']} (need {remaining}, have {stock})")
        if missing:
            return jsonify({'success': False,
                            'message': 'Not enough valid stock: ' + '; '.join(missing)}), 409
        db.execute_query("UPDATE prescriptions SET status=%s WHERE prescription_id=%s", (READY, rx_id))
    else:
        return jsonify({'success': False, 'message': 'Invalid status change.'}), 400
    _audit('prescription_status_changed', 'prescription', rx_id, target)
    return jsonify({'success': True, 'message': f'Prescription marked {STATUS_LABELS.get(target, target)}.'})


@pharmacy_bp.route('/api/pharmacy/prescription/<int:rx_id>/cancel', methods=['POST'])
@pharmacist_required(api=True)
@csrf_required
def api_rx_cancel(rx_id):
    data = request.get_json(silent=True) or {}
    reason = (data.get('reason') or '').strip()
    if len(reason) < 4:
        return jsonify({'success': False, 'message': 'Enter a cancellation reason.'}), 400
    db = Database()
    rx = db.fetch_one("SELECT * FROM prescriptions WHERE prescription_id = %s", (rx_id,))
    if not rx:
        return jsonify({'success': False, 'message': 'Prescription not found.'}), 404
    if rx['status'] == DISPENSED:
        return jsonify({'success': False, 'message': 'A dispensed prescription cannot be cancelled.'}), 409
    db.execute_query(
        "UPDATE prescriptions SET status=%s, cancel_reason=%s, cancelled_by=%s WHERE prescription_id=%s",
        (CANCELLED, reason, session.get('pharmacist_name') or 'Pharmacist', rx_id))
    _audit('prescription_cancelled', 'prescription', rx_id, reason)
    return jsonify({'success': True, 'message': 'Prescription cancelled.'})


# ---------------------------------------------------------------------------
# Pharmacy: dispensing (single transaction)
# ---------------------------------------------------------------------------
@pharmacy_bp.route('/api/pharmacy/dispense', methods=['POST'])
@pharmacist_required(api=True)
@csrf_required
def api_dispense():
    data = request.get_json(silent=True) or {}
    rx_id = data.get('prescription_id')
    lines = data.get('items') or []
    if not rx_id or not lines:
        return jsonify({'success': False, 'message': 'Nothing to dispense.'}), 400

    idem = (data.get('idempotency_key') or '').strip() or \
        hashlib.sha256(json.dumps([rx_id, lines], sort_keys=True).encode()).hexdigest()

    conn = _conn()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT * FROM prescriptions WHERE prescription_id = %s FOR UPDATE", (rx_id,))
        rx = cur.fetchone()
        if not rx:
            conn.rollback()
            return jsonify({'success': False, 'message': 'Prescription not found.'}), 404
        if rx['status'] == CANCELLED:
            conn.rollback()
            return jsonify({'success': False, 'message': 'This prescription is cancelled.'}), 409
        verified = (session.get('pharmacy_verified') or {}).get('patient_id')
        if verified != rx['patient_id']:
            conn.rollback()
            return jsonify({'success': False, 'message': 'Verify the patient identity before dispensing.'}), 403

        cur.execute("SELECT * FROM dispensing_transactions WHERE idempotency_key = %s", (idem,))
        if cur.fetchone():
            conn.rollback()
            return jsonify({'success': True, 'duplicate': True, 'message': 'This handover was already recorded.'})

        cur.execute("SELECT * FROM prescription_items WHERE prescription_id = %s ORDER BY item_id", (rx_id,))
        items = {int(i['item_id']): i for i in cur.fetchall()}

        cur.execute(
            "INSERT INTO dispensing_transactions (dispense_no, prescription_id, patient_id, "
            "pharmacist_id, pharmacist_name, verified_method, verified_with, idempotency_key, notes) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (_new_no('DSP'), rx_id, rx['patient_id'],
             (session.get('pharmacist_id') or None),
             session.get('pharmacist_name'), data.get('verified_method') or 'manual',
             str(data.get('verified_with') or '')[:60], idem, (data.get('notes') or '')[:2000]))
        dispense_id = cur.lastrowid

        for line in lines:
            try:
                item_id = int(line.get('item_id'))
                qty = int(line.get('quantity') or 0)
                batch_id = int(line.get('batch_id'))
            except (TypeError, ValueError):
                conn.rollback()
                return jsonify({'success': False, 'message': 'Invalid dispensing line.'}), 400
            item = items.get(item_id)
            if not item:
                conn.rollback()
                return jsonify({'success': False, 'message': 'Item does not belong to this prescription.'}), 400
            remaining = int(item['quantity']) - int(item['dispensed_qty'] or 0)
            if qty <= 0 or qty > remaining:
                conn.rollback()
                return jsonify({'success': False,
                                'message': f"{item['medicine_name']}: only {remaining} left to hand over."}), 409
            if not item['medicine_id']:
                conn.rollback()
                return jsonify({'success': False,
                                'message': f"{item['medicine_name']} is not linked to the inventory."}), 409
            cur.execute(
                "SELECT * FROM medicine_batches WHERE batch_id = %s AND medicine_id = %s FOR UPDATE",
                (batch_id, item['medicine_id']))
            batch = cur.fetchone()
            if not batch:
                conn.rollback()
                return jsonify({'success': False, 'message': 'Select a valid batch for each medicine.'}), 409
            if batch['expiry_date'] < datetime.now().date():
                conn.rollback()
                return jsonify({'success': False,
                                'message': f"Batch {batch['batch_number']} is expired and cannot be dispensed."}), 409
            if int(batch['quantity_available']) < qty:
                conn.rollback()
                return jsonify({'success': False,
                                'message': f"Batch {batch['batch_number']} has only {batch['quantity_available']} left."}), 409

            cur.execute("UPDATE medicine_batches SET quantity_available = quantity_available - %s "
                        "WHERE batch_id = %s", (qty, batch_id))
            cur.execute("INSERT INTO dispensing_items (dispense_id, prescription_item_id, medicine_id, "
                        "batch_id, quantity) VALUES (%s, %s, %s, %s, %s)",
                        (dispense_id, item_id, item['medicine_id'], batch_id, qty))
            cur.execute("UPDATE prescription_items SET dispensed_qty = dispensed_qty + %s WHERE item_id = %s",
                        (qty, item_id))
            cur.execute("INSERT INTO stock_transactions (medicine_id, batch_id, change_qty, txn_type, "
                        "reference_type, reference_id, note, user_label) VALUES (%s, %s, %s, 'dispense', "
                        "'dispense', %s, %s, %s)",
                        (item['medicine_id'], batch_id, -qty, str(dispense_id),
                         f'Handed over for {rx["prescription_no"]}',
                         session.get('pharmacist_name') or 'Pharmacist'))

        cur.execute("SELECT SUM(quantity) AS need, SUM(dispensed_qty) AS done "
                    "FROM prescription_items WHERE prescription_id = %s", (rx_id,))
        totals = cur.fetchone()
        complete = int(totals['done'] or 0) >= int(totals['need'] or 0)
        new_status = DISPENSED if complete else PARTIAL
        cur.execute("UPDATE prescriptions SET status = %s, dispensed_at = "
                    "CASE WHEN %s THEN NOW() ELSE dispensed_at END WHERE prescription_id = %s",
                    (new_status, complete, rx_id))
        conn.commit()

        # Clear the verification once the handover is complete.
        if complete:
            session.pop('pharmacy_verified', None)
    except Exception as exc:
        conn.rollback()
        return jsonify({'success': False, 'message': f'Dispensing failed: {exc}'}), 500
    finally:
        cur.close()
        conn.close()

    _audit('medicines_dispensed', 'prescription', rx_id,
           f'{len(lines)} line(s), status={new_status}')
    return jsonify({'success': True, 'status': new_status, 'complete': complete,
                    'message': 'Medicines handed over and stock updated.'})


# ---------------------------------------------------------------------------
# Pharmacy: stock
# ---------------------------------------------------------------------------
@pharmacy_bp.route('/api/pharmacy/medicines', methods=['POST'])
@pharmacist_required(api=True)
@csrf_required
def api_add_medicine():
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()
    if not name:
        return jsonify({'success': False, 'message': 'Medicine name is required.'}), 400
    db = Database()
    try:
        db.execute_query(
            "INSERT INTO medicines (name, generic_name, brand_name, strength, dosage_form, "
            "reorder_level, storage_info) VALUES (%s, %s, %s, %s, %s, %s, %s)",
            (name, (data.get('generic_name') or '').strip() or None,
             (data.get('brand_name') or '').strip() or None,
             (data.get('strength') or '').strip() or None,
             (data.get('dosage_form') or '').strip() or None,
             int(data.get('reorder_level') or 20),
             (data.get('storage_info') or '').strip() or None))
    except mysql.connector.Error as exc:
        return jsonify({'success': False, 'message': f'Could not add medicine: {exc}'}), 400
    _audit('medicine_added', 'medicine', None, name)
    return jsonify({'success': True, 'message': f'{name} added to the catalogue.'})


@pharmacy_bp.route('/api/pharmacy/stock/receive', methods=['POST'])
@pharmacist_required(api=True)
@csrf_required
def api_stock_receive():
    data = request.get_json(silent=True) or {}
    try:
        medicine_id = int(data.get('medicine_id'))
        qty = int(data.get('quantity'))
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Medicine and a positive quantity are required.'}), 400
    batch_number = (data.get('batch_number') or '').strip()
    expiry = (data.get('expiry_date') or '').strip()
    if not batch_number or not expiry or qty <= 0:
        return jsonify({'success': False, 'message': 'Batch number, expiry date and quantity are required.'}), 400
    conn = _conn()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT * FROM medicines WHERE medicine_id = %s", (medicine_id,))
        if not cur.fetchone():
            conn.rollback()
            return jsonify({'success': False, 'message': 'Medicine not found.'}), 404
        cur.execute("SELECT * FROM medicine_batches WHERE medicine_id = %s AND batch_number = %s FOR UPDATE",
                    (medicine_id, batch_number))
        batch = cur.fetchone()
        if batch:
            cur.execute("UPDATE medicine_batches SET quantity_available = quantity_available + %s, "
                        "quantity_received = quantity_received + %s WHERE batch_id = %s",
                        (qty, qty, batch['batch_id']))
            batch_id = batch['batch_id']
        else:
            cur.execute("INSERT INTO medicine_batches (medicine_id, batch_number, expiry_date, "
                        "quantity_received, quantity_available, supplier) VALUES (%s, %s, %s, %s, %s, %s)",
                        (medicine_id, batch_number, expiry, qty, qty,
                         (data.get('supplier') or '').strip() or None))
            batch_id = cur.lastrowid
        cur.execute("INSERT INTO stock_transactions (medicine_id, batch_id, change_qty, txn_type, "
                    "reference_type, note, user_label) VALUES (%s, %s, %s, 'receive', 'stock', %s, %s)",
                    (medicine_id, batch_id, qty, f'Batch {batch_number} received',
                     session.get('pharmacist_name') or 'Pharmacist'))
        conn.commit()
    except Exception as exc:
        conn.rollback()
        return jsonify({'success': False, 'message': f'Stock update failed: {exc}'}), 500
    finally:
        cur.close()
        conn.close()
    _audit('stock_received', 'medicine', medicine_id, f'batch={batch_number} qty={qty}')
    return jsonify({'success': True, 'message': f'{qty} units added to batch {batch_number}.'})


@pharmacy_bp.route('/api/pharmacy/stock/adjust', methods=['POST'])
@pharmacist_required(api=True)
@csrf_required
def api_stock_adjust():
    data = request.get_json(silent=True) or {}
    try:
        batch_id = int(data.get('batch_id'))
        change = int(data.get('change_qty'))
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Batch and a whole-number change are required.'}), 400
    note = (data.get('note') or '').strip()
    if not note:
        return jsonify({'success': False, 'message': 'A reason is required for stock adjustments.'}), 400
    conn = _conn()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT * FROM medicine_batches WHERE batch_id = %s FOR UPDATE", (batch_id,))
        batch = cur.fetchone()
        if not batch:
            conn.rollback()
            return jsonify({'success': False, 'message': 'Batch not found.'}), 404
        if int(batch['quantity_available']) + change < 0:
            conn.rollback()
            return jsonify({'success': False, 'message': 'Adjustment would make stock negative.'}), 409
        cur.execute("UPDATE medicine_batches SET quantity_available = quantity_available + %s "
                    "WHERE batch_id = %s", (change, batch_id))
        cur.execute("INSERT INTO stock_transactions (medicine_id, batch_id, change_qty, txn_type, "
                    "reference_type, note, user_label) VALUES (%s, %s, %s, 'adjust', 'stock', %s, %s)",
                    (batch['medicine_id'], batch_id, change, note,
                     session.get('pharmacist_name') or 'Pharmacist'))
        conn.commit()
    except Exception as exc:
        conn.rollback()
        return jsonify({'success': False, 'message': f'Adjustment failed: {exc}'}), 500
    finally:
        cur.close()
        conn.close()
    _audit('stock_adjusted', 'batch', batch_id, f'change={change} reason={note}')
    return jsonify({'success': True, 'message': 'Stock adjusted.'})


@pharmacy_bp.route('/api/pharmacy/stock/history')
@pharmacist_required(api=True)
def api_stock_history():
    db = Database()
    rows = db.fetch_all(
        "SELECT st.*, m.name, mb.batch_number FROM stock_transactions st "
        "LEFT JOIN medicines m ON st.medicine_id = m.medicine_id "
        "LEFT JOIN medicine_batches mb ON st.batch_id = mb.batch_id "
        "ORDER BY st.txn_id DESC LIMIT 100"
    ) or []
    for row in rows:
        row['created_at'] = _fmt(row.get('created_at'))
    return jsonify({'success': True, 'transactions': rows})


# ---------------------------------------------------------------------------
# Admin: pharmacist accounts
# ---------------------------------------------------------------------------
@pharmacy_bp.route('/admin/pharmacists')
def admin_pharmacists_page():
    if not session.get('admin_logged_in'):
        return redirect(url_for('admin_login_page'))
    db = Database()
    rows = db.fetch_all("SELECT * FROM pharmacists ORDER BY name") or []
    for row in rows:
        row['created_at'] = _fmt(row.get('created_at'))
        row.pop('password', None)
    return render_template('admin_pharmacists.html', pharmacists=rows)


@pharmacy_bp.route('/api/admin/pharmacists', methods=['POST'])
@admin_api_required
@csrf_required
def api_admin_add_pharmacist():
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()
    email = (data.get('email') or '').strip().lower()
    password = data.get('password') or ''
    if not name or not email or len(password) < 6:
        return jsonify({'success': False, 'message': 'Name, email and a password of 6+ characters are required.'}), 400
    hashed = bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
    db = Database()
    try:
        db.execute_query("INSERT INTO pharmacists (name, email, password) VALUES (%s, %s, %s)",
                         (name, email, hashed))
    except mysql.connector.Error as exc:
        return jsonify({'success': False, 'message': f'Could not add pharmacist: {exc}'}), 400
    _audit('pharmacist_created', 'pharmacist', None, email)
    return jsonify({'success': True, 'message': f'{name} can now sign in to the pharmacy.'})


@pharmacy_bp.route('/api/admin/pharmacists/<int:pharmacist_id>/status', methods=['POST'])
@admin_api_required
@csrf_required
def api_admin_pharmacist_status(pharmacist_id):
    data = request.get_json(silent=True) or {}
    active = 1 if data.get('is_active') else 0
    Database().execute_query("UPDATE pharmacists SET is_active = %s WHERE pharmacist_id = %s",
                             (active, pharmacist_id))
    _audit('pharmacist_status_changed', 'pharmacist', pharmacist_id, f'active={active}')
    return jsonify({'success': True, 'message': 'Pharmacist updated.'})
