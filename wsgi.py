"""WSGI entry point for PythonAnywhere (and other WSGI hosts).

PythonAnywhere: set the WSGI file in the Web tab to point at this file,
or copy its contents into /var/www/<username>_pythonanywhere_com_wsgi.py.
"""
import os
import sys

PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))
if PROJECT_DIR not in sys.path:
    sys.path.insert(0, PROJECT_DIR)

# Load environment variables from .env if present (PythonAnywhere: set them
# in the Web tab or place a .env next to this file).
try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(PROJECT_DIR, '.env'))
except Exception:
    pass

from app import app as application  # noqa: E402
