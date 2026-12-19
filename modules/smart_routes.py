# -*- coding: utf-8 -*-
"""Blueprint wiring Smart Check-In, QR, Routing, Queue, and Analytics routes."""
from functools import wraps
from flask import (
    Blueprint, current_app, render_template, request, jsonify,
    session, redirect, url_for, send_from_directory
)

from database import (
    Database,
    get_all_departments, get_department_by_id, add_department,
    update_department, set_department_status, set_rule_status,
    assign_doctor_to_department, remove_doctor_from_department,
    get_doctors_for_department, get_doctor_for_department, set_department_doctor,
    get_doctor_department_for_doctor,
    get_all_doctors, get_routing_rules,
    get_active_checkin, get_active_token_for_patient, get_appointment_by_id,
    get_audit_logs, get_department_queue_stats,
    get_today_routing_logs, get_routing_logs,
)
from modules import (
    checkin_service, qr_service, queue_management,
    analytics, realtime, audit, journey,
)
from modules.security import csrf_required, generate_csrf_token
import bcrypt

smart_bp = Blueprint('smart', __name__)


def _is_staff():
    return bool(session.get('doctor_id') or session.get('admin_logged_in'))


def _is_admin():
    return bool(session.get('admin_logged_in'))


def staff_required(api=False):
    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            if not _is_staff():
                if api:
                    return jsonify({'success': False, 'message': 'Staff authentication required.'}), 401
                return redirect(url_for('index'))
            return f(*args, **kwargs)
        return wrapper
    return decorator


def admin_required(api=False):
    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            if not _is_admin():
                if api:
                    return jsonify({'success': False, 'message': 'Admin authentication required.'}), 401
                return redirect(url_for('admin_login_page'))
            return f(*args, **kwargs)
        return wrapper
    return decorator


def patient_required(api=False):
    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            if not session.get('patient_id'):
                if api:
                    return jsonify({'success': False, 'message': 'Patient login required.'}), 401
                next_url = request.full_path.rstrip('?')
                return redirect(url_for('smart.patient_login_page', next=next_url))
            return f(*args, **kwargs)
        return wrapper
    return decorator


@smart_bp.route('/patient-login')
def patient_login_page():
    """Dedicated patient portal login page."""
    return render_template('patient_login.html')


# ---------------------------------------------------------------------------
# Check-in & Reception
# ---------------------------------------------------------------------------

@smart_bp.route('/checkin')
@staff_required(api=False)
def checkin_kiosk_page():
    generate_csrf_token()
    return render_template('checkin.html')


@smart_bp.route('/reception')
@staff_required(api=False)
def reception_dashboard_page():
    generate_csrf_token()
    db = Database()
    today_appts = db.fetch_all(
        "SELECT a.*, p.name AS patient_name, d.name AS doctor_name "
        "FROM appointments a "
        "JOIN patients p ON a.patient_id = p.patient_id "
        "JOIN doctors d ON a.doctor_id = d.doctor_id "
        "WHERE a.appointment_date = CURDATE() ORDER BY a.appointment_time"
    )
    checkins = db.fetch_all(
        "SELECT c.*, p.name AS patient_name, dep.name AS department_name, "
        "qt.token_code, qt.status AS token_status "
        "FROM checkins c "
        "JOIN patients p ON c.patient_id = p.patient_id "
        "LEFT JOIN departments dep ON c.assigned_department_id = dep.department_id "
        "LEFT JOIN queue_tokens qt ON qt.checkin_id = c.checkin_id "
        "WHERE DATE(c.checkin_time) = CURDATE() ORDER BY c.checkin_time DESC"
    )
    return render_template(
        'reception.html',
        today_appointments=today_appts,
        checkins=checkins,
        routing_logs=get_today_routing_logs(25),
        departments=get_all_departments(active_only=True),
    )


