# -*- coding: utf-8 -*-
"""MediCare AI bilingual patient voice receptionist services.

One shared architecture for both text mode and ChatGPT-style Start Voice mode:
- ``security_service``: session-based patient auth, ownership checks, safe errors
- ``hospital_service``: live departments, doctors, schedules, verified hospital info
- ``appointment_service``: safe wrappers around ``services.appointments``
- ``conversation_service``: unified conversation + structured booking state manager
- ``speech_service``: STT/TTS provider abstraction (browser + server fallback)
- ``ai_service``: Groq tool-calling receptionist engine with bilingual TA/EN support
"""

from .conversation_service import conversation_manager, VOICE_STATES
from .ai_service import receptionist_ai
from .speech_service import speech_service

__all__ = [
    'conversation_manager',
    'receptionist_ai',
    'speech_service',
    'VOICE_STATES',
]
