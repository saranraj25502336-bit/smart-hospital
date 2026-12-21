# -*- coding: utf-8 -*-
"""Flask blueprint for the unified bilingual AI hospital receptionist.

Both TEXT mode and ChatGPT-style START VOICE mode inside the existing patient
chatbot call these endpoints. All hospital/appointment operations reuse
``services.appointments`` and ``database.py``.

Endpoints:
  POST /api/voice/session/start
  POST /api/voice/session/end
  POST /api/voice/message
  GET  /api/voice/hospital-info
  GET  /api/voice/departments
  GET  /api/voice/doctors
  GET  /api/voice/availability
  GET  /api/voice/appointments
  POST /api/voice/appointments/book
  POST /api/voice/appointments/cancel
  POST /api/voice/appointments/reschedule
"""

import logging
from flask import Blueprint, jsonify, request

from modules.rate_limit import limiter
from modules.security import csrf_required, generate_csrf_token
from services.voice_receptionist import (
    appointment_service as appt_tools,
    conversation_manager,
    hospital_service as hosp_tools,
    receptionist_ai,
    speech_service,
)
from services.voice_receptionist.security_service import (
    PRIVACY_NOTICE,
    get_authenticated_patient_id,
    get_authenticated_patient_name,
    language_tag,
    require_patient_auth,
    safe_error_response,
    sanitize_language,
    sanitize_text,
)

logger = logging.getLogger(__name__)

voice_receptionist_bp = Blueprint('voice_receptionist', __name__, url_prefix='/api/voice')


@voice_receptionist_bp.route('/session/start', methods=['POST'])
@limiter.limit('30 per minute')
def start_voice_session():
    """Initialize voice mode inside the existing chatbot for logged-in patients."""
    patient_id = get_authenticated_patient_id()
    if not patient_id:
        return safe_error_response(
            'Please log in as a patient to start voice receptionist mode. Text chat is still available.',
            code='unauthorized',
            status=401,
        )

    data = request.get_json(silent=True) or {}
    lang = sanitize_language(data.get('language'))
    state = conversation_manager.get_or_create(patient_id=patient_id)
    if lang:
        conversation_manager.set_language(state, lang)
    conversation_manager.set_voice_state(state, 'CONNECTING')

    return jsonify({
        'success': True,
        'conversation': conversation_manager.snapshot(state),
        'patient_name': get_authenticated_patient_name(),
        'speech': speech_service.get_config(),
        'privacy_notice': PRIVACY_NOTICE,
        'csrf_token': generate_csrf_token(),
    })


@voice_receptionist_bp.route('/session/end', methods=['POST'])
@limiter.limit('60 per minute')
def end_voice_session():
    """End voice mode while preserving the shared chat conversation."""
    patient_id = get_authenticated_patient_id()
    state = conversation_manager.get_or_create(patient_id=patient_id)
    conversation_manager.set_voice_state(state, 'ENDED')
    return jsonify({
        'success': True,
        'conversation': conversation_manager.snapshot(state),
    })


@voice_receptionist_bp.route('/message', methods=['POST'])
@limiter.limit('40 per minute')
def voice_message():
    """Unified TEXT + VOICE conversation turn endpoint."""
    data = request.get_json(silent=True) or {}
    message = sanitize_text(data.get('message'))
    if not message:
        return safe_error_response('No message provided.', code='empty_message', status=400)

    mode = 'voice' if str(data.get('mode') or 'text').lower() == 'voice' else 'text'
    language_hint = data.get('language')

    # Always derive patient identity from the server session — ignore any body patient_id.
    patient_id = get_authenticated_patient_id()
    patient_name = get_authenticated_patient_name()

    state = conversation_manager.get_or_create(patient_id=patient_id)
    if mode == 'voice':
        conversation_manager.set_voice_state(state, 'PROCESSING')

    result = receptionist_ai.handle_turn(
        user_message=message,
        patient_id=patient_id,
        patient_name=patient_name,
        language_hint=language_hint,
        mode=mode,
        state=state,
    )

    if not result.get('success'):
        if mode == 'voice':
            conversation_manager.set_voice_state(state, 'ERROR')
        return jsonify(result), 400

    tts_payload = None
    if mode == 'voice':
        # Only calls external TTS if a server provider key is configured; otherwise signals browser fallback.
        tts_payload = speech_service.synthesize(result.get('response', ''), lang=result.get('language'))
        conversation_manager.set_voice_state(state, 'SPEAKING')

    return jsonify({
        'success': True,
        'response': result.get('response'),
        'language': result.get('language'),
        'language_tag': result.get('language_tag') or language_tag(result.get('language')),
        'mode': mode,
        'emergency': bool(result.get('emergency')),
        'action_result': result.get('action_result'),
        'provider': result.get('provider'),
        'conversation': result.get('state'),
        'tts': tts_payload,
        'authenticated': bool(patient_id),
    })


@voice_receptionist_bp.route('/hospital-info', methods=['GET'])
def hospital_info():
    """Return verified hospital information."""
    return jsonify({'success': True, 'hospital': hosp_tools.get_hospital_information()})


