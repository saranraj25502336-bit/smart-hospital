# Receptionist Database Audit and Logical Fixes

Date: 2026-12-21. Read-only audit of the live `hospital_management` MySQL database.
No schema change was made and no production row was modified during the audit.
No migration was needed for the fixes below.

## 1. Database relationship map (actual)

```
patients (patient_id PK)
   │ 1
   ├──< appointments (appointment_id PK, patient_id FK, doctor_id FK,
   │                  appointment_date, appointment_time,
   │                  status ENUM pending|approved|rejected|completed|cancelled|rescheduled,
   │                  appointment_type, rescheduled_from)
   │         │ N
   │         └──> doctors (doctor_id PK, name, specialization,
   │                      available_days VARCHAR, available_time VARCHAR, is_active)
   │                  │ 1
   │                  ├──< doctor_schedules (week_day VARCHAR, start_time, end_time, is_active)
   │                  ├──< doctor_leaves (doctor_id, leave_date)
   │                  └──< doctor_departments (doctor_id, department_id)  legacy many-to-many
   │
   ├──< medical_records (patient_id, doctor_id, symptoms, diagnosis, prescription, ...)
   ├──< checkins -> queue_tokens -> queue_events
   ├──< notifications
   └──< patient_followups (appointment_id, doctor_id, department_id)

departments (department_id PK, name UNIQUE, is_active, operating_hours,
             doctor_id  <- authoritative "one doctor per department" link)
   │ 1
   └──< doctor_departments >── doctors  (legacy link kept in sync)

voice_booking_requests (request_id PK, appointment_id, actor_type, actor_id, status)
   -> idempotency record for appointment booking
```

Doctor -> department resolution uses two sources:
1. `departments.doctor_id` (authoritative in this app),
2. `doctor_departments` (legacy link).

Chatbot conversation state is not stored in MySQL. It lives in memory in
`services/voice_receptionist/conversation_service.py` (session key -> state).

## 2. Live data findings

- 8 doctors, 8 departments, 8 `doctor_departments` rows, all active.
- Every doctor has exactly one valid department; no bad FK rows; no multi-department doctor today (schema still allows many-to-many).
- `doctor_schedules` is EMPTY (0 rows) for all doctors. Real weekly availability is stored in `doctors.available_days` / `doctors.available_time`.
- `doctor_leaves` is empty.
- 11 appointments: 1 pending, 5 approved, 5 rejected. All are dated 2026-12-08..2026-12-17, which is in the past on 2026-12-21, yet 6 are still pending/approved.
- Duplicate active rows exist: doctor 4 on 2026-12-08 15:00 (2 approved), doctor 6 on 2026-12-09 10:00 (2 approved).
- No row currently uses status cancelled/completed/rescheduled; the ENUM supports them and `cancel_for_patient` writes `cancelled`.
- `medical_records`, `voice_booking_requests` are empty. `chatbot_training` exists (FAQ training data, not conversation history).
- Index `idx_appt_doctor_date` from migration 011 is not present in the live DB (only `idx_appt_doctor` and `patient_id` exist). Not required for these fixes; apply migration 011 if you want it.

## 3. Defects found and root causes

1. No centralized doctor -> department resolver. Tools returned only `specialization`, so the LLM could mention a doctor without a verified department or guess one.
2. `get_doctor_schedule` read `day_of_week`, but `doctor_schedules` has `week_day`. It also returned an empty schedule when `doctor_schedules` was empty, hiding the real `doctors.available_days/available_time` data.
3. `get_patient_appointments(include_past=False)` filtered only by status. Stale past pending/approved rows were reported as active/upcoming appointments.
4. `_execute_pending_action('book')` trusted the name from the tool payload/creation result instead of reading the committed row back from the database and verifying owner, doctor, status and department.
5. `cancel_for_patient` / `reschedule_for_patient` read the appointment back before the transaction commit on another connection, so the returned status could be stale.
6. `prepare_appointment_booking` had no way to resolve a doctor with several departments and no rule to flag a missing department.
7. Booking workflow states were not explicit. Success kept the history but did not record a completed workflow; aborting left stale booking fields.
8. `hospital_tz()` raised `ZoneInfoNotFoundError` on Windows when `tzdata` was not installed (fixed to fixed-IST fallback; `tzdata` is already in `requirements.txt`).

## 4. Fixes implemented

- `services/voice_receptionist/hospital_service.py`
  - `resolve_doctor_department(doctor_id, preferred_department_id)` — one resolver for all doctor/department context (context match -> single department -> ambiguous -> missing).
  - `format_doctor_label()` and `doctor_view()` — mandatory format `Dr. [Name] — [Verified Department]`, `data_issue` flags `doctor_department_missing` / `doctor_multiple_departments`, never invents a department.
  - `find_doctor()` tool for "Who is Dr. ...?" questions.
  - `get_doctors_by_department`, `get_doctor_schedule`, `get_available_slots` now include verified `display_name`, department fields and the real schedule source (`doctor_schedules`, else `doctors.available_days`). `week_day` bug fixed.
  - `get_hospital_information()` returns a verified facilities list.
- `services/voice_receptionist/appointment_service.py`
  - Every appointment carries `doctor_display_name`, department fields, `status`, `is_past`, `is_active`.
  - Upcoming = status pending/approved AND not past. Cancelled/rejected/completed/past rows appear only with `include_past=True`, with their real status.
  - `verify_saved_appointment()` reads the row back (owner, doctor, status). Used after book, cancel and reschedule; writes that fail verification are reported as failures.
- `services/voice_receptionist/conversation_service.py`
  - Explicit workflow steps (`processing`, `failed`, `idle`) and `last_completed`.
  - `mark_completed()` clears only temporary booking data and pending action; history is preserved.
- `services/voice_receptionist/ai_service.py`
  - Booking preparation resolves the department centrally; multiple departments -> `department_ambiguous` with a clarification request (no pending action stored); missing department -> flagged data issue, never guessed.
  - Confirmation message is built only from the verified database read-back and shows the real status (`pending` = awaiting doctor approval).
  - Abort clears only the workflow temporary state.
  - System prompt now enforces the doctor format, real status wording, ambiguity/missing-department rules, and topic switching after a completed workflow.
  - Offline fallback answers facilities and doctor questions from verified data.

## 5. Tests

- `tests/test_receptionist_scenarios.py` covers Scenarios A–H with records that match the real schema.
- `tests/test_voice_receptionist.py`: booking confirmation tests updated for the database read-back contract.
- `tests/test_voice_booking.py`: TTS tests pinned to the Google/browser paths (`_edge_tts` off) because `auto` now prefers edge-tts; one new test checks the edge auto selection.
- Result: `python -m pytest tests -q` -> 230 passed, 4 skipped.
- Live read-only check: doctor 1 resolves to Cardiology, label `Dr. Rajesh Sharma — Cardiology`; patient 1 has 0 upcoming appointments and 5 past rows with their real statuses.

## 6. Data cleanup (not applied)

Not required for the fixes and not run, because production rows must not be changed without approval. Recommended later, after a backup:
- Mark truly past pending/approved appointments as completed (or cancel them) so stale rows do not stay active.
- Remove the two duplicate active past rows for doctors 4 and 6 before adding a unique active-slot constraint.
