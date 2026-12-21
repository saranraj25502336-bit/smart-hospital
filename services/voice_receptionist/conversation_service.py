# -*- coding: utf-8 -*-
"""Unified conversation manager shared by both TEXT and VOICE modes.

Maintains:
- conversation_id
- authenticated patient_id (bound from server session; discarded on account switch)
- language ('ta', 'en', or auto)
- voice_state (IDLE, CONNECTING, LISTENING, PROCESSING, SPEAKING, INTERRUPTED, ERROR, ENDED)
- bounded conversation history (context only — never the source of truth for hospital data)
- structured booking workflow state & pending explicit-confirmation action
"""

import threading
import time
import uuid
from flask import session
from config import Config

VOICE_STATES = (
    'IDLE',
    'CONNECTING',
    'LISTENING',
    'PROCESSING',
    'SPEAKING',
    'INTERRUPTED',
    'ERROR',
    'ENDED',
)

MAX_HISTORY_MESSAGES = 20
PENDING_ACTION_TTL_SECONDS = 600


class ConversationManager:
    """In-memory TTL store keyed by server session conversation ID."""

    def __init__(self):
        self._lock = threading.Lock()
        self._store = {}

    def _ttl(self):
        return max(300, int(getattr(Config, 'VOICE_SESSION_TIMEOUT', 1800) or 1800))

    def _prune(self, now):
        cutoff = now - self._ttl()
        stale = [k for k, v in self._store.items() if v.get('updated_at', 0) < cutoff]
        for k in stale:
            self._store.pop(k, None)

    def _session_key(self):
        cid = session.get('vr_conversation_id')
        if not cid:
            cid = uuid.uuid4().hex
            session['vr_conversation_id'] = cid
        return str(cid)

    def _new_state(self, conv_id, patient_id=None, language=None):
        now = time.time()
        return {
            'conversation_id': conv_id,
            'patient_id': patient_id,
            'language': language,
            'voice_state': 'IDLE',
            'history': [],
            'booking_state': {
                'step': 'idle',
                'department_id': None,
                'department_name': '',
                'doctor_id': None,
                'doctor_name': '',
                'doctor_display_name': '',
                'date': '',
                'time': '',
                'symptoms': '',
            },
            'pending_action': None,
            'last_completed': None,
            'created_at': now,
            'updated_at': now,
        }

    def get_or_create(self, patient_id=None):
        """Return the shared conversation state bound to the current session/patient."""
        conv_id = self._session_key()
        now = time.time()
        with self._lock:
            self._prune(now)
            state = self._store.get(conv_id)
            if state is None:
                state = self._new_state(conv_id, patient_id=patient_id)
                self._store[conv_id] = state
            elif state.get('patient_id') != patient_id:
                # Account changed on this browser session — never leak prior patient context.
                state = self._new_state(conv_id, patient_id=patient_id)
                self._store[conv_id] = state
            else:
                # Expire stale pending confirmations automatically.
                pa = state.get('pending_action')
                if pa and (now - pa.get('created_at', 0)) > PENDING_ACTION_TTL_SECONDS:
                    state['pending_action'] = None
                state['updated_at'] = now
            return state

    def append_message(self, state, role, content):
        """Append a message to the bounded shared conversation history."""
        if role not in ('user', 'assistant'):
            return
        text = str(content or '').strip()[:1500]
        if not text:
            return
        with self._lock:
            hist = state.setdefault('history', [])
            hist.append({'role': role, 'content': text})
            if len(hist) > MAX_HISTORY_MESSAGES:
                del hist[:-MAX_HISTORY_MESSAGES]
            state['updated_at'] = time.time()

    def set_voice_state(self, state, voice_state):
        if voice_state in VOICE_STATES:
            with self._lock:
                state['voice_state'] = voice_state
                state['updated_at'] = time.time()

    def set_language(self, state, lang_code):
        if lang_code in ('ta', 'en', None):
            with self._lock:
                state['language'] = lang_code
                state['updated_at'] = time.time()

    def update_booking_state(self, state, **fields):
        with self._lock:
            bs = state.setdefault('booking_state', {})
            for k, v in fields.items():
                if v is not None:
                    bs[k] = v
            state['updated_at'] = time.time()

    def clear_booking_state(self, state):
        """Clear only the workflow's temporary data. Chat history is kept."""
        with self._lock:
            state['booking_state'] = {
                'step': 'idle',
                'department_id': None,
                'department_name': '',
                'doctor_id': None,
                'doctor_name': '',
                'doctor_display_name': '',
                'date': '',
                'time': '',
                'symptoms': '',
            }
            state['pending_action'] = None
            state['updated_at'] = time.time()

    def mark_completed(self, state, action, appointment_id=None, status=''):
        """Mark a workflow completed, clear its temporary data, keep history."""
        with self._lock:
            state['last_completed'] = {
                'action': action,
                'appointment_id': appointment_id,
                'status': status,
                'at': time.time(),
            }
            state['booking_state'] = {
                'step': 'idle',
                'department_id': None,
                'department_name': '',
                'doctor_id': None,
                'doctor_name': '',
                'doctor_display_name': '',
                'date': '',
                'time': '',
                'symptoms': '',
            }
            state['pending_action'] = None
            state['updated_at'] = time.time()

    def set_pending_action(self, state, action_type, payload, summary_en, summary_ta=''):
        """Store an action awaiting explicit patient confirmation."""
        with self._lock:
            state['pending_action'] = {
                'type': action_type,  # 'book' | 'cancel' | 'reschedule'
                'payload': dict(payload or {}),
                'summary_en': str(summary_en or ''),
                'summary_ta': str(summary_ta or summary_en or ''),
                'created_at': time.time(),
            }
            state['booking_state']['step'] = 'awaiting_confirmation'
            state['updated_at'] = time.time()

    def get_pending_action(self, state):
        with self._lock:
            pa = state.get('pending_action')
            if not pa:
                return None
            if (time.time() - pa.get('created_at', 0)) > PENDING_ACTION_TTL_SECONDS:
                state['pending_action'] = None
                return None
            return dict(pa)

    def clear_pending_action(self, state):
        with self._lock:
            state['pending_action'] = None
            if state.get('booking_state', {}).get('step') == 'awaiting_confirmation':
                state['booking_state']['step'] = 'idle'
            state['updated_at'] = time.time()

    def snapshot(self, state):
        """Return safe client-visible summary of conversation state."""
        pa = state.get('pending_action')
        safe_pa = None
        if pa:
            safe_pa = {
                'type': pa.get('type'),
                'summary_en': pa.get('summary_en'),
                'summary_ta': pa.get('summary_ta'),
            }
        return {
            'conversation_id': state.get('conversation_id'),
            'language': state.get('language'),
            'voice_state': state.get('voice_state', 'IDLE'),
            'booking_state': dict(state.get('booking_state') or {}),
            'pending_action': safe_pa,
            'last_completed': dict(state.get('last_completed') or {}) or None,
        }


conversation_manager = ConversationManager()
