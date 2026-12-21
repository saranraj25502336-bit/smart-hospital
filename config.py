# ============================================
# CONFIGURATION
# All sensitive values come from environment variables
# ============================================

import os
from dotenv import load_dotenv

# Load .env file for local development
load_dotenv()


class Config:
    """Application configuration — all secrets from environment."""

    # Flask
    _secret_key = os.environ.get('SECRET_KEY')
    if not _secret_key:
        raise RuntimeError('SECRET_KEY must be set in environment — no default allowed')
    SECRET_KEY = _secret_key
    DEBUG = os.environ.get('FLASK_DEBUG', '0') == '1'
    HOST = os.environ.get('FLASK_HOST', '0.0.0.0')
    PORT = int(os.environ.get('FLASK_PORT', 5000))
    LOG_LEVEL = os.environ.get('LOG_LEVEL', 'INFO')

    # MySQL
    DB_HOST = os.environ.get('DB_HOST', 'localhost')
    DB_PORT = int(os.environ.get('DB_PORT', 3306))
    DB_USER = os.environ.get('DB_USER', 'root')
    DB_PASSWORD = os.environ.get('DB_PASSWORD', '')
    DB_NAME = os.environ.get('DB_NAME', 'hospital_management')
    DB_POOL_SIZE = int(os.environ.get('DB_POOL_SIZE', 10))

    # Paths
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))
    UPLOAD_FOLDER = os.path.join(BASE_DIR, 'static', 'uploads')
    FACE_ENCODINGS_FOLDER = os.path.join(BASE_DIR, 'face_encodings')

    # Allowed uploads
    ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg'}

    # AI Chatbot API keys & Voice Receptionist model (Gemini primary, Groq optional fallback)
    GEMINI_API_KEY = os.environ.get('GEMINI_API_KEY', '').strip()
    GEMINI_MODEL = os.environ.get('GEMINI_MODEL', 'gemini-flash-lite-latest').strip() or 'gemini-flash-lite-latest'
    GEMINI_TIMEOUT = int(os.environ.get('GEMINI_TIMEOUT', '25') or 25)
    GROQ_API_KEY = os.environ.get('GROQ_API_KEY', '').strip()
    GROQ_MODEL = os.environ.get('GROQ_MODEL', 'openai/gpt-oss-120b').strip() or 'openai/gpt-oss-120b'
    GROQ_TIMEOUT = int(os.environ.get('GROQ_TIMEOUT', '25') or 25)
    OPENROUTER_API_KEY = os.environ.get('OPENROUTER_API_KEY', '').strip()

    # Bilingual Patient Voice Receptionist (inside existing chatbot)
    VOICE_PROVIDER = os.environ.get('VOICE_PROVIDER', 'auto').strip().lower()
    VOICE_LANGUAGE_DEFAULT = os.environ.get('VOICE_LANGUAGE_DEFAULT', 'ta-IN').strip()
    VOICE_PREFERRED_GENDER = os.environ.get('VOICE_PREFERRED_GENDER', 'female').strip().lower()
    VOICE_SESSION_TIMEOUT = int(os.environ.get('VOICE_SESSION_TIMEOUT', '1800') or 1800)

    # Doctor / Staff access (legacy access code). No default: set it in env.
    DOCTOR_ACCESS_CODE = os.environ.get('DOCTOR_ACCESS_CODE', '')

    # Email (Gmail SMTP)
    EMAIL_ENABLED = os.environ.get('EMAIL_ENABLED', '0') == '1'
    EMAIL_ADDRESS = os.environ.get('EMAIL_ADDRESS', '')
    EMAIL_PASSWORD = os.environ.get('EMAIL_PASSWORD', '')

    # SMS (SMS Gateway for Android — https://sms-gate.app)
    SMS_ENABLED = os.environ.get('SMS_ENABLED', '0') == '1'
    SMS_GATEWAY_URL = os.environ.get(
        'SMS_GATEWAY_URL', 'https://api.sms-gate.app/3rdparty/v1'
    ).rstrip('/')
    # Strip spaces: a value pasted into a dashboard can carry a trailing space,
    # and the gateway answers 401 for that.
    SMS_GATEWAY_USERNAME = os.environ.get('SMS_GATEWAY_USERNAME', '').strip()
    SMS_GATEWAY_PASSWORD = os.environ.get('SMS_GATEWAY_PASSWORD', '').strip()
    SMS_GATEWAY_DEVICE_ID = os.environ.get('SMS_GATEWAY_DEVICE_ID', '').strip()
    SMS_GATEWAY_SIM_NUMBER = int(os.environ.get('SMS_GATEWAY_SIM_NUMBER', '1') or 1)
    SMS_DEFAULT_COUNTRY_CODE = os.environ.get('SMS_DEFAULT_COUNTRY_CODE', '+91')
    SMS_TTL_SECONDS = int(os.environ.get('SMS_TTL_SECONDS', '86400') or 86400)
    SMS_TIMEOUT_SECONDS = int(os.environ.get('SMS_TIMEOUT_SECONDS', '15') or 15)
    SMS_HOSPITAL_NAME = os.environ.get('SMS_HOSPITAL_NAME', 'Hospital')

    # Automatic phone calls (CallGate Android app, own SIM)
    # Nothing is called unless CALLGATE_ENABLED=1.
    # Accept 1/true/yes and 0/false/no: a .env written by hand often uses words.
    CALLGATE_ENABLED = os.environ.get('CALLGATE_ENABLED', '0').strip().lower() in ('1', 'true', 'yes', 'on')
    CALLGATE_BASE_URL = (os.environ.get('CALLGATE_BASE_URL', '') or '').rstrip('/')
    CALLGATE_USERNAME = os.environ.get('CALLGATE_USERNAME', '')
    CALLGATE_PASSWORD = os.environ.get('CALLGATE_PASSWORD', '')
    CALLGATE_TIMEOUT = int(os.environ.get('CALLGATE_TIMEOUT', '15') or 15)
    CALLGATE_MAX_RETRIES = int(os.environ.get('CALLGATE_MAX_RETRIES', '2') or 2)
    CALLGATE_RETRY_DELAY = int(os.environ.get('CALLGATE_RETRY_DELAY', '5') or 5)
    CALLGATE_COUNTRY_CODE = os.environ.get('CALLGATE_COUNTRY_CODE', '+91')
    # Quiet hours: no automatic call from CALLGATE_QUIET_START to CALLGATE_QUIET_END
    CALLGATE_QUIET_START = int(os.environ.get('CALLGATE_QUIET_START', '21') or 21)
    CALLGATE_QUIET_END = int(os.environ.get('CALLGATE_QUIET_END', '8') or 8)
    # A job stuck in 'processing' longer than this is returned to the queue.
    CALLGATE_STUCK_MINUTES = int(os.environ.get('CALLGATE_STUCK_MINUTES', '10') or 10)
    # Worker polling interval (seconds) for scripts/call_worker.py
    CALLGATE_WORKER_INTERVAL = int(os.environ.get('CALLGATE_WORKER_INTERVAL', '10') or 10)
    # Shared secret in the webhook URL. CallGate posts call events here.
    CALLGATE_WEBHOOK_SECRET = os.environ.get('CALLGATE_WEBHOOK_SECRET', '')
    # 1 = call CallGate directly inside the approval request (tests / debugging)
    CALLGATE_SYNC_PROCESS = os.environ.get('CALLGATE_SYNC_PROCESS', '0').strip().lower() in ('1', 'true', 'yes', 'on')

    # Voice appointment booking (staff receptionist assistant)
    HOSPITAL_TIMEZONE = os.environ.get('HOSPITAL_TIMEZONE', 'Asia/Kolkata')
    VOICE_STT_MODEL = os.environ.get('VOICE_STT_MODEL', 'whisper-large-v3')
    VOICE_STT_TIMEOUT = int(os.environ.get('VOICE_STT_TIMEOUT', '45') or 45)
    VOICE_MAX_AUDIO_BYTES = int(os.environ.get('VOICE_MAX_AUDIO_BYTES', str(8 * 1024 * 1024)) or 8 * 1024 * 1024)
    VOICE_MAX_RECORD_SECONDS = int(os.environ.get('VOICE_MAX_RECORD_SECONDS', '30') or 30)
    VOICE_BOOKING_MAX_DAYS_AHEAD = int(os.environ.get('VOICE_BOOKING_MAX_DAYS_AHEAD', '30') or 30)
    VOICE_SLOT_MINUTES = int(os.environ.get('VOICE_SLOT_MINUTES', '30') or 30)
    VOICE_BOOKING_EXTRACT_MODEL = os.environ.get('VOICE_BOOKING_EXTRACT_MODEL', 'openai/gpt-oss-120b')
    VOICE_BOOKING_STATE_TTL = int(os.environ.get('VOICE_BOOKING_STATE_TTL', '1800') or 1800)

    # Text to speech (server side). TTS_PROVIDER=auto picks free edge-tts neural
    # female voices (ta-IN-PallaviNeural / en-IN-NeerjaExpressiveNeural) with
    # zero API keys required, then falls back to browser SpeechSynthesis.
    TTS_PROVIDER = os.environ.get('TTS_PROVIDER', 'auto').strip().lower()
    TTS_TIMEOUT = int(os.environ.get('TTS_TIMEOUT', '15') or 15)
    TTS_MAX_CHARS = int(os.environ.get('TTS_MAX_CHARS', '700') or 700)
    TTS_SPEAKING_RATE = float(os.environ.get('TTS_SPEAKING_RATE', '1.0') or 1.0)
    EDGE_TTS_VOICE_TA = os.environ.get('EDGE_TTS_VOICE_TA', 'ta-IN-PallaviNeural').strip()
    EDGE_TTS_VOICE_EN = os.environ.get('EDGE_TTS_VOICE_EN', 'en-IN-NeerjaExpressiveNeural').strip()
    EDGE_TTS_RATE = os.environ.get('EDGE_TTS_RATE', '-4%').strip()
    EDGE_TTS_PITCH = os.environ.get('EDGE_TTS_PITCH', '+0Hz').strip()
    GOOGLE_TTS_API_KEY = os.environ.get('GOOGLE_TTS_API_KEY', '').strip()
    GOOGLE_TTS_VOICE_TA = os.environ.get('GOOGLE_TTS_VOICE_TA', 'ta-IN-Standard-B').strip()
    GOOGLE_TTS_VOICE_EN = os.environ.get('GOOGLE_TTS_VOICE_EN', 'en-IN-Standard-B').strip()
    ELEVENLABS_API_KEY = os.environ.get('ELEVENLABS_API_KEY', '').strip()
    ELEVENLABS_VOICE_ID = os.environ.get('ELEVENLABS_VOICE_ID', '').strip()
    ELEVENLABS_MODEL = os.environ.get('ELEVENLABS_MODEL', 'eleven_multilingual_v2').strip()

    # Face recognition (InsightFace + ArcFace)
    FACE_RECOGNITION_TOLERANCE = float(os.environ.get('FACE_TOLERANCE', '0.5'))
    FACE_RECOGNITION_MODEL = os.environ.get('FACE_MODEL', 'buffalo_s')
    FACE_DETECTION_SIZE = (640, 640)
    FACE_MIN_DETECTION_CONFIDENCE = float(os.environ.get('FACE_MIN_CONFIDENCE', '0.15'))
    CAMERA_INDEX = int(os.environ.get('CAMERA_INDEX', '0'))
    FACE_PROVIDERS = os.environ.get('FACE_PROVIDERS', 'CUDAExecutionProvider,CPUExecutionProvider').split(',')

    # InsightFace model storage
    INSIGHTFACE_HOME = os.path.join(BASE_DIR, 'face_encodings', 'insightface')
    INSIGHTFACE_MODELS_DIR = os.path.join(INSIGHTFACE_HOME, 'models')

    # Ensure upload directories exist
    @classmethod
    def ensure_dirs(cls):
        os.makedirs(cls.UPLOAD_FOLDER, exist_ok=True)
        os.makedirs(cls.FACE_ENCODINGS_FOLDER, exist_ok=True)
        os.makedirs(cls.INSIGHTFACE_MODELS_DIR, exist_ok=True)


Config.ensure_dirs()