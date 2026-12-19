# ============================================
# DATABASE LAYER
# MySQL with connection pooling & parameterized queries
# Production-ready
# ============================================

import logging
import os
import re
import threading
import time

import mysql.connector
from mysql.connector import pooling, Error
from config import Config

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Connection pool (singleton)
# ---------------------------------------------------------------------------
_pool = None
_pool_lock = threading.Lock()
_pool_generation = 0

# TiDB Serverless closes idle connections. Keep the handshake short so a stuck
# connect fails fast instead of hanging the worker until Render returns a 502.
DB_CONNECT_TIMEOUT = int(os.environ.get('DB_CONNECT_TIMEOUT', '10') or 10)
DB_CHECKOUT_ATTEMPTS = int(os.environ.get('DB_CHECKOUT_ATTEMPTS', '3') or 3)

# Schema is created/checked once per process (not on every Database() call).
_schema_checked = False

# Newer columns are checked once per process, not on every query.
_runtime_columns_checked = False

# (table, column) -> bool, from information_schema.
_columns_cache = {}


def _ensure_runtime_columns(cursor):
    """Add columns introduced by migrations 004/005 when they are missing."""
    global _runtime_columns_checked
    if _runtime_columns_checked:
        return
    _runtime_columns_checked = True
    for statement in (
        'ALTER TABLE departments ADD COLUMN doctor_id INT NULL',  # one doctor per department
        'ALTER TABLE doctors ADD COLUMN image VARCHAR(255) NULL',  # profile photo
        # Migration 003 columns. MySQL/TiDB reject ADD COLUMN IF NOT EXISTS,
        # so they were skipped on the live database and the doctor console lost
        # its patient and record lists.
        'ALTER TABLE medical_records ADD COLUMN doctor_id INT NULL',
        'ALTER TABLE patient_followups ADD COLUMN doctor_id INT NULL',
        # Appointment lifecycle statuses (migration 002).
        "ALTER TABLE appointments MODIFY COLUMN status ENUM('pending','approved',"
        "'rejected','completed','cancelled','rescheduled') NOT NULL DEFAULT 'pending'",
    ):
        try:
            cursor.execute(statement)
        except Error:
            pass  # column already exists


def _new_pool():
    """Build a new pool (name must be unique per pool object)."""
    global _pool_generation
    _pool_generation += 1
    return mysql.connector.pooling.MySQLConnectionPool(
        pool_name=f'hospital_pool_{_pool_generation}',
        pool_size=max(1, Config.DB_POOL_SIZE),
        pool_reset_session=True,
        consume_results=True,
        connect_timeout=DB_CONNECT_TIMEOUT,
        host=Config.DB_HOST,
        port=Config.DB_PORT,
        user=Config.DB_USER,
        password=Config.DB_PASSWORD,
        database=Config.DB_NAME
    )


def _create_database_if_missing():
    """Connect without a database and create it (first run on a new server)."""
    conn = mysql.connector.connect(
        host=Config.DB_HOST,
        port=Config.DB_PORT,
        user=Config.DB_USER,
        password=Config.DB_PASSWORD,
        connect_timeout=DB_CONNECT_TIMEOUT
    )
    try:
        cursor = conn.cursor()
        cursor.execute(f"CREATE DATABASE IF NOT EXISTS {Config.DB_NAME}")
        cursor.execute(f"USE {Config.DB_NAME}")
        conn.commit()
        cursor.close()
    finally:
        conn.close()


def _get_pool():
    global _pool
    if _pool is not None:
        return _pool
    with _pool_lock:
        if _pool is not None:
            return _pool
        try:
            _pool = _new_pool()
            logger.info('Database pool created (size=%d)', Config.DB_POOL_SIZE)
        except Error:
            # Database may not exist yet – connect without it, create DB
            try:
                _create_database_if_missing()
                _pool = _new_pool()
                logger.info('Database created and pool initialized')
            except Error as e:
                _pool = None
                logger.error('Database initialization failed: %s', e)
                raise
    return _pool


def _reset_pool(reason=''):
    """Throw the pool away so the next checkout builds fresh connections."""
    global _pool
    with _pool_lock:
        old_pool = _pool
        _pool = None
    if old_pool is not None:
        logger.warning('MySQL pool discarded (%s)', reason or 'stale connections')


def _get_live_connection():
    """Check out a pooled connection that still answers a ping.

    TiDB Serverless drops idle connections. Without the ping a dead pooled
    connection reaches the query and raises "MySQL server has gone away" in the
    middle of a request, which shows up as a 500 or a 502 on Render.
    """
    last_error = None
    for attempt in range(1, DB_CHECKOUT_ATTEMPTS + 1):
        pool = _get_pool()
        conn = None
        try:
            conn = pool.get_connection()
            conn.ping(reconnect=True, attempts=2, delay=1)
            return conn
        except Error as exc:
            last_error = exc
            logger.warning(
                'MySQL checkout failed (attempt %d/%d): %s',
                attempt, DB_CHECKOUT_ATTEMPTS, exc
            )
            if conn is not None:
                # Dead connection was handed out; drop the whole pool so the
                # reconnect starts from a clean set.
                try:
                    conn.close()
                except Exception:
                    pass
                _reset_pool(str(exc))
            elif 'exhausted' not in str(exc):
                _reset_pool(str(exc))
            # 'pool exhausted' means other threads hold the connections: wait
            # for one to come back instead of rebuilding the pool.
            if attempt < DB_CHECKOUT_ATTEMPTS:
                time.sleep(attempt)
    raise Error(f'No live database connection available: {last_error}')


