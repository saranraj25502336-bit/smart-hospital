# -*- coding: utf-8 -*-
"""Shared Flask-Limiter instance so blueprints can use @limiter.limit too."""
import os

from flask_limiter import Limiter
from flask_limiter.util import get_remote_address

limiter = Limiter(
    get_remote_address,
    default_limits=['200 per day', '50 per hour'],
    storage_uri=os.environ.get('RATE_LIMIT_STORAGE_URL', 'memory://'),
)
