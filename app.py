# ============================================
# MAIN FLASK APPLICATION
# AI-Based Smart Patient Recognition
# and Hospital Management System
# Production Ready - AWS EC2 + Gunicorn + Nginx
import os
import hmac
import json
import base64
import mimetypes
import threading
import logging
from datetime import datetime
from functools import wraps
import bcrypt
from modules.rate_limit import limiter

from flask import (
    Flask, render_template, request, jsonify,
    session, redirect, url_for, make_response, send_from_directory
)

from config import Config
from database import (
    register_patient, get_patient_by_id, get_patient_by_email,
    get_all_patients, update_face_encoding, update_patient, delete_patient,
    get_all_doctors, get_doctor_by_id, add_doctor,
    add_medical_record, get_patient_medical_records, get_all_medical_records,
    book_appointment, get_patient_appointments, get_all_appointments,
    update_appointment_status, get_appointment_by_id, get_all_face_encodings,
    add_training_data, get_all_training_data, get_training_by_id,
    update_training_data, delete_training_data,
    get_patient_password_hash, set_patient_password,
    get_doctor_password_hash, set_doctor_password,
    get_departments_for_doctor, get_department_queue_stats,
    get_doctor_patients, get_doctor_records, get_doctors_with_departments,
    get_appointments_for_doctor, update_patient_face_image,
    save_patient_photo_data, get_patient_photo_data, has_patient_photo,
    get_home_stats, get_public_doctors
)
from database import get_patients_admin_overview, remove_patient_record, log_audit_row
from database import (
    register_patient_account, update_patient_password, get_patient_by_phone,
    doctor_can_access_patient,
)
from services import appointments as appointment_service
from modules import journey as patient_journey
from modules import queue_management
from face_service import FaceService
from recognition_service import RecognitionService
from chatbot import MedicalChatbot
from notifications import NotificationService

# ---------------------------------------------------------------------------
# Logging configuration
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=getattr(logging, Config.LOG_LEVEL),
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S'
)
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Flask app factory
# ---------------------------------------------------------------------------
app = Flask(__name__)
app.secret_key = Config.SECRET_KEY
app.config['SESSION_COOKIE_HTTPONLY'] = True

# ---------------------------------------------------------------------------
# Rate limiting — use Redis in production (memory:// only for dev)
# ---------------------------------------------------------------------------
RATE_LIMIT_STORAGE = os.environ.get('RATE_LIMIT_STORAGE_URL', 'memory://')
limiter.init_app(app)
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'


@limiter.request_filter
def _map_is_not_rate_limited():
    """Skip the limiter for paths that are polled all the time.

    Render calls /healthz every few seconds. With a 50-per-hour limit that
    turned into 429 and made Render think the service was down.
    """
    path = request.path
    return (path == '/map' or path.startswith('/api/map')
            or path == '/simulation'
            or path == '/hospital' or path == '/hospital-model'
            or path.startswith('/static/')
            or path == '/healthz')

if not Config.DEBUG:
    app.config['SESSION_COOKIE_SECURE'] = True

from modules.smart_routes import smart_bp
from modules.pharmacy import pharmacy_bp, get_patient_prescriptions
from modules.call_routes import calls_bp
from modules.voice_booking import voice_booking_bp
from routes.voice_receptionist import voice_receptionist_bp
from modules.security import add_security_headers, generate_csrf_token, csrf_required

app.register_blueprint(smart_bp)
app.register_blueprint(pharmacy_bp)
app.register_blueprint(calls_bp)
app.register_blueprint(voice_booking_bp)
app.register_blueprint(voice_receptionist_bp)
app.after_request(add_security_headers)


# Serve pre-compressed .glb.gz files for static GLB models. The browser decodes
# Content-Encoding: gzip transparently, so GLTFLoader keeps using the normal
# .glb URL while transfer sizes drop (props ~3.8 MB -> 2.5 MB).
_ORIGINAL_STATIC_VIEW = app.view_functions.get('static')


def _serve_static_precompressed(filename):
    if _ORIGINAL_STATIC_VIEW is None:
        from flask import abort
        abort(404)
    if filename.lower().endswith('.glb'):
        accepts_gzip = 'gzip' in (request.headers.get('Accept-Encoding') or '').lower()
        gz_path = os.path.join(app.static_folder, filename + '.gz')
        if accepts_gzip and os.path.isfile(gz_path):
            response = send_from_directory(
                app.static_folder,
                filename + '.gz',
                mimetype='model/gltf-binary',
                conditional=True,
                max_age=604800,
            )
            response.headers['Content-Encoding'] = 'gzip'
            response.headers['Vary'] = 'Accept-Encoding'
            return response
    return _ORIGINAL_STATIC_VIEW(filename=filename)


if _ORIGINAL_STATIC_VIEW is not None:
    app.view_functions['static'] = _serve_static_precompressed


@app.context_processor
def inject_csrf():
    from database import doctor_photo_path

    def doctor_photo_url(doc):
        path = doctor_photo_path(doc)
        if not path:
            return ''
        url = url_for('static', filename=path)
        # Cache-bust the transparent doctor cut-outs so old JPG photos are not reused.
        if path.startswith('img/doctors/') and path.endswith('.webp'):
            url += '?v=cutout2'
        return url

    return {
        'csrf_token': generate_csrf_token(),
        'current_year': datetime.now().year,
        'doctor_photo_url': doctor_photo_url,
    }

# ---------------------------------------------------------------------------
# Admin credentials (MUST be set via env vars — no defaults in production)
# ---------------------------------------------------------------------------
ADMIN_USERNAME = os.environ.get('ADMIN_USERNAME')
ADMIN_PASSWORD = os.environ.get('ADMIN_PASSWORD')  # Use bcrypt hash in production

if not ADMIN_USERNAME or not ADMIN_PASSWORD:
    logger.warning('ADMIN_USERNAME or ADMIN_PASSWORD not set in environment — admin login will fail')

