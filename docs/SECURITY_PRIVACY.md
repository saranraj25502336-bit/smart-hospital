# Security, Privacy and Data Protection Notes

This document describes what the application implements and what a hospital
still has to decide or approve before real patient use. Technical controls do
not by themselves make a deployment legally compliant.

## Authentication and access control

- Patients register with name, age, phone, email and a password (8-128 chars).
  Passwords are stored only as bcrypt hashes.
- Patient login (`POST /manual-login` or `/patient-login`) needs the patient ID
  or email **and** the password. It is rate limited (10 requests/minute).
  Failed logins return a generic message.
- Session cookies are `HttpOnly`, `SameSite=Lax` and `Secure` when `FLASK_DEBUG=0`.
- Every login clears and rebuilds the session (session-fixation protection).
- Staff roles: Admin, Reception/Doctor (staff sessions), Pharmacist, Patient.
  Permissions are checked in backend routes and services:
  - patient data routes only allow the owner patient, an assigned doctor, or admin;
  - doctor appointment status changes only allow the doctor on that appointment;
  - prescriptions require the signed-in doctor and an accessible patient;
  - admin sections require `admin_logged_in`;
  - pharmacy routes require a pharmacist session.
- Staff can reset a patient password through
  `POST /api/reception/patients/<id>/reset-password` (staff session + CSRF).
  This is the account-recovery path. The action is written to `audit_logs`.
- Face recognition login remains optional. It is never required for booking,
  check-in or login. If a hospital wants password-only login, disable
  `/face-login` at the proxy or by policy.

## Appointment integrity

- One shared service (`services/appointments.py`) validates every booking for
  both the normal form and the voice receptionist.
- Validation checks doctor active state, working schedule (`doctor_schedules`
  or `doctors.available_days/available_time`), slot alignment, past dates/times,
  doctor leave (`doctor_leaves`), and existing pending/approved bookings.
- Booking runs in one MySQL transaction with row locks and a unique
  idempotency key (`voice_booking_requests`), so two requests cannot both claim
  the same slot.
- Patients can cancel or reschedule only their own pending/approved
  appointments. Cancelling revokes open QR tokens.
- Doctor leave dates are managed by admin through
  `POST /api/admin/doctors/<id>/leave` and
  `DELETE /api/admin/doctors/<id>/leave/<YYYY-MM-DD>`.

## Voice receptionist

- The voice API requires an authenticated patient session. Anonymous calls
  return `401 login_required`.
- Patient identity always comes from the server-side session. Names, phone
  numbers or patient IDs spoken in the audio are ignored for identity.
- Conversation state is bound to the authenticated patient and discarded when
  another patient uses the same browser session.
- The LLM only extracts structured fields (department, doctor, date, time,
  intent). Departments, doctors, availability, slots and booking confirmation
  come from MySQL. A booking is reported as successful only after the database
  commit, and the appointment is read back.
- Audio is sent to Groq Whisper in memory and is not stored on disk by the app.
  TTS keys (Google/ElevenLabs) stay in server environment variables. Without
  keys, the browser speech engine is used and text input always works.
- External services: Groq (free tier with rate limits), Google Cloud TTS or
  ElevenLabs (paid tiers may apply). If a provider fails, the assistant falls
  back to text.

## Other controls

- All SQL uses parameterised queries.
- CSRF tokens are required on state-changing routes (header `X-CSRF-Token` or
  `csrf_token` field).
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, Content-Security-Policy.
- Uploads are restricted to JPG/PNG, max 5 MB, stored with server-generated
  names; patient photos are served only to the owner or staff.
- Rate limiting uses Flask-Limiter (memory storage by default; use Redis in
  production with more than one worker).
- Secrets are read from environment variables only. `.env` is gitignored.
- Errors shown to users are generic; details go to server logs without patient
  values.

## Data protection guidance (India / DPDP and healthcare records)

The hospital must define and get approval for:

1. **Lawful basis and consent**: notice to patients on what data is collected
   (identity, contact, health records, optional face photo), why, and for how
   long. Consent records must be kept by the hospital.
2. **Purpose limitation**: voice recordings are not stored; transcripts are
   processed to create the appointment and the conversation state expires
   (default 30 minutes, `VOICE_BOOKING_STATE_TTL`).
3. **Data retention and deletion**: patient records, prescriptions and audit
   logs need retention periods set by hospital policy and applicable medical
   record rules. The app keeps audit logs; define a scheduled cleanup or
   archival job that matches hospital policy.
4. **Access reviews**: review admin, doctor, reception and pharmacist accounts
   regularly; remove leavers; keep per-role least privilege.
5. **Backups**: take regular MySQL backups (see `scripts/backup.sh`), encrypt
   them, test restores, and keep them in a location approved by the hospital.
6. **Incident response**: define who to contact, how to isolate an account,
   and how to notify affected patients within required timelines.
7. **Grievance handling**: publish a contact for data requests and complaints.
8. **Security hardening for production**: HTTPS at the reverse proxy, unique
   strong `SECRET_KEY`, bcrypt admin password hash, MySQL user with
   least-privilege grants, Redis for rate limiting, and restricted network
   access to the database.

This repository implements technical safeguards only. It does **not** claim
legal, regulatory or clinical compliance. Production use requires review and
sign-off by the hospital's management, security personnel, and clinical and
legal advisors, including assessment under the DPDP Act/framework and
applicable medical record rules.