@smart_bp.route('/api/checkin/search')
@staff_required(api=True)
def api_checkin_search():
    q = (request.args.get('q') or '').strip()
    if not q:
        return jsonify({'success': True, 'results': []})
    db = Database()
    like = f'%{q}%'
    if q.isdigit():
        rows = db.fetch_all(
            "SELECT patient_id, name, phone, email FROM patients "
            "WHERE patient_id = %s OR phone LIKE %s OR name LIKE %s LIMIT 15",
            (int(q), like, like)
        )
    else:
        rows = db.fetch_all(
            "SELECT patient_id, name, phone, email FROM patients "
            "WHERE name LIKE %s OR phone LIKE %s OR email LIKE %s LIMIT 15",
            (like, like, like)
        )
    return jsonify({'success': True, 'results': rows})


@smart_bp.route('/api/checkin', methods=['POST'])
@staff_required(api=True)
@csrf_required
def api_checkin():
    data = request.get_json(silent=True) or {}
    patient_id = data.get('patient_id')
    if not patient_id:
        return jsonify({'success': False, 'message': 'patient_id is required.'}), 400
    method = data.get('method', 'manual')
    appointment_id = data.get('appointment_id')
    walkin_dept = data.get('walkin_department_id')
    clinical_priority = data.get('clinical_priority', 'normal')
    recorded_by = 'admin' if session.get('admin_logged_in') else f"doctor:{session.get('doctor_id')}"

    result = checkin_service.process_checkin(
        patient_id=int(patient_id),
        method=method,
        appointment_id=int(appointment_id) if appointment_id else None,
        walkin_department_id=int(walkin_dept) if walkin_dept else None,
        clinical_priority=clinical_priority,
        recorded_by=recorded_by,
    )
    if result.get('success'):
        audit.log_audit(
            user_type='staff',
            user_id=session.get('doctor_id') or 0,
            action='patient_checkin',
            entity_type='patient',
            entity_id=int(patient_id),
            details={'method': method, 'duplicate': result.get('duplicate', False)},
            ip_address=request.remote_addr,
        )
    return jsonify(result)


@smart_bp.route('/api/checkin/status/<int:pid>')
def api_checkin_status(pid):
    is_owner = session.get('patient_id') == pid
    if not (is_owner or _is_staff()):
        return jsonify({'success': False, 'message': 'Unauthorized.'}), 403
    return jsonify({
        'success': True,
        'checkin': get_active_checkin(pid),
        'token': get_active_token_for_patient(pid),
    })


# ---------------------------------------------------------------------------
# QR Code Ticket & Verification
# ---------------------------------------------------------------------------

@smart_bp.route('/appointment/<int:appointment_id>/qr')
def appointment_qr_page(appointment_id):
    appt = get_appointment_by_id(appointment_id)
    if not appt:
        return render_template('404.html'), 404
    is_owner = session.get('patient_id') == appt.get('patient_id')
    if not (is_owner or _is_staff()):
        return redirect(url_for('index'))
    issued = qr_service.issue_for_appointment(appointment_id, appt.get('appointment_date'))
    token = issued.get('token')
    return render_template(
        'appointment_qr.html',
        appointment=appt,
        token=token,
        qr_data_uri=qr_service.qr_data_uri(token) if token else None,
    )


@smart_bp.route('/api/qr/generate/<int:appointment_id>', methods=['POST'])
@csrf_required
def api_qr_generate(appointment_id):
    appt = get_appointment_by_id(appointment_id)
    if not appt:
        return jsonify({'success': False, 'message': 'Appointment not found.'}), 404
    is_owner = session.get('patient_id') == appt.get('patient_id')
    if not (is_owner or _is_staff()):
        return jsonify({'success': False, 'message': 'Unauthorized.'}), 403
    issued = qr_service.issue_for_appointment(appointment_id, appt.get('appointment_date'))
    token = issued.get('token')
    return jsonify({
        'success': True,
        'token': token,
        'qr_data_uri': qr_service.qr_data_uri(token) if token else None,
    })


@smart_bp.route('/api/qr/verify', methods=['POST'])
@staff_required(api=True)
def api_qr_verify():
    data = request.get_json(silent=True) or {}
    token = (data.get('token') or '').strip()
    if not token:
        return jsonify({'success': False, 'message': 'QR token is required.'}), 400
    return jsonify(qr_service.verify_token(token))