@voice_receptionist_bp.route('/departments', methods=['GET'])
def list_departments():
    """Return real active departments."""
    depts = hosp_tools.get_available_departments()
    return jsonify({'success': True, 'departments': depts})


@voice_receptionist_bp.route('/doctors', methods=['GET'])
def list_doctors():
    """Return real active doctors, optionally filtered by department_id."""
    dept_id = request.args.get('department_id')
    res = hosp_tools.get_doctors_by_department(dept_id)
    if not res.get('ok'):
        status = 404 if res.get('error') == 'department_not_found' else 500
        return safe_error_response('Unable to retrieve doctors.', code=res.get('error'), status=status)
    return jsonify({'success': True, 'doctors': res.get('doctors', [])})


@voice_receptionist_bp.route('/availability', methods=['GET'])
def check_availability():
    """Return real open slots for a doctor/department and date."""
    doctor_id = request.args.get('doctor_id')
    department_id = request.args.get('department_id')
    date_str = sanitize_text(request.args.get('date'), max_len=16)
    if not date_str:
        return safe_error_response('Date (YYYY-MM-DD) is required.', code='bad_date', status=400)
    payload, status = hosp_tools.get_available_slots(doctor_id, date_str, department_id=department_id)
    return jsonify(payload), status


@voice_receptionist_bp.route('/appointments', methods=['GET'])
@require_patient_auth
def my_appointments():
    """Return ONLY the authenticated patient's appointments."""
    patient_id = get_authenticated_patient_id()
    include_past = request.args.get('include_past', '0').lower() in ('1', 'true', 'yes')
    res = appt_tools.get_patient_appointments(patient_id, include_past=include_past)
    if not res.get('ok'):
        return safe_error_response(res.get('message', 'Unable to retrieve appointments.'),
                                   code=res.get('error', 'db_error'), status=500)
    return jsonify({'success': True, 'appointments': res.get('appointments', [])})


@voice_receptionist_bp.route('/appointments/book', methods=['POST'])
@limiter.limit('15 per minute')
@require_patient_auth
@csrf_required
def book_appointment():
    """Direct confirmed booking endpoint (used by confirmation button in chat UI)."""
    patient_id = get_authenticated_patient_id()
    data = request.get_json(silent=True) or {}
    confirmed = bool(data.get('confirmed'))
    if not confirmed:
        return safe_error_response(
            'Explicit confirmation is required before booking.',
            code='confirmation_required',
            status=400,
        )
    res = appt_tools.create_appointment(
        patient_id,
        {
            'doctor_id': data.get('doctor_id'),
            'date': data.get('date'),
            'time': data.get('time'),
            'symptoms': data.get('symptoms', ''),
        },
        confirmed=True,
        request_id=data.get('request_id'),
    )
    if not res.get('ok'):
        return safe_error_response(
            res.get('message', 'Booking failed.'),
            code=res.get('error', 'booking_failed'),
            status=int(res.get('status', 400)),
        )
    state = conversation_manager.get_or_create(patient_id=patient_id)
    conversation_manager.clear_booking_state(state)
    return jsonify({'success': True, **res})


@voice_receptionist_bp.route('/appointments/cancel', methods=['POST'])
@limiter.limit('15 per minute')
@require_patient_auth
@csrf_required
def cancel_appointment():
    """Cancel an owned appointment with explicit confirmation."""
    patient_id = get_authenticated_patient_id()
    data = request.get_json(silent=True) or {}
    if not bool(data.get('confirmed')):
        return safe_error_response(
            'Explicit confirmation is required before cancelling.',
            code='confirmation_required',
            status=400,
        )
    res = appt_tools.cancel_appointment(data.get('appointment_id'), patient_id, confirmed=True)
    if not res.get('ok'):
        return safe_error_response(
            res.get('message', 'Cancellation failed.'),
            code=res.get('error', 'cancel_failed'),
            status=int(res.get('status', 400)),
        )
    state = conversation_manager.get_or_create(patient_id=patient_id)
    conversation_manager.clear_pending_action(state)
    return jsonify({'success': True, **res})


@voice_receptionist_bp.route('/appointments/reschedule', methods=['POST'])
@limiter.limit('15 per minute')
@require_patient_auth
@csrf_required
def reschedule_appointment():
    """Reschedule an owned appointment with explicit confirmation."""
    patient_id = get_authenticated_patient_id()
    data = request.get_json(silent=True) or {}
    if not bool(data.get('confirmed')):
        return safe_error_response(
            'Explicit confirmation is required before rescheduling.',
            code='confirmation_required',
            status=400,
        )
    res = appt_tools.reschedule_appointment(
        data.get('appointment_id'),
        patient_id,
        data.get('new_date'),
        data.get('new_time'),
        confirmed=True,
    )
    if not res.get('ok'):
        return safe_error_response(
            res.get('message', 'Rescheduling failed.'),
            code=res.get('error', 'reschedule_failed'),
            status=int(res.get('status', 400)),
        )
    state = conversation_manager.get_or_create(patient_id=patient_id)
    conversation_manager.clear_pending_action(state)
    return jsonify({'success': True, **res})