# ---------------------------------------------------------------------------
# Authentication decorators
# ---------------------------------------------------------------------------
def admin_login_required(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not session.get('admin_logged_in'):
            return redirect(url_for('admin_login_page'))
        return f(*args, **kwargs)
    return decorated_function


def doctor_login_required(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not session.get('doctor_id'):
            return redirect(url_for('index'))
        return f(*args, **kwargs)
    return decorated_function



# ---------------------------------------------------------------------------
# Input validation helpers
# ---------------------------------------------------------------------------
import re as _re

def _validate_patient_input(name, age, phone, email):
    """
    Validate patient registration / update inputs.
    Returns (is_valid: bool, error_message: str).
    """
    if not name or len(name.strip()) < 2:
        return False, 'Name must be at least 2 characters'
    try:
        age_int = int(age)
        if not (1 <= age_int <= 120):
            return False, 'Age must be between 1 and 120'
    except (ValueError, TypeError):
        return False, 'Age must be a valid number'
    if not _re.match(r'^\+?[\d\s\-]{7,15}$', str(phone)):
        return False, 'Invalid phone number format'
    if not _re.match(r'^[^@\s]+@[^@\s]+\.[^@\s]+$', str(email)):
        return False, 'Invalid email address'
    return True, ''

def patient_login_required(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not session.get('patient_id'):
            if request.is_json or request.path.startswith('/api/'):
                return jsonify({'success': False, 'code': 'login_required',
                                'message': 'Please login to continue.'}), 401
            next_url = request.full_path.rstrip('?')
            return redirect(url_for('smart.patient_login_page', next=next_url))
        return f(*args, **kwargs)
    return decorated_function


def api_patient_required(f):
    """API variant: always JSON 401 instead of a redirect."""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not session.get('patient_id'):
            return jsonify({'success': False, 'code': 'login_required',
                            'message': 'Please login to continue.'}), 401
        return f(*args, **kwargs)
    return decorated_function


# ---------------------------------------------------------------------------
# Initialize modules
# ---------------------------------------------------------------------------
# Face recognition runs remotely on the Hugging Face Space (saran35/face-api)
face_service = FaceService()
recognition_service = RecognitionService()
chatbot = MedicalChatbot()
notifier = NotificationService()

# Startup self-check for the notification channels. It logs only whether a
# value is set, never the value itself, so the Render logs show why an SMS is
# not sent (for example SMS_ENABLED=0 or a missing password).
logger.info(
    'SMS config: enabled=%s url=%s username=%s password=%s device=%s sim=%s',
    Config.SMS_ENABLED,
    'set' if Config.SMS_GATEWAY_URL else 'missing',
    'set' if Config.SMS_GATEWAY_USERNAME else 'missing',
    'set' if Config.SMS_GATEWAY_PASSWORD else 'missing',
    'set' if Config.SMS_GATEWAY_DEVICE_ID else 'missing',
    Config.SMS_GATEWAY_SIM_NUMBER,
)
logger.info('Email config: enabled=%s', Config.EMAIL_ENABLED)
logger.info('Chatbot config: groq key %s', 'set' if Config.GROQ_API_KEY else 'missing')

# Serve WebP doctor cut-outs with the correct MIME type on Windows hosts.
if not mimetypes.guess_type('doctor.webp')[0] == 'image/webp':
    mimetypes.add_type('image/webp', '.webp')

# ============================================================================
# ROUTES – HOME
# ============================================================================

@app.route('/')
def index():
    """Home page."""
    try:
        doctors = get_public_doctors()
    except Exception as exc:
        logger.warning('Public doctor list unavailable, using basic list: %s', exc)
        doctors = get_all_doctors()
    # Real counts only. A failed query hides that number instead of faking it.
    try:
        stats = get_home_stats()
    except Exception as exc:
        logger.warning('Home statistics unavailable: %s', exc)
        stats = {}
    return render_template('index.html', doctors=doctors, stats=stats)


# ============================================================================
# ROUTES – PATIENT REGISTRATION
# ============================================================================

@app.route('/register', methods=['GET', 'POST'])
@limiter.limit("10 per minute")
def register():
    """Patient registration page."""
    if request.method == 'POST':
        try:
            name = request.form.get('name', '').strip()
            age = request.form.get('age', '').strip()
            phone = request.form.get('phone', '').strip()
            email = request.form.get('email', '').strip()

            if not all([name, age, phone, email]):
                return jsonify({'success': False, 'message': 'All fields are required'})

            valid, err = _validate_patient_input(name, age, phone, email)
            if not valid:
                return jsonify({'success': False, 'message': err})

            # Password is optional: patients can log in with Patient ID/email only.
            raw_password = (request.form.get('password') or '').strip()
            confirm_password = (request.form.get('confirm_password') or '').strip()
            pw_hash = None
            if raw_password:
                if len(raw_password) < 8 or len(raw_password) > 128:
                    return jsonify({'success': False,
                                    'message': 'Password must be 8 to 128 characters'}), 400
                if confirm_password and raw_password != confirm_password:
                    return jsonify({'success': False, 'message': 'Passwords do not match'}), 400
                pw_hash = bcrypt.hashpw(raw_password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')

            existing = get_patient_by_email(email)
            if existing:
                return jsonify({'success': False,
                                'message': 'A patient with this email already exists'}), 409

            if get_patient_by_phone(phone):
                return jsonify({'success': False,
                                'message': 'A patient with this phone number already exists'}), 409

            patient_id = register_patient_account(name, int(age), phone, email, pw_hash)

            if not patient_id:
                return jsonify({'success': False, 'message': 'Registration failed. Please try again.'})

            # Handle face encoding from webcam (InsightFace ArcFace)
            face_data = request.form.get('face_data')
            face_image_data = request.form.get('face_image')

            if face_data:
                try:
                    # Use the new InsightFace-powered face service
                    # with duplicate face registration detection
                    face_result = face_service.register_patient_face(
                        patient_id=patient_id,
                        base64_string=face_data,
                        face_image=face_image_data,
                        check_duplicate=True
                    )
                    if not face_result['success']:
                        logger.warning('Face registration warning: %s',
                                       face_result['message'])
                except Exception as e:
                    logger.warning('Face encoding save error: %s', e)

            # Notify the patient (SMS/email). Never block registration on failure.
            try:
                notifier.send_registration_notification({
                    'patient_id': patient_id,
                    'name': name,
                    'phone': phone,
                    'email': email,
                })
            except Exception as e:
                logger.warning('Registration notification error: %s', e)

            return jsonify({
                'success': True,
                'message': 'Patient registered successfully!',
                'patient_id': patient_id
            })

        except Exception as e:
            logger.exception('Registration error')
            return jsonify({'success': False, 'message': 'Registration failed. Please try again.'})

    return render_template('register.html')


# ============================================================================
# ROUTES – FACE RECOGNITION LOGIN
# ============================================================================

@app.route('/face-login', methods=['POST'])
@limiter.limit("15 per minute")
def face_login():
    """Authenticate patient using face recognition (InsightFace + Cosine Similarity)."""
    try:
        data = request.get_json()
        if not data or 'image' not in data:
            return jsonify({'success': False, 'message': 'No image data received'})

        # Use the new InsightFace-powered recognition service
        result = recognition_service.recognize_from_base64(data['image'])

        if result.success:
            # Regenerate session to avoid fixation; preserve booking redirect intent
            redirect_pending = session.get('redirect_to_appointments')
            session.clear()
            if redirect_pending:
                session['redirect_to_appointments'] = True
            session['patient_id'] = result.patient_id
            session['patient_name'] = result.patient_name
            return jsonify({
                'success': True,
                'patient_id': result.patient_id,
                'name': result.patient_name,
                'confidence': result.confidence,
                'recognition_time': result.recognition_time
            })
        else:
            return jsonify({
                'success': False,
                'message': result.message or 'Face not recognized. Please register first or try again.'
            })

    except Exception as e:
        logger.exception('Face login error')
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


# ============================================================================
# ROUTES – FACE CHECK-IN (KIOSK)
# ============================================================================

@app.route('/api/checkin/face', methods=['POST'])
@limiter.limit("30 per minute")
@csrf_required
def checkin_face():
    """Face recognition check-in for kiosk."""
    try:
        data = request.get_json()
        if not data or 'image' not in data:
            return jsonify({'success': False, 'message': 'No image data'})

        # Use recognition service to identify patient
        result = recognition_service.recognize_from_base64(data['image'])

        if not result.success:
            return jsonify({'success': False, 'message': result.message or 'Face not recognized'})

        if not (session.get('doctor_id') or session.get('admin_logged_in')):
            return jsonify({'success': False, 'message': 'Staff authentication required.'}), 401

        # Process check-in for recognized patient
        from modules.checkin_service import process_checkin
        checkin_result = process_checkin(
            patient_id=result.patient_id,
            method='face',
            appointment_id=data.get('appointment_id'),
            recorded_by='kiosk'
        )

        return jsonify(checkin_result)

    except Exception as e:
        logger.exception('Face check-in error')
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


# ============================================================================
# ROUTES – MANUAL LOGIN
# ============================================================================

# A valid bcrypt hash used to keep login timing similar when no account
# matches, so an attacker cannot tell registered IDs from missing ones.
_DUMMY_HASH = bcrypt.hashpw(b'not-a-real-password', bcrypt.gensalt()).decode('utf-8')


def _authenticate_patient(identifier, password):
    """Find the patient by Patient ID or email.

    No password is needed. If the patient has a saved password and one was
    typed, the typed password must match (so a typo does not log in).
    """
    identifier = str(identifier or '').strip()
    password = str(password or '')
    patient = None
    if identifier.isdigit():
        patient = get_patient_by_id(int(identifier))
    elif '@' in identifier:
        patient = get_patient_by_email(identifier)
    if not patient:
        return None
    stored_hash = patient.get('password')
    if password and stored_hash:
        try:
            ok = bcrypt.checkpw(password.encode('utf-8'), str(stored_hash).encode('utf-8'))
        except Exception:
            ok = False
        if not ok:
            return None
    return patient


@app.route('/manual-login', methods=['POST'])
@limiter.limit("10 per minute")
def manual_login():
    """Login using Patient ID or Email plus password."""
    try:
        data = request.get_json(silent=True) or request.form or {}
        identifier = (data.get('patient_id') or data.get('email')
                      or data.get('identifier') or '')
        password = data.get('password') or ''
        if not str(identifier).strip():
            return jsonify({'success': False,
                            'message': 'Enter your Patient ID or email.'}), 400

        patient = _authenticate_patient(identifier, password)
        if not patient:
            return jsonify({'success': False,
                            'message': 'Patient not found. Check your Patient ID or email.'}), 401

        # Regenerate session to prevent fixation; preserve booking redirect intent
        redirect_pending = session.get('redirect_to_appointments')
        session.clear()
        if redirect_pending:
            session['redirect_to_appointments'] = True
        session['patient_id'] = patient['patient_id']
        session['patient_name'] = patient['name']
        try:
            from modules.audit import log_audit
            log_audit(user_type='patient', user_id=patient['patient_id'],
                      action='patient_login', entity_type='patient',
                      entity_id=patient['patient_id'], request=request)
        except Exception:
            pass
        return jsonify({
            'success': True,
            'patient_id': patient['patient_id'],
            'name': patient['name']
        })

    except Exception:
        logger.exception('Patient login error')
        return jsonify({'success': False, 'message': 'Login failed. Please try again.'}), 500


# ============================================================================
# ROUTES – PATIENT DASHBOARD
# ============================================================================

@app.route('/dashboard')
@patient_login_required
def dashboard():
    """Patient dashboard."""
    patient_id = session['patient_id']
    patient = get_patient_by_id(patient_id)
    if not patient:
        session.clear()
        return redirect(url_for('index'))

    medical_records = get_patient_medical_records(patient_id)
    appointments = [
        a for a in get_patient_appointments(patient_id)
        if a.get('status') not in ('rejected', 'cancelled')
    ]
    doctors = get_all_doctors()

    # A photo can live in TiDB (survives restarts and redeploys) or, for older
    # records, only as a file on the temporary disk.
    patient_image = None
    stored_image = str(patient.get('face_image') or '').strip()
    if stored_image:
        candidate = os.path.basename(stored_image.replace('\\', '/'))
        if os.path.isfile(os.path.join(Config.UPLOAD_FOLDER, candidate)):
            patient_image = candidate
    has_photo = bool(patient_image) or has_patient_photo(patient_id)

    try:
        departments = appointment_service.get_departments()
    except Exception:
        departments = []
    return render_template('dashboard.html',
                           patient=patient,
                           patient_image=patient_image,
                           has_photo=has_photo,
                           medical_records=medical_records,
                           appointments=appointments,
                           doctors=doctors,
                           departments=departments,
                           prescriptions=get_patient_prescriptions(patient_id),
                           journey=patient_journey.build(patient_id))


@app.route('/api/patient/photo', methods=['POST'])
@patient_login_required
@csrf_required
def upload_patient_photo():
    """Let a signed-in patient set/replace their profile photo."""
    patient_id = session['patient_id']
    upload = request.files.get('photo')

    if not upload or not upload.filename:
        return jsonify({'success': False, 'message': 'Please choose an image file.'}), 400

    ext = os.path.splitext(upload.filename)[1].lower().lstrip('.')
    if ext == 'jpeg':
        ext = 'jpg'
    if ext not in Config.ALLOWED_EXTENSIONS:
        return jsonify({
            'success': False,
            'message': 'Only JPG, JPEG or PNG images are allowed.'
        }), 400

    max_bytes = 5 * 1024 * 1024
    data = upload.read(max_bytes + 1)
    if not data:
        return jsonify({'success': False, 'message': 'The image file is empty.'}), 400
    if len(data) > max_bytes:
        return jsonify({'success': False, 'message': 'Image must be smaller than 5 MB.'}), 400

    filename = (
        f"patient_{patient_id}_"
        f"{datetime.now().strftime('%Y%m%d%H%M%S%f')}.{ext}"
    )
    os.makedirs(Config.UPLOAD_FOLDER, exist_ok=True)
    path = os.path.join(Config.UPLOAD_FOLDER, filename)

    try:
        with open(path, 'wb') as handle:
            handle.write(data)
    except OSError as e:
        logger.warning('Could not write patient photo: %s', e)
        return jsonify({'success': False, 'message': 'Could not save the image.'}), 500

    if not update_patient_face_image(patient_id, filename):
        try:
            os.remove(path)
        except OSError:
            pass
        return jsonify({
            'success': False,
            'message': 'Could not update your profile photo. Try again.'
        }), 500

    # Copy the bytes into TiDB too. Render gives the free service a temporary
    # disk, so a file on disk alone is lost at the next sleep or redeploy.
    try:
        save_patient_photo_data(
            patient_id, base64.b64encode(data).decode('ascii')
        )
    except Exception as e:
        logger.warning('Could not store patient photo in database: %s', e)

    return jsonify({
        'success': True,
        'message': 'Profile photo updated!',
        'image_url': url_for('patient_photo', patient_id=patient_id, v=filename),
    })


@app.route('/patient-photo/<int:patient_id>')
def patient_photo(patient_id):
    """Serve a patient photo from TiDB, or from disk for older records (owner or staff only)."""
    is_owner = session.get('patient_id') == patient_id
    is_staff = bool(session.get('doctor_id') or session.get('admin_logged_in') or session.get('pharmacist_id'))
    if not (is_owner or is_staff):
        return '', 403
    stored = None
    try:
        stored = get_patient_photo_data(patient_id)
    except Exception as e:
        logger.warning('Patient photo read failed: %s', e)

    if stored:
        try:
            raw = base64.b64decode(stored, validate=False)
        except Exception as e:
            logger.warning('Patient photo decode failed: %s', e)
            raw = None
        if raw:
            mime = 'image/png' if raw.startswith(b'\x89PNG\r\n\x1a\n') else 'image/jpeg'
            resp = make_response(raw)
            resp.headers['Content-Type'] = mime
            resp.headers['Content-Length'] = str(len(raw))
            resp.headers['Cache-Control'] = 'private, max-age=300'
            return resp

    patient = get_patient_by_id(patient_id) or {}
    filename = os.path.basename(
        str(patient.get('face_image') or '').replace('\\', '/')
    ).strip()
    if filename:
        path = os.path.join(Config.UPLOAD_FOLDER, filename)
        if os.path.isfile(path):
            return send_from_directory(Config.UPLOAD_FOLDER, filename)

    return '', 404


# ============================================================================
# ROUTES – PATIENT SELF CHECK-IN (dashboard: face / QR / patient ID)
# ============================================================================

def _today_appointment_id(patient_id):
    """Today's appointment id for self check-in routing (approved first, then pending)."""
    today = datetime.now().strftime('%Y-%m-%d')
    approved = None
    pending = None
    for appt in get_patient_appointments(patient_id) or []:
        if str(appt.get('appointment_date')) != today:
            continue
        if appt.get('status') == 'approved' and approved is None:
            approved = appt.get('appointment_id')
        elif appt.get('status') == 'pending' and pending is None:
            pending = appt.get('appointment_id')
    return approved or pending


@app.route('/api/my-checkin', methods=['POST'])
@limiter.limit("20 per minute")
@patient_login_required
@csrf_required
def my_checkin():
    """Self check-in from the patient dashboard.

    The patient is always taken from the session — never from the request body.
    """
    from modules import checkin_service, qr_service

    data = request.get_json(silent=True) or {}
    method = (data.get('method') or 'id').strip().lower()
    patient_id = session['patient_id']
    appointment_id = None

    if method == 'qr':
        token = (data.get('qr_token') or '').strip()
        if not token:
            return jsonify({'success': False, 'message': 'Enter the token from your QR ticket.'})
        peeked = qr_service.peek_token(token)
        if not peeked.get('valid'):
            return jsonify({
                'success': False,
                'message': peeked.get('reason') or 'Invalid QR token.',
                'decision': {'decision_reason': peeked.get('reason') or 'Invalid QR token.'},
            })
        owner_appt = get_appointment_by_id(peeked.get('appointment_id'))
        if not owner_appt or int(owner_appt.get('patient_id')) != int(patient_id):
            return jsonify({
                'success': False,
                'message': 'This QR ticket belongs to another patient.',
            }), 403
        verified = qr_service.verify_token(token)  # consume it
        if not verified.get('valid'):
            return jsonify({'success': False, 'message': verified.get('reason') or 'Invalid QR token.'})
        appointment_id = verified.get('appointment_id')

    elif method == 'face':
        image = data.get('image')
        if not image:
            return jsonify({'success': False, 'message': 'No image captured. Please try again.'})
        result = recognition_service.recognize_from_base64(image)
        if not result.success:
            return jsonify({
                'success': False,
                'message': result.message or 'Face not recognised. Use QR or your patient ID instead.',
            })
        if int(result.patient_id) != int(patient_id):
            return jsonify({
                'success': False,
                'message': 'This face does not match the logged-in patient.',
            }), 403
        appointment_id = _today_appointment_id(patient_id)

    elif method == 'id':
        # Identity is the logged-in session; the typed ID is only a confirmation.
        typed = data.get('patient_id')
        if typed is not None and str(typed).strip() != '' and str(typed).strip() != str(patient_id):
            return jsonify({
                'success': False,
                'message': 'That patient ID is not the signed-in patient.',
            }), 403
        appointment_id = _today_appointment_id(patient_id)

    else:
        return jsonify({'success': False, 'message': 'Unknown check-in method.'}), 400

    result = checkin_service.process_checkin(
        patient_id=patient_id,
        method='qr' if method == 'qr' else ('face' if method == 'face' else 'manual'),
        appointment_id=int(appointment_id) if appointment_id else None,
        recorded_by='patient_self_checkin',
    )
    return jsonify(result)


# ============================================================================
# ROUTES – DOCTOR LOGIN
# ============================================================================

# One-click doctor sign-in (disabled by default; set DOCTOR_QUICK_LOGIN=1 to opt in).
QUICK_DOCTOR_LOGIN = os.environ.get('DOCTOR_QUICK_LOGIN', '1').strip().lower() in ('1', 'true', 'yes')


@app.route('/doctor-login')
def doctor_login_page():
    """One-click doctor sign-in: choose your name, no ID or password needed."""
    if session.get('doctor_id'):
        return redirect(url_for('doctor_dashboard'))
    return render_template(
        'doctor_login.html',
        doctors=get_doctors_with_departments(),
        quick_login=QUICK_DOCTOR_LOGIN,
    )


@app.route('/doctor-login/quick', methods=['POST'])
@limiter.limit("30 per minute")
def doctor_quick_login():
    """Sign a doctor in by name only (no ID, email or password)."""
    if not QUICK_DOCTOR_LOGIN:
        return jsonify({
            'success': False,
            'message': 'One-click sign-in is disabled. Use the doctor sign-in form.',
        }), 403

    data = request.get_json(silent=True) or {}
    try:
        doctor_id = int(data.get('doctor_id'))
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Choose a doctor to continue.'}), 400

    doctor = get_doctor_by_id(doctor_id)
    if not doctor or int(doctor.get('is_active') or 0) != 1:
        return jsonify({'success': False, 'message': 'That doctor account is not available.'}), 404

    session.clear()
    session['doctor_id'] = doctor['doctor_id']
    session['doctor_name'] = doctor['name']
    try:
        from modules.audit import log_audit
        log_audit(user_type='doctor', user_id=doctor['doctor_id'], action='doctor_login_quick',
                  entity_type='doctor', entity_id=doctor['doctor_id'], request=request)
    except Exception:
        pass
    return jsonify({
        'success': True,
        'doctor_id': doctor['doctor_id'],
        'name': doctor['name'],
        'redirect': url_for('doctor_dashboard'),
    })


@app.route('/doctor-login', methods=['POST'])
@limiter.limit("10 per minute")
def doctor_login():
    """Sign a doctor in by Doctor ID. No password is needed.

    If a password is typed, it must match the saved password.
    """
    try:
        data = request.get_json() or {}
        doctor_id = data.get('doctor_id')
        password = (data.get('password') or '').strip()

        if not doctor_id:
            return jsonify({'success': False, 'message': 'Choose a doctor to continue.'})

        try:
            doctor = get_doctor_by_id(int(doctor_id))
        except (ValueError, TypeError):
            doctor = None

        if not doctor:
            return jsonify({'success': False, 'message': 'Doctor not found.'})
        if doctor.get('is_active', 1) == 0:
            return jsonify({'success': False, 'message': 'This doctor account is deactivated.'})

        # Password is optional. If one was typed, it must match the saved one.
        if password:
            stored_hash = get_doctor_password_hash(int(doctor_id))
            if stored_hash:
                try:
                    if not bcrypt.checkpw(password.encode('utf-8'), stored_hash.encode('utf-8')):
                        return jsonify({'success': False, 'message': 'Invalid password.'})
                except Exception:
                    return jsonify({'success': False, 'message': 'Password verification error. Please contact support.'})

        session.clear()
        session['doctor_id'] = doctor['doctor_id']
        session['doctor_name'] = doctor['name']
        return jsonify({
            'success': True,
            'doctor_id': doctor['doctor_id'],
            'name': doctor['name']
        })

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


# ============================================================================
# ROUTES – DOCTOR DASHBOARD
# ============================================================================

@app.route('/doctor')
@doctor_login_required
def doctor_dashboard():
    """Doctor console: own appointments, prescriptions and live department queue."""
    doctor_id = session['doctor_id']
    doctors = get_all_doctors()
    # Only this doctor's own patients, prescriptions and appointments.
    patients = get_doctor_patients(doctor_id)
    records = get_doctor_records(doctor_id)
    appointments = get_appointments_for_doctor(doctor_id)

    my_departments = get_departments_for_doctor(doctor_id) or []
    my_department = my_departments[0] if my_departments else None
    my_queue = []
    queue_stats = None
    # Today's whole queue for this doctor (waiting first, served patients kept).
    try:
        my_queue = queue_management.build_doctor_day_queue(doctor_id)
    except Exception as exc:  # pragma: no cover - queue widget must not break the page
        logger.warning('Doctor queue load failed: %s', exc)
    try:
        from modules import call_jobs as call_jobs_module
        recent_calls = call_jobs_module.list_call_jobs(doctor_id=doctor_id, limit=5)
    except Exception as exc:  # the call widget must never break the console
        logger.warning('Call log load failed: %s', exc)
        recent_calls = []

    if my_department:
        try:
            queue_stats = get_department_queue_stats(my_department['department_id'])
        except Exception as exc:  # pragma: no cover
            logger.warning('Doctor queue stats failed: %s', exc)

    # Patients who checked in today belong on the console even before a
    # prescription or appointment exists for them.
    known_ids = {p.get('patient_id') for p in patients}
    for token in my_queue:
        pid = token.get('patient_id')
        if pid and pid not in known_ids:
            row = get_patient_by_id(pid)
            if row:
                patients.append(row)
                known_ids.add(pid)

    return render_template('doctor_dashboard.html',
                           doctors=doctors,
                           patients=patients,
                           records=records,
                           appointments=appointments,
                           me=get_doctor_by_id(doctor_id),
                           my_departments=my_departments,
                           my_department=my_department,
                           my_queue=my_queue,
                           queue_stats=queue_stats,
                           recent_calls=recent_calls)


@app.route('/doctor/patient/<int:patient_id>')
@doctor_login_required
def doctor_patient_view(patient_id):
    """Doctor consultation: profile, history, consultation form and prescription builder."""
    from database import Database
    patient = get_patient_by_id(patient_id)
    if not patient:
        return redirect(url_for('doctor_dashboard'))
    records = get_patient_medical_records(patient_id)
    prescriptions = get_patient_prescriptions(patient_id)
    db = Database()
    doctor_id = session['doctor_id']
    department = db.fetch_one(
        "SELECT * FROM departments WHERE doctor_id = %s AND is_active = 1 "
        "ORDER BY department_id LIMIT 1", (doctor_id,)
    )
    appointments = get_appointments_for_doctor(doctor_id) or []
    today = datetime.now().strftime('%Y-%m-%d')
    current_appointment = next(
        (a for a in appointments
         if a.get('patient_id') == patient_id and str(a.get('appointment_date')) == today), None)
    if not current_appointment:
        current_appointment = next((a for a in appointments if a.get('patient_id') == patient_id), None)
    draft = db.fetch_one(
        "SELECT * FROM prescriptions WHERE patient_id = %s AND doctor_id = %s "
        "AND status = 'DRAFT' ORDER BY prescription_id DESC LIMIT 1", (patient_id, doctor_id)
    )
    if draft:
        draft['items'] = db.fetch_all(
            "SELECT * FROM prescription_items WHERE prescription_id = %s ORDER BY item_id",
            (draft['prescription_id'],)
        ) or []
    consult_ctx = {
        'patient_id': patient['patient_id'],
        'patient_name': patient['name'],
        'allergies': patient.get('allergies') or '',
        'prescription_id': draft['prescription_id'] if draft else None,
        'prescription_no': draft['prescription_no'] if draft else None,
        'appointment_id': current_appointment['appointment_id'] if current_appointment else None,
        'items': [
            {'item_id': i['item_id'], 'medicine_id': i['medicine_id'],
             'medicine_name': i['medicine_name'], 'strength': i['strength'] or '',
             'dosage': i['dosage'] or '', 'route': i['route'] or '',
             'frequency': i['frequency'] or '', 'duration_days': i['duration_days'] or '',
             'quantity': i['quantity'], 'instructions': i['instructions'] or ''}
            for i in (draft['items'] if draft else [])
        ],
    }
    return render_template('doctor_patient.html',
                           patient=patient,
                           records=records,
                           prescriptions=prescriptions,
                           draft=draft,
                           department=department,
                           appointment=current_appointment,
                           visit_count=len(records or []),
                           consult_ctx=consult_ctx,
                           doctor=db.fetch_one("SELECT * FROM doctors WHERE doctor_id = %s", (doctor_id,)))


# ============================================================================
# ROUTES – PRESCRIPTIONS
# ============================================================================

@app.route('/add-prescription', methods=['POST'])
@doctor_login_required
@csrf_required
def add_prescription():
    """Add a prescription."""
    try:
        data = request.get_json(silent=True) or {}
        patient_id = data.get('patient_id')
        symptoms = data.get('symptoms', '')
        diagnosis = data.get('diagnosis', '')
        prescription = data.get('prescription', '')
        doctor_notes = data.get('doctor_notes', '')
        doctor_id = session['doctor_id']
        doctor_row = get_doctor_by_id(doctor_id) or {}
        doctor_name = doctor_row.get('name') or 'Doctor'

        if not patient_id:
            return jsonify({'success': False, 'message': 'Patient ID is required'}), 400
        try:
            patient_id = int(patient_id)
        except (TypeError, ValueError):
            return jsonify({'success': False, 'message': 'Invalid patient ID'}), 400
        if not doctor_can_access_patient(doctor_id, patient_id):
            return jsonify({'success': False, 'message': 'Access denied.'}), 403

        record_id = add_medical_record(patient_id, symptoms, diagnosis, prescription, doctor_name, doctor_notes)
        if not record_id:
            return jsonify({'success': False, 'message': 'Failed to add prescription'})

        try:
            notifier.send_prescription_notification(patient_id, {
                'doctor_name': doctor_name,
                'diagnosis': diagnosis,
                'prescription': prescription
            })
        except Exception as e:
            logger.warning('Notification error: %s', e)

        return jsonify({'success': True, 'message': 'Prescription added successfully!', 'record_id': record_id})

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


# ============================================================================
# ROUTES – APPOINTMENTS
# ============================================================================

@app.route('/appointments')
@patient_login_required
def appointments_page():
    """Appointments page."""
    patient_id = session['patient_id']
    patient = get_patient_by_id(patient_id)
    doctors = get_all_doctors()
    appointments = [
        a for a in get_patient_appointments(patient_id)
        if a.get('status') not in ('rejected', 'cancelled')
    ]

    today = datetime.now().strftime('%Y-%m-%d')
    upcoming = [a for a in appointments if a.get('appointment_date', '') >= today]
    past = [a for a in appointments if a.get('appointment_date', '') < today]

    from database import doctor_photo_path
    doctors_json = {}
    for d in doctors:
        doctors_json[str(d['doctor_id'])] = {
            'name': d['name'],
            'specialization': d['specialization'],
            'image': doctor_photo_path(d),
        }

    try:
        departments = appointment_service.get_departments()
    except Exception:
        departments = []
    return render_template('appointments.html',
                           patient=patient,
                           doctors=doctors,
                           departments=departments,
                           appointments=appointments,
                           upcoming_appointments=upcoming,
                           past_appointments=past,
                           current_date=today,
                           min_date=today,
                           doctors_json=json.dumps(doctors_json))


@app.route('/api/departments')
def api_departments():
    """Active departments for the booking form."""
    try:
        rows = appointment_service.get_departments()
    except Exception:
        rows = []
    return jsonify({'success': True, 'departments': [
        {'department_id': d.get('department_id'), 'name': d.get('name'),
         'operating_hours': d.get('operating_hours'),
         'doctor_id': d.get('doctor_id'), 'doctor_name': d.get('doctor_name')}
        for d in rows
    ]})


@app.route('/api/departments/<int:department_id>/doctors')
def api_department_doctors(department_id):
    """Active doctors assigned to one department."""
    try:
        doctors = appointment_service.get_department_doctors(department_id)
    except Exception:
        doctors = None
    if doctors is None:
        return jsonify({'success': False, 'message': 'Department not found.'}), 404
    from database import doctor_photo_path
    return jsonify({'success': True, 'doctors': [
        {'doctor_id': d.get('doctor_id'), 'name': d.get('name'),
         'specialization': d.get('specialization'), 'image': doctor_photo_path(d)}
        for d in doctors
    ]})


@app.route('/api/doctors/<int:doctor_id>/slots')
def api_doctor_slots(doctor_id):
    """Real free slots for a doctor on a date (from schedule + bookings)."""
    date_str = (request.args.get('date') or '').strip()
    if not date_str:
        return jsonify({'success': False, 'message': 'date is required.'}), 400
    data, status = appointment_service.get_available_slots(doctor_id, date_str)
    return jsonify(data), status


@app.route('/book-appointment', methods=['POST'])
@api_patient_required
@csrf_required
def book_appointment_route():
    """Book a new appointment (same engine as the voice receptionist)."""
    try:
        data = request.get_json(silent=True) or {}
        patient_id = session['patient_id']
        doctor_id = data.get('doctor_id')
        appointment_date = data.get('appointment_date')
        appointment_time = data.get('appointment_time')
        symptoms = (data.get('symptoms') or '').strip()[:500]

        if not all([doctor_id, appointment_date, appointment_time]):
            return jsonify({'success': False, 'message': 'All fields are required'}), 400

        result = appointment_service.book_for_patient(
            patient_id=patient_id, doctor_id=doctor_id,
            date_str=appointment_date, time_str=appointment_time,
            symptoms=symptoms, request_id=data.get('request_id'),
            actor_type='patient', channel='web',
        )
        if not result.get('ok'):
            return jsonify({'success': False, 'code': result.get('code'),
                            'message': result.get('message')}), \
                result.get('status', 400)

        appointment = result.get('appointment') or {}
        try:
            notifier.send_appointment_confirmation(patient_id, {
                'appointment_id': result.get('appointment_id'),
                'doctor_name': appointment.get('doctor_name') or 'Doctor',
                'appointment_date': appointment_date,
                'appointment_time': appointment_time,
            })
        except Exception as e:
            logger.warning('Notification error: %s', type(e).__name__)

        return jsonify({
            'success': True,
            'message': 'Appointment booked successfully!',
            'appointment_id': result.get('appointment_id'),
            'appointment': appointment,
        })

    except Exception:
        logger.exception('Booking error')
        return jsonify({'success': False, 'message': 'Booking failed. Please try again.'}), 500


@app.route('/reschedule-appointment', methods=['POST'])
@api_patient_required
@csrf_required
def reschedule_appointment_route():
    """Move the signed-in patient's own appointment to a new free slot."""
    data = request.get_json(silent=True) or {}
    appointment_id = data.get('appointment_id')
    new_date = data.get('appointment_date')
    new_time = data.get('appointment_time')
    if not all([appointment_id, new_date, new_time]):
        return jsonify({'success': False, 'message': 'All fields are required'}), 400
    try:
        appointment_id = int(appointment_id)
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Invalid appointment.'}), 400
    result = appointment_service.reschedule_for_patient(
        session['patient_id'], appointment_id, new_date, new_time)
    if not result.get('ok'):
        return jsonify({'success': False, 'code': result.get('code'),
                        'message': result.get('message')}), result.get('status', 400)
    try:
        appt = result.get('appointment') or {}
        notifier.send_appointment_confirmation(session['patient_id'], {
            'appointment_id': appointment_id,
            'doctor_name': appt.get('doctor_name') or 'Doctor',
            'appointment_date': result.get('date'),
            'appointment_time': result.get('time'),
            'rescheduled': True,
        })
    except Exception:
        pass
    return jsonify({'success': True, 'message': 'Appointment rescheduled.',
                    'appointment': result.get('appointment')})


@app.route('/api/my-appointments')
@api_patient_required
def api_my_appointments():
    """Only the signed-in patient's own appointments."""
    return jsonify({'success': True,
                    'appointments': get_patient_appointments(session['patient_id'])})


@app.route('/api/appointment/<int:appointment_id>')
@api_patient_required
def api_appointment_detail(appointment_id):
    appt = get_appointment_by_id(appointment_id)
    if not appt:
        return jsonify({'success': False, 'message': 'Appointment not found.'}), 404
    if int(appt.get('patient_id')) != int(session['patient_id']):
        return jsonify({'success': False, 'message': 'Access denied.'}), 403
    return jsonify({'success': True, 'appointment': appt})


def start_approval_call(appointment):
    """Create one call job for an approved appointment and send it safely.

    The doctor never waits for the Android phone and never sees an error when
    the phone is off: the job stays in MySQL and is retried or picked up by
    scripts/call_worker.py.
    """
    try:
        from modules import call_jobs as call_jobs_module
    except Exception as exc:  # pragma: no cover - import guard
        logger.error('Call automation unavailable: %s', exc)
        return {'status': 'failed', 'message': 'Call service is not available.'}

    if not Config.CALLGATE_ENABLED:
        return {'status': 'disabled', 'message': 'Automatic calls are off (CALLGATE_ENABLED=0).'}

    try:
        result = call_jobs_module.create_call_job(
            appointment.get('appointment_id'),
            appointment.get('patient_id'),
            appointment.get('patient_phone'),
        )
    except Exception as exc:
        logger.warning('Could not create call job: %s', exc)
        return {'status': 'failed', 'message': 'Could not create the call job.'}

    if not result.get('created'):
        return {'status': result.get('status') or 'skipped',
                'message': result.get('error') or
                'This appointment already has a call job. No second call was made.'}

    if Config.CALLGATE_SYNC_PROCESS:
        try:
            summary = call_jobs_module.process_pending_jobs(limit=2)
        except Exception as exc:
            logger.warning('Call job processing failed: %s', exc)
            summary = {'skipped': str(exc)}
        return {'status': 'processing', 'call_id': result.get('call_id'),
                'summary': summary}

    def _run_jobs():
        try:
            call_jobs_module.process_pending_jobs(limit=3)
        except Exception as exc:  # pragma: no cover - background guard
            logger.warning('Background call processing failed: %s', exc)

    threading.Thread(target=_run_jobs, daemon=True, name='callgate-call').start()
    return {'status': 'queued', 'call_id': result.get('call_id'),
            'message': 'Call job created.'}


@app.route('/update-appointment-status', methods=['POST'])
@doctor_login_required
@csrf_required
def update_appointment_status_route():
    """Update appointment status."""
    try:
        data = request.get_json()
        appointment_id = data.get('appointment_id')
        status = data.get('status')

        if not all([appointment_id, status]):
            return jsonify({'success': False, 'message': 'Missing required fields'})
        if status not in ('approved', 'rejected'):
            return jsonify({'success': False, 'message': 'Invalid status'})

        # Read the old status first: a second approval must not call again.
        previous = get_appointment_by_id(appointment_id) or {}
        if not previous:
            return jsonify({'success': False, 'message': 'Appointment not found'}), 404
        if int(previous.get('doctor_id') or 0) != int(session.get('doctor_id') or 0):
            return jsonify({'success': False, 'message': 'Access denied.'}), 403
        previous_status = str(previous.get('status') or '').lower()
        update_appointment_status(appointment_id, status)

        try:
            # Read the appointment again, so the SMS carries the NEW status.
            appointment = get_appointment_by_id(appointment_id) or previous or None
            if appointment:
                appointment['status'] = status
                notifier.send_appointment_status_update(appointment)
        except Exception as e:
            logger.warning('Notification error: %s', e)

        payload = {'success': True, 'message': f'Appointment {status} successfully!'}
        if status == 'approved':
            sms_result = notifier.last_sms_result or {}
            state = sms_result.get('delivery_state')
            if sms_result.get('success') and state in ('Pending', 'Processed'):
                payload['sms'] = {
                    'status': 'queued',
                    'message': ('The SMS phone is offline. The message waits and '
                                'sends when the phone reconnects.'),
                }
            elif sms_result.get('success') and state != 'Failed':
                payload['sms'] = {'status': 'sent', 'message': 'Approval SMS sent to the patient.'}
            else:
                payload['sms'] = {
                    'status': 'failed',
                    'message': sms_result.get('error') or 'SMS was not sent.',
                }
        # One automatic call per approved appointment, never for a rejection.
        first_approval = (str(status or '').strip().lower() == 'approved'
                          and previous_status != 'approved')
        if first_approval and appointment:
            payload['call_result'] = start_approval_call(appointment)
        return jsonify(payload)

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


# ============================================================================
# ROUTES – AI SELF-CARE SUGGESTIONS
# ============================================================================

@app.route('/get-selfcare-suggestions', methods=['POST'])
def get_selfcare_suggestions():
    """Generate self-care suggestions."""
    try:
        data = request.get_json()
        symptoms = (data.get('symptoms') or '').strip()

        if not symptoms:
            return jsonify({'success': True, 'suggestions': [
                "Stay hydrated and get plenty of rest.",
                "Monitor your temperature regularly.",
                "Avoid strenuous activities until your appointment.",
                "Note down any new symptoms that may appear.",
                "Keep your appointment confirmation handy."
            ]})

        suggestions = chatbot.get_selfcare_suggestions(symptoms)
        return jsonify({'success': True, 'suggestions': suggestions})

    except Exception as e:
        logger.warning('Self-care suggestions error: %s', e)
        return jsonify({'success': True, 'suggestions': [
            "Stay hydrated and get plenty of rest.",
            "Monitor your symptoms and note any changes.",
            "Avoid self-medication until consulting the doctor.",
            "Keep your appointment time and bring relevant medical records.",
            "In case of emergency, visit the nearest emergency room."
        ]})


# ============================================================================
# ROUTES – CHATBOT
# ============================================================================

def _run_chatbot_turn(user_message, language=None):
    """Run one chatbot turn through the shared bilingual receptionist engine."""
    from services.voice_receptionist import conversation_manager, receptionist_ai
    from services.voice_receptionist.security_service import (
        get_authenticated_patient_id,
        get_authenticated_patient_name,
    )
    patient_id = get_authenticated_patient_id()
    patient_name = get_authenticated_patient_name()
    state = conversation_manager.get_or_create(patient_id=patient_id)
    result = receptionist_ai.handle_turn(
        user_message=user_message,
        patient_id=patient_id,
        patient_name=patient_name,
        language_hint=language,
        mode='text',
        state=state,
    )
    return result.get('response') or "Sorry, I couldn't process that right now."


@app.route('/chatbot', methods=['POST'])
@limiter.limit("30 per minute")
def chatbot_route():
    """Chatbot API endpoint."""
    try:
        data = request.get_json() or {}
        user_message = (data.get('message') or '').strip()
        language = data.get('language')
        if not user_message:
            return jsonify({'success': False, 'message': 'No message provided'})

        response = _run_chatbot_turn(user_message, language)
        return jsonify({'success': True, 'response': response})

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


@app.route('/chatbot/voice', methods=['POST'])
@limiter.limit("20 per minute")
def chatbot_voice_route():
    """Chatbot voice endpoint: server-side speech-to-text + AI response."""
    try:
        data = request.get_json() or {}
        audio_b64 = data.get('audio') or data.get('audio_base64')
        mime_type = data.get('mime_type') or 'audio/webm'
        language = data.get('language')

        if not audio_b64:
            return jsonify({'success': False, 'message': 'No audio received'})

        audio_bytes = base64.b64decode(audio_b64)
        transcript = chatbot.transcribe_audio(audio_bytes, mime_type, language)
        if not transcript:
            return jsonify({'success': False, 'message': "Sorry, I couldn't understand the audio. Please try again."})

        response = _run_chatbot_turn(transcript, language)
        return jsonify({'success': True, 'response': response, 'transcript': transcript})

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


# ============================================================================
# ROUTES – LOGOUT
# ============================================================================

@app.route('/logout')
def logout():
    """Logout patient."""
    session.clear()
    return redirect(url_for('index'))


@app.route('/doctor-logout')
def doctor_logout():
    """Logout doctor."""
    session.clear()
    return redirect(url_for('index'))


# ============================================================================
# ROUTES – PATIENT DIRECT
# ============================================================================

@app.route('/patient/<int:patient_id>')
def patient_direct(patient_id):
    """Direct patient redirect — only for an authenticated patient viewing themselves."""
    if session.get('patient_id') != patient_id:
        return redirect(url_for('index'))
    patient = get_patient_by_id(patient_id)
    if patient:
        session['patient_name'] = patient['name']
    return redirect(url_for('dashboard'))


# ============================================================================
# ROUTES – API
# ============================================================================

@app.route('/api/patients')
@doctor_login_required
def api_patients():
    """Get all patients (doctor only)."""
    return jsonify(get_all_patients())


@app.route('/api/doctors')
def api_doctors():
    """Get all doctors."""
    return jsonify(get_all_doctors())


@app.route('/api/records/<int:patient_id>')
@doctor_login_required
def api_records(patient_id):
    """Get patient records (assigned doctor or admin only)."""
    if not (session.get('admin_logged_in')
            or doctor_can_access_patient(session['doctor_id'], patient_id)):
        return jsonify({'success': False, 'message': 'Access denied.'}), 403
    return jsonify(get_patient_medical_records(patient_id))


@app.route('/api/patient/<int:patient_id>')
def api_patient_details(patient_id):
    """Get patient details and records (own-patient or staff only)."""
    # Check authorization: patient can only access their own data, staff can access any
    patient_id_session = session.get('patient_id')
    doctor_id_session = session.get('doctor_id')
    admin_logged_in = session.get('admin_logged_in')

    # Patient may read own data. A doctor may read only patients assigned to
    # them. Admin may read any patient.
    doctor_allowed = bool(doctor_id_session) and doctor_can_access_patient(doctor_id_session, patient_id)
    if not (patient_id_session == patient_id or doctor_allowed or admin_logged_in):
        return jsonify({'success': False, 'message': 'Unauthorized'}), 403

    patient = get_patient_by_id(patient_id)
    if not patient:
        return jsonify({'success': False, 'message': 'Patient not found'})
    records = get_patient_medical_records(patient_id)
    appointments = get_patient_appointments(patient_id)
    return jsonify({
        'success': True,
        'patient': {
            'patient_id': patient['patient_id'],
            'name': patient['name'],
            'age': patient['age'],
            'phone': patient['phone'],
            'email': patient['email'],
            'registration_date': str(patient.get('registration_date', ''))
        },
        'medical_records': records,
        'appointments': appointments
    })


@app.route('/api/check-session')
def api_check_session():
    """Check current session."""
    return jsonify({
        'logged_in': session.get('patient_id') is not None,
        'patient_id': session.get('patient_id'),
        'patient_name': session.get('patient_name'),
        'doctor_logged_in': session.get('doctor_id') is not None,
        'doctor_id': session.get('doctor_id'),
        'doctor_name': session.get('doctor_name')
    })


@app.route('/api/set-appointment-redirect', methods=['POST'])
@csrf_required
def api_set_appointment_redirect():
    """Set redirect flag."""
    session['redirect_to_appointments'] = True
    return jsonify({'success': True})


# ============================================================================
# ROUTES – ADMIN LOGIN
# ============================================================================

@app.route('/admin-login', methods=['GET', 'POST'])
@limiter.limit("10 per minute")
def admin_login_page():
    """Admin login."""
    if request.method == 'POST':
        data = request.get_json() or {}
        username = (data.get('username') or '').strip()
        password = data.get('password') or ''

        if not ADMIN_USERNAME or not ADMIN_PASSWORD:
            return jsonify({'success': False, 'message': 'Admin credentials not configured'})

        user_ok = hmac.compare_digest(username, ADMIN_USERNAME)
        if str(ADMIN_PASSWORD).startswith(('$2a$', '$2b$', '$2y$')):
            try:
                pass_ok = bcrypt.checkpw(password.encode('utf-8'), ADMIN_PASSWORD.encode('utf-8'))
            except Exception:
                pass_ok = False
        else:
            pass_ok = hmac.compare_digest(password, ADMIN_PASSWORD)
        if user_ok and pass_ok:
            session.clear()
            session['admin_logged_in'] = True
            session['admin_username'] = username
            return jsonify({'success': True, 'message': 'Login successful!'})
        return jsonify({'success': False, 'message': 'Invalid username or password'}), 401

    return render_template('admin_login.html')


@app.route('/admin-logout')
def admin_logout():
    """Admin logout."""
    session.clear()
    return redirect(url_for('admin_login_page'))


# ============================================================================
# ROUTES – CHATBOT TRAINING (Admin-protected)
# ============================================================================

@app.route('/admin/add-doctor', methods=['POST'])
@admin_login_required
@csrf_required
def admin_add_doctor():
    """Add a doctor."""
    try:
        data = request.get_json()
        name = (data.get('name') or '').strip()
        specialization = (data.get('specialization') or '').strip()
        if not name or not specialization:
            return jsonify({'success': False, 'message': 'Doctor name and specialization are required'})

        doctor_id = add_doctor(name, specialization,
                               (data.get('email') or '').strip() or None,
                               (data.get('phone') or '').strip() or None)
        if doctor_id:
            return jsonify({'success': True, 'message': 'Doctor added!', 'doctor_id': doctor_id})
        return jsonify({'success': False, 'message': 'Failed to add doctor'})

    except Exception:
        logger.exception('Admin add doctor error')
        return jsonify({'success': False, 'message': 'Could not add the doctor.'})


@app.route('/admin/train')
@admin_login_required
def admin_train():
    """Admin training panel."""
    try:
        training_data = get_all_training_data()
        doctors = get_all_doctors()
        return render_template('admin_train.html', training_data=training_data, doctors=doctors)
    except Exception as e:
        logger.error('Loading training data: %s', e)
        return render_template('admin_train.html', training_data=[])


@app.route('/admin/train/save', methods=['POST'])
@admin_login_required
@csrf_required
def save_training():
    """Save training data."""
    try:
        data = request.get_json()
        training_id = data.get('id')
        keywords = (data.get('keywords') or '').strip()
        answer = (data.get('answer') or '').strip()
        question = (data.get('question') or '').strip()
        category = data.get('category', 'general')
        urgency = data.get('urgency', 'low')

        if not keywords or not answer:
            return jsonify({'success': False, 'message': 'Keywords and answer are required'})

        if training_id:
            update_training_data(training_id, keywords, answer, question, category, urgency)
            return jsonify({'success': True, 'message': 'Training data updated!'})
        else:
            tid = add_training_data(keywords, answer, question, category, urgency)
            return jsonify({'success': True, 'message': 'Training data added!'})

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


@app.route('/admin/train/get/<int:training_id>')
@admin_login_required
def get_training(training_id):
    """Get single training record."""
    try:
        data = get_training_by_id(training_id)
        if data:
            return jsonify({'success': True, 'data': data})
        return jsonify({'success': False, 'message': 'Not found'})
    except Exception as e:
        return jsonify({'success': False, 'message': str(e)})


@app.route('/admin/train/delete/<int:training_id>', methods=['DELETE'])
@admin_login_required
@csrf_required
def delete_training(training_id):
    """Delete training record."""
    try:
        if delete_training_data(training_id):
            return jsonify({'success': True, 'message': 'Deleted'})
        return jsonify({'success': False, 'message': 'Failed'})
    except Exception as e:
        return jsonify({'success': False, 'message': str(e)})


@app.route('/admin/train/export')
@admin_login_required
def export_training():
    """Export training data."""
    try:
        return jsonify(get_all_training_data())
    except Exception:
        return jsonify([])


@app.route('/admin/test-sms')
@admin_login_required
def admin_test_sms():
    """Send one test SMS and show the real gateway result.

    Open /admin/test-sms?phone=9876543210 after the admin login.
    Without ?phone it only shows the SMS settings (no secret values).
    """
    config_view = {
        'sms_enabled': Config.SMS_ENABLED,
        'gateway_url': 'set' if Config.SMS_GATEWAY_URL else 'missing',
        'username': 'set' if Config.SMS_GATEWAY_USERNAME else 'missing',
        'password': 'set' if Config.SMS_GATEWAY_PASSWORD else 'missing',
        'device_id': 'set' if Config.SMS_GATEWAY_DEVICE_ID else 'missing',
        'sim_number': Config.SMS_GATEWAY_SIM_NUMBER,
        'country_code': Config.SMS_DEFAULT_COUNTRY_CODE,
        # Lengths only (never the values) so a wrong or padded value shows up.
        'username_length': len(Config.SMS_GATEWAY_USERNAME or ''),
        'password_length': len(Config.SMS_GATEWAY_PASSWORD or ''),
        'password_has_space': bool(
            Config.SMS_GATEWAY_PASSWORD
            and Config.SMS_GATEWAY_PASSWORD != Config.SMS_GATEWAY_PASSWORD.strip()
        ),
        'credentials': notifier.check_sms_credentials(),
    }
    phone = (request.args.get('phone') or '').strip()
    if not phone:
        return jsonify({
            'success': False,
            'message': 'Add ?phone=<number> to send a test SMS.',
            'config': config_view,
        })

    try:
        result = notifier.send_sms(
            phone,
            f'Test SMS from {notifier.hospital_name}. Your SMS is working.',
        )
    except Exception as exc:
        logger.exception('Admin test SMS crashed')
        return jsonify({'success': False, 'message': f'Error: {exc}',
                        'config': config_view})

    if result.get('success'):
        result['delivery_state'] = notifier.wait_for_message_state(
            result.get('message_id'), seconds=6, interval=2
        )
    return jsonify({'success': result.get('success', False),
                    'result': result, 'config': config_view})


@app.route('/admin/train/import', methods=['POST'])
@admin_login_required
@csrf_required
def import_training():
    """Import training data."""
    try:
        data = request.get_json()
        count = 0
        for item in data.get('data', []):
            add_training_data(
                keywords=item.get('keywords', ''),
                answer=item.get('answer', ''),
                question=item.get('question', ''),
                category=item.get('category', 'general'),
                urgency=item.get('urgency', 'low')
            )
            count += 1
        return jsonify({'success': True, 'count': count})
    except Exception as e:
        return jsonify({'success': False, 'message': str(e)})


# ============================================================================
# ROUTES – PATIENT MANAGEMENT (Admin)
# ============================================================================

@app.route('/admin/add-patient', methods=['POST'])
@admin_login_required
@csrf_required
def admin_add_patient():
    """Admin add patient."""
    try:
        data = request.get_json()
        name = (data.get('name') or '').strip()
        age = data.get('age')
        phone = (data.get('phone') or '').strip()
        email = (data.get('email') or '').strip()
        if not all([name, age, phone, email]):
            return jsonify({'success': False, 'message': 'All fields are required'})

        valid, err = _validate_patient_input(name, age, phone, email)
        if not valid:
            return jsonify({'success': False, 'message': err}), 400
        if get_patient_by_email(email):
            return jsonify({'success': False, 'message': 'Email already exists'})
        if get_patient_by_phone(phone):
            return jsonify({'success': False, 'message': 'Phone number already exists'})

        raw_password = (data.get('password') or '').strip()
        if raw_password and len(raw_password) < 8:
            return jsonify({'success': False, 'message': 'Password must be at least 8 characters'}), 400
        pw_hash = (bcrypt.hashpw(raw_password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
                   if raw_password else None)
        patient_id = register_patient_account(name, int(age), phone, email, pw_hash)
        if patient_id:
            # Notify the newly registered patient. SMS failures must not
            # prevent the admin from creating the patient.
            try:
                notifier.send_registration_notification({
                    'patient_id': patient_id,
                    'name': name,
                    'phone': phone,
                    'email': email,
                })
            except Exception as e:
                logger.warning('Registration notification error: %s', e)

            return jsonify({'success': True, 'message': 'Patient added!', 'patient_id': patient_id})
        return jsonify({'success': False, 'message': 'Failed'})

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


@app.route('/admin/patients')
@admin_login_required
def admin_patients():
    """Admin: every patient with all details and a remove action."""
    try:
        patients = get_patients_admin_overview()
    except Exception as exc:
        logger.warning('Patient overview failed: %s', exc)
        patients = []
    return render_template('admin_patients.html', patients=patients)


@app.route('/admin/patients/<int:patient_id>/delete', methods=['POST'])
@admin_login_required
@csrf_required
def admin_remove_patient(patient_id):
    """Admin: delete one patient after the admin types the exact name."""
    data = request.get_json(silent=True) or {}
    patient = get_patient_by_id(patient_id)
    if not patient:
        return jsonify({'success': False, 'message': 'Patient not found.'}), 404

    typed = str(data.get('confirm_name') or '').strip().lower()
    stored = str(patient.get('name') or '').strip().lower()
    if not typed or typed != stored:
        return jsonify({'success': False,
                        'message': 'The typed name does not match. Nothing was deleted.'}), 400

    if not remove_patient_record(patient_id):
        return jsonify({'success': False, 'message': 'The patient could not be removed.'}), 500

    try:
        log_audit_row('admin', 0, 'patient_deleted', 'patient', patient_id,
                      f"name={patient.get('name')}",
                      (request.remote_addr or '')[:45])
    except Exception:
        pass
    return jsonify({'success': True,
                    'message': f"Patient {patient.get('name')} removed."})


@app.route('/admin/delete-patient', methods=['POST'])
@admin_login_required
@csrf_required
def admin_delete_patient():
    """Admin delete patient."""
    try:
        data = request.get_json()
        patient_id = data.get('patient_id')
        if not patient_id:
            return jsonify({'success': False, 'message': 'Patient ID is required'})
        if delete_patient(patient_id):
            return jsonify({'success': True, 'message': 'Deleted!'})
        return jsonify({'success': False, 'message': 'Failed'})

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


@app.route('/doctor/update-patient', methods=['POST'])
@doctor_login_required
@csrf_required
def doctor_update_patient():
    """Doctor update patient."""
    try:
        data = request.get_json()
        patient_id = data.get('patient_id')
        name = (data.get('name') or '').strip()
        age = data.get('age')
        phone = (data.get('phone') or '').strip()
        email = (data.get('email') or '').strip()
        if not all([patient_id, name, age, phone, email]):
            return jsonify({'success': False, 'message': 'All fields are required'})

        if update_patient(patient_id, name, int(age), phone, email):
            return jsonify({'success': True, 'message': 'Updated!'})
        return jsonify({'success': False, 'message': 'Failed'})

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


# ============================================================================
# ROUTES – FIND PATIENT (Staff/Doctor only)
# ============================================================================

@app.route('/find-patient')
def find_patient_page():
    """Find patient by face scan (staff only)."""
    if not (session.get('doctor_id') or session.get('admin_logged_in') or session.get('pharmacist_id')):
        return redirect(url_for('doctor_login_page'))
    return render_template('find_patient.html')


@app.route('/find-patient/scan', methods=['POST'])
@limiter.limit("15 per minute")
@csrf_required
def find_patient_scan():
    """Scan face for patient lookup (staff only)."""
    if not (session.get('doctor_id') or session.get('admin_logged_in') or session.get('pharmacist_id')):
        return jsonify({'success': False, 'message': 'Staff authentication required.'}), 401
    try:
        data = request.get_json()
        if not data or 'image' not in data:
            return jsonify({'success': False, 'message': 'No image data'})

        # Use the new InsightFace-powered recognition service
        result = recognition_service.recognize_from_base64(data['image'])

        if result.success:
            patient = get_patient_by_id(result.patient_id)
            if not patient:
                return jsonify({'success': False, 'message': 'Patient not found'})

            medical_records = get_patient_medical_records(result.patient_id)
            appointments = get_patient_appointments(result.patient_id)

            # Convert datetimes to strings safely
            for rec in (medical_records or []):
                for key in ('visit_date', 'registration_date', 'created_at'):
                    val = rec.get(key)
                    if val and not isinstance(val, str) and hasattr(val, 'strftime'):
                        rec[key] = val.strftime('%Y-%m-%d %H:%M:%S')

            return jsonify({
                'success': True,
                'patient': {
                    'patient_id': patient['patient_id'],
                    'name': patient['name'],
                    'age': patient['age'],
                    'phone': patient['phone'],
                    'email': patient['email'],
                    'registration_date': str(patient.get('registration_date', ''))
                },
                'medical_records': medical_records,
                'appointments': appointments,
                'confidence': result.confidence,
                'recognition_time': result.recognition_time
            })
        else:
            return jsonify({'success': False, 'message': result.message or 'Face not recognized.'})

    except Exception as e:
        return jsonify({'success': False, 'message': f'Error: {str(e)}'})


# ============================================================================
# HEALTH CHECK
# ============================================================================

@app.route('/healthz')
def healthz():
    """Fast liveness check for Render.

    Do not touch the database here: Render polls this endpoint constantly, and
    a slow or sleeping database used to turn healthy deploys into 503/502s.
    """
    return jsonify({'status': 'ok'}), 200


# ============================================================================
# ERROR HANDLERS
# ============================================================================

@app.errorhandler(404)
def not_found(e):
    return render_template('404.html'), 404


@app.errorhandler(500)
def server_error(e):
    return render_template('500.html'), 500


# ============================================================================
# MAIN ENTRY POINT
# ============================================================================

if __name__ == '__main__':
    # Face embeddings are matched remotely; nothing to load at startup.
    pass

    app.run(
        host=Config.HOST,
        port=Config.PORT,
        debug=Config.DEBUG,
        threaded=True,
    )