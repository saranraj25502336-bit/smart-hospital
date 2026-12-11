-- ============================================================
-- MIGRATION 007: Automatic phone calls through CallGate
-- Idempotent. Target: MySQL / MariaDB 10.4+
-- Stores one call job per approved appointment and keeps the
-- full attempt history. No credentials are stored here.
-- ============================================================

CREATE TABLE IF NOT EXISTS call_jobs (
  call_id INT AUTO_INCREMENT PRIMARY KEY,
  appointment_id INT NOT NULL,
  patient_id INT NULL,
  phone_number VARCHAR(20) NOT NULL,
  call_type VARCHAR(30) NOT NULL DEFAULT 'appointment_approved',
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  attempt_count INT NOT NULL DEFAULT 0,
  provider_response TEXT NULL,
  error_message VARCHAR(500) NULL,
  worker_token VARCHAR(64) NULL,
  last_attempt_at DATETIME NULL,
  next_attempt_at DATETIME NULL,
  started_at DATETIME NULL,
  completed_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_call_job (appointment_id, call_type),
  INDEX idx_call_status (status),
  INDEX idx_call_created (created_at),
  INDEX idx_call_patient (patient_id),
  CONSTRAINT fk_call_job_appointment FOREIGN KEY (appointment_id)
    REFERENCES appointments(appointment_id) ON DELETE CASCADE
);