# ---------------------------------------------------------------------------
# Department Queue & Patient Live Queue
# ---------------------------------------------------------------------------

@smart_bp.route('/department')
@staff_required(api=False)
def department_default_page():
    depts = get_all_departments(active_only=True)
    if not depts:
        return redirect(url_for('reception_dashboard_page'))
    return redirect(url_for('smart.department_queue_page', dept_id=depts[0]['department_id']))


@smart_bp.route('/department/<int:dept_id>')
@staff_required(api=False)
def department_queue_page(dept_id):
    generate_csrf_token()
    dept = get_department_by_id(dept_id)
    if not dept:
        return render_template('404.html'), 404
    queue = queue_management.build_department_queue(dept_id)
    stats = get_department_queue_stats(dept_id)
    current_token = next(
        (q for q in queue if q.get('status') in ('called', 'consulting')), None
    )
    history = Database().fetch_all(
        "SELECT token_code, status, created_at FROM queue_tokens "
        "WHERE department_id = %s AND DATE(created_at) = CURRENT_DATE() "
        "ORDER BY token_id DESC LIMIT 10",
        (dept_id,),
    )
    return render_template(
        'department.html',
        dept=dept,
        departments=get_all_departments(active_only=True),
        queue=queue,
        stats=stats,
        current_token=current_token,
        history=history,
        # One department = one doctor.
        dept_doctor=get_doctor_for_department(dept_id),
        doctors=get_doctors_for_department(dept_id),
        est_wait=queue_management.estimate_wait_min(dept_id),
    )


@smart_bp.route('/api/queue/<int:dept_id>')
@staff_required(api=True)
def api_queue_list(dept_id):
    queue = queue_management.build_department_queue(dept_id)
    stats = get_department_queue_stats(dept_id)
    return jsonify({
        'success': True,
        'queue': queue,
        'stats': stats,
        'est_wait_min': queue_management.estimate_wait_min(dept_id),
    })


@smart_bp.route('/api/queue/<int:dept_id>/call-next', methods=['POST'])
@staff_required(api=True)
@csrf_required
def api_queue_call_next(dept_id):
    result = queue_management.call_next(dept_id, session.get('doctor_id'))
    return jsonify(result), (200 if result.get('success') else 409)


@smart_bp.route('/api/queue/token/<int:token_id>/status', methods=['POST'])
@staff_required(api=True)
@csrf_required
def api_queue_token_status(token_id):
    data = request.get_json(silent=True) or {}
    status = (data.get('status') or '').strip()
    note = (data.get('note') or '').strip()
    result = queue_management.advance_status(token_id, status, note)
    return jsonify(result), (200 if result.get('success') else 400)


@smart_bp.route('/cancel-appointment', methods=['POST'])
@patient_required(api=True)
@csrf_required
def cancel_patient_appointment():
    """Allow a logged-in patient to cancel their own pending/approved appointment."""
    from services import appointments as appointment_service
    data = request.get_json(silent=True) or {}
    appointment_id = data.get('appointment_id')
    if not appointment_id:
        return jsonify({'success': False, 'message': 'Appointment ID is required.'}), 400
    try:
        appointment_id = int(appointment_id)
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Invalid appointment.'}), 400
    result = appointment_service.cancel_for_patient(session['patient_id'], appointment_id)
    if not result.get('ok'):
        return jsonify({'success': False, 'message': result.get('message')}), \
            result.get('status', 400)
    try:
        audit.log_audit(user_type='patient', user_id=session['patient_id'],
                        action='appointment_cancelled', entity_type='appointment',
                        entity_id=appointment_id, request=request)
    except Exception:
        pass
    try:
        from notifications import NotificationService
        appt = result.get('appointment') or {}
        NotificationService().send_appointment_status_update({
            'appointment_id': appointment_id,
            'patient_id': session['patient_id'],
            'patient_phone': appt.get('patient_phone'),
            'appointment_date': appt.get('appointment_date'),
            'appointment_time': appt.get('appointment_time'),
            'doctor_name': appt.get('doctor_name'),
            'status': 'cancelled',
        })
    except Exception:
        pass
    return jsonify({'success': True, 'message': 'Appointment cancelled successfully!'})


