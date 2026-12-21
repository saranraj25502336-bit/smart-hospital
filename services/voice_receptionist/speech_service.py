# -*- coding: utf-8 -*-
"""Speech provider abstraction layer for STT and TTS.

Reuses the existing ``modules.tts_service.tts_service`` and
``chatbot.MedicalChatbot`` Whisper STT without duplicating provider logic.
Browser Web Speech API + SpeechSynthesis is the default lightweight mode.
"""

import logging
from config import Config
from modules.tts_service import tts_service

logger = logging.getLogger(__name__)


class SpeechService:
    """Thin abstraction so external STT/TTS providers (e.g. Sarvam) can be plugged in."""

    def get_config(self):
        """Return safe client-facing speech configuration (NO API keys)."""
        tts_info = tts_service.status()
        provider = getattr(Config, 'VOICE_PROVIDER', 'browser') or 'browser'
        return {
            'voice_provider': provider,
            'tts_provider': tts_info.get('provider', 'browser'),
            'default_language': getattr(Config, 'VOICE_LANGUAGE_DEFAULT', 'ta-IN') or 'ta-IN',
            'supported_languages': ['ta-IN', 'en-IN'],
            'preferred_gender': getattr(Config, 'VOICE_PREFERRED_GENDER', 'female') or 'female',
            'server_tts_available': tts_info.get('provider') not in (None, 'browser'),
            'tamil_note': (
                'If your browser does not have a Tamil female voice installed, '
                'configure GOOGLE_TTS_API_KEY, ELEVENLABS_API_KEY, or evaluate Sarvam TTS on the server.'
            ),
        }

    def transcribe(self, chatbot_instance, audio_bytes, mime_type='audio/webm', language=None):
        """Transcribe audio using the existing Groq Whisper integration."""
        if not chatbot_instance or not audio_bytes:
            return {'ok': False, 'error': 'empty', 'transcript': ''}
        try:
            res = chatbot_instance.transcribe_for_booking(
                audio_bytes, mime_type=mime_type, language=language
            )
            return res
        except Exception as exc:
            logger.warning('SpeechService.transcribe failed: %s', type(exc).__name__)
            return {'ok': False, 'error': 'stt_error', 'transcript': ''}

    def synthesize(self, text, lang=None):
        """Return server-synthesized audio if a provider is configured, else browser fallback signal."""
        provider = (getattr(Config, 'VOICE_PROVIDER', 'browser') or 'browser').lower()
        if provider == 'browser' and tts_service.configured_provider() == 'browser':
            return {
                'ok': False,
                'provider': 'browser',
                'lang': lang if lang in ('ta', 'en') else 'en',
                'preferred_gender': getattr(Config, 'VOICE_PREFERRED_GENDER', 'female'),
            }
        result = tts_service.synthesize(text, lang=lang)
        result['preferred_gender'] = getattr(Config, 'VOICE_PREFERRED_GENDER', 'female')
        return result


speech_service = SpeechService()
