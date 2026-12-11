# -*- coding: utf-8 -*-
"""Call log pages and API for automatic appointment calls.

Access rules:
  * a doctor sees only the calls of their own appointments (read only)
  * an administrator sees every call and can queue a failed call again
No CallGate setting (URL, username, password) is sent to the browser.
"""
import logging
import secrets
from functools import wraps

from flask import (Blueprint, jsonify, redirect, render_template, request,
                   session, url_for)

from config import Config
from modules import call_jobs
from modules.security import csrf_required

logger = logging.getLogger(__name__)

calls_bp = Blueprint('calls', __name__)


def _role():
    """Current staff role for the call log: 'admin', 'doctor' or None."""
    if session.get('admin_logged_in'):
        return 'admin'
    if session.get('doctor_id'):
        return 'doctor'
    return None


def _page_login_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if not _role():
            return redirect(url_for('index'))
        return f(*args, **kwargs)
    return wrapper


def _staff_api_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if not _role():
            return jsonify({'success': False, 'message': 'Staff login required.'}), 401
        return f(*args, **kwargs)
    return wrapper


def _admin_api_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if not session.get('admin_logged_in'):
            return jsonify({'success': False, 'message': 'Administrator login required.'}), 403
        return f(*args, **kwargs)
    return wrapper


@calls_bp.route('/calls')
@_page_login_required
def call_logs_page():
    """Call history for doctors and administrators."""
    role = _role()
    doctor_id = None if role == 'admin' else session.get('doctor_id')
    try:
        jobs = call_jobs.list_call_jobs(doctor_id=doctor_id, limit=100)
        counts = call_jobs.status_counts()
    except Exception as exc:
        logger.warning('Call log load failed: %s', exc)
        jobs, counts = [], {}
    return render_template(
        'call_logs.html',
        nav_role=role,
        jobs=jobs,
        counts=counts,
        can_retry=(role == 'admin'),
        calling_enabled=Config.CALLGATE_ENABLED,
        config_problems=call_jobs.callgate_service.configuration_problems()
        if Config.CALLGATE_ENABLED else ['Automatic calls are off (CALLGATE_ENABLED=0).'],
    )


@calls_bp.route('/api/calls')
@_staff_api_required
def api_list_calls():
    """JSON call history. A doctor only sees their own appointments."""
    role = _role()
    doctor_id = None if role == 'admin' else session.get('doctor_id')
    status = (request.args.get('status') or '').strip() or None
    jobs = call_jobs.list_call_jobs(doctor_id=doctor_id, limit=100, status=status)
    for job in jobs:
        job['created_at'] = str(job.get('created_at') or '')
        job['last_attempt_at'] = str(job.get('last_attempt_at') or '')
    return jsonify({'success': True, 'calls': jobs,
                    'enabled': bool(Config.CALLGATE_ENABLED)})


@calls_bp.route('/api/calls/<int:call_id>/retry', methods=['POST'])
@_admin_api_required
@csrf_required
def api_retry_call(call_id):
    """Queue a failed call again (administrator only)."""
    result = call_jobs.requeue_job(call_id, by_label=session.get('admin_username') or 'admin')
    if result.get('success'):
        try:
            call_jobs.process_pending_jobs(limit=1)
        except Exception as exc:  # a send problem must not fail the requeue
            logger.warning('Call retry started but processing failed: %s', exc)
    return jsonify(result)


@calls_bp.route('/api/calls/webhook/<token>', methods=['POST'])
def call_webhook(token):
    """Receive CallGate call events (ringing, started, ended).

    The URL holds a shared secret, so only the phone (or someone who knows the
    secret) can post here. No login is needed: the phone has no session.
    """
    secret = Config.CALLGATE_WEBHOOK_SECRET or ''
    if not secret or not secrets.compare_digest(str(token), secret):
        return jsonify({'success': False, 'message': 'Unknown webhook.'}), 403

    data = request.get_json(silent=True) or {}
    event = str(data.get('event') or '')
    payload = data.get('payload') or {}
    phone = str(payload.get('phoneNumber') or '')
    try:
        row = call_jobs.record_call_event(event, phone)
    except Exception as exc:
        logger.warning('Call webhook failed: %s', exc)
        return jsonify({'success': False, 'message': 'Could not save the event.'}), 500
    return jsonify({'success': True, 'event': event, 'matched': bool(row)})


@calls_bp.route('/api/calls/process-now', methods=['POST'])
@_admin_api_required
@csrf_required
def api_process_now():
    """Send waiting calls now instead of waiting for the background worker."""
    try:
        summary = call_jobs.process_pending_jobs(limit=10)
    except Exception as exc:
        logger.exception('Manual call processing failed')
        return jsonify({'success': False, 'message': f'Processing failed: {exc}'})
    return jsonify({'success': True, 'summary': summary,
                    'message': summary.get('skipped') or
                    f"Sent {summary.get('initiated', 0)} call(s)."})
