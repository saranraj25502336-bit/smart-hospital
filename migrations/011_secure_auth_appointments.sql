-- 011: Secure patient authentication + appointment lifecycle + doctor leave
-- Safe to run more than once (run_migrations.py ignores already-applied parts).
-- No data is deleted and no existing record is reset.

-- 1) Appointment statuses used by the shared appointment service
--    (pending, approved, rejected, completed, cancelled, rescheduled).
ALTER TABLE appointments
  MODIFY COLUMN status ENUM('pending','approved','rejected','completed','cancelled','rescheduled')
  NOT NULL DEFAULT 'pending';

-- 2) Doctor unavailable dates (leave). Checked before a slot is offered or booked.
CREATE TABLE IF NOT EXISTS doctor_leaves (
  leave_id INT AUTO_INCREMENT PRIMARY KEY,
  doctor_id INT NOT NULL,
  leave_date DATE NOT NULL,
  reason VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_doctor_leave (doctor_id, leave_date),
  FOREIGN KEY (doctor_id) REFERENCES doctors(doctor_id) ON DELETE CASCADE
);

-- 3) Patient password column must exist for password login.
ALTER TABLE patients ADD COLUMN IF NOT EXISTS password VARCHAR(255) NULL;

-- 4) Index to make slot conflict checks fast.
CREATE INDEX idx_appt_doctor_date ON appointments (doctor_id, appointment_date, status);

-- ROLLBACK (run manually only when you must undo this migration):
-- DROP INDEX idx_appt_doctor_date ON appointments;
-- DROP TABLE IF EXISTS doctor_leaves;
-- ALTER TABLE appointments
--   MODIFY COLUMN status ENUM('pending','approved','rejected','completed') NOT NULL DEFAULT 'pending';
