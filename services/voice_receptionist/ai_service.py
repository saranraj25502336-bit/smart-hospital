# -*- coding: utf-8 -*-
"""Bilingual AI Hospital Receptionist reasoning engine.

Primary engine: Groq OpenAI-compatible API (``openai/gpt-oss-120b`` with tool/function calling).
Optional fallback: Google Gemini REST API (if GROQ_API_KEY is not set and GEMINI_API_KEY is set).

All API keys stay strictly on the server (read from environment via Config).
Patient identity is NEVER passed by the model or frontend — it is bound from
the server-side Flask session.
"""

import json
import logging
import time
from datetime import datetime, timedelta, timezone

import requests

from config import Config
from . import appointment_service as appt_tools
from . import hospital_service as hosp_tools
from .conversation_service import conversation_manager
from .security_service import (
    detect_language,
    is_explicit_cancellation,
    is_explicit_confirmation,
    language_tag,
    sanitize_language,
)

logger = logging.getLogger(__name__)

# Emergency triage keywords (EN + TA + Tanglish)
EMERGENCY_KEYWORDS = (
    'chest pain', 'difficulty breathing', 'cannot breathe', "can't breathe",
    'shortness of breath', 'heart attack', 'stroke', 'heavy bleeding',
    'uncontrolled bleeding', 'seizure', 'unconscious', 'passed out',
    'not breathing', 'anaphylaxis', 'severe allergic', 'suicide',
    'kill myself', 'overdose', 'poisoning', 'choking',
    'நெஞ்சு வலி', 'மூச்சுத் திணறல்', 'மூச்சு விட முடியல', 'மயக்கம்',
    'வலிப்பு', 'அதிக ரத்தப்போக்கு', 'மாரடைப்பு', 'தற்கொலை',
    'nenju vali', 'moochu thinnaral', 'moochu vida mudiyala', 'mayakkam',
)

EMERGENCY_REPLY = {
    'en': (
        'EMERGENCY: Please call 108 (India) or go to the nearest Emergency Room immediately. '
        'Do not wait for an appointment booking. Our Emergency desk is open 24/7.'
    ),
    'ta': (
        'அவசரம்: உடனடியாக 108 ஐ அழைக்கவும் அல்லது அருகிலுள்ள அவசர சிகிச்சைப் பிரிவுக்குச் செல்லுங்கள். '
        'சந்திப்பு பதிவிற்காகக் காத்திருக்க வேண்டாம். எங்கள் அவசரப் பிரிவு 24/7 செயல்படுகிறது.'
    ),
}

# Gemini function declarations (approved backend tools — NO arbitrary SQL!)
GEMINI_FUNCTION_DECLARATIONS = [
    {
        'name': 'get_hospital_information',
        'description': 'Get verified hospital name, address, phone, emergency number, working hours, and booking rules.',
        'parameters': {'type': 'OBJECT', 'properties': {}},
    },
    {
        'name': 'get_available_departments',
        'description': 'List real active hospital departments from the database.',
        'parameters': {'type': 'OBJECT', 'properties': {}},
    },
    {
        'name': 'get_doctors_by_department',
        'description': 'List real active doctors from the database, optionally filtered by department_id.',
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'department_id': {
                    'type': 'INTEGER',
                    'description': 'Optional department_id from get_available_departments.',
                },
            },
        },
    },
    {
        'name': 'find_doctor',
        'description': (
            'Find active doctors by name. Returns each doctor with verified department and '
            'a display_name in the mandatory format "Dr. [Name] — [Department]". '
            'Use this for questions like "Who is Dr. ...?"'
        ),
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'query': {'type': 'STRING', 'description': 'Doctor name or part of the name.'},
            },
            'required': ['query'],
        },
    },
    {
        'name': 'get_doctor_schedule',
        'description': 'Get a doctor verified department, weekly schedule and optionally free slots for a date (YYYY-MM-DD).',
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'doctor_id': {'type': 'INTEGER', 'description': 'Doctor ID from database.'},
                'department_id': {'type': 'INTEGER', 'description': 'Optional department context when a doctor has several departments.'},
                'date': {'type': 'STRING', 'description': 'Optional date in YYYY-MM-DD format.'},
            },
            'required': ['doctor_id'],
        },
    },
    {
        'name': 'get_available_slots',
        'description': 'Check real open appointment time slots for a doctor (or department) on a date (YYYY-MM-DD).',
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'doctor_id': {'type': 'INTEGER', 'description': 'Doctor ID.'},
                'department_id': {'type': 'INTEGER', 'description': 'Department ID if no specific doctor was chosen.'},
                'date': {'type': 'STRING', 'description': 'Date in YYYY-MM-DD format.'},
            },
            'required': ['date'],
        },
    },
    {
        'name': 'get_patient_appointments',
        'description': 'Get the currently logged-in patient appointments from the database.',
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'include_past': {'type': 'BOOLEAN', 'description': 'Whether to include past/cancelled appointments.'},
            },
        },
    },
    {
        'name': 'get_appointment_details',
        'description': 'Get verified details for one appointment belonging to the logged-in patient.',
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'appointment_id': {'type': 'INTEGER', 'description': 'Appointment ID.'},
            },
            'required': ['appointment_id'],
        },
    },
    {
        'name': 'prepare_appointment_booking',
        'description': (
            'Validate a real doctor/date/time slot and stage it for explicit patient confirmation. '
            'Does NOT create the appointment yet — you must read back the details and ask the patient to confirm.'
        ),
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'doctor_id': {'type': 'INTEGER', 'description': 'Doctor ID.'},
                'department_id': {
                    'type': 'INTEGER',
                    'description': 'Department ID for this booking. Required only when the doctor belongs to several departments.',
                },
                'date': {'type': 'STRING', 'description': 'Appointment date YYYY-MM-DD.'},
                'time': {'type': 'STRING', 'description': 'Appointment time HH:MM (24-hour).'},
                'symptoms': {'type': 'STRING', 'description': 'Brief reason/symptoms if mentioned.'},
            },
            'required': ['doctor_id', 'date', 'time'],
        },
    },
    {
        'name': 'prepare_appointment_cancellation',
        'description': (
            'Stage cancellation of an owned appointment for explicit patient confirmation. '
            'Does NOT cancel yet — you must read back the appointment details and ask to confirm.'
        ),
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'appointment_id': {'type': 'INTEGER', 'description': 'Appointment ID owned by the patient.'},
            },
            'required': ['appointment_id'],
        },
    },
    {
        'name': 'prepare_appointment_reschedule',
        'description': (
            'Validate a new slot and stage rescheduling of an owned appointment for explicit patient confirmation. '
            'Does NOT update yet — read back old and new details and ask to confirm.'
        ),
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'appointment_id': {'type': 'INTEGER', 'description': 'Appointment ID owned by the patient.'},
                'new_date': {'type': 'STRING', 'description': 'New date YYYY-MM-DD.'},
                'new_time': {'type': 'STRING', 'description': 'New time HH:MM (24-hour).'},
            },
            'required': ['appointment_id', 'new_date', 'new_time'],
        },
    },
    {
        'name': 'get_patient_dashboard_guidance',
        'description': 'Get verified navigation instructions for hospital portal features (appointments, dashboard, queue, records, pharmacy, hospital_map, profile).',
        'parameters': {
            'type': 'OBJECT',
            'properties': {
                'feature_name': {'type': 'STRING', 'description': 'Feature name to explain.'},
            },
            'required': ['feature_name'],
        },
    },
]