@smart_bp.route('/api/reception/register-patient', methods=['POST'])
@staff_required(api=True)
@csrf_required
def api_reception_register_patient():
    """Reception/authorised staff register a walk-in patient account."""
    from database import (register_patient_account, get_patient_by_email,
                          get_patient_by_phone)
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()
    age = data.get('age')
    phone = (data.get('phone') or '').strip()
    email = (data.get('email') or '').strip()
    password = (data.get('password') or '').strip()
    if not all([name, age, phone, email, password]):
        return jsonify({'success': False, 'message': 'Name, age, phone, email and password are required.'}), 400
    if len(name) < 2:
        return jsonify({'success': False, 'message': 'Name must be at least 2 characters.'}), 400
    try:
        age = int(age)
        if not (1 <= age <= 120):
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Age must be between 1 and 120.'}), 400
    if len(password) < 8:
        return jsonify({'success': False, 'message': 'Password must be at least 8 characters.'}), 400
    if get_patient_by_email(email):
        return jsonify({'success': False, 'message': 'Email already exists.'}), 409
    if get_patient_by_phone(phone):
        return jsonify({'success': False, 'message': 'Phone number already exists.'}), 409
    pw_hash = bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
    patient_id = register_patient_account(name, age, phone, email, pw_hash)
    if not patient_id:
        return jsonify({'success': False, 'message': 'Registration failed.'}), 500
    try:
        audit.log_audit(user_type='staff', user_id=session.get('doctor_id') or 0,
                        action='reception_registered_patient',
                        entity_type='patient', entity_id=patient_id, request=request)
    except Exception:
        pass
    return jsonify({'success': True, 'patient_id': patient_id,
                    'message': 'Patient registered.'})


@smart_bp.route('/api/reception/patients/<int:patient_id>/reset-password', methods=['POST'])
@staff_required(api=True)
@csrf_required
def api_reception_reset_password(patient_id):
    """Staff-assisted account recovery: set a new password for a patient."""
    from database import get_patient_by_id, update_patient_password
    patient = get_patient_by_id(patient_id)
    if not patient:
        return jsonify({'success': False, 'message': 'Patient not found.'}), 404
    data = request.get_json(silent=True) or {}
    password = (data.get('password') or '').strip()
    if len(password) < 8 or len(password) > 128:
        return jsonify({'success': False, 'message': 'Password must be 8 to 128 characters.'}), 400
    pw_hash = bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
    if not update_patient_password(patient_id, pw_hash):
        return jsonify({'success': False, 'message': 'Could not update password.'}), 500
    try:
        audit.log_audit(user_type='staff', user_id=session.get('doctor_id') or 0,
                        action='patient_password_reset', entity_type='patient',
                        entity_id=patient_id, request=request)
    except Exception:
        pass
    return jsonify({'success': True, 'message': 'Patient password updated.'})


def _booked_department_id(patient_id):
    """Department of the patient's next booked appointment (today first).

    Used so the live queue opens on the department the patient actually booked
    instead of whatever happens to be the first department in the list.
    """
    rows = Database().fetch_all(
        "SELECT a.doctor_id FROM appointments a "
        "WHERE a.patient_id = %s AND a.status IN ('pending','approved') "
        "AND a.appointment_date >= CURDATE() "
        "ORDER BY a.appointment_date, a.appointment_time",
        (patient_id,)
    ) or []
    for row in rows:
        dept = get_doctor_department_for_doctor(row.get('doctor_id'))
        if dept and dept.get('department_id'):
            return dept['department_id']
    return None


