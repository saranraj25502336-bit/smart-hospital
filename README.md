# MediCare AI Hospital

Flask + MySQL hospital management platform with:
- patient registration and simple login (Patient ID or email, password optional), role-based access;
- department / doctor selection with real schedule-based slots;
- one shared appointment engine for the web form and the voice receptionist;
- cancel and reschedule for the patient's own appointments (transaction-safe);
- voice appointment receptionist (Tamil / English / Tanglish, text fallback);
- check-in, QR tickets, department queues, doctor and reception dashboards;
- pharmacy inventory, prescriptions and dispensing;
- admin analytics, audit logs, doctor leave and department management;
- optional face recognition (never required for login or check-in).

## Project structure

```
app.py                      Flask app, patient/staff auth, patient routes
config.py                   Environment-based configuration
database.py                 MySQL pool, schema bootstrap, queries
services/appointments.py    Shared validation + booking/cancel/reschedule
modules/
  security.py               CSRF tokens + security headers
  rate_limit.py             Flask-Limiter
  voice_booking.py          Voice booking API (authenticated patients)
  voice_booking_core.py     Conversation engine (rules + LLM extraction)
  tts_service.py            Server TTS (Google / ElevenLabs / browser)
  smart_routes.py           Check-in, queue, QR, reception, admin routes
  pharmacy.py               Pharmacy blueprint
  call_routes.py, call_jobs.py, callgate_service.py   Call automation
  checkin_service.py, routing_engine.py, queue_management.py, qr_service.py
  audit.py, analytics.py, journey.py, realtime.py, hospital_map.py
  simulation.py, tts_service.py
notifications.py            SMS / email notifications
chatbot.py                  Medical chatbot + Whisper transcription helpers
face_*.py, recognition_service.py, hf_face_client.py   Optional face feature
migrations/                 SQL migrations + runner
services/                   Business services
templates/, static/         UI templates, CSS, JS
tests/                      Automated tests (mocked external services)
docs/SECURITY_PRIVACY.md    Security / privacy / DPDP notes (not legal advice)
```

## Local setup on Windows (XAMPP)

1. Install Python 3.12 and start MySQL from the XAMPP Control Panel.
2. Create a virtual environment and install dependencies:
   ```bat
   cd C:\xampp\htdocs\smart-hospital-main
   py -m venv .venv
   .venv\Scripts\activate
   pip install -r requirements.txt
   ```
   Face recognition packages are optional and listed in `requirements-ai.txt`.
3. Copy `.env.example` to `.env` and fill in values:
   - `SECRET_KEY` (long random string),
   - `DB_HOST=127.0.0.1`, `DB_USER=root`, `DB_PASSWORD=`, `DB_NAME=hospital_management`,
   - `ADMIN_USERNAME`, `ADMIN_PASSWORD`,
   - optionally `GROQ_API_KEY` (chatbot + Whisper), `GOOGLE_TTS_API_KEY`.
4. Create the database and apply migrations:
   ```bat
   mysql -u root -e "CREATE DATABASE IF NOT EXISTS hospital_management CHARACTER SET utf8mb4"
   python migrations\run_migrations.py
   ```
   The app also creates missing tables/columns on first start. Migration
   `011_secure_auth_appointments.sql` adds doctor leave and appointment statuses.
   Existing databases are upgraded in place; no data is dropped.
5. Run the app:
   ```bat
   python app.py
   ```
   Open http://127.0.0.1:5000 .

Patients log in with their Patient ID or email. A password is optional.
Doctors can use one-click sign-in on `/doctor-login`, or Doctor ID plus password.

## Environment variables

See `.env.example` for the full list. External services are optional:
- **Groq** (`GROQ_API_KEY`): AI chatbot reply and voice speech-to-text /
  field extraction. Free tier has rate limits; without it the voice assistant
  still works in text mode with rule-based extraction.
- **Google Cloud TTS** (`GOOGLE_TTS_API_KEY`) or **ElevenLabs**
  (`ELEVENLABS_API_KEY`): server-side speech output. Paid usage may apply;
  without keys the browser voice is used.
- **Email/SMS/CallGate**: notifications and approval calls; off by default.

## Tests

```bat
python -m pytest -q
```
Tests use mocked external services and a mocked database; they do not call
paid APIs or modify a real database. Last local run: 195 passed, 4 skipped
(integration tests in `tests/test_database_unread.py` need `RUN_DB_TESTS=1`).

## Main API summary

| Method | Path | Access |
| --- | --- | --- |
| POST | `/register` | public (name, age, phone, email; password optional) |
| POST | `/manual-login` | public; patient ID/email (password optional) |
| GET | `/api/departments` | public |
| GET | `/api/departments/<id>/doctors` | public |
| GET | `/api/doctors/<id>/slots?date=YYYY-MM-DD` | public (real free slots) |
| POST | `/book-appointment` | patient session + CSRF |
| POST | `/reschedule-appointment` | patient session + CSRF (own appointment) |
| POST | `/cancel-appointment` | patient session + CSRF (own appointment) |
| GET | `/api/my-appointments` | patient session (own only) |
| GET | `/api/appointment/<id>` | own patient / assigned doctor / admin |
| POST | `/api/voice-booking/turn`, `/reset` | patient session + CSRF |
| POST | `/api/reception/register-patient` | staff session + CSRF |
| POST | `/api/reception/patients/<id>/reset-password` | staff session + CSRF |
| POST | `/api/admin/doctors/<id>/leave` | admin session + CSRF |

## Deployment notes

- Use a production WSGI server (`gunicorn -w 2 -b 127.0.0.1:5000 wsgi:app` on
  Linux; waitress or IIS reverse proxy on Windows) behind HTTPS.
- MySQL must be provisioned separately; hosting platforms such as Render do
  not always include MySQL. Point `DB_*` at your database, and use a
  least-privilege MySQL user for the app.
- Set `FLASK_DEBUG=0`, a strong `SECRET_KEY`, a bcrypt hash for
  `ADMIN_PASSWORD`, and a Redis URL in `RATE_LIMIT_STORAGE_URL` when running
  more than one worker.
- Face recognition packages (`insightface`, `onnxruntime`) are heavy; verify
  the host has enough RAM/CPU before enabling `requirements-ai.txt`.

## Security and privacy

See `docs/SECURITY_PRIVACY.md` for implemented controls, DPDP/health-record
preparation items, consent and retention guidance, backups and incident
response. Technical controls alone are not legal or clinical compliance;
hospital management and legal/clinical advisors must review and approve a
real deployment.

## Known limitations

- Voice quality depends on the Groq Whisper / TTS quota; text input is the
  fallback.
- Account recovery is staff-assisted (no self-service email OTP).
- Face recognition is optional and not exercised by the default test run.
- Automated calls depend on the external CallGate Android device.