def _ist_today():
    """Return current date in IST (Asia/Kolkata) without requiring external tzdata."""
    ist = timezone(timedelta(hours=5, minutes=30))
    return datetime.now(ist)


def _format_12h(hhmm):
    try:
        h, m = int(str(hhmm)[:2]), int(str(hhmm)[3:5])
        suffix = 'AM' if h < 12 else 'PM'
        hr = h % 12 or 12
        return f'{hr}:{m:02d} {suffix}'
    except Exception:
        return str(hhmm)


def _schema_to_openai(schema):
    """Convert Gemini-style uppercase JSON schema types to standard OpenAI JSON schema."""
    if not isinstance(schema, dict):
        return schema
    out = {}
    for k, v in schema.items():
        if k == 'type' and isinstance(v, str):
            out[k] = v.lower()
        elif k == 'properties' and isinstance(v, dict):
            out[k] = {pk: _schema_to_openai(pv) for pk, pv in v.items()}
        elif isinstance(v, dict):
            out[k] = _schema_to_openai(v)
        else:
            out[k] = v
    return out


OPENAI_TOOLS = [
    {
        'type': 'function',
        'function': {
            'name': fd['name'],
            'description': fd['description'],
            'parameters': _schema_to_openai(fd.get('parameters') or {'type': 'OBJECT', 'properties': {}}),
        },
    }
    for fd in GEMINI_FUNCTION_DECLARATIONS
]