@smart_bp.route('/my-queue')
@patient_required(api=False)
def my_queue_page():
    pid = session['patient_id']
    checkin = get_active_checkin(pid)
    token = get_active_token_for_patient(pid)
    ahead = 0
    if token and token.get('department_id'):
        queue = queue_management.build_department_queue(token['department_id'])
        for idx, item in enumerate(queue):
            if item.get('token_id') == token.get('token_id'):
                ahead = idx
                break
    upcoming = Database().fetch_all(
        "SELECT a.*, d.name AS doctor_name, d.specialization "
        "FROM appointments a JOIN doctors d ON a.doctor_id = d.doctor_id "
        "WHERE a.patient_id = %s AND a.status IN ('pending', 'approved') "
        "AND a.appointment_date >= CURDATE() "
        "ORDER BY a.appointment_date, a.appointment_time",
        (pid,)
    )
    journey_data = journey.build(pid)
    departments = get_all_departments(active_only=True)

    # Shared live queue: patients can look at any department, default = the one
    # their booked appointment belongs to, then their active check-in.
    selected_dept = request.args.get('dept', type=int)
    if not selected_dept:
        selected_dept = (_booked_department_id(pid)
                         or journey_data.get('department_id'))
    if not selected_dept and departments:
        selected_dept = departments[0]['department_id']
    board = queue_management.build_today_board(selected_dept)
    selected_department = next(
        (d for d in departments if d['department_id'] == selected_dept), None
    )
    board_doctor = get_doctor_for_department(selected_dept) if selected_dept else None

    return render_template(
        'my_queue.html',
        checkin=checkin,
        token=token,
        ahead=ahead,
        upcoming_appointments=upcoming,
        journey=journey_data,
        departments=departments,
        selected_dept=selected_dept,
        selected_department=selected_department,
        board=board,
        board_doctor=board_doctor,
    )


@smart_bp.route('/api/my-queue')
@patient_required(api=True)
def api_my_queue():
    pid = session['patient_id']
    token = get_active_token_for_patient(pid)
    ahead = 0
    est_wait = 0
    if token and token.get('department_id'):
        queue = queue_management.build_department_queue(token['department_id'])
        for idx, item in enumerate(queue):
            if item.get('token_id') == token.get('token_id'):
                ahead = idx
                break
        est_wait = queue_management.estimate_wait_min(token['department_id'])
    return jsonify({'success': True, 'token': token, 'ahead': ahead, 'est_wait_min': est_wait})


@smart_bp.route('/api/live-queue/<int:dept_id>')
@patient_required(api=True)
def api_live_queue(dept_id):
    """Shared live queue board for a department (masked names), for any patient."""
    board = queue_management.build_today_board(dept_id)
    dept = get_department_by_id(dept_id)
    if not board or not dept:
        return jsonify({'success': False, 'message': 'Department not found.'}), 404
    return jsonify({
        'success': True,
        'department': {'department_id': dept_id, 'name': dept.get('name'),
                       'doctor_name': dept.get('doctor_name')},
        'board': board,
    })


@smart_bp.route('/api/realtime/events')
@staff_required(api=True)
def api_realtime_events():
    after = request.args.get('after', 0, type=int)
    dept_id = request.args.get('department_id', default=None, type=int)
    return jsonify({'success': True, 'events': realtime.events_since(after=after, department_id=dept_id)})


# ---------------------------------------------------------------------------
# Admin Departments, Rules & Analytics
# ---------------------------------------------------------------------------

@smart_bp.route('/admin/departments')
@admin_required(api=False)
def admin_departments_page():
    generate_csrf_token()
    return render_template(
        'admin_departments.html',
        departments=get_all_departments(),
        doctors=get_all_doctors(),
        rules=get_routing_rules(active_only=False),
    )


@smart_bp.route('/api/admin/departments', methods=['POST'])
@admin_required(api=True)
@csrf_required
def api_admin_add_department():
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()
    if not name:
        return jsonify({'success': False, 'message': 'Department name is required.'}), 400
    dept_id = add_department(
        name=name,
        description=(data.get('description') or '').strip(),
        operating_hours=(data.get('operating_hours') or '09:00-18:00').strip(),
        capacity_per_day=int(data.get('capacity_per_day') or 50),
    )
    return jsonify({'success': bool(dept_id), 'department_id': dept_id})


