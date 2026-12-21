# ============================================
# TEXT-TO-SPEECH SERVICE (server side)
# Provider layer for the voice booking assistant.
#
# Providers:
#   google      - Google Cloud Text-to-Speech REST API (API key)
#                 Verified voices: ta-IN-Standard-B, en-IN-Standard-B.
#                 Free tier: Standard voices 4M characters per month,
#                 then US$4 per 1M characters. Billing must be enabled.
#   elevenlabs  - ElevenLabs TTS REST API (eleven_multilingual_v2).
#                 Supports Tamil and English. Free tier is small (10k chars/mo).
#   browser     - No server key. The browser uses its own speechSynthesis
#                 voice, but only when a voice for the reply language exists.
#
# No API key is ever sent to the browser. Patient text is never logged.
# ============================================

import asyncio
import base64
import hashlib
import logging
import re
import threading
import time

import requests

from config import Config

try:
    import edge_tts as _edge_tts
except ImportError:  # pragma: no cover - optional when offline without wheel
    _edge_tts = None

logger = logging.getLogger(__name__)

TAMIL_RE = re.compile(r'[\u0B80-\u0BFF]')
CACHE_MAX_ENTRIES = int(getattr(Config, 'TTS_CACHE_SIZE', 48) or 48)


def detect_text_language(text):
    """Return 'ta' when the text contains Tamil script, else 'en'."""
    return 'ta' if TAMIL_RE.search(text or '') else 'en'


def clean_for_speech(text):
    """Remove markdown, HTML, code blocks, JSON, URLs, and extra whitespace before synthesis."""
    clean = str(text or '')
    clean = re.sub(r'```[\s\S]*?```', ' ', clean)
    clean = re.sub(r'`[^`]*`', ' ', clean)
    clean = re.sub(r'<[^>]+>', ' ', clean)
    clean = re.sub(r'\[(.*?)\]\(.*?\)', r'\1', clean)
    clean = re.sub(r'https?://\S+', ' ', clean)
    clean = re.sub(r'[*_`#>|]', ' ', clean)
    clean = re.sub(r'[\u2022\u25CF\u25AA]', ', ', clean)
    clean = re.sub(r'\s+', ' ', clean).strip()
    limit = max(50, int(Config.TTS_MAX_CHARS))
    if len(clean) > limit:
        clean = clean[:limit].rsplit(' ', 1)[0]
    return clean


