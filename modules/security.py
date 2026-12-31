# -*- coding: utf-8 -*-
"""Lightweight CSRF protection + security headers."""
import gzip
import secrets
from functools import wraps
from flask import session, jsonify, request, current_app


def generate_csrf_token():
    """Create (or reuse) a per-session CSRF token."""
    if '_csrf_token' not in session:
        session['_csrf_token'] = secrets.token_urlsafe(32)
    return session['_csrf_token']


def get_csrf_token():
    return session.get('_csrf_token', '')


def csrf_required(f):
    """Decorator for state-changing endpoints: token must be in JSON or header."""

    @wraps(f)
    def wrapper(*args, **kwargs):
        if current_app.config.get('TESTING') and current_app.config.get('WTF_CSRF_ENABLED') is False:
            return f(*args, **kwargs)
        token = get_csrf_token()
        if not token:
            return jsonify({'success': False, 'message': 'CSRF token missing. Login again.'}), 403
        sent = (request.get_json(silent=True) or {}).get('csrf_token') or \
               request.headers.get('X-CSRF-Token') or request.form.get('csrf_token')
        if not sent or sent != token:
            return jsonify({'success': False, 'message': 'CSRF validation failed. Refresh and retry.'}), 403
        return f(*args, **kwargs)

    return wrapper


def add_security_headers(response):
    response.headers.setdefault('X-Content-Type-Options', 'nosniff')
    response.headers.setdefault('X-Frame-Options', 'SAMEORIGIN')
    response.headers.setdefault('Referrer-Policy', 'same-origin')
    response.headers.setdefault('Permissions-Policy', 'microphone=(self)')
    response.headers.setdefault(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline' "
        "https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://fonts.googleapis.com; "
        "font-src 'self' data: https://cdnjs.cloudflare.com https://fonts.gstatic.com https://cdn.jsdelivr.net; "
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdnjs.cloudflare.com "
        "https://cdn.jsdelivr.net; worker-src 'self' blob:; img-src 'self' data: blob: https:; "
        "connect-src 'self' https: blob: data:; media-src 'self' blob: data:;"
    )
    # Long-lived browser caching for static assets cuts repeat traffic and
    # keeps Render's single worker free for dynamic requests.
    path = request.path
    if path.startswith('/static/') and response.status_code in (200, 206, 304):
        if path.startswith(('/static/models/', '/static/media/', '/static/video/')):
            response.headers['Cache-Control'] = 'public, max-age=604800'
        else:
            response.headers['Cache-Control'] = 'public, max-age=86400'
    _maybe_gzip(response)
    return response


def _maybe_gzip(response):
    """Compress large text responses when the browser accepts gzip.

    Cuts the 3D page's JS/CSS/JSON over the wire (for example 128 KB of
    simulation script to about 25 KB), so pages open faster and slow proxies
    stop timing out with 502.
    """
    try:
        if response.status_code != 200:
            return
        if request.method == 'HEAD':
            return
        if 'gzip' not in (request.headers.get('Accept-Encoding') or '').lower():
            return
        if 'Content-Encoding' in response.headers:
            return
        ctype = (response.headers.get('Content-Type') or '').lower()
        if not any(t in ctype for t in (
            'text/', 'application/javascript', 'application/json',
            'application/xml', 'image/svg+xml',
        )):
            return
        length = response.content_length
        if length is not None and length < 1024:
            return
        if response.direct_passthrough:
            response.direct_passthrough = False
        data = response.get_data()
        if len(data) < 1024:
            return
        # Skip tiny/random payloads that compression cannot shrink.
        compressed = gzip.compress(data, compresslevel=6)
        if len(compressed) >= len(data):
            return
        response.set_data(compressed)
        response.headers['Content-Encoding'] = 'gzip'
        response.headers['Content-Length'] = str(len(compressed))
        vary = response.headers.get('Vary')
        if vary:
            if 'Accept-Encoding' not in vary:
                response.headers['Vary'] = vary + ', Accept-Encoding'
        else:
            response.headers['Vary'] = 'Accept-Encoding'
    except Exception:
        return
