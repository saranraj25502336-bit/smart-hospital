# -*- coding: utf-8 -*-
"""Security, authentication, privacy, and input validation helpers.

Patient identity is ALWAYS derived from the server-side Flask session.
Frontend-supplied ``patient_id`` values are strictly ignored.
"""

import re
from functools import wraps
from flask import jsonify, session

PRIVACY_NOTICE = {
    'en': (
        'Voice audio is processed only to understand your request and is not stored. '
        'Only your chat messages are used for conversation context.'
    ),
    'ta': (
        'உங்கள் கோரிக்கையைப் புரிந்துகொள்ள மட்டுமே குரல் பயன்படுத்தப்படும்; அது சேமிக்கப்படாது. '
        'உரையாடல் தொடர்ச்சிக்கு உங்கள் செய்திகள் மட்டுமே பயன்படுத்தப்படும்.'
    ),
}

MAX_MESSAGE_LENGTH = 1000
MAX_SYMPTOMS_LENGTH = 400


def get_authenticated_patient_id():
    """Return the signed-in patient's integer ID from Flask session, or None."""
    pid = session.get('patient_id')
    if pid is None:
        return None
    try:
        val = int(pid)
        return val if val > 0 else None
    except (TypeError, ValueError):
        return None


def get_authenticated_patient_name():
    """Return the signed-in patient's display name from session."""
    return str(session.get('patient_name') or '').strip()


def require_patient_auth(fn):
    """Decorator ensuring the caller is an authenticated patient."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not get_authenticated_patient_id():
            return jsonify({
                'success': False,
                'error': 'unauthorized',
                'message': 'Please log in as a patient to use this feature.',
            }), 401
        return fn(*args, **kwargs)
    return wrapper


def sanitize_text(value, max_len=MAX_MESSAGE_LENGTH):
    """Normalize and bound user-supplied text without altering natural language."""
    if value is None:
        return ''
    text = str(value).replace('\x00', '').strip()
    text = re.sub(r'[ \t]{2,}', ' ', text)
    return text[:max_len]


def sanitize_language(value):
    """Map user language hint to 'ta', 'en', or None (auto-detect)."""
    if not value:
        return None
    low = str(value).strip().lower()
    if not low or low == 'auto':
        return None
    if low in ('ta', 'ta-in') or 'tamil' in low or 'தமிழ்' in str(value):
        return 'ta'
    if low in ('en', 'en-in', 'en-us', 'en-gb') or 'english' in low:
        return 'en'
    return None


def language_tag(code):
    """Convert short code to BCP-47 locale tag."""
    return 'ta-IN' if code == 'ta' else 'en-IN'


def detect_language(text):
    """Lightweight Tamil / Indian English detection for routing and TTS."""
    raw = str(text or '')
    if not raw.strip():
        return 'en'
    if re.search(r'[\u0B80-\u0BFF]', raw):
        return 'ta'
    low = raw.lower()
    tanglish_markers = (
        'vanakkam', 'epdi', 'eppadi', 'irukka', 'iruku', 'venum', 'vendum',
        'naalaiku', 'naalai', 'inniku', 'iniku', 'enga', 'illa', 'illai',
        'nandri', 'sari', 'aama', 'aamam', 'maruthuvar', 'neram', 'kidaikuma',
        'podunga', 'paakanum', 'paarkkanum', 'rattu', 'kaaychal', 'vali',
    )
    if any(re.search(r'\b' + re.escape(w) + r'\b', low) for w in tanglish_markers):
        return 'ta'
    return 'en'


def is_explicit_confirmation(text):
    """Return True ONLY when the patient clearly confirms an action.

    Vague replies like 'maybe', 'later', 'hmm', 'ok what time' return False.
    """
    raw = str(text or '').strip()
    if not raw:
        return False
    low = raw.lower().strip(' .!?,।')
    low_clean = re.sub(r'[,]+', ' ', low)
    low_clean = re.sub(r'\s+', ' ', low_clean).strip()
    # Reject negated or hesitant phrases first.
    negations = (
        'no', 'not', "don't", 'dont', 'cancel', 'wait', 'stop', 'maybe',
        'later', 'change', 'wrong', 'different', 'instead', 'hold on',
        'வேண்டாம்', 'இல்லை', 'இல்ல', 'ரத்து', 'மாற்று', 'காத்திரு',
        'vendam', 'illai', 'illa', 'venam',
    )
    if any(re.search(r'(?:^|\s)' + re.escape(n) + r'(?:\s|$)', low_clean) for n in negations):
        return False

    exact_or_strong = (
        r'^(?:yes|yeah|yep|yup|sure|confirmed|confirm|proceed|book it|go ahead|'
        r'yes please|yes confirm|yes book it|please confirm|please book|'
        r'ok confirm|okay confirm|ok book|okay book|do it|confirm it|'
        r'ஆம்|ஆமா|ஆமாம்|சரி|உறுதி|உறுதிப்படுத்து|பதிவு செய்|புக் பண்ணுங்க|ஆம் உறுதி|'
        r'yes\s+confirm(?:\s+it|\s+please)?|yes\s+book(?:\s+it|\s+please)?|'
        r'sari|aama|aamam|confirm pannunga|book pannunga)$'
    )
    if re.match(exact_or_strong, low_clean, flags=re.IGNORECASE):
        return True
    # Allow short confirmation containing an explicit action verb.
    if len(low_clean.split()) <= 6:
        if any(p in low_clean for p in ('yes confirm', 'confirm booking', 'confirm appointment',
                                        'confirm cancel', 'confirm reschedule', 'book it now',
                                        'go ahead and book', 'ஆம் உறுதி', 'உறுதி செய்கிறேன்',
                                        'சரி புக்', 'சரி ரத்து', 'சரி மாற்று')):
            return True
    return False


def is_explicit_cancellation(text):
    """Return True when the patient wants to abort the pending workflow."""
    raw = str(text or '').strip().lower()
    if not raw:
        return False
    cancel_words = (
        'no', 'nope', "don't", 'dont', 'cancel', 'never mind', 'nevermind',
        'stop', 'abort', 'forget it', 'no thanks', 'skip',
        'வேண்டாம்', 'இல்லை', 'ரத்து செய்', 'நிறுத்து', 'vendam', 'venam',
    )
    if len(raw.split()) <= 6 and any(w in raw for w in cancel_words):
        return True
    return False


def safe_error_response(message, code='error', status=400, **extra):
    """Return a clean patient-friendly JSON error without internal tracebacks."""
    payload = {'success': False, 'error': code, 'message': message}
    payload.update(extra)
    return jsonify(payload), status