class TTSService:
    """Synthesize assistant replies to speech. Never raises to the caller."""

    def __init__(self):
        self._cache = {}
        self._cache_order = []
        self._lock = threading.Lock()

    # ------------------------------------------------------------------
    # Provider selection
    # ------------------------------------------------------------------
    def configured_provider(self):
        wanted = (Config.TTS_PROVIDER or 'auto').lower()
        if wanted == 'edge' and _edge_tts is not None:
            return 'edge'
        if wanted == 'google' and Config.GOOGLE_TTS_API_KEY:
            return 'google'
        if wanted == 'elevenlabs' and Config.ELEVENLABS_API_KEY and Config.ELEVENLABS_VOICE_ID:
            return 'elevenlabs'
        if wanted == 'browser':
            return 'browser'
        # auto: prefer FREE neural edge-tts (no API key, natural female TA/EN-IN voices),
        # then any explicitly configured key, then browser fallback.
        if _edge_tts is not None:
            return 'edge'
        if Config.GOOGLE_TTS_API_KEY:
            return 'google'
        if Config.ELEVENLABS_API_KEY and Config.ELEVENLABS_VOICE_ID:
            return 'elevenlabs'
        return 'browser'

    def voice_for(self, provider, lang):
        if provider == 'edge':
            return (
                getattr(Config, 'EDGE_TTS_VOICE_TA', 'ta-IN-PallaviNeural')
                if lang == 'ta'
                else getattr(Config, 'EDGE_TTS_VOICE_EN', 'en-IN-NeerjaExpressiveNeural')
            )
        if provider == 'google':
            return Config.GOOGLE_TTS_VOICE_TA if lang == 'ta' else Config.GOOGLE_TTS_VOICE_EN
        if provider == 'elevenlabs':
            return Config.ELEVENLABS_VOICE_ID
        return ''

    def status(self):
        provider = self.configured_provider()
        return {
            'provider': provider,
            'ta_voice': self.voice_for(provider, 'ta') if provider != 'browser' else 'device',
            'en_voice': self.voice_for(provider, 'en') if provider != 'browser' else 'device',
        }

    # ------------------------------------------------------------------
    # Cache
    # ------------------------------------------------------------------
    def _cache_key(self, provider, voice, lang, text):
        raw = '|'.join([provider, voice, lang, str(Config.TTS_SPEAKING_RATE), text])
        return hashlib.sha256(raw.encode('utf-8')).hexdigest()

    def _cache_get(self, key):
        with self._lock:
            return self._cache.get(key)

    def _cache_put(self, key, value):
        with self._lock:
            if key not in self._cache:
                self._cache_order.append(key)
            self._cache[key] = value
            while len(self._cache_order) > CACHE_MAX_ENTRIES:
                old = self._cache_order.pop(0)
                self._cache.pop(old, None)

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------
    def synthesize(self, text, lang=None):
        """Return a dict describing the spoken reply.

        {'ok': True, 'provider': ..., 'voice': ..., 'mime': 'audio/mpeg',
         'audio_b64': '...'}
        or when the server has no provider or synthesis failed:
        {'ok': False, 'provider': 'browser'|..., 'reason': '...'}

        A failed server provider never changes the language. The browser
        either speaks the same language with a matching device voice or the
        interface shows that no voice is available.
        """
        spoken = clean_for_speech(text)
        if not spoken:
            return {'ok': False, 'provider': self.configured_provider(), 'reason': 'empty'}

        language = lang if lang in ('ta', 'en') else detect_text_language(spoken)
        provider = self.configured_provider()

        if provider == 'browser':
            return {'ok': False, 'provider': 'browser', 'reason': 'not_configured',
                    'lang': language}

        voice = self.voice_for(provider, language)
        key = self._cache_key(provider, voice, language, spoken)
        cached = self._cache_get(key)
        if cached:
            result = dict(cached)
            result['cached'] = True
            return result

        try:
            if provider == 'edge':
                result = self._edge_tts_synth(spoken, language, voice)
            elif provider == 'google':
                result = self._google_tts(spoken, language, voice)
            else:
                result = self._elevenlabs_tts(spoken, language, voice)
        except requests.Timeout:
            logger.warning('TTS %s timed out (lang=%s)', provider, language)
            return {'ok': False, 'provider': provider, 'reason': 'timeout', 'lang': language}
        except requests.RequestException as exc:
            logger.warning('TTS %s network error (lang=%s): %s', provider, language, type(exc).__name__)
            return {'ok': False, 'provider': provider, 'reason': 'network', 'lang': language}
        except Exception as exc:  # pragma: no cover - defensive
            logger.warning('TTS %s error (lang=%s): %s', provider, language, type(exc).__name__)
            return {'ok': False, 'provider': provider, 'reason': 'error', 'lang': language}

        if result.get('ok'):
            self._cache_put(key, result)
        return result

    # ------------------------------------------------------------------
    # Providers
    # ------------------------------------------------------------------
    def _edge_tts_synth(self, text, language, voice):
        """Synthesize natural neural speech via FREE edge-tts (no API key required)."""
        if _edge_tts is None:
            return {'ok': False, 'provider': 'browser', 'reason': 'edge_not_installed', 'lang': language}
        rate = getattr(Config, 'EDGE_TTS_RATE', '-4%') or '-4%'
        pitch = getattr(Config, 'EDGE_TTS_PITCH', '+0Hz') or '+0Hz'
        timeout = max(5, int(getattr(Config, 'TTS_TIMEOUT', 15) or 15))

        async def _run():
            comm = _edge_tts.Communicate(text, voice=voice, rate=rate, pitch=pitch)
            chunks = []
            async for ch in comm.stream():
                if ch.get('type') == 'audio' and ch.get('data'):
                    chunks.append(ch['data'])
            return b''.join(chunks)

        audio_bytes = None
        fallback_voice = 'en-IN-NeerjaNeural' if language == 'en' else voice
        for candidate in (voice, fallback_voice):
            try:
                audio_bytes = asyncio.run(asyncio.wait_for(_run(), timeout=timeout))
                if audio_bytes:
                    voice = candidate
                    break
            except Exception as exc:
                logger.warning('edge-tts %s failed (lang=%s): %s', candidate, language, type(exc).__name__)
                if candidate == fallback_voice:
                    return {'ok': False, 'provider': 'edge', 'voice': voice,
                            'reason': type(exc).__name__, 'lang': language}
                voice = fallback_voice

        if not audio_bytes:
            return {'ok': False, 'provider': 'edge', 'voice': voice,
                    'reason': 'empty_audio', 'lang': language}
        audio_b64 = base64.b64encode(audio_bytes).decode('ascii')
        return {
            'ok': True,
            'provider': 'edge',
            'voice': voice,
            'mime': 'audio/mpeg',
            'audio_b64': audio_b64,
            'lang': language,
        }

    def _google_tts(self, text, language, voice):
        lang_code = 'ta-IN' if language == 'ta' else 'en-IN'
        url = 'https://texttospeech.googleapis.com/v1/text:synthesize'
        body = {
            'input': {'text': text},
            'voice': {'languageCode': lang_code, 'name': voice},
            'audioConfig': {
                'audioEncoding': 'MP3',
                'speakingRate': float(Config.TTS_SPEAKING_RATE),
                'pitch': 0.0,
            },
        }
        response = requests.post(
            url,
            headers={
                'X-Goog-Api-Key': Config.GOOGLE_TTS_API_KEY,
                'Content-Type': 'application/json; charset=utf-8',
            },
            json=body,
            timeout=Config.TTS_TIMEOUT,
        )
        if response.status_code != 200:
            # Log status only. The reply text can contain patient details.
            logger.warning('Google TTS failed: HTTP %s', response.status_code)
            return {'ok': False, 'provider': 'google', 'voice': voice,
                    'reason': 'http_%s' % response.status_code, 'lang': language}
        audio_b64 = (response.json() or {}).get('audioContent')
        if not audio_b64:
            return {'ok': False, 'provider': 'google', 'voice': voice,
                    'reason': 'empty_audio', 'lang': language}
        return {'ok': True, 'provider': 'google', 'voice': voice,
                'mime': 'audio/mpeg', 'audio_b64': audio_b64, 'lang': language}

    def _elevenlabs_tts(self, text, language, voice):
        url = 'https://api.elevenlabs.io/v1/text-to-speech/%s' % voice
        body = {
            'text': text,
            'model_id': Config.ELEVENLABS_MODEL,
            'language_code': 'ta' if language == 'ta' else 'en',
        }
        response = requests.post(
            url,
            headers={
                'xi-api-key': Config.ELEVENLABS_API_KEY,
                'Content-Type': 'application/json',
                'Accept': 'audio/mpeg',
            },
            json=body,
            params={'output_format': 'mp3_44100_128'},
            timeout=Config.TTS_TIMEOUT,
        )
        if response.status_code != 200:
            logger.warning('ElevenLabs TTS failed: HTTP %s', response.status_code)
            return {'ok': False, 'provider': 'elevenlabs', 'voice': voice,
                    'reason': 'http_%s' % response.status_code, 'lang': language}
        if not response.content:
            return {'ok': False, 'provider': 'elevenlabs', 'voice': voice,
                    'reason': 'empty_audio', 'lang': language}
        audio_b64 = base64.b64encode(response.content).decode('ascii')
        return {'ok': True, 'provider': 'elevenlabs', 'voice': voice,
                'mime': 'audio/mpeg', 'audio_b64': audio_b64, 'lang': language}


tts_service = TTSService()
