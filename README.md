# MediCare AI Hospital — Smart Patient Check-In & Rule-Based Appointment Routing

**Fast Patient Check-In and Smart Appointment Routing Using Rule-Based Algorithm in Healthcare**

A Flask + MySQL + InsightFace hospital management system with:
- Patient registration, biometric (face) enrollment and login
- Doctor / Admin dashboards, appointments, prescriptions, medical records
- **New:** Multilingual AI chatbot (Groq + Whisper voice, short bold answers)
- **New:** Smart patient check-in (Face / QR / Manual)
- **New:** Configurable rule-based routing engine (10 rules, admin toggleable)
- **New:** Department-wise smart queue with tokens (GEN-001, CARD-001, ...)
- **New:** Reception, Department, Admin Analytics and Patient live-queue pages
- **New:** Appointment QR tokens (single-use, hashed at rest), follow-ups, audit logs

## Quick start (XAMPP / local)

```bash
# 1. Database
mysql -u root < database.sql                 # schema + sample doctors
python migrations/run_migrations.py          # new tables, rules, doctor passwords

# 2. Install
pip install -r requirements.txt
pip install -r requirements-ai.txt   # only for face recognition (big, needs RAM)

# 3. Configure secrets -> copy .env.example to .env and fill in
#    (especially GROQ_API_KEY, SECRET_KEY, ADMIN_USERNAME/ADMIN_PASSWORD)

# 4. Run
python app.py
```

Default logins (CHANGE THEM in production):
| Role | Login | Password |
|---|---|---|
| Doctor | doctor_id 1 | doctor123 (per-doctor bcrypt) |
| Admin | admin | admin123 (env-based) |
| Patient | via registration | set during registration |

## Deploy on Render

The repo is ready for Render (blueprint + start command + database setup
script). Render does not host MySQL, so the database is hosted separately.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/saranraj25502336-bit/smart-hospital)

Full steps, in order: see [RENDER_DEPLOY.md](RENDER_DEPLOY.md).

Note: `requirements.txt` holds the web packages only. The face-recognition
packages are in `requirements-ai.txt` because they need build tools and
1 GB+ RAM. The free Render plan cannot run them.

## Key pages
| URL | Who | Purpose |
|---|---|---|
| `/` | public | Home + login overlays |
| `/register` | public | Patient registration + face enrollment |
| `/checkin` | staff | Face / QR / manual check-in kiosk |
| `/reception` | staff | Reception dashboard (search, check-in, routing, alerts) |
| `/department/<id>` | staff | Department queue console (call-next, consult, complete) |
| `/my-queue` | patient | Live queue tracking (own token only) |
| `/admin/departments` | admin | Department CRUD + doctor assignment + rule toggles |
| `/admin/analytics` | admin | Chart.js analytics from real DB data |
| `/appointment/<id>/qr` | patient/staff | Single-use check-in QR |
| `/pharmacy-login` | pharmacy staff | Pharmacy sign-in (pharmacist or admin) |
| `/pharmacy` | pharmacy | Pharmacy dashboard |
| `/pharmacy/prescriptions` | pharmacy | Prescription queue |
| `/pharmacy/collect` | pharmacy | Patient collection and dispensing |
| `/pharmacy/inventory` | pharmacy | Medicines and batch stock |
| `/pharmacy/history` | pharmacy | Dispensing history |
| `/pharmacy/reports` | pharmacy | Stock and dispensing reports |
| `/admin/pharmacists` | admin | Create and disable pharmacy accounts |
| `/calls` | admin, doctor | Automatic appointment call log |

## Automatic patient calls (CallGate)
When a doctor approves an appointment, MediCare AI creates one call job and
sends it to the Android phone running CallGate, which dials the patient number
with its own SIM. The result is stored and shown at `/calls`.

Set `CALLGATE_ENABLED=true` and the phone address in `.env`, then start the
worker: `python scripts/call_worker.py`. Full steps: `CALLGATE_SETUP.md`.
Tests: `python -m pytest tests/test_callgate.py tests/test_call_approval.py`.

## Pharmacy module
Prescriptions move through DRAFT -> PENDING_PHARMACY -> PREPARING -> READY_FOR_COLLECTION
-> PARTIALLY_DISPENSED -> DISPENSED. Stock is deducted only when the medicine is handed over.
Expired batches are blocked and every dispense is audited. Pharmacists use their own table;
the admin account can also open the pharmacy.

Setup: run `migrations/006_pharmacy_prescriptions.sql` (or paste `pharmacy_setup.sql`) once.
Default seeded pharmacist: `pharmacist@medicare.ai` / `pharmacy123`.
Workflow test: `python scripts/test_pharmacy_workflow.py`.

## New end-to-end acceptance flow (verified by tests)
Patient arrival → identified by face/QR/manual → appointment verified → check-in recorded
→ rule engine routes to department → queue token generated → department dashboard shows patient
→ doctor calls next → consultation → completed → queue advances. All decisions audited.

Run tests: `python tests/test_smart_checkin.py`

See also: `PROJECT_AUDIT.md`, `IMPLEMENTATION_PLAN.md`, `DATABASE_DOCUMENTATION.md`,
`API_DOCUMENTATION.md`, `SECURITY_DOCUMENTATION.md`, `TESTING_REPORT.md`, `DEPLOYMENT_GUIDE.md`.