class Database:
    """Lightweight database wrapper using connection pool."""

    def __init__(self):
        self.connection = None
        self._ensure_schema()

    def _get_connection(self):
        """Always return a connection that was pinged just before use."""
        self.connection = _get_live_connection()
        return self.connection

    def _ensure_schema(self):
        """Create tables on first use if they don't exist (once per process)."""
        global _schema_checked
        if _schema_checked:
            return
        try:
            conn = self._get_connection()
            cursor = conn.cursor(buffered=True)
            self._create_tables(cursor)
            _ensure_runtime_columns(cursor)
            conn.commit()
            _schema_checked = True
            cursor.close()
        except Error as e:
            logger.error('Schema creation: %s', e)
        finally:
            if self.connection:
                self.connection.close()

    @staticmethod
    def _get_connection_from_cursor(cursor):
        """Get connection from cursor (compatible with mysql-connector-python 8.x and 9.x)."""
        if hasattr(cursor, '_connection'):
            return cursor._connection
        return cursor.connection

    @staticmethod
    def _create_tables(cursor):
        """Create all required tables if they don't exist."""
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS patients (
                patient_id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                age INT NOT NULL,
                phone VARCHAR(15) NOT NULL UNIQUE,
                email VARCHAR(100) NOT NULL UNIQUE,
                password VARCHAR(255) DEFAULT NULL,
                face_encoding LONGTEXT DEFAULT NULL,
                face_image VARCHAR(255) DEFAULT NULL,
                registration_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS doctors (
                doctor_id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                specialization VARCHAR(100) NOT NULL,
                email VARCHAR(100) DEFAULT NULL,
                phone VARCHAR(15) DEFAULT NULL,
                available_days VARCHAR(255) DEFAULT 'Monday,Tuesday,Wednesday,Thursday,Friday',
                available_time VARCHAR(50) DEFAULT '09:00-17:00'
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS medical_records (
                record_id INT AUTO_INCREMENT PRIMARY KEY,
                patient_id INT NOT NULL,
                symptoms TEXT DEFAULT NULL,
                diagnosis TEXT DEFAULT NULL,
                prescription TEXT DEFAULT NULL,
                doctor_name VARCHAR(100) NOT NULL,
                doctor_notes TEXT DEFAULT NULL,
                visit_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(patient_id) ON DELETE CASCADE
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS appointments (
                appointment_id INT AUTO_INCREMENT PRIMARY KEY,
                patient_id INT NOT NULL,
                doctor_id INT NOT NULL,
                appointment_date DATE NOT NULL,
                appointment_time TIME NOT NULL,
                symptoms TEXT DEFAULT NULL,
                status ENUM('pending','approved','rejected','completed') DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(patient_id) ON DELETE CASCADE,
                FOREIGN KEY (doctor_id) REFERENCES doctors(doctor_id) ON DELETE CASCADE
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS chatbot_training (
                id INT AUTO_INCREMENT PRIMARY KEY,
                keywords TEXT NOT NULL,
                question TEXT DEFAULT NULL,
                answer TEXT NOT NULL,
                category VARCHAR(50) DEFAULT 'general',
                urgency VARCHAR(20) DEFAULT 'low',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS notifications (
                notification_id INT AUTO_INCREMENT PRIMARY KEY,
                patient_id INT NOT NULL,
                type VARCHAR(50) NOT NULL,
                message TEXT NOT NULL,
                sent_via VARCHAR(20) DEFAULT 'email',
                sent_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(patient_id) ON DELETE CASCADE
            )
        """)
        # Patient photo bytes (base64). Kept out of `patients` so the usual
        # SELECT * lookups do not load the image. Render's disk is temporary,
        # so this table is what keeps the photo after a sleep or redeploy.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS patient_photos (
                patient_id INT PRIMARY KEY,
                photo_data LONGTEXT NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (patient_id) REFERENCES patients(patient_id) ON DELETE CASCADE
            )
        """)

        # Staff bookings made through the voice assistant. One row per
        # confirmation attempt; the primary key is the idempotency key, so a
        # retry after a timeout returns the same appointment instead of
        # creating a second one. It also records which patient booked (actor_type/actor_id).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS voice_booking_requests (
                request_id VARCHAR(64) PRIMARY KEY,
                appointment_id INT NULL,
                actor_type VARCHAR(20) NULL,
                actor_id VARCHAR(64) NULL,
                status VARCHAR(20) NOT NULL DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_vbr_appointment (appointment_id)
            )
        """)

        # Doctor leave / unavailable dates (used by appointment validation).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS doctor_leaves (
                leave_id INT AUTO_INCREMENT PRIMARY KEY,
                doctor_id INT NOT NULL,
                leave_date DATE NOT NULL,
                reason VARCHAR(255) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_doctor_leave (doctor_id, leave_date),
                FOREIGN KEY (doctor_id) REFERENCES doctors(doctor_id) ON DELETE CASCADE
            )
        """)

        # Seed doctors if table empty
        cursor.execute("SELECT COUNT(*) FROM doctors")
        _count_row = cursor.fetchone()
        try:
            cursor.fetchall()
        except Exception:
            pass
        if _count_row and _count_row[0] == 0:
            sample_doctors = [
                ('Dr. Rajesh Sharma', 'Cardiologist', 'rajesh.sharma@hospital.com', '9876543210'),
                ('Dr. Priya Patel', 'Neurologist', 'priya.patel@hospital.com', '9876543211'),
                ('Dr. Amit Verma', 'Orthopedic Surgeon', 'amit.verma@hospital.com', '9876543212'),
                ('Dr. Sunita Reddy', 'Pediatrician', 'sunita.reddy@hospital.com', '9876543213'),
                ('Dr. Vikram Singh', 'General Physician', 'vikram.singh@hospital.com', '9876543214'),
                ('Dr. Ananya Gupta', 'Dermatologist', 'ananya.gupta@hospital.com', '9876543215'),
            ]
            cursor.executemany(
                "INSERT INTO doctors (name, specialization, email, phone) VALUES (%s, %s, %s, %s)",
                sample_doctors
            )
            logger.info('Seed doctors inserted')
        conn = Database._get_connection_from_cursor(cursor)
        conn.commit()

    def execute_query(self, query, params=None):
        """Execute INSERT/UPDATE/DELETE, return lastrowid or None."""
        conn = None
        cursor = None
        try:
            conn = self._get_connection()
            cursor = conn.cursor(buffered=True)
            cursor.execute(query, params or ())
            conn.commit()
            # Consume any result set the statement may have produced (for example
            # SELECT 1 used by health checks) so the pooled connection is clean.
            if getattr(cursor, 'description', None) is not None:
                try:
                    cursor.fetchall()
                except Exception:
                    pass
            # INSERTs return the new id. UPDATEs/DELETEs return 0, so fall back
            # to the affected row count. Callers use the truthy result to detect
            # that the write succeeded.
            return cursor.lastrowid or cursor.rowcount
        except Error as e:
            logger.error('Query error: %s', e)
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
            return None
        finally:
            if cursor is not None:
                try:
                    cursor.close()
                except Exception:
                    pass
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass

    def fetch_one(self, query, params=None):
        """Fetch single row as dict."""
        conn = None
        cursor = None
        try:
            conn = self._get_connection()
            cursor = conn.cursor(dictionary=True, buffered=True)
            cursor.execute(query, params or ())
            row = cursor.fetchone()
            # Consume any remaining rows so the connection is not returned to
            # the pool with an unread result set.
            if getattr(cursor, 'description', None) is not None:
                try:
                    cursor.fetchall()
                except Exception:
                    pass
            return row
        except Error as e:
            logger.error('Fetch error: %s', e)
            return None
        finally:
            if cursor is not None:
                try:
                    cursor.close()
                except Exception:
                    pass
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass

    def fetch_all(self, query, params=None):
        """Fetch all rows as list of dicts."""
        conn = None
        cursor = None
        try:
            conn = self._get_connection()
            cursor = conn.cursor(dictionary=True, buffered=True)
            cursor.execute(query, params or ())
            rows = cursor.fetchall()
            return rows
        except Error as e:
            logger.error('Fetch error: %s', e)
            return []
        finally:
            if cursor is not None:
                try:
                    cursor.close()
                except Exception:
                    pass
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass

    def close(self):
        """No-op: connections are returned to pool automatically."""


# ============================================================================
# CRUD HELPERS
# ============================================================================

def register_patient(name, age, phone, email, face_encoding=None, face_image=None):
    db = Database()
    q = """INSERT INTO patients (name, age, phone, email, face_encoding, face_image)
           VALUES (%s, %s, %s, %s, %s, %s)"""
    return db.execute_query(q, (name, age, phone, email, face_encoding, face_image))


def register_patient_account(name, age, phone, email, password_hash,
                            face_encoding=None, face_image=None):
    """Create a patient row and its password hash in one INSERT."""
    db = Database()
    q = """INSERT INTO patients (name, age, phone, email, password,
                               face_encoding, face_image)
           VALUES (%s, %s, %s, %s, %s, %s, %s)"""
    return db.execute_query(
        q, (name, age, phone, email, password_hash, face_encoding, face_image)
    )


def update_patient_password(patient_id, hashed_password):
    """Set a new password hash (staff-assisted recovery)."""
    db = Database()
    return db.execute_query(
        "UPDATE patients SET password = %s WHERE patient_id = %s",
        (hashed_password, int(patient_id)),
    )


def get_patient_by_phone(phone):
    db = Database()
    digits = ''.join(ch for ch in str(phone or '') if ch.isdigit())[-10:]
    if not digits:
        return None
    rows = db.fetch_all(
        "SELECT * FROM patients WHERE phone = %s OR phone LIKE %s LIMIT 2",
        (digits, '%' + digits),
    ) or []
    if len(rows) != 1:
        return None
    stored = ''.join(ch for ch in str(rows[0].get('phone') or '') if ch.isdigit())
    return rows[0] if stored.endswith(digits) else None


def get_patient_by_id(patient_id):
    db = Database()
    return db.fetch_one("SELECT * FROM patients WHERE patient_id = %s", (patient_id,))


def get_patient_by_email(email):
    db = Database()
    return db.fetch_one("SELECT * FROM patients WHERE email = %s", (email,))


def get_all_patients():
    db = Database()
    return db.fetch_all(
        "SELECT patient_id, name, age, phone, email, registration_date FROM patients ORDER BY name"
    )


def get_patients_admin_overview():
    """Every patient with all profile details and their activity counts."""
    db = Database()
    rows = db.fetch_all("""
        SELECT p.patient_id, p.name, p.age, p.date_of_birth, p.gender, p.phone,
               p.email, p.address, p.blood_group, p.emergency_contact, p.allergies,
               p.registration_date, p.account_status, p.consent_status,
               (SELECT COUNT(*) FROM appointments a
                 WHERE a.patient_id = p.patient_id) AS appointment_count,
               (SELECT COUNT(*) FROM medical_records m
                 WHERE m.patient_id = p.patient_id) AS record_count,
               (SELECT COUNT(*) FROM prescriptions r
                 WHERE r.patient_id = p.patient_id) AS prescription_count
        FROM patients p
        ORDER BY p.name
    """)
    return _convert_timedelta(rows) or []


def remove_patient_record(patient_id):
    """Delete one patient row. Linked rows go with it (foreign keys cascade).

    Returns True only when a patient row was really deleted.
    """
    db = Database()
    conn = db._get_connection()
    cursor = conn.cursor(buffered=True)
    try:
        cursor.execute('DELETE FROM patients WHERE patient_id = %s', (patient_id,))
        conn.commit()
        return cursor.rowcount > 0
    except Error as e:
        logger.error('Patient delete failed: %s', e)
        try:
            conn.rollback()
        except Exception:
            pass
        return False
    finally:
        if cursor is not None:
            try:
                cursor.close()
            except Exception:
                pass
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def update_face_encoding(patient_id, face_encoding, face_image):
    db = Database()
    return db.execute_query(
        "UPDATE patients SET face_encoding = %s, face_image = %s WHERE patient_id = %s",
        (face_encoding, face_image, patient_id)
    )


def update_patient_face_image(patient_id, face_image):
    """Store the profile image filename without touching face_encoding."""
    db = Database()
    return db.execute_query(
        "UPDATE patients SET face_image = %s WHERE patient_id = %s",
        (face_image, patient_id)
    )


# The photo table is created again on first use, so a failed startup DDL does
# not silently stop every photo from being stored.
_photo_table_ready = False
_PHOTO_TABLE_DDL = ("""
    CREATE TABLE IF NOT EXISTS patient_photos (
        patient_id INT PRIMARY KEY,
        photo_data LONGTEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (patient_id) REFERENCES patients(patient_id) ON DELETE CASCADE
    )
""")


def _ensure_patient_photos_table():
    """Make sure patient_photos exists. Returns True on success."""
    global _photo_table_ready
    if _photo_table_ready:
        return True
    db = Database()
    if db.execute_query(_PHOTO_TABLE_DDL) is None:
        logger.error('Could not create the patient_photos table')
        return False
    _photo_table_ready = True
    return True


def save_patient_photo_data(patient_id, base64_data):
    """Keep the profile photo bytes in TiDB (image/jpeg or image/png, base64).

    Render wipes the disk when the free service sleeps or redeploys, so the
    file alone is not enough to keep the patient photo.
    """
    if not patient_id or not base64_data:
        return None
    if not _ensure_patient_photos_table():
        return None
    db = Database()
    return db.execute_query(
        "INSERT INTO patient_photos (patient_id, photo_data) VALUES (%s, %s) "
        "ON DUPLICATE KEY UPDATE photo_data = VALUES(photo_data)",
        (patient_id, base64_data)
    )


def get_patient_photo_data(patient_id):
    """Return the stored base64 photo for a patient, or None."""
    if not _ensure_patient_photos_table():
        return None
    db = Database()
    row = db.fetch_one(
        "SELECT photo_data FROM patient_photos WHERE patient_id = %s", (patient_id,)
    )
    return (row or {}).get('photo_data')


def has_patient_photo(patient_id):
    """True when a stored photo exists (no bytes are returned)."""
    if not _ensure_patient_photos_table():
        return False
    db = Database()
    row = db.fetch_one(
        "SELECT patient_id FROM patient_photos WHERE patient_id = %s", (patient_id,)
    )
    return bool(row)


def update_patient(patient_id, name, age, phone, email):
    db = Database()
    return db.execute_query(
        "UPDATE patients SET name = %s, age = %s, phone = %s, email = %s WHERE patient_id = %s",
        (name, age, phone, email, patient_id)
    )


def delete_patient(patient_id):
    db = Database()
    return db.execute_query("DELETE FROM patients WHERE patient_id = %s", (patient_id,))


def add_doctor(name, specialization, email=None, phone=None,
               available_days='Monday,Tuesday,Wednesday,Thursday,Friday',
               available_time='09:00-17:00'):
    db = Database()
    q = """INSERT INTO doctors (name, specialization, email, phone, available_days, available_time)
           VALUES (%s, %s, %s, %s, %s, %s)"""
    return db.execute_query(q, (name, specialization, email, phone, available_days, available_time))


def doctor_photo_path(doc):
    """Static-relative image path for a doctor card.

    Uploaded image paths win. If a doctor has no image row, the bundled photo
    static/img/doctors/doctor_<id>.webp is used when it exists.
    """
    if not isinstance(doc, dict):
        return None
    static_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static')
    image = str(doc.get('image') or '').strip().replace(chr(92), '/').lstrip('/')
    if image.startswith('static/'):
        image = image[len('static/'):]
    # Bundle transparent doctor cut-outs (no background) for the first 8 doctors
    # when no custom photo was uploaded for them.
    try:
        did = int(doc.get('doctor_id'))
    except (TypeError, ValueError):
        did = 0
    default_photo = bool(not image) or image.endswith('doctor_%d.jpg' % did) or image.endswith('doctor_%d.webp' % did)
    if 1 <= did <= 8 and default_photo:
        rel = 'img/doctors/doctor_%d.webp' % did
        if os.path.isfile(os.path.join(static_dir, rel)):
            return rel
    if image:
        if image.startswith(('uploads/', 'img/', 'media/')):
            candidates = [image]
        elif '/' in image:
            # Stored paths like 'doctors/doctor_1.jpg' are relative to static/uploads.
            candidates = ['uploads/' + image, image]
        else:
            candidates = ['uploads/' + image, 'uploads/doctors/' + image, image]
        for rel in candidates:
            if os.path.isfile(os.path.join(static_dir, rel)):
                return rel
        return candidates[0]
    try:
        did = int(doc.get('doctor_id'))
    except (TypeError, ValueError):
        did = 0
    if 1 <= did <= 8:
        rel = 'img/doctors/doctor_%d.webp' % did
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static', 'img', 'doctors', 'doctor_%d.webp' % did)
        if os.path.exists(path):
            return rel
    return None


def _dedupe_doctor_rows(rows):
    """Keep one row per doctor name (lowest id first). Removes seed duplicates."""
    seen = set()
    out = []
    for row in sorted(rows or [], key=lambda r: int(r.get('doctor_id') or 0)):
        key = (str(row.get('name') or '').strip().lower(),
               str(row.get('email') or '').strip().lower())
        if key[0] and key in seen:
            continue
        if key[0]:
            seen.add(key)
        out.append(row)
    return out


def get_all_doctors():
    db = Database()
    rows = db.fetch_all(
        "SELECT doctor_id, name, specialization, email, phone, "
        "available_days, available_time, image, is_active, created_at "
        "FROM doctors ORDER BY name"
    )
    return _dedupe_doctor_rows(rows)


def get_public_doctors():
    """Doctors for the public homepage, with the department they serve.

    One row per doctor (duplicate rows are removed). The department comes from
    departments.doctor_id, then from the doctor_departments link table.
    """
    db = Database()
    rows = db.fetch_all(
        "SELECT d.doctor_id, d.name, d.specialization, d.email, d.phone, "
        "d.available_days, d.available_time, d.image, "
        "COALESCE("
        "  (SELECT dep.name FROM departments dep WHERE dep.doctor_id = d.doctor_id AND dep.is_active = 1 ORDER BY dep.department_id LIMIT 1),"
        "  (SELECT dep2.name FROM departments dep2 JOIN doctor_departments dd ON dd.department_id = dep2.department_id WHERE dd.doctor_id = d.doctor_id AND dep2.is_active = 1 ORDER BY dep2.department_id LIMIT 1)"
        ") AS department_name "
        "FROM doctors d WHERE d.is_active = 1 ORDER BY d.doctor_id, d.name"
    )
    return _dedupe_doctor_rows(rows)


def get_home_stats():
    """Real counts for the public homepage.

    Each query is independent, so a missing table only hides that number.
    No value is invented.
    """
    db = Database()
    stats = {}
    for key, sql in (
        ('patients', 'SELECT COUNT(*) AS c FROM patients'),
        ('doctors', 'SELECT COUNT(*) AS c FROM doctors'),
        ('departments', 'SELECT COUNT(*) AS c FROM departments'),
        ('appointments', 'SELECT COUNT(*) AS c FROM appointments'),
    ):
        try:
            row = db.fetch_one(sql)
            if row and row.get('c') is not None:
                stats[key] = int(row['c'])
        except Exception as exc:
            logger.debug('home stat %s unavailable: %s', key, exc)
    return stats


def get_doctor_by_id(doctor_id):
    db = Database()
    return db.fetch_one("SELECT * FROM doctors WHERE doctor_id = %s", (doctor_id,))


def add_medical_record(patient_id, symptoms, diagnosis, prescription, doctor_name, doctor_notes=''):
    db = Database()
    q = """INSERT INTO medical_records (patient_id, symptoms, diagnosis, prescription, doctor_name, doctor_notes)
           VALUES (%s, %s, %s, %s, %s, %s)"""
    return db.execute_query(q, (patient_id, symptoms, diagnosis, prescription, doctor_name, doctor_notes))


def _convert_datetime(data):
    for item in data:
        for key in ('visit_date', 'registration_date', 'created_at', 'sent_date'):
            val = item.get(key)
            if val and not isinstance(val, str) and hasattr(val, 'strftime'):
                item[key] = val.strftime('%Y-%m-%d %H:%M:%S')
    return data


def get_patient_medical_records(patient_id):
    db = Database()
    rows = db.fetch_all(
        "SELECT * FROM medical_records WHERE patient_id = %s ORDER BY visit_date DESC",
        (patient_id,)
    )
    return _convert_datetime(rows)


def get_all_medical_records():
    db = Database()
    rows = db.fetch_all("""
        SELECT mr.*, p.name as patient_name, p.age as patient_age
        FROM medical_records mr
        JOIN patients p ON mr.patient_id = p.patient_id
        ORDER BY mr.visit_date DESC
    """)
    return _convert_datetime(rows)


def book_appointment(patient_id, doctor_id, appointment_date, appointment_time, symptoms=''):
    db = Database()
    q = """INSERT INTO appointments (patient_id, doctor_id, appointment_date, appointment_time, symptoms)
           VALUES (%s, %s, %s, %s, %s)"""
    return db.execute_query(q, (patient_id, doctor_id, appointment_date, appointment_time, symptoms))


def _convert_timedelta(data):
    for item in data:
        t = item.get('appointment_time')
        if t and not isinstance(t, str) and hasattr(t, 'seconds'):
            total = t.seconds
            if isinstance(total, int):
                item['appointment_time'] = f"{total // 3600:02d}:{(total % 3600) // 60:02d}:00"
        d = item.get('appointment_date')
        if d and not isinstance(d, str) and hasattr(d, 'strftime'):
            item['appointment_date'] = d.strftime('%Y-%m-%d')
    return data


def get_patient_appointments(patient_id):
    db = Database()
    rows = db.fetch_all("""
        SELECT a.*, d.name as doctor_name, d.specialization
        FROM appointments a
        JOIN doctors d ON a.doctor_id = d.doctor_id
        WHERE a.patient_id = %s
        ORDER BY a.appointment_date DESC, a.appointment_time DESC
    """, (patient_id,))
    return _convert_timedelta(rows)


def get_all_appointments():
    db = Database()
    rows = db.fetch_all("""
        SELECT a.*, p.name as patient_name, p.phone as patient_phone,
               p.email as patient_email, d.name as doctor_name, d.specialization
        FROM appointments a
        JOIN patients p ON a.patient_id = p.patient_id
        JOIN doctors d ON a.doctor_id = d.doctor_id
        ORDER BY a.appointment_date DESC, a.appointment_time DESC
    """)
    return _convert_timedelta(rows)


def get_appointments_for_doctor(doctor_id):
    """Only this doctor's appointments, filtered in SQL (doctor console)."""
    db = Database()
    rows = db.fetch_all("""
        SELECT a.*, p.name as patient_name, p.phone as patient_phone,
               p.email as patient_email, d.name as doctor_name, d.specialization
        FROM appointments a
        JOIN patients p ON a.patient_id = p.patient_id
        LEFT JOIN doctors d ON a.doctor_id = d.doctor_id
        WHERE a.doctor_id = %s
        ORDER BY a.appointment_date DESC, a.appointment_time DESC
    """, (doctor_id,))
    return _convert_timedelta(rows)


def update_appointment_status(appointment_id, status):
    db = Database()
    return db.execute_query(
        "UPDATE appointments SET status = %s WHERE appointment_id = %s",
        (status, appointment_id)
    )


def get_appointment_by_id(appointment_id):
    db = Database()
    row = db.fetch_one("""
        SELECT a.*, p.name as patient_name, p.email as patient_email,
               p.phone as patient_phone, d.name as doctor_name, d.specialization
        FROM appointments a
        JOIN patients p ON a.patient_id = p.patient_id
        JOIN doctors d ON a.doctor_id = d.doctor_id
        WHERE a.appointment_id = %s
    """, (appointment_id,))
    if not row:
        return row
    return _convert_timedelta([row])[0]


def save_notification(patient_id, ntype, message, sent_via='email'):
    db = Database()
    q = "INSERT INTO notifications (patient_id, type, message, sent_via) VALUES (%s, %s, %s, %s)"
    return db.execute_query(q, (patient_id, ntype, message, sent_via))


def get_all_face_encodings():
    db = Database()
    return db.fetch_all(
        "SELECT patient_id, name, face_encoding FROM patients WHERE face_encoding IS NOT NULL"
    )


def get_patient_by_face_encoding(face_encoding_str):
    db = Database()
    return db.fetch_one(
        "SELECT * FROM patients WHERE face_encoding = %s", (face_encoding_str,)
    )


def add_training_data(keywords, answer, question=None, category='general', urgency='low'):
    db = Database()
    q = """INSERT INTO chatbot_training (keywords, question, answer, category, urgency)
           VALUES (%s, %s, %s, %s, %s)"""
    return db.execute_query(q, (keywords, question, answer, category, urgency))


def get_all_training_data():
    db = Database()
    return db.fetch_all("SELECT * FROM chatbot_training ORDER BY id DESC")


def get_training_by_id(training_id):
    db = Database()
    return db.fetch_one("SELECT * FROM chatbot_training WHERE id = %s", (training_id,))


def update_training_data(training_id, keywords, answer, question=None, category='general', urgency='low'):
    db = Database()
    q = """UPDATE chatbot_training
           SET keywords=%s, question=%s, answer=%s, category=%s, urgency=%s
           WHERE id=%s"""
    return db.execute_query(q, (keywords, question, answer, category, urgency, training_id))


def delete_training_data(training_id):
    db = Database()
    return db.execute_query("DELETE FROM chatbot_training WHERE id = %s", (training_id,))


def get_patient_password_hash(patient_id):
    """Fetch the stored bcrypt password hash for a patient."""
    db = Database()
    row = db.fetch_one(
        "SELECT password FROM patients WHERE patient_id = %s", (patient_id,)
    )
    return row['password'] if row else None


def set_patient_password(patient_id, hashed_password):
    """Store a bcrypt password hash for a patient."""
    db = Database()
    return db.execute_query(
        "UPDATE patients SET password = %s WHERE patient_id = %s",
        (hashed_password, patient_id)
    )

def get_doctor_password_hash(doctor_id):
    """Fetch the stored bcrypt password hash for a doctor."""
    db = Database()
    row = db.fetch_one(
        "SELECT password FROM doctors WHERE doctor_id = %s", (doctor_id,)
    )
    return row['password'] if row else None


def set_doctor_password(doctor_id, hashed_password):
    """Store a bcrypt password hash for a doctor."""
    db = Database()
    return db.execute_query(
        "UPDATE doctors SET password = %s WHERE doctor_id = %s",
        (hashed_password, doctor_id)
    )

# ============================================================================
# SMART CHECK-IN / ROUTING DATA LAYER (migration 001/002 tables)
# ============================================================================

# ---------------------------------------------------------------- departments
def get_all_departments(active_only=False):
    """Departments with their single assigned doctor (doctor_name included)."""
    db = Database()
    q = (
        "SELECT dep.*, doc.name AS doctor_name, "
        "doc.specialization AS doctor_specialization, "
        "doc.image AS doctor_image "
        "FROM departments dep "
        "LEFT JOIN doctors doc ON dep.doctor_id = doc.doctor_id"
    )
    if active_only:
        q += " WHERE dep.is_active = 1"
    return db.fetch_all(q + " ORDER BY dep.name")


def get_department_by_id(department_id):
    db = Database()
    return db.fetch_one(
        "SELECT dep.*, doc.name AS doctor_name, "
        "doc.specialization AS doctor_specialization, "
        "doc.image AS doctor_image "
        "FROM departments dep "
        "LEFT JOIN doctors doc ON dep.doctor_id = doc.doctor_id "
        "WHERE dep.department_id = %s",
        (department_id,),
    )


def get_default_department_id():
    db = Database()
    row = db.fetch_one(
        "SELECT department_id FROM departments WHERE name = 'General Medicine' AND is_active = 1 "
        "ORDER BY department_id LIMIT 1"
    )
    if row:
        return row['department_id']
    row = db.fetch_one("SELECT department_id FROM departments WHERE is_active = 1 ORDER BY department_id LIMIT 1")
    return row['department_id'] if row else None


def add_department(name, description='', operating_hours='09:00-18:00', capacity_per_day=50):
    db = Database()
    return db.execute_query(
        "INSERT INTO departments (name, description, operating_hours, capacity_per_day) "
        "VALUES (%s, %s, %s, %s)",
        (name, description, operating_hours, capacity_per_day),
    )


def update_department(department_id, name, description, operating_hours, capacity_per_day, is_active):
    db = Database()
    # execute_query returns lastrowid (0 for UPDATEs), so report success explicitly.
    return db.execute_query(
        "UPDATE departments SET name=%s, description=%s, operating_hours=%s, "
        "capacity_per_day=%s, is_active=%s WHERE department_id=%s",
        (name, description, operating_hours, capacity_per_day, int(is_active), department_id),
    ) is not None


def set_department_status(department_id, is_active):
    db = Database()
    return db.execute_query(
        "UPDATE departments SET is_active = %s WHERE department_id = %s",
        (int(is_active), department_id),
    ) is not None


def set_department_doctor(department_id, doctor_id):
    """Assign exactly ONE doctor to a department (pass None to clear it).

    `departments.doctor_id` is the authoritative link; the legacy
    `doctor_departments` table is kept in sync with a single row per department.
    """
    db = Database()
    db.execute_query(
        "UPDATE departments SET doctor_id = %s WHERE department_id = %s",
        (doctor_id, department_id),
    )
    db.execute_query("DELETE FROM doctor_departments WHERE department_id = %s", (department_id,))
    if doctor_id:
        db.execute_query(
            "INSERT IGNORE INTO doctor_departments (doctor_id, department_id) VALUES (%s, %s)",
            (doctor_id, department_id),
        )
    row = db.fetch_one(
        "SELECT doctor_id FROM departments WHERE department_id = %s", (department_id,)
    )
    if not row:
        return False
    return (row.get('doctor_id') or None) == (doctor_id or None)


def get_doctor_for_department(department_id):
    """The single doctor that owns this department (None when unassigned)."""
    if not department_id:
        return None
    db = Database()
    doctor = db.fetch_one(
        "SELECT d.*, dep.name AS department_name FROM departments dep "
        "JOIN doctors d ON dep.doctor_id = d.doctor_id "
        "WHERE dep.department_id = %s",
        (department_id,),
    )
    if doctor:
        return doctor
    # Legacy fallback for databases that only have the many-to-many link.
    return db.fetch_one(
        "SELECT d.*, dep.name AS department_name FROM doctors d "
        "JOIN doctor_departments dd ON d.doctor_id = dd.doctor_id "
        "JOIN departments dep ON dep.department_id = dd.department_id "
        "WHERE dd.department_id = %s ORDER BY d.doctor_id LIMIT 1",
        (department_id,),
    )


def assign_doctor_to_department(doctor_id, department_id):
    """Legacy entry point: assigning replaces any previous doctor."""
    return set_department_doctor(department_id, doctor_id)


def remove_doctor_from_department(doctor_id, department_id):
    """Clear the department doctor if it is the given doctor."""
    db = Database()
    current = get_doctor_for_department(department_id)
    if current and int(current.get('doctor_id') or 0) == int(doctor_id):
        return set_department_doctor(department_id, None)
    return db.execute_query(
        "DELETE FROM doctor_departments WHERE doctor_id = %s AND department_id = %s",
        (doctor_id, department_id),
    )


def get_doctors_for_department(department_id):
    """A department is served by exactly one doctor (list form for the UI)."""
    doctor = get_doctor_for_department(department_id)
    return [doctor] if doctor else []


def get_departments_for_doctor(doctor_id):
    """Departments owned by this doctor (single-doctor model + legacy links)."""
    db = Database()
    return db.fetch_all(
        "SELECT DISTINCT dep.* FROM departments dep "
        "LEFT JOIN doctor_departments dd ON dep.department_id = dd.department_id "
        "WHERE dep.is_active = 1 AND (dep.doctor_id = %s OR dd.doctor_id = %s) "
        "ORDER BY dep.name",
        (doctor_id, doctor_id),
    )


def get_doctor_department_for_doctor(doctor_id):
    """The department this doctor owns (primary), else a legacy linked department."""
    db = Database()
    row = db.fetch_one(
        "SELECT * FROM departments WHERE doctor_id = %s AND is_active = 1 "
        "ORDER BY department_id LIMIT 1",
        (doctor_id,),
    )
    if row:
        return row
    return db.fetch_one(
        "SELECT dep.* FROM departments dep "
        "JOIN doctor_departments dd ON dep.department_id = dd.department_id "
        "WHERE dd.doctor_id = %s ORDER BY dep.department_id LIMIT 1",
        (doctor_id,),
    )


def is_department_available(department_id):
    """Returns dict: {available, capacity_per_day, today_count}."""
    db = Database()
    dept = get_department_by_id(department_id)
    if not dept or dept.get('is_active') != 1:
        return {'available': False, 'capacity_per_day': 0, 'today_count': 0}
    # real count of today's check-ins routed to this department
    row = db.fetch_one(
        "SELECT COUNT(*) AS c FROM checkins "
        "WHERE assigned_department_id = %s AND DATE(checkin_time) = CURRENT_DATE()",
        (department_id,),
    )
    today = row['c'] if row else 0
    return {
        'available': today < int(dept.get('capacity_per_day') or 50),
        'capacity_per_day': dept.get('capacity_per_day') or 50,
        'today_count': today,
    }

# ------------------------------------------------------------- appointments
def update_appointment_status_with_reason(appointment_id, status, rejection_reason=None):
    db = Database()
    if rejection_reason:
        return db.execute_query(
            "UPDATE appointments SET status = %s, rejection_reason = %s WHERE appointment_id = %s",
            (status, rejection_reason, appointment_id),
        )
    return db.execute_query(
        "UPDATE appointments SET status = %s WHERE appointment_id = %s",
        (status, appointment_id),
    )


def check_appointment_conflict(doctor_id, appointment_date, appointment_time):
    db = Database()
    row = db.fetch_one(
        "SELECT COUNT(*) AS c FROM appointments "
        "WHERE doctor_id = %s AND appointment_date = %s AND appointment_time = %s "
        "AND status IN ('pending','approved')",
        (doctor_id, appointment_date, appointment_time),
    )
    return row['c'] if row else 0


def get_appointments_for_date(appointment_date):
    db = Database()
    rows = db.fetch_all(
        "SELECT a.*, p.name AS patient_name, p.phone AS patient_phone, "
        "d.name AS doctor_name, d.specialization "
        "FROM appointments a "
        "JOIN patients p ON a.patient_id = p.patient_id "
        "JOIN doctors d ON a.doctor_id = d.doctor_id "
        "WHERE a.appointment_date = %s "
        "ORDER BY a.appointment_time ASC",
        (appointment_date,),
    )
    return _convert_timedelta(rows)


# ----------------------------------------------------------------- checkins
def create_checkin(patient_id, appointment_id, method, clinical_priority='normal'):
    db = Database()
    return db.execute_query(
        "INSERT INTO checkins (patient_id, appointment_id, checkin_method, "
        "verification_status, checkin_status, clinical_priority) "
        "VALUES (%s, %s, %s, 'verified', 'checked_in', %s)",
        (patient_id, appointment_id, method, clinical_priority),
    )


def update_checkin_token(checkin_id, token_code):
    db = Database()
    return db.execute_query(
        "UPDATE checkins SET token_code = %s WHERE checkin_id = %s",
        (token_code, checkin_id),
    )


def update_checkin_status(checkin_id, status):
    db = Database()
    return db.execute_query(
        "UPDATE checkins SET checkin_status = %s WHERE checkin_id = %s",
        (status, checkin_id),
    )


def get_active_checkin(patient_id):
    """Today's check-in that still owns a live queue token.

    A check-in is only active while its token is waiting/called/consulting. Once
    the doctor finishes (or the token is skipped/cancelled) the visit is over, so
    the patient can check in again later the same day for another appointment.
    """
    db = Database()
    return db.fetch_one(
        "SELECT ci.* FROM checkins ci "
        "JOIN queue_tokens qt ON qt.checkin_id = ci.checkin_id "
        "WHERE ci.patient_id = %s AND DATE(ci.checkin_time) = CURRENT_DATE() "
        "AND ci.checkin_status NOT IN ('completed','cancelled') "
        "AND qt.status IN ('waiting','called','consulting') "
        "ORDER BY ci.checkin_id DESC LIMIT 1",
        (patient_id,),
    )


def get_active_checkin_by_id(checkin_id):
    db = Database()
    return db.fetch_one("SELECT * FROM checkins WHERE checkin_id = %s", (checkin_id,))


def get_checkins_today():
    db = Database()
    rows = db.fetch_all(
        "SELECT ci.*, p.name AS patient_name, p.phone AS patient_phone, "
        "dep.name AS department_name "
        "FROM checkins ci "
        "LEFT JOIN patients p ON ci.patient_id = p.patient_id "
        "LEFT JOIN departments dep ON ci.assigned_department_id = dep.department_id "
        "WHERE DATE(ci.checkin_time) = CURRENT_DATE() "
        "ORDER BY ci.checkin_id DESC LIMIT 30"
    )
    return _convert_datetime(rows)


def get_recent_checkins(limit=20):
    db = Database()
    rows = db.fetch_all(
        "SELECT ci.*, p.name AS patient_name, dep.name AS department_name "
        "FROM checkins ci "
        "LEFT JOIN patients p ON ci.patient_id = p.patient_id "
        "LEFT JOIN departments dep ON ci.assigned_department_id = dep.department_id "
        "ORDER BY ci.checkin_id DESC LIMIT %s",
        (limit,),
    )
    return _convert_datetime(rows)


# ------------------------------------------------------------------ routing
def get_routing_rules(active_only=True):
    db = Database()
    q = "SELECT * FROM routing_rules"
    if active_only:
        q += " WHERE is_active = 1"
    return db.fetch_all(q + " ORDER BY priority ASC, rule_id ASC")


def set_rule_status(rule_id, is_active):
    db = Database()
    return db.execute_query(
        "UPDATE routing_rules SET is_active = %s WHERE rule_id = %s",
        (int(is_active), rule_id),
    ) is not None


def create_routing_log(patient_id, appointment_id, rule_id, department_id,
                       queue_category, reason, recorded_by=None):
    db = Database()
    return db.execute_query(
        "INSERT INTO routing_logs (patient_id, appointment_id, rule_id, "
        "assigned_department_id, queue_category, decision_reason, recorded_by) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s)",
        (patient_id, appointment_id, rule_id, department_id, queue_category, reason, recorded_by),
    )


def get_today_routing_logs(limit=30):
    db = Database()
    rows = db.fetch_all(
        "SELECT rl.*, p.name AS patient_name, dep.name AS department_name "
        "FROM routing_logs rl "
        "LEFT JOIN patients p ON rl.patient_id = p.patient_id "
        "LEFT JOIN departments dep ON rl.assigned_department_id = dep.department_id "
        "WHERE DATE(rl.created_at) = CURRENT_DATE() "
        "ORDER BY rl.routing_id DESC LIMIT %s",
        (limit,),
    )
    return _convert_datetime(rows)


def get_routing_logs(limit=50):
    """Recent routing decisions with rule code, patient and department names."""
    db = Database()
    rows = db.fetch_all(
        "SELECT rl.*, p.name AS patient_name, dep.name AS department_name, "
        "rr.rule_code, rr.name AS rule_name "
        "FROM routing_logs rl "
        "LEFT JOIN patients p ON rl.patient_id = p.patient_id "
        "LEFT JOIN departments dep ON rl.assigned_department_id = dep.department_id "
        "LEFT JOIN routing_rules rr ON rl.rule_id = rr.rule_id "
        "ORDER BY rl.routing_id DESC LIMIT %s",
        (int(limit),),
    )
    return _convert_datetime(rows)

# ---------------------------------------------------------------- queue
def create_queue_token(token_code, patient_id, department_id, doc_id,
                       checkin_id, category, est_wait=None):
    db = Database()
    return db.execute_query(
        "INSERT INTO queue_tokens (token_code, patient_id, department_id, doctor_id, "
        "checkin_id, queue_category, est_wait_min) VALUES (%s, %s, %s, %s, %s, %s, %s)",
        (token_code, patient_id, department_id, doc_id, checkin_id, category, est_wait),
    )


def get_token_by_code(token_code):
    db = Database()
    return db.fetch_one("SELECT * FROM queue_tokens WHERE token_code = %s", (token_code,))


def get_active_token_for_patient(patient_id):
    db = Database()
    return db.fetch_one(
        "SELECT qt.*, dep.name AS department_name "
        "FROM queue_tokens qt "
        "LEFT JOIN departments dep ON qt.department_id = dep.department_id "
        "WHERE qt.patient_id = %s AND qt.status IN ('waiting','called','consulting') "
        "ORDER BY qt.token_id DESC LIMIT 1",
        (patient_id,),
    )


def get_active_tokens_for_department(department_id):
    db = Database()
    rows = db.fetch_all(
        "SELECT qt.*, p.name AS patient_name, "
        "COALESCE(dt.name, depdoc.name) AS doctor_name "
        "FROM queue_tokens qt "
        "LEFT JOIN patients p ON qt.patient_id = p.patient_id "
        "LEFT JOIN doctors dt ON qt.doctor_id = dt.doctor_id "
        "LEFT JOIN departments dep ON dep.department_id = qt.department_id "
        "LEFT JOIN doctors depdoc ON dep.doctor_id = depdoc.doctor_id "
        "WHERE qt.department_id = %s AND DATE(qt.created_at) = CURRENT_DATE() "
        "AND qt.status IN ('waiting','called','consulting') "
        "ORDER BY qt.created_at ASC",
        (department_id,),
    )
    return _convert_datetime(rows)


def get_tokens_for_doctor_today(doctor_id):
    """Every token issued today that belongs to this doctor's console.

    A token belongs to the doctor when it was created for their department, was
    linked to them by an appointment, or their department is the token's
    department. Completed/skipped tokens stay visible so the doctor can see who
    already checked in today.
    """
    if not doctor_id:
        return []
    db = Database()
    # Build the filter from the columns that really exist: one unknown column
    # would fail the whole query and empty the doctor's queue.
    conditions = []
    params = []
    if table_has_column('queue_tokens', 'doctor_id'):
        conditions.append('qt.doctor_id = %s')
        params.append(doctor_id)
    if table_has_column('departments', 'doctor_id'):
        conditions.append('dep.doctor_id = %s')
        params.append(doctor_id)
    conditions.append(
        'qt.department_id IN (SELECT dd.department_id FROM doctor_departments dd '
        '                            WHERE dd.doctor_id = %s)'
    )
    params.append(doctor_id)
    rows = db.fetch_all(
        "SELECT qt.*, p.name AS patient_name, p.phone AS patient_phone, "
        "dep.name AS department_name, "
        "COALESCE(dt.name, depdoc.name) AS doctor_name "
        "FROM queue_tokens qt "
        "LEFT JOIN patients p ON qt.patient_id = p.patient_id "
        "LEFT JOIN departments dep ON qt.department_id = dep.department_id "
        "LEFT JOIN doctors dt ON qt.doctor_id = dt.doctor_id "
        "LEFT JOIN doctors depdoc ON dep.doctor_id = depdoc.doctor_id "
        "WHERE DATE(qt.created_at) = CURRENT_DATE() AND ("
        + ' OR '.join(conditions) + ")"
        " ORDER BY qt.token_id ASC",
        tuple(params),
    )
    return _convert_datetime(rows)


def get_queue_count_before(department_id):
    """Count tokens issued today for this department (for next sequence number)."""
    db = Database()
    row = db.fetch_one(
        "SELECT COUNT(*) AS c FROM queue_tokens "
        "WHERE department_id = %s AND DATE(created_at) = CURRENT_DATE()",
        (department_id,),
    )
    return row['c'] if row else 0


def update_token_status(token_id, status, note=None):
    db = Database()
    upd = "UPDATE queue_tokens SET status = %s"
    params = [status]
    if status == 'called':
        upd += ", called_at = NOW()"
    if status == 'consulting':
        upd += ", called_at = COALESCE(called_at, NOW())"
    if status == 'completed':
        upd += ", completed_at = NOW()"
    upd += " WHERE token_id = %s"
    params.append(token_id)
    done = db.execute_query(upd, tuple(params))
    if note:
        create_queue_event_row(token_id, status, note)
    return done


def create_queue_event_row(token_id, event_type, note=None):
    db = Database()
    return db.execute_query(
        "INSERT INTO queue_events (token_id, event_type, note) VALUES (%s, %s, %s)",
        (token_id, event_type, note),
    )


def get_queue_history(department_id, limit=30):
    db = Database()
    rows = db.fetch_all(
        "SELECT qt.token_code, qt.patient_id, p.name AS patient_name, "
        "qt.queue_category, qt.status, qt.created_at, qt.called_at, qt.completed_at "
        "FROM queue_tokens qt "
        "LEFT JOIN patients p ON qt.patient_id = p.patient_id "
        "WHERE qt.department_id = %s "
        "ORDER BY qt.token_id DESC LIMIT %s",
        (department_id, limit),
    )
    return _convert_datetime(rows)


def get_department_queue_stats(department_id):
    db = Database()
    rows = db.fetch_all(
        "SELECT status, COUNT(*) AS c FROM queue_tokens "
        "WHERE department_id = %s AND DATE(created_at) = CURRENT_DATE() GROUP BY status",
        (department_id,),
    )
    stats = {'waiting': 0, 'called': 0, 'consulting': 0, 'completed': 0, 'skipped': 0, 'cancelled': 0}
    for row in rows or []:
        stats[row['status']] = row['c']
    return stats


# -------------------------------------------------------------------- QR
def create_qr_token(appointment_id, token_hash, expires_at):
    db = Database()
    return db.execute_query(
        "INSERT INTO appointment_qr_tokens (appointment_id, token_hash, expires_at) "
        "VALUES (%s, %s, %s)",
        (appointment_id, token_hash, expires_at),
    )


def get_qr_by_hash(token_hash):
    db = Database()
    return db.fetch_one(
        "SELECT * FROM appointment_qr_tokens WHERE token_hash = %s", (token_hash,)
    )


def get_qrs_for_appointment(appointment_id):
    db = Database()
    return db.fetch_all(
        "SELECT * FROM appointment_qr_tokens WHERE appointment_id = %s "
        "ORDER BY qr_id DESC LIMIT 5",
        (appointment_id,),
    )


def mark_qr_used(qr_id):
    db = Database()
    return db.execute_query(
        "UPDATE appointment_qr_tokens SET used_at = NOW() WHERE qr_id = %s AND used_at IS NULL",
        (qr_id,),
    )


def revoke_qr_tokens_for_appointment(appointment_id):
    db = Database()
    return db.execute_query(
        "UPDATE appointment_qr_tokens SET is_revoked = 1 WHERE appointment_id = %s",
        (appointment_id,),
    )


# --------------------------------------------------------------- followups
def create_followup(patient_id, appointment_id, department_id, doc_id,
                    followup_date, followup_time=None, instructions=''):
    db = Database()
    return db.execute_query(
        "INSERT INTO patient_followups (patient_id, appointment_id, department_id, "
        "doctor_id, followup_date, followup_time, instructions) VALUES (%s, %s, %s, %s, %s, %s, %s)",
        (patient_id, appointment_id, department_id, doc_id, followup_date, followup_time, instructions),
    )


def get_followups_for_patient(patient_id):
    db = Database()
    rows = db.fetch_all(
        "SELECT pf.*, dep.name AS department_name, dt.name AS doctor_name "
        "FROM patient_followups pf "
        "LEFT JOIN departments dep ON pf.department_id = dep.department_id "
        "LEFT JOIN doctors dt ON pf.doctor_id = dt.doctor_id "
        "WHERE pf.patient_id = %s ORDER BY pf.followup_date DESC",
        (patient_id,),
    )
    return _convert_datetime(rows)


def mark_followup_status(followup_id, status):
    db = Database()
    return db.execute_query(
        "UPDATE patient_followups SET status = %s WHERE followup_id = %s",
        (status, followup_id),
    )


# ------------------------------------------------------------------- audit
def log_audit_row(user_type, user_id, action, entity_type=None, entity_id=None,
                  details=None, ip_address=''):
    db = Database()
    return db.execute_query(
        "INSERT INTO audit_logs (user_type, user_id, action, entity_type, "
        "entity_id, details, ip_address) VALUES (%s, %s, %s, %s, %s, %s, %s)",
        (user_type, user_id, action, entity_type, entity_id, details, ip_address),
    )


def get_audit_logs(limit=100):
    db = Database()
    rows = db.fetch_all(
        "SELECT * FROM audit_logs ORDER BY audit_id DESC LIMIT %s", (limit,)
    )
    return _convert_datetime(rows)


# ------------------------------------------------------- notification logs
def log_notification_delivery(notification_type, recipient_type, recipient_id,
                              channel, status='pending', error_message=None):
    db = Database()
    return db.execute_query(
        "INSERT INTO notification_delivery_logs (notification_type, recipient_type, "
        "recipient_id, channel, status, error_message) VALUES (%s, %s, %s, %s, %s, %s)",
        (notification_type, recipient_type, recipient_id, channel, status, error_message),
    )


def get_notification_delivery_logs(limit=50):
    db = Database()
    rows = db.fetch_all(
        "SELECT * FROM notification_delivery_logs ORDER BY log_id DESC LIMIT %s",
        (limit,),
    )
    return _convert_datetime(rows)

# ------------------------------------------------------------------ access
def table_has_column(table, column):
    """True when the table really has the column (cached per process).

    Older databases miss columns that a migration could not add, and one
    unknown column makes a whole UNION query fail. Read the real schema
    instead of guessing.
    """
    key = (table, column)
    if key in _columns_cache:
        return _columns_cache[key]
    db = Database()
    row = db.fetch_one(
        "SELECT 1 AS ok FROM information_schema.COLUMNS "
        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s "
        "AND COLUMN_NAME = %s",
        (table, column),
    )
    found = bool(row)
    if row is not None:
        _columns_cache[key] = found
    return found


def get_doctor_patient_ids(doctor_id):
    """Distinct patients connected to a doctor (appointments / follow-ups / records)."""
    db = Database()
    parts = ['SELECT patient_id FROM appointments WHERE doctor_id = %s']
    params = [doctor_id]
    for table in ('patient_followups', 'medical_records'):
        if table_has_column(table, 'doctor_id'):
            parts.append(f'SELECT patient_id FROM {table} WHERE doctor_id = %s')
            params.append(doctor_id)
    rows = db.fetch_all(' UNION '.join(parts) + ' ', tuple(params))
    return sorted({r['patient_id'] for r in (rows or []) if r.get('patient_id')})


def get_doctors_with_departments():
    """Active doctors plus the department they serve — used by the login picker."""
    db = Database()
    rows = db.fetch_all(
        "SELECT d.doctor_id, d.name, d.specialization, d.image, d.available_days, "
        "(SELECT dep.department_id FROM departments dep WHERE dep.doctor_id = d.doctor_id AND dep.is_active = 1 ORDER BY dep.department_id LIMIT 1) AS department_id, "
        "COALESCE("
        "  (SELECT dep.name FROM departments dep WHERE dep.doctor_id = d.doctor_id AND dep.is_active = 1 ORDER BY dep.department_id LIMIT 1),"
        "  (SELECT dep2.name FROM departments dep2 JOIN doctor_departments dd ON dd.department_id = dep2.department_id WHERE dd.doctor_id = d.doctor_id AND dep2.is_active = 1 ORDER BY dep2.department_id LIMIT 1)"
        ") AS department_name "
        "FROM doctors d "
        "WHERE d.is_active = 1 "
        "ORDER BY d.doctor_id, d.name"
    ) or []
    return _dedupe_doctor_rows(rows)


def get_doctor_patients(doctor_id):
    """Full patient rows for a doctor's own patients."""
    ids = get_doctor_patient_ids(doctor_id)
    if not ids:
        return []
    ph = ','.join(['%s'] * len(ids))
    db = Database()
    rows = db.fetch_all(
        f"SELECT * FROM patients WHERE patient_id IN ({ph}) ORDER BY name", tuple(ids)
    )
    return rows


def doctor_can_access_patient(doctor_id, patient_id):
    return patient_id in get_doctor_patient_ids(doctor_id)


def get_doctor_records(doctor_id):
    """Medical records authored by the doctor (doctor_id or legacy doctor_name)."""
    db = Database()
    doc = db.fetch_one("SELECT name FROM doctors WHERE doctor_id = %s", (doctor_id,))
    name = (doc or {}).get('name') or ''
    if table_has_column('medical_records', 'doctor_id'):
        rows = db.fetch_all(
            "SELECT * FROM medical_records WHERE doctor_id = %s OR doctor_name = %s "
            "ORDER BY visit_date DESC",
            (doctor_id, name),
        )
    else:
        rows = db.fetch_all(
            "SELECT * FROM medical_records WHERE doctor_name = %s "
            "ORDER BY visit_date DESC",
            (name,),
        )
    return _convert_datetime(rows)


def get_doctor_appointments(doctor_id):
    db = Database()
    rows = db.fetch_all(
        "SELECT a.*, p.name AS patient_name, p.phone AS patient_phone "
        "FROM appointments a JOIN patients p ON a.patient_id = p.patient_id "
        "WHERE a.doctor_id = %s ORDER BY a.appointment_date DESC, a.appointment_time DESC",
        (doctor_id,),
    )
    return _convert_timedelta(rows)


def get_records_for_patients(patient_ids):
    if not patient_ids:
        return []
    ph = ','.join(['%s'] * len(patient_ids))
    db = Database()
    rows = db.fetch_all(
        f"SELECT * FROM medical_records WHERE patient_id IN ({ph}) "
        "ORDER BY visit_date DESC",
        tuple(patient_ids),
    )
    return _convert_datetime(rows)


# ============================================================================
# VOICE APPOINTMENT BOOKING (staff receptionist assistant)
# Only the real patients, doctors, departments, schedules and appointments
# tables are used. No demo rows are created here.
# ============================================================================

def get_booking_departments():
    """Active departments with the doctor who serves each one (one per dept).

    Uses departments.doctor_id first, then falls back to the legacy
    doctor_departments link for databases that were not migrated yet.
    """
    db = Database()
    return db.fetch_all(
        "SELECT dep.department_id, dep.name, dep.operating_hours, "
        "COALESCE(dep.doctor_id, (SELECT MIN(dd.doctor_id) FROM doctor_departments dd "
        "  WHERE dd.department_id = dep.department_id)) AS doctor_id, "
        "d.name AS doctor_name, d.specialization, d.is_active AS doctor_active "
        "FROM departments dep "
        "LEFT JOIN doctor_departments dd ON dd.department_id = dep.department_id "
        "LEFT JOIN doctors d ON d.doctor_id = COALESCE(dep.doctor_id, dd.doctor_id) "
        "WHERE dep.is_active = 1 "
        "GROUP BY dep.department_id, dep.name, dep.operating_hours, dep.doctor_id, "
        "d.name, d.specialization, d.is_active "
        "ORDER BY dep.name"
    )


def search_patients_for_booking(name=None, phone=None, patient_id=None, limit=8):
    """Find existing patients with the minimum fields needed for booking.

    Returns patient_id, name, age, phone, email. Callers must mask the phone
    and email before showing or speaking them.
    """
    db = Database()
    limit = max(1, min(int(limit or 8), 20))
    if patient_id is not None:
        try:
            pid = int(patient_id)
        except (TypeError, ValueError):
            return []
        return db.fetch_all(
            "SELECT patient_id, name, age, phone, email FROM patients "
            "WHERE patient_id = %s LIMIT 1", (pid,)
        )
    if phone:
        clean_phone = ''.join(ch for ch in str(phone) if ch.isdigit())[-10:]
        if not clean_phone:
            return []
        if name:
            like = '%' + str(name).strip() + '%'
            return db.fetch_all(
                "SELECT patient_id, name, age, phone, email FROM patients "
                "WHERE name LIKE %s AND (phone = %s OR phone LIKE %s) "
                "ORDER BY name LIMIT %s",
                (like, phone, '%' + clean_phone, limit),
            )
        return db.fetch_all(
            "SELECT patient_id, name, age, phone, email FROM patients "
            "WHERE phone = %s OR phone LIKE %s ORDER BY name LIMIT %s",
            (phone, '%' + clean_phone, limit),
        )
    if name:
        term = str(name).strip()
        if len(term) < 2:
            return []
        like = '%' + term + '%'
        rows = db.fetch_all(
            "SELECT patient_id, name, age, phone, email FROM patients "
            "WHERE name LIKE %s ORDER BY name LIMIT %s", (like, limit)
        )
        if rows:
            return rows
        # Try each word (for "Saran Kumar" when the record is "S. Kumar").
        words = [w for w in re.split(r'\s+', term) if len(w) >= 3]
        if len(words) > 1:
            clauses = ' OR '.join(['name LIKE %s'] * len(words))
            params = tuple('%' + w + '%' for w in words) + (limit,)
            return db.fetch_all(
                "SELECT patient_id, name, age, phone, email FROM patients "
                "WHERE " + clauses + " ORDER BY name LIMIT %s", params
            )
        return []
    return []


def get_doctor_leave_dates(doctor_id):
    """Unavailable dates for a doctor (from doctor_leaves, if present)."""
    db = Database()
    try:
        rows = db.fetch_all(
            "SELECT leave_date FROM doctor_leaves "
            "WHERE doctor_id = %s AND leave_date >= CURDATE()",
            (int(doctor_id),),
        ) or []
    except Exception as exc:
        logger.debug('doctor_leaves unavailable: %s', exc)
        return []
    return [str(r.get('leave_date'))[:10] for r in rows if r.get('leave_date')]


def add_doctor_leave(doctor_id, leave_date, reason=''):
    db = Database()
    return db.execute_query(
        "INSERT INTO doctor_leaves (doctor_id, leave_date, reason) VALUES (%s, %s, %s)",
        (int(doctor_id), leave_date, (reason or '')[:255]),
    )


def remove_doctor_leave(doctor_id, leave_date):
    db = Database()
    return db.execute_query(
        "DELETE FROM doctor_leaves WHERE doctor_id = %s AND leave_date = %s",
        (int(doctor_id), leave_date),
    )


def get_doctor_schedules(doctor_id):
    """Rows from doctor_schedules, or [] when the table has none for the doctor."""
    db = Database()
    try:
        return db.fetch_all(
            "SELECT week_day, start_time, end_time FROM doctor_schedules "
            "WHERE doctor_id = %s AND is_active = 1", (int(doctor_id),)
        ) or []
    except Exception as exc:
        logger.debug('doctor_schedules unavailable: %s', exc)
        return []


def get_booked_times(doctor_id, appointment_date):
    """Times already held by pending or approved appointments for a doctor."""
    db = Database()
    rows = db.fetch_all(
        "SELECT appointment_time FROM appointments "
        "WHERE doctor_id = %s AND appointment_date = %s "
        "AND status IN ('pending','approved')",
        (int(doctor_id), appointment_date),
    ) or []
    return [r.get('appointment_time') for r in rows]


def book_appointment_atomic(patient_id, doctor_id, appointment_date,
                            appointment_time, actor_type, actor_id,
                            request_id, symptoms='', channel='voice_booking'):
    """Create one appointment safely.

    - Locks the doctor row, then the same slot rows, inside one transaction.
      Two requests for the same doctor and slot cannot both commit.
    - request_id is an idempotency key stored in voice_booking_requests. A
      retry after a network timeout returns the same appointment.
    - Records who created the booking (actor_type/actor_id: patient voice booking).
    - The caller must treat only ok=True as booked, and must read the saved
      appointment back before announcing it.
    """
    if not request_id or len(str(request_id)) > 64:
        return {'ok': False, 'error': 'bad_request_id'}
    try:
        patient_id = int(patient_id)
        doctor_id = int(doctor_id)
    except (TypeError, ValueError):
        return {'ok': False, 'error': 'bad_ids'}

    conn = None
    cursor = None
    try:
        conn = _get_live_connection()
        try:
            conn.start_transaction()
        except Exception:
            conn.autocommit = False
        cursor = conn.cursor(dictionary=True, buffered=True)

        # 1) Idempotency: has this exact confirmation already been saved?
        cursor.execute(
            "SELECT request_id, appointment_id, status FROM voice_booking_requests "
            "WHERE request_id = %s FOR UPDATE", (str(request_id),)
        )
        existing = cursor.fetchone()
        if existing:
            conn.rollback()
            if existing.get('appointment_id'):
                return {'ok': True, 'duplicate': True,
                        'appointment_id': existing['appointment_id']}
            return {'ok': False, 'error': 'in_progress'}

        # 2) Serialize bookings per doctor. Locking reads see the latest
        #    committed rows, so the conflict check below is race free.
        cursor.execute(
            "SELECT doctor_id, is_active FROM doctors WHERE doctor_id = %s FOR UPDATE",
            (doctor_id,),
        )
        doctor = cursor.fetchone()
        if not doctor or int(doctor.get('is_active', 1) or 0) != 1:
            conn.rollback()
            return {'ok': False, 'error': 'doctor_not_found'}

        cursor.execute(
            "SELECT appointment_id FROM appointments "
            "WHERE doctor_id = %s AND appointment_date = %s AND appointment_time = %s "
            "AND status IN ('pending','approved') FOR UPDATE",
            (doctor_id, appointment_date, appointment_time),
        )
        if cursor.fetchone():
            conn.rollback()
            return {'ok': False, 'error': 'slot_taken'}

        # 3) Claim the idempotency key and insert the real appointment.
        cursor.execute(
            "INSERT INTO voice_booking_requests "
            "(request_id, actor_type, actor_id, status) VALUES (%s, %s, %s, 'pending')",
            (str(request_id), str(actor_type or '')[:20], str(actor_id or '')[:64]),
        )
        cursor.execute(
            "INSERT INTO appointments "
            "(patient_id, doctor_id, appointment_date, appointment_time, symptoms) "
            "VALUES (%s, %s, %s, %s, %s)",
            (patient_id, doctor_id, appointment_date, appointment_time,
             (symptoms or '')[0:500]),
        )
        appointment_id = cursor.lastrowid
        if not appointment_id:
            conn.rollback()
            return {'ok': False, 'error': 'insert_failed'}
        cursor.execute(
            "UPDATE voice_booking_requests SET status = 'booked', appointment_id = %s "
            "WHERE request_id = %s", (appointment_id, str(request_id)),
        )
        conn.commit()
    except Error as exc:
        if conn is not None:
            try:
                conn.rollback()
            except Exception:
                pass
        # Log the error number only, never patient values.
        errno = getattr(exc, 'errno', None)
        if errno == 1062:
            return {'ok': False, 'error': 'duplicate_request'}
        logger.error('Voice booking transaction failed (errno=%s)', errno or type(exc).__name__)
        return {'ok': False, 'error': 'db_error'}
    except Exception as exc:
        if conn is not None:
            try:
                conn.rollback()
            except Exception:
                pass
        logger.error('Voice booking transaction failed: %s', type(exc).__name__)
        return {'ok': False, 'error': 'db_error'}
    finally:
        if cursor is not None:
            try:
                cursor.close()
            except Exception:
                pass
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    # Audit is best effort and never changes the confirmed result.
    try:
        log_audit_row(
            user_type='patient' if actor_type == 'patient_voice' else (actor_type or 'system'), user_id=actor_id,
            action='book_appointment_voice', entity_type='appointment',
            entity_id=appointment_id,
            details='channel=%s request=%s' % (channel, request_id),
        )
    except Exception:
        pass
    return {'ok': True, 'duplicate': False, 'appointment_id': appointment_id}