class ReceptionistAIService:
    """Shared Groq-powered (with optional Gemini fallback) bilingual AI hospital receptionist."""

    FALLBACK_GROQ_MODELS = ('openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b')
    FALLBACK_GEMINI_MODELS = ('gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite')

    def _groq_key(self):
        return (getattr(Config, 'GROQ_API_KEY', '') or '').strip()

    def _groq_models(self):
        primary = (getattr(Config, 'GROQ_MODEL', '') or 'openai/gpt-oss-120b').strip()
        models = [primary]
        for m in self.FALLBACK_GROQ_MODELS:
            if m not in models:
                models.append(m)
        return models

    def _gemini_key(self):
        return (getattr(Config, 'GEMINI_API_KEY', '') or '').strip()

    def _gemini_models(self):
        primary = (getattr(Config, 'GEMINI_MODEL', '') or 'gemini-flash-lite-latest').strip()
        models = [primary]
        for m in self.FALLBACK_GEMINI_MODELS:
            if m not in models:
                models.append(m)
        return models

    def _check_emergency(self, text, lang):
        low = str(text or '').lower()
        if any(kw in low for kw in EMERGENCY_KEYWORDS):
            return EMERGENCY_REPLY['ta'] if lang == 'ta' else EMERGENCY_REPLY['en']
        return None

    def _system_instruction(self, patient_id, patient_name, lang, state, mode='text'):
        now = _ist_today()
        today_str = now.strftime('%Y-%m-%d (%A)')
        tomorrow_str = (now + timedelta(days=1)).strftime('%Y-%m-%d (%A)')
        auth_line = (
            f'AUTHENTICATED PATIENT: Logged in as "{patient_name or "Patient"}". '
            'You can check their appointments and prepare bookings/cancellations/reschedules.'
            if patient_id else
            'AUTHENTICATED PATIENT: NOT logged in. You may answer general hospital info, '
            'departments, doctors, and available slots, but for personal appointments or booking '
            'you MUST politely ask the patient to log in first.'
        )
        pending = conversation_manager.get_pending_action(state)
        pending_line = (
            f'PENDING ACTION AWAITING CONFIRMATION: {json.dumps(pending, ensure_ascii=False)}'
            if pending else
            'PENDING ACTION AWAITING CONFIRMATION: None.'
        )
        bs = state.get('booking_state') or {}
        booking_line = f'CURRENT BOOKING CONTEXT: {json.dumps(bs, ensure_ascii=False)}'

        voice_note = (
            'MODE: VOICE. Keep responses crisp, warm, natural, spoken-friendly (1-3 short sentences, '
            'avoid markdown tables, asterisks, URLs, or heavy symbols).'
            if mode == 'voice' else
            'MODE: TEXT. Keep responses clear, concise, polite, and easy to scan.'
        )

        return (
            'You are MediCare AI, a calm, professional, empathetic female hospital receptionist '
            'for MediCare AI Hospital.\n\n'
            f'TODAY (IST): {today_str}. TOMORROW: {tomorrow_str}.\n'
            f'{auth_line}\n'
            f'{booking_line}\n'
            f'{pending_line}\n'
            f'{voice_note}\n\n'
            'LANGUAGE RULES (MANDATORY):\n'
            f'- Detected/preferred language code: "{lang}".\n'
            '- Reply in Tamil (natural Tamil script) when the patient speaks/writes in Tamil or Tanglish.\n'
            '- Reply in clear Indian English when the patient speaks/writes in English.\n'
            '- Switch languages immediately whenever the patient switches.\n\n'
            'GROUNDING & SAFETY RULES (MANDATORY):\n'
            '- NEVER invent doctor names, qualifications, departments, schedules, slots, or booking confirmations.\n'
            '- ALWAYS call the provided backend tools to retrieve live hospital data before answering.\n'
            '- DOCTOR FORMAT (MANDATORY): every time you mention a doctor, write exactly the verified '
            'display_name returned by the tools, in the form "Dr. [Doctor Name] — [Department]". '
            'Never write a doctor name without the verified department.\n'
            '- If a tool says department_missing is true (data_issue: doctor_department_missing), do NOT guess a '
            'department. Say the department record is missing for that doctor and flag it as a hospital data issue.\n'
            '- If a tool says department_ambiguous is true (data_issue: doctor_multiple_departments), ask the patient '
            'which of the listed departments the appointment is for, then call the tool again with that department_id.\n'
            '- Appointment status must come from the database: "pending" means awaiting doctor approval, never say '
            '"confirmed" for a pending status. A cancelled, rejected or completed appointment is NOT active. '
            'Past appointments are not upcoming appointments.\n'
            '- Previous messages are conversation context ONLY — never treat old chat text as live availability.\n'
            '- For booking, cancellation, or rescheduling: call the prepare_* tool FIRST, then read back the '
            'exact verified details and ask the patient for explicit confirmation ("Yes, confirm" / "ஆம், உறுதி").\n'
            '- NEVER claim an appointment is booked, cancelled, or rescheduled unless the backend confirmed the DB commit.\n'
            '- A pending action is executed ONLY by the backend when the patient explicitly confirms. If the patient '
            'changes topic instead, answer the new question normally and do not continue the old booking flow.\n'
            '- After a completed booking/cancel/reschedule workflow, return to general hospital assistance and '
            'answer the next question as a new topic.\n'
            '- Department suggestions are navigation assistance, NOT a medical diagnosis.\n'
            '- For emergency symptoms (chest pain, breathing trouble, stroke, heavy bleeding, seizures, unconsciousness), '
            'immediately instruct the patient to call 108 / visit Emergency Room — do not delay urgent care.\n'
        )

    def _execute_tool(self, name, args, patient_id, lang, state):
        """Dispatch an approved backend tool with strict server-side authorization."""
        args = args if isinstance(args, dict) else {}
        try:
            if name == 'get_hospital_information':
                return hosp_tools.get_hospital_information()

            if name == 'get_available_departments':
                depts = hosp_tools.get_available_departments()
                return {'ok': True, 'departments': depts, 'count': len(depts)}

            if name == 'get_doctors_by_department':
                dept_id = args.get('department_id')
                res = hosp_tools.get_doctors_by_department(dept_id)
                if dept_id is not None and res.get('ok'):
                    dept_name = ''
                    try:
                        for d in hosp_tools.get_available_departments():
                            if int(d['department_id']) == int(dept_id):
                                dept_name = d['name']
                                break
                    except Exception:
                        dept_name = ''
                    conversation_manager.update_booking_state(
                        state, department_id=int(dept_id), department_name=dept_name
                    )
                return res

            if name == 'find_doctor':
                return hosp_tools.find_doctor(args.get('query') or args.get('name') or '')

            if name == 'get_doctor_schedule':
                doc_id = args.get('doctor_id')
                return hosp_tools.get_doctor_schedule(doc_id, args.get('date'))

            if name == 'get_available_slots':
                date_str = args.get('date')
                doc_id = args.get('doctor_id')
                dept_id = args.get('department_id')
                payload, _ = hosp_tools.get_available_slots(doc_id, date_str, department_id=dept_id)
                if payload.get('success') and payload.get('doctor_id'):
                    conversation_manager.update_booking_state(
                        state,
                        doctor_id=payload.get('doctor_id'),
                        doctor_name=payload.get('doctor_name') or '',
                        doctor_display_name=payload.get('display_name') or '',
                        department_id=payload.get('department_id'),
                        department_name=payload.get('department_name') or '',
                        date=payload.get('date') or date_str,
                        step='selecting_slot',
                    )
                return payload

            if name == 'get_patient_appointments':
                return appt_tools.get_patient_appointments(
                    patient_id, include_past=bool(args.get('include_past', False))
                )

            if name == 'get_appointment_details':
                return appt_tools.get_appointment_details(args.get('appointment_id'), patient_id)

            if name == 'prepare_appointment_booking':
                if not patient_id:
                    return {
                        'ok': False,
                        'error': 'unauthorized',
                        'message': 'Please log in as a patient before booking an appointment.',
                    }
                doc_id = args.get('doctor_id')
                date_str = args.get('date')
                time_str = args.get('time')
                symptoms = str(args.get('symptoms') or '').strip()[:400]
                check = appt_tools.validate_booking_candidate(doc_id, date_str, time_str)
                if not check.get('ok'):
                    return {
                        'ok': False,
                        'error': check.get('code'),
                        'message': check.get('message'),
                    }
                doc = check['doctor']
                doc_id = int(doc.get('doctor_id'))
                iso_date = check['date'].isoformat()
                norm_time = check['time']
                disp_time = _format_12h(norm_time)

                # Centralized verified doctor -> department resolution.
                preferred_dept = args.get('department_id')
                bs = state.get('booking_state') or {}
                if preferred_dept is None and bs.get('department_id') is not None:
                    if bs.get('doctor_id') in (None, doc_id):
                        preferred_dept = bs.get('department_id')
                dept_res = hosp_tools.resolve_doctor_department(doc_id, preferred_department_id=preferred_dept)
                if dept_res.get('ambiguous'):
                    return {
                        'ok': False,
                        'error': 'department_ambiguous',
                        'doctor_id': doc_id,
                        'doctor_name': doc.get('name') or '',
                        'departments': dept_res.get('departments') or [],
                        'message': (
                            f'{doc.get("name")} is linked to more than one department. '
                            'Ask the patient which department this appointment is for, then call '
                            'prepare_appointment_booking again with that department_id.'
                        ),
                    }
                dept_id = dept_res.get('department_id')
                dept_name = dept_res.get('department_name') or ''
                dept_missing = bool(dept_res.get('missing'))
                display = hosp_tools.format_doctor_label(doc.get('name'), dept_name)
                summary_en = f'Book appointment with {display} on {iso_date} at {disp_time}'
                summary_ta = f'{display} மருத்துவருடன் {iso_date} அன்று {disp_time} மணிக்கு சந்திப்பு பதிவு'
                if dept_missing:
                    summary_en += ' (department record is missing for this doctor)'
                conversation_manager.update_booking_state(
                    state,
                    doctor_id=doc_id,
                    doctor_name=doc.get('name') or '',
                    doctor_display_name=display,
                    department_id=dept_id,
                    department_name=dept_name,
                    date=iso_date,
                    time=norm_time,
                    symptoms=symptoms,
                )
                conversation_manager.set_pending_action(
                    state,
                    'book',
                    {
                        'doctor_id': doc_id,
                        'doctor_name': doc.get('name') or '',
                        'doctor_display_name': display,
                        'department_id': dept_id,
                        'department_name': dept_name,
                        'date': iso_date,
                        'time': norm_time,
                        'symptoms': symptoms,
                    },
                    summary_en=summary_en,
                    summary_ta=summary_ta,
                )
                result = {
                    'ok': True,
                    'status': 'awaiting_confirmation',
                    'doctor_id': doc_id,
                    'doctor_name': doc.get('name'),
                    'display_name': display,
                    'department_id': dept_id,
                    'department_name': dept_name,
                    'department_missing': dept_missing,
                    'data_issue': 'doctor_department_missing' if dept_missing else None,
                    'date': iso_date,
                    'time': norm_time,
                    'display_time': disp_time,
                    'summary': summary_ta if lang == 'ta' else summary_en,
                    'instruction': 'Read these exact details back and ask for explicit confirmation. Not booked yet.',
                }
                if dept_missing:
                    result['instruction'] += (
                        ' The department is not recorded for this doctor in the database. '
                        'Do not invent a department. Tell the patient the department record is missing '
                        'and flag it as a data issue.'
                    )
                return result

            if name == 'prepare_appointment_cancellation':
                if not patient_id:
                    return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.'}
                aid = args.get('appointment_id')
                det = appt_tools.get_appointment_details(aid, patient_id)
                if not det.get('ok'):
                    return det
                appt = det['appointment']
                if appt['status'] not in ('pending', 'approved') or appt.get('is_past'):
                    return {
                        'ok': False,
                        'error': 'not_cancellable',
                        'status': appt['status'],
                        'is_past': bool(appt.get('is_past')),
                        'message': f'This appointment cannot be cancelled because its real status is "{appt["status"]}".',
                    }
                display = appt.get('doctor_display_name') or appt.get('doctor_name') or ''
                summary_en = (
                    f'Cancel appointment #{appt["appointment_id"]} with {display} '
                    f'on {appt["appointment_date"]} at {_format_12h(appt["appointment_time"])}'
                )
                summary_ta = (
                    f'{display} மருத்துவருடன் {appt["appointment_date"]} '
                    f'{_format_12h(appt["appointment_time"])} சந்திப்பை (#{appt["appointment_id"]}) ரத்து செய்தல்'
                )
                conversation_manager.set_pending_action(
                    state,
                    'cancel',
                    {
                        'appointment_id': appt['appointment_id'],
                        'doctor_display_name': display,
                        'appointment_date': appt['appointment_date'],
                        'appointment_time': appt['appointment_time'],
                    },
                    summary_en=summary_en, summary_ta=summary_ta,
                )
                return {
                    'ok': True,
                    'status': 'awaiting_confirmation',
                    'summary': summary_ta if lang == 'ta' else summary_en,
                    'instruction': 'Read these details back and ask for explicit confirmation to cancel.',
                }

            if name == 'prepare_appointment_reschedule':
                if not patient_id:
                    return {'ok': False, 'error': 'unauthorized', 'message': 'Please log in first.'}
                aid = args.get('appointment_id')
                new_date = args.get('new_date')
                new_time = args.get('new_time')
                det = appt_tools.get_appointment_details(aid, patient_id)
                if not det.get('ok'):
                    return det
                appt = det['appointment']
                if appt['status'] not in ('pending', 'approved') or appt.get('is_past'):
                    return {
                        'ok': False,
                        'error': 'not_reschedulable',
                        'status': appt['status'],
                        'is_past': bool(appt.get('is_past')),
                        'message': f'This appointment cannot be rescheduled because its real status is "{appt["status"]}".',
                    }
                from services import appointments as core_appt
                check = core_appt.validate_slot(
                    appt['doctor_id'], new_date, new_time, exclude_appointment_id=appt['appointment_id']
                )
                if not check.get('ok'):
                    return {'ok': False, 'error': check.get('code'), 'message': check.get('message')}
                iso_date = check['date'].isoformat()
                norm_time = check['time']
                display = appt.get('doctor_display_name') or appt.get('doctor_name') or ''
                summary_en = (
                    f'Reschedule appointment #{appt["appointment_id"]} with {display} '
                    f'from {appt["appointment_date"]} {_format_12h(appt["appointment_time"])} '
                    f'to {iso_date} {_format_12h(norm_time)}'
                )
                summary_ta = (
                    f'{display} சந்திப்பை (#{appt["appointment_id"]}) '
                    f'{iso_date} {_format_12h(norm_time)} நேரத்திற்கு மாற்றுதல்'
                )
                conversation_manager.set_pending_action(
                    state, 'reschedule',
                    {'appointment_id': appt['appointment_id'], 'new_date': iso_date, 'new_time': norm_time},
                    summary_en=summary_en, summary_ta=summary_ta,
                )
                return {
                    'ok': True,
                    'status': 'awaiting_confirmation',
                    'summary': summary_ta if lang == 'ta' else summary_en,
                    'instruction': 'Read both old and new details back and ask for explicit confirmation.',
                }

            if name == 'get_patient_dashboard_guidance':
                return hosp_tools.get_patient_dashboard_guidance(args.get('feature_name', ''), lang=lang)

            return {'ok': False, 'error': 'unknown_tool', 'message': f'Tool "{name}" is not permitted.'}
        except Exception as exc:
            logger.warning('Tool %s error: %s', name, type(exc).__name__)
            return {'ok': False, 'error': 'tool_error', 'message': 'Unable to complete that hospital lookup right now.'}

    def _execute_pending_action(self, pending, patient_id, lang, state):
        """Execute a previously staged action ONLY after explicit confirmation.

        A success is reported only after the committed row is read back from
        the database and verified (owner, doctor, status, department).
        """
        action_type = pending.get('type')
        payload = pending.get('payload') or {}

        if action_type == 'book':
            conversation_manager.update_booking_state(state, step='processing')
            res = appt_tools.create_appointment(patient_id, payload, confirmed=True)
            if not res.get('ok'):
                conversation_manager.clear_pending_action(state)
                conversation_manager.update_booking_state(state, step='failed')
                err_msg = res.get('message') or 'Could not complete the booking.'
                reply = (
                    f'மன்னிக்கவும், சந்திப்பு பதிவு செய்யப்படவில்லை: {err_msg} வேறு நேரத்தைத் தேர்வு செய்யலாமா?'
                    if lang == 'ta' else
                    f'Sorry, the appointment was NOT booked: {err_msg} Would you like to check another slot?'
                )
                return reply, {'action': 'book_failed', 'ok': False, 'error': res.get('error'), 'status': 'failed'}

            aid = res.get('appointment_id')
            verified = appt_tools.verify_saved_appointment(
                aid, patient_id, expected_doctor_id=payload.get('doctor_id')
            )
            if not verified.get('ok'):
                conversation_manager.clear_pending_action(state)
                conversation_manager.update_booking_state(state, step='failed')
                reply = (
                    'மன்னிக்கவும், பதிவை உறுதிப்படுத்த முடியவில்லை. உங்கள் சந்திப்புகள் பட்டியலைச் சரிபார்க்கவும்.'
                    if lang == 'ta' else
                    'Sorry, the booking could not be verified in the hospital database. Please check your appointments list before trying again.'
                )
                return reply, {'action': 'book_failed', 'ok': False, 'error': 'verification_failed',
                               'status': 'failed', 'appointment_id': aid}

            appt = verified['appointment']
            if appt.get('status') not in ('pending', 'approved'):
                conversation_manager.clear_pending_action(state)
                conversation_manager.update_booking_state(state, step='failed')
                reply = (
                    f'மன்னிக்கவும், சந்திப்பு நிலை "{appt.get("status")}" என உள்ளது; இது உறுதிப்படுத்தப்பட்ட சந்திப்பு அல்ல.'
                    if lang == 'ta' else
                    f'The saved appointment status in the database is "{appt.get("status")}", so it is not an active booked appointment. Please contact the hospital help desk.'
                )
                return reply, {'action': 'book_failed', 'ok': False, 'error': 'not_active',
                               'status': appt.get('status'), 'appointment': appt}

            display = appt.get('doctor_display_name') or hosp_tools.format_doctor_label(
                appt.get('doctor_name'), appt.get('department_name')
            )
            a_date = appt.get('appointment_date') or ''
            a_time = _format_12h(appt.get('appointment_time') or '')
            status_note_en = 'Status: pending doctor approval.' if appt['status'] == 'pending' else 'Status: approved.'
            status_note_ta = 'நிலை: மருத்துவர் ஒப்புதலுக்காகக் காத்திருக்கிறது.' if appt['status'] == 'pending' else 'நிலை: ஒப்புதல் அளிக்கப்பட்டது.'
            dept_missing_note_en = ' Note: the department record is missing for this doctor.' if appt.get('department_missing') else ''
            dept_missing_note_ta = ' குறிப்பு: இந்த மருத்துவருக்கான துறை பதிவு கிடைக்கவில்லை.' if appt.get('department_missing') else ''
            if lang == 'ta':
                reply = (
                    f'உங்கள் சந்திப்பு வெற்றிகரமாகப் பதிவு செய்யப்பட்டது. '
                    f'மருத்துவர்: {display}, தேதி: {a_date}, நேரம்: {a_time}, '
                    f'எண்: #{aid}. {status_note_ta}{dept_missing_note_ta} '
                    'வேறு ஏதாவது உதவி வேண்டுமா?'
                )
            else:
                reply = (
                    f'Your appointment is booked and saved in the hospital database. '
                    f'Doctor: {display}, Date: {a_date}, Time: {a_time}, '
                    f'Appointment ID: #{aid}. {status_note_en}{dept_missing_note_en} '
                    'Is there anything else I can help you with?'
                )
            conversation_manager.mark_completed(state, 'book', appointment_id=aid, status=appt['status'])
            return reply, {'action': 'booked', 'ok': True, 'appointment': appt,
                           'appointment_id': aid, 'verified': True, 'status': appt['status']}

        if action_type == 'cancel':
            aid = payload.get('appointment_id')
            res = appt_tools.cancel_appointment(aid, patient_id, confirmed=True)
            if not res.get('ok') or not res.get('verified'):
                conversation_manager.clear_pending_action(state)
                err_msg = res.get('message') or 'Could not cancel the appointment.'
                return (
                    f'மன்னிக்கவும், சந்திப்பு ரத்து செய்யப்படவில்லை: {err_msg}'
                    if lang == 'ta' else
                    f'Sorry, the appointment was NOT cancelled: {err_msg}',
                    {'action': 'cancel_failed', 'ok': False, 'error': res.get('error'), 'status': 'failed'},
                )
            appt = res.get('appointment') or {}
            display = appt.get('doctor_display_name') or payload.get('doctor_display_name') or ''
            a_date = appt.get('appointment_date') or payload.get('appointment_date') or ''
            a_time = _format_12h(appt.get('appointment_time') or payload.get('appointment_time') or '')
            conversation_manager.mark_completed(state, 'cancel', appointment_id=aid, status='cancelled')
            reply = (
                f'உங்கள் சந்திப்பு (#{aid}) — {display}, {a_date} {a_time} — ரத்து செய்யப்பட்டது. தற்போதைய நிலை: cancelled.'
                if lang == 'ta' else
                f'Your appointment (#{aid}) — {display}, {a_date} {a_time} — is cancelled. Current status in the database: cancelled.'
            )
            return reply, {'action': 'cancelled', 'ok': True, 'status': 'cancelled',
                           'appointment_id': aid, 'appointment': appt, 'verified': True}

        if action_type == 'reschedule':
            aid = payload.get('appointment_id')
            new_date = payload.get('new_date')
            new_time = payload.get('new_time')
            res = appt_tools.reschedule_appointment(aid, patient_id, new_date, new_time, confirmed=True)
            if not res.get('ok') or not res.get('verified'):
                conversation_manager.clear_pending_action(state)
                err_msg = res.get('message') or 'Could not reschedule the appointment.'
                return (
                    f'மன்னிக்கவும், சந்திப்பு மாற்றப்படவில்லை: {err_msg}'
                    if lang == 'ta' else
                    f'Sorry, the appointment was NOT rescheduled: {err_msg}',
                    {'action': 'reschedule_failed', 'ok': False, 'error': res.get('error'), 'status': 'failed'},
                )
            appt = res.get('appointment') or {}
            display = appt.get('doctor_display_name') or ''
            v_date = appt.get('appointment_date') or new_date
            disp_time = _format_12h(appt.get('appointment_time') or new_time)
            conversation_manager.mark_completed(state, 'reschedule', appointment_id=aid,
                                                status=appt.get('status') or '')
            reply = (
                f'உங்கள் சந்திப்பு (#{aid}) {display} மருத்துவருடன் {v_date} அன்று {disp_time} மணிக்கு மாற்றப்பட்டது. நிலை: {"pending" if appt.get("status") == "pending" else appt.get("status")}.'
                if lang == 'ta' else
                f'Your appointment (#{aid}) with {display} is rescheduled to {v_date} at {disp_time}. '
                f'Current status in the database: {appt.get("status")}.'
            )
            return reply, {'action': 'rescheduled', 'ok': True, 'appointment_id': aid,
                           'date': v_date, 'time': appt.get('appointment_time') or new_time,
                           'status': appt.get('status'), 'appointment': appt, 'verified': True}

        conversation_manager.clear_pending_action(state)
        return (
            'தயவுசெய்து மீண்டும் முயற்சிக்கவும்.' if lang == 'ta' else 'Please try your request again.',
            {'action': 'unknown', 'ok': False},
        )

    def _call_groq(self, messages):
        """Send one chat completion request to Groq API with OpenAI-compatible tool calling."""
        api_key = self._groq_key()
        if not api_key:
            return None, 'not_configured'

        timeout = int(getattr(Config, 'GROQ_TIMEOUT', 25) or 25)
        headers = {
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
        }
        last_err = 'api_error'
        for model in self._groq_models():
            body = {
                'model': model,
                'messages': messages,
                'tools': OPENAI_TOOLS,
                'tool_choice': 'auto',
                'temperature': 0.3,
                'max_tokens': 700,
                'top_p': 0.9,
                'stream': False,
            }
            for attempt in range(2):
                try:
                    resp = requests.post(
                        'https://api.groq.com/openai/v1/chat/completions',
                        headers=headers,
                        json=body,
                        timeout=timeout,
                    )
                    if resp.status_code == 200:
                        return resp.json(), None
                    if resp.status_code == 429:
                        last_err = 'rate_limited'
                        if attempt == 0:
                            time.sleep(0.6)
                            continue
                        break
                    if resp.status_code in (401, 403):
                        logger.warning('Groq auth error HTTP %s for model %s', resp.status_code, model)
                        return None, 'auth_error'
                    if resp.status_code == 404:
                        logger.warning('Groq model not found: %s', model)
                        last_err = 'model_not_found'
                        break
                    if resp.status_code >= 500:
                        last_err = 'provider_unavailable'
                        if attempt == 0:
                            time.sleep(0.5)
                            continue
                        break
                    logger.warning('Groq HTTP %s for model %s: %s', resp.status_code, model, resp.text[:200])
                    last_err = f'http_{resp.status_code}'
                    break
                except requests.Timeout:
                    last_err = 'timeout'
                    logger.warning('Groq timeout for model %s', model)
                    break
                except requests.RequestException as exc:
                    last_err = 'network'
                    logger.warning('Groq network error: %s', type(exc).__name__)
                    break
        return None, last_err

    def _run_groq_loop(self, history, system_instruction, patient_id, lang, state):
        """Run multi-turn Groq tool-calling loop (max 4 tool rounds)."""
        messages = [{'role': 'system', 'content': system_instruction}]
        for msg in history[-12:]:
            role = 'assistant' if msg.get('role') == 'assistant' else 'user'
            messages.append({'role': role, 'content': str(msg.get('content') or '')})

        tool_events = []
        for _ in range(4):
            data, err = self._call_groq(messages)
            if err:
                return None, err, tool_events
            choices = (data or {}).get('choices') or []
            if not choices:
                return None, 'empty_response', tool_events
            assistant_msg = choices[0].get('message') or {}
            tool_calls = assistant_msg.get('tool_calls') or []
            if not tool_calls:
                final_text = str(assistant_msg.get('content') or '').strip()
                if not final_text:
                    return None, 'empty_response', tool_events
                return final_text[:3000], None, tool_events

            messages.append({
                'role': 'assistant',
                'content': assistant_msg.get('content') or '',
                'tool_calls': tool_calls,
            })
            for tc in tool_calls:
                fn = tc.get('function') or {}
                fn_name = fn.get('name') or ''
                raw_args = fn.get('arguments') or '{}'
                try:
                    fn_args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
                except Exception:
                    fn_args = {}
                tool_result = self._execute_tool(fn_name, fn_args, patient_id, lang, state)
                tool_events.append({'tool': fn_name, 'ok': bool(tool_result.get('ok', tool_result.get('success', True)))})
                messages.append({
                    'role': 'tool',
                    'tool_call_id': tc.get('id') or fn_name,
                    'content': json.dumps(tool_result, ensure_ascii=False),
                })

        return None, 'max_tool_rounds', tool_events

    def _call_gemini(self, contents, system_instruction):
        """Send one generateContent request to Google Gemini REST API with retries."""
        api_key = self._gemini_key()
        if not api_key:
            return None, 'not_configured'

        timeout = int(getattr(Config, 'GEMINI_TIMEOUT', 25) or 25)
        body = {
            'systemInstruction': {'parts': [{'text': system_instruction}]},
            'contents': contents,
            'tools': [{'functionDeclarations': GEMINI_FUNCTION_DECLARATIONS}],
            'generationConfig': {
                'temperature': 0.3,
                'maxOutputTokens': 500,
                'topP': 0.9,
            },
        }
        headers = {
            'Content-Type': 'application/json',
            'x-goog-api-key': api_key,
        }

        last_err = 'api_error'
        for model in self._gemini_models():
            url = f'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent'
            for attempt in range(2):
                try:
                    resp = requests.post(url, headers=headers, json=body, timeout=timeout)
                    if resp.status_code == 200:
                        return resp.json(), None
                    if resp.status_code == 429:
                        last_err = 'rate_limited'
                        if attempt == 0:
                            time.sleep(0.6)
                            continue
                        break
                    if resp.status_code in (401, 403):
                        logger.warning('Gemini auth error HTTP %s for model %s', resp.status_code, model)
                        return None, 'auth_error'
                    if resp.status_code == 404:
                        logger.warning('Gemini model not found: %s', model)
                        last_err = 'model_not_found'
                        break
                    if resp.status_code >= 500:
                        last_err = 'provider_unavailable'
                        if attempt == 0:
                            time.sleep(0.5)
                            continue
                        break
                    logger.warning('Gemini HTTP %s for model %s', resp.status_code, model)
                    last_err = f'http_{resp.status_code}'
                    break
                except requests.Timeout:
                    last_err = 'timeout'
                    logger.warning('Gemini timeout for model %s', model)
                    break
                except requests.RequestException as exc:
                    last_err = 'network'
                    logger.warning('Gemini network error: %s', type(exc).__name__)
                    break
        return None, last_err

    def _run_gemini_loop(self, history, system_instruction, patient_id, lang, state):
        """Run multi-turn Gemini tool-calling loop (max 4 tool rounds)."""
        contents = []
        for msg in history[-12:]:
            role = 'model' if msg.get('role') == 'assistant' else 'user'
            contents.append({'role': role, 'parts': [{'text': str(msg.get('content') or '')}]})

        tool_events = []
        for _ in range(4):
            data, err = self._call_gemini(contents, system_instruction)
            if err:
                return None, err, tool_events
            candidates = (data or {}).get('candidates') or []
            if not candidates:
                return None, 'empty_response', tool_events
            content = candidates[0].get('content') or {}
            parts = content.get('parts') or []
            func_calls = [p['functionCall'] for p in parts if isinstance(p, dict) and 'functionCall' in p]
            if not func_calls:
                text_parts = [p.get('text', '') for p in parts if isinstance(p, dict) and 'text' in p]
                final_text = '\n'.join(t for t in text_parts if t).strip()
                return final_text[:3000], None, tool_events

            # Append model tool-call message
            contents.append({'role': 'model', 'parts': parts})
            # Execute each approved tool and return structured responses
            response_parts = []
            for fc in func_calls:
                fn_name = fc.get('name', '')
                fn_args = fc.get('args') or {}
                tool_result = self._execute_tool(fn_name, fn_args, patient_id, lang, state)
                tool_events.append({'tool': fn_name, 'ok': bool(tool_result.get('ok', tool_result.get('success', True)))})
                response_parts.append({
                    'functionResponse': {
                        'name': fn_name,
                        'response': {'result': tool_result},
                    }
                })
            contents.append({'role': 'user', 'parts': response_parts})

        return None, 'max_tool_rounds', tool_events

    def _offline_fallback(self, user_message, lang):
        """Safe, honest fallback when the AI provider is temporarily unreachable."""
        low = str(user_message or '').lower()
        if any(w in low for w in ('hour', 'timing', 'open', 'நேரம்')):
            info = hosp_tools.get_hospital_information()
            h = info['hours']
            return (
                f'மருத்துவமனை நேரம்: திங்கள்-வெள்ளி {h["mon_fri"]}, சனி {h["saturday"]}, '
                f'ஞாயிறு அவசர சிகிச்சை மட்டும். அவசரத்திற்கு {info["emergency_number"]}.'
                if lang == 'ta' else
                f'Hospital hours: Mon-Fri {h["mon_fri"]}, Sat {h["saturday"]}, '
                f'Sun {h["sunday"]}. Emergency: {info["emergency_number"]}.'
            )
        if any(w in low for w in ('department', 'துறை')):
            depts = hosp_tools.get_available_departments()
            if depts:
                names = ', '.join(d['name'] for d in depts[:10] if d.get('name'))
                return (
                    f'எங்களிடம் உள்ள துறைகள்: {names}.'
                    if lang == 'ta' else
                    f'Our available departments include: {names}.'
                )
        if any(w in low for w in ('facilit', 'service', 'வசதி', 'சேவை')):
            info = hosp_tools.get_hospital_information()
            items = '; '.join(info.get('facilities') or []) or 'Please ask the hospital help desk.'
            return (
                f'மருத்துவமனை வசதிகள்: {items}.'
                if lang == 'ta' else
                f'Our hospital facilities: {items}.'
            )
        if 'dr.' in low or 'doctor' in low or 'மருத்துவர்' in low:
            docs = (hosp_tools.find_doctor(user_message) or {}).get('doctors') or []
            if docs:
                labels = '; '.join(d['display_name'] for d in docs[:5])
                return (
                    f'மருத்துவர் விவரம்: {labels}.'
                    if lang == 'ta' else
                    f'Doctor details: {labels}.'
                )
        return (
            'மன்னிக்கவும், AI சேவை தற்போது தற்காலிகமாக கிடைக்கவில்லை. தயவுசெய்து சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும் அல்லது /appointments பக்கத்தைப் பயன்படுத்தவும்.'
            if lang == 'ta' else
            'Sorry, the AI service is temporarily unavailable. Please try again in a moment, or visit /appointments to manage your bookings directly.'
        )

    def handle_turn(self, user_message, patient_id=None, patient_name='',
                    language_hint=None, mode='text', state=None):
        """Process ONE unified conversation turn for either text or voice mode."""
        if state is None:
            state = conversation_manager.get_or_create(patient_id=patient_id)

        msg = str(user_message or '').strip()
        if not msg:
            return {
                'success': False,
                'error': 'empty_message',
                'message': 'Please enter or say a message.',
            }

        # Resolve language (explicit hint -> detected from utterance -> prior turn -> en)
        hint_code = sanitize_language(language_hint)
        detected = detect_language(msg)
        lang = hint_code or detected or state.get('language') or 'en'
        conversation_manager.set_language(state, lang)
        conversation_manager.append_message(state, 'user', msg)

        action_result = None

        # 1) Emergency triage FIRST — never delay urgent care
        emergency = self._check_emergency(msg, lang)
        if emergency:
            conversation_manager.append_message(state, 'assistant', emergency)
            return {
                'success': True,
                'response': emergency,
                'language': lang,
                'language_tag': language_tag(lang),
                'emergency': True,
                'action_result': None,
                'state': conversation_manager.snapshot(state),
                'provider': 'safety_triage',
            }

        # 2) Server-side explicit confirmation gate for pending booking/cancel/reschedule
        pending = conversation_manager.get_pending_action(state)
        if pending:
            if is_explicit_confirmation(msg):
                reply, action_result = self._execute_pending_action(pending, patient_id, lang, state)
                conversation_manager.append_message(state, 'assistant', reply)
                return {
                    'success': True,
                    'response': reply,
                    'language': lang,
                    'language_tag': language_tag(lang),
                    'emergency': False,
                    'action_result': action_result,
                    'state': conversation_manager.snapshot(state),
                    'provider': 'appointment_transaction',
                }
            if is_explicit_cancellation(msg):
                # Clear only the workflow's temporary data; chat history is kept.
                conversation_manager.clear_booking_state(state)
                reply = (
                    'சரி, அந்தக் கோரிக்கையை நிறுத்திவிட்டேன். வேறு என்ன உதவி வேண்டும்?'
                    if lang == 'ta' else
                    'Okay, I have cancelled that request. How else can I help you?'
                )
                conversation_manager.append_message(state, 'assistant', reply)
                return {
                    'success': True,
                    'response': reply,
                    'language': lang,
                    'language_tag': language_tag(lang),
                    'emergency': False,
                    'action_result': {'action': 'aborted', 'ok': True},
                    'state': conversation_manager.snapshot(state),
                    'provider': 'conversation_manager',
                }

        # 3) Groq AI reasoning (primary) + Gemini fallback + approved live hospital tool calling
        sys_prompt = self._system_instruction(patient_id, patient_name, lang, state, mode=mode)
        reply = None
        provider = 'groq'
        err = None
        tool_events = []

        if self._groq_key():
            reply, err, tool_events = self._run_groq_loop(
                state.get('history') or [], sys_prompt, patient_id, lang, state
            )

        if not reply and self._gemini_key():
            provider = 'gemini'
            reply, err, tool_events = self._run_gemini_loop(
                state.get('history') or [], sys_prompt, patient_id, lang, state
            )

        # 4) Safe honest fallback if AI providers are unavailable or not configured
        if not reply:
            provider = 'fallback'
            reply = self._offline_fallback(msg, lang)
            logger.info('Voice receptionist used fallback (reason=%s)', err or 'no_ai_key')

        conversation_manager.append_message(state, 'assistant', reply)
        return {
            'success': True,
            'response': reply,
            'language': lang,
            'language_tag': language_tag(lang),
            'emergency': False,
            'action_result': action_result,
            'tools_used': tool_events,
            'state': conversation_manager.snapshot(state),
            'provider': provider,
            'ai_error': err if provider == 'fallback' else None,
        }


receptionist_ai = ReceptionistAIService()