@smart_bp.route('/api/admin/departments/<int:dept_id>/update', methods=['POST'])
@admin_required(api=True)
@csrf_required
def api_admin_update_department(dept_id):
    data = request.get_json(silent=True) or {}
    ok = update_department(
        dept_id,
        name=(data.get('name') or '').strip(),
        description=(data.get('description') or '').strip(),
        operating_hours=(data.get('operating_hours') or '09:00-18:00').strip(),
        capacity_per_day=int(data.get('capacity_per_day') or 50),
        is_active=int(data.get('is_active', 1)),
    )
    return jsonify({'success': bool(ok)})


@smart_bp.route('/api/admin/departments/<int:dept_id>/status', methods=['POST'])
@admin_required(api=True)
@csrf_required
def api_admin_department_status(dept_id):
    data = request.get_json(silent=True) or {}
    ok = set_department_status(dept_id, int(data.get('is_active', 1)))
    return jsonify({'success': bool(ok)})


@smart_bp.route('/api/admin/departments/<int:dept_id>/doctors', methods=['POST'])
@admin_required(api=True)
@csrf_required
def api_admin_department_doctors(dept_id):
    """Assign the ONE doctor that serves this department (empty clears it)."""
    data = request.get_json(silent=True) or {}
    raw = data.get('doctor_id')
    if raw is None:
        # Legacy list payloads: the first doctor wins, because there is only one.
        ids = [x for x in (data.get('doctor_ids') or []) if x]
        raw = ids[0] if ids else None

    doctor_id = None
    if raw not in (None, ''):
        try:
            doctor_id = int(raw) or None
        except (TypeError, ValueError):
            return jsonify({'success': False, 'message': 'Invalid doctor_id.'}), 400

    ok = set_department_doctor(dept_id, doctor_id)
    return jsonify({
        'success': bool(ok),
        'department_id': dept_id,
        'doctor_id': doctor_id,
    })


@smart_bp.route('/api/admin/rules', methods=['POST'])
@admin_required(api=True)
@csrf_required
def api_admin_toggle_rule():
    data = request.get_json(silent=True) or {}
    rule_id = int(data.get('rule_id'))
    is_active = int(data.get('is_active', data.get('is_enabled', 1)))
    ok = set_rule_status(rule_id, is_active)
    return jsonify({'success': bool(ok)})


@smart_bp.route('/api/admin/doctors/<int:doctor_id>/leave', methods=['POST'])
@admin_required(api=True)
@csrf_required
def api_admin_add_doctor_leave(doctor_id):
    """Admin: mark a doctor unavailable on one date (leave)."""
    from database import add_doctor_leave, get_doctor_by_id
    import re as _re
    if not get_doctor_by_id(doctor_id):
        return jsonify({'success': False, 'message': 'Doctor not found.'}), 404
    data = request.get_json(silent=True) or {}
    leave_date = (data.get('leave_date') or '').strip()
    if not _re.match(r'^\d{4}-\d{2}-\d{2}$', leave_date):
        return jsonify({'success': False, 'message': 'leave_date must be YYYY-MM-DD.'}), 400
    if not add_doctor_leave(doctor_id, leave_date, data.get('reason') or ''):
        return jsonify({'success': False, 'message': 'Could not save leave (it may already exist).'}), 409
    return jsonify({'success': True, 'message': 'Doctor leave saved.'})


@smart_bp.route('/api/admin/doctors/<int:doctor_id>/leave/<leave_date>', methods=['DELETE'])
@admin_required(api=True)
@csrf_required
def api_admin_remove_doctor_leave(doctor_id, leave_date):
    from database import remove_doctor_leave
    if not remove_doctor_leave(doctor_id, leave_date):
        return jsonify({'success': False, 'message': 'Leave not found.'}), 404
    return jsonify({'success': True, 'message': 'Doctor leave removed.'})


@smart_bp.route('/admin/analytics')
@admin_required(api=False)
def admin_analytics_page():
    return render_template(
        'admin_analytics.html',
        rules=get_routing_rules(active_only=False),
    )


