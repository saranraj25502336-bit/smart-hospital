# -*- coding: utf-8 -*-
"""CallGate client for automatic phone calls (Android app, own SIM).

CallGate exposes an HTTP server on the phone. This module is the only place
that talks to it. It never raises: every failure comes back as a structured
result, so the appointment workflow can never crash because the phone is off.

A successful HTTP response only means CallGate accepted the call request.
It does NOT prove that the patient answered.

Configuration comes from environment variables (see Config / CALLGATE_SETUP.md).
"""
import logging
import re
import time

import requests

from config import Config
from notifications import normalize_phone_number

logger = logging.getLogger(__name__)

# CallGate answers 200/201/202 when it accepts the call request.
ACCEPTED_STATUS_CODES = (200, 201, 202)
# Errors worth one more try: the phone was busy, the Wi-Fi dropped, the app was starting.
RETRYABLE_STATUS_CODES = (408, 425, 429, 500, 502, 503, 504)


def mask_phone(phone_number):
    """Hide the middle digits: "+919876543210" -> "+9198****3210"."""
    raw = str(phone_number or '')
    digits = re.sub(r'\D', '', raw)
    if len(digits) < 7:
        return '***'
    return f'+{digits[:4]}****{digits[-4:]}' if raw.startswith('+') else f'{digits[:3]}****{digits[-4:]}'


def normalize_indian_mobile(phone_number, country_code=None):
    """Return an E.164 Indian mobile number, or None when it is not valid.

    Accepts "98765 43210", "09876543210", "+91 98765 43210", "919876543210".
    Indian mobile numbers start with 6, 7, 8 or 9 and have 10 digits.
    """
    code = re.sub(r'\D', '', str(country_code or Config.CALLGATE_COUNTRY_CODE or '+91'))
    normalized = normalize_phone_number(phone_number, f'+{code}' if code else None)
    if not normalized:
        return None

    digits = normalized.lstrip('+')
    if not re.fullmatch(r'\d{10,15}', digits):
        return None

    if digits.startswith(code):
        national = digits[len(code):]
    elif len(digits) == 10:
        national = digits
    else:
        return None

    if len(national) != 10 or national[0] not in '6789':
        return None
    return f'+{code}{national}'


def is_enabled():
    """True only when calls are switched on and the phone URL is set."""
    return bool(Config.CALLGATE_ENABLED and Config.CALLGATE_BASE_URL)


def configuration_problems():
    """Return a list of missing settings (empty list = ready to call)."""
    problems = []
    if not Config.CALLGATE_ENABLED:
        problems.append('CALLGATE_ENABLED is 0 (automatic calls are off).')
    if not Config.CALLGATE_BASE_URL:
        problems.append('CALLGATE_BASE_URL is not set.')
    if not Config.CALLGATE_USERNAME or not Config.CALLGATE_PASSWORD:
        problems.append('CALLGATE_USERNAME or CALLGATE_PASSWORD is not set.')
    return problems


def is_quiet_hour(now=None):
    """True outside the allowed calling hours (default 08:00 to 21:00)."""
    hour = (now or time.localtime()).tm_hour
    start, end = Config.CALLGATE_QUIET_START, Config.CALLGATE_QUIET_END
    if start == end:
        return False
    if start < end:
        return start <= hour < end
    return hour >= start or hour < end


def place_call(phone_number, call_type='appointment_approved', session=None):
    """Ask CallGate to start one outgoing call.

    Returns a dict:
        success       bool - CallGate accepted the request
        status        'initiated' | 'failed' | 'skipped'
        phone         normalized number or None
        http_status   int or None
        response      short text from CallGate (no credentials)
        error         readable error or None
        retryable     bool - worth another attempt later
    """
    result = {
        'success': False,
        'status': 'failed',
        'phone': None,
        'http_status': None,
        'response': None,
        'error': None,
        'retryable': False,
    }

    problems = configuration_problems()
    if problems:
        result['status'] = 'skipped'
        result['error'] = ' '.join(problems)
        logger.info('CallGate call skipped: %s', result['error'])
        return result

    phone = normalize_indian_mobile(phone_number)
    if not phone:
        result['status'] = 'skipped'
        result['error'] = f'Invalid Indian mobile number: {phone_number!r}'
        logger.warning('CallGate call skipped: %s', result['error'])
        return result
    result['phone'] = phone

    url = f'{Config.CALLGATE_BASE_URL}/calls'
    payload = {'call': {'phoneNumber': phone}}
    attempts = max(1, 1 + int(Config.CALLGATE_MAX_RETRIES))
    delay = max(0, int(Config.CALLGATE_RETRY_DELAY))
    http = session or requests

    for attempt in range(1, attempts + 1):
        try:
            response = http.post(
                url,
                json=payload,
                auth=(Config.CALLGATE_USERNAME, Config.CALLGATE_PASSWORD),
                timeout=Config.CALLGATE_TIMEOUT,
            )
            result['http_status'] = response.status_code
            body = (response.text or '')[:1000]
            result['response'] = body

            if response.status_code in ACCEPTED_STATUS_CODES:
                result.update(success=True, status='initiated', error=None,
                              retryable=False)
                logger.info('CallGate accepted call to %s (HTTP %s, %s, try %d)',
                            mask_phone(phone), response.status_code, call_type, attempt)
                return result

            if response.status_code in (401, 403):
                result.update(
                    error='CallGate rejected the username or password (HTTP %d).'
                          % response.status_code,
                    retryable=False,
                )
                logger.error('CallGate authentication failed for %s: %s',
                             mask_phone(phone), result['error'])
                return result

            retryable = response.status_code in RETRYABLE_STATUS_CODES
            result.update(
                error=f'CallGate answered HTTP {response.status_code}: {body[:200]}',
                retryable=retryable,
            )
            logger.warning('CallGate call to %s failed: %s',
                           mask_phone(phone), result['error'])

        except requests.Timeout:
            result.update(error=f'CallGate did not answer within {Config.CALLGATE_TIMEOUT}s.',
                          retryable=True, http_status=None)
            logger.warning('CallGate timeout for %s (try %d)', mask_phone(phone), attempt)
        except requests.RequestException as exc:
            # Connection refused / DNS / Wi-Fi problem: the phone is offline.
            result.update(error=f'Cannot reach the CallGate phone: {exc.__class__.__name__}.',
                          retryable=True, http_status=None)
            logger.warning('CallGate unreachable for %s (try %d): %s',
                           mask_phone(phone), attempt, exc.__class__.__name__)
        except Exception as exc:  # never break the caller
            result.update(error=f'Unexpected CallGate error: {exc.__class__.__name__}.',
                          retryable=False)
            logger.exception('Unexpected CallGate error')

        if attempt < attempts and result.get('retryable'):
            if delay:
                time.sleep(delay)

    result['status'] = 'failed'
    return result


def check_server():
    """Small health probe used by the setup steps. Never raises."""
    if not Config.CALLGATE_BASE_URL:
        return {'ok': False, 'message': 'CALLGATE_BASE_URL is not set.'}
    try:
        response = requests.get(
            Config.CALLGATE_BASE_URL,
            auth=(Config.CALLGATE_USERNAME, Config.CALLGATE_PASSWORD),
            timeout=Config.CALLGATE_TIMEOUT,
        )
        return {
            'ok': response.status_code < 500,
            'status_code': response.status_code,
            'message': f'CallGate answered HTTP {response.status_code}.',
        }
    except requests.RequestException as exc:
        return {'ok': False,
                'message': f'Cannot reach CallGate: {exc.__class__.__name__}.'}