@smart_bp.route('/api/admin/routing-logs')
@admin_required(api=True)
def api_admin_routing_logs():
    """Live routing decisions + audit trail for the admin console."""
    limit = request.args.get('limit', 50, type=int)
    return jsonify({
        'success': True,
        'routing': get_routing_logs(limit),
        'audit': get_audit_logs(limit),
    })


@smart_bp.route('/api/analytics/summary')
@admin_required(api=True)
def api_analytics_summary():
    return jsonify({'success': True, **analytics.summary()})


@smart_bp.route('/api/analytics/department-workload')
@admin_required(api=True)
def api_analytics_dept_workload():
    return jsonify({'success': True, 'data': analytics.department_workload()})


@smart_bp.route('/api/analytics/checks')
@admin_required(api=True)
def api_analytics_checks():
    days = request.args.get('days', 7, type=int)
    return jsonify({'success': True, 'data': analytics.checks_over_days(days)})


@smart_bp.route('/api/analytics/appointments')
@admin_required(api=True)
def api_analytics_appointments():
    days = request.args.get('days', 7, type=int)
    return jsonify({'success': True, 'data': analytics.appointments_over_days(days)})


@smart_bp.route('/api/analytics/calls')
@admin_required(api=True)
def api_analytics_calls():
    days = request.args.get('days', 7, type=int)
    return jsonify({'success': True, 'data': analytics.call_stats(days)})


@smart_bp.route('/api/audit/logs')
@admin_required(api=True)
def api_audit_logs():
    limit = request.args.get('limit', 100, type=int)
    return jsonify({'success': True, 'logs': get_audit_logs(limit)})


@smart_bp.route('/map')
def hospital_map_page():
    """Standalone wayfinding map (also usable as a reception kiosk)."""
    departments = get_all_departments(active_only=True)
    selected = request.args.get('dept', type=int)
    if not selected or not any(d['department_id'] == selected for d in departments):
        selected = departments[0]['department_id'] if departments else None
    return render_template('map.html', departments=departments, selected_dept=selected)


@smart_bp.route('/hospital')
def hospital_3d_page():
    """Third-person hospital exploration game (12 departments, corridors and lobby)."""
    return current_app.send_static_file('viewer/hospital-game/index.html')


@smart_bp.route('/hospital-model')
def hospital_3d_model():
    """Serve the pre-compressed hospital GLB (8.2 MB -> 1.6 MB on the wire)."""
    response = send_from_directory(
        current_app.static_folder,
        'models/sculta/hospital/hospital.glb.gz',
        mimetype='model/gltf-binary',
        download_name='hospital.glb',
        conditional=True,
        max_age=604800,
    )
    response.headers['Content-Encoding'] = 'gzip'
    response.headers['Vary'] = 'Accept-Encoding'
    response.headers['Cache-Control'] = 'public, max-age=604800'
    return response


@smart_bp.route('/simulation')
def simulation_page():
    """3D hospital simulation dashboard (staff / admin / kiosk)."""
    return render_template('simulation.html')


@smart_bp.route('/api/simulation/state')
def api_simulation_state():
    """Today's queue, departments and corridor graph for the 3D simulation."""
    from modules import simulation
    response = jsonify(simulation.state())
    response.headers['Cache-Control'] = 'no-store'
    return response


@smart_bp.route('/api/map/<int:department_id>')
def api_hospital_map(department_id):
    """Route, floor data and directions from a start point to a department."""
    from modules import hospital_map
    response = jsonify(hospital_map.build_route(department_id, request.args.get('from', 'entrance')))
    response.headers['Cache-Control'] = 'public, max-age=300'
    return response


@smart_bp.route('/api/notifications/logs')
@admin_required(api=True)
def api_notifications_logs():
    db = Database()
    rows = db.fetch_all(
        "SELECT * FROM notification_delivery_logs ORDER BY created_at DESC LIMIT 100"
    )
    return jsonify({'success': True, 'logs': rows})
