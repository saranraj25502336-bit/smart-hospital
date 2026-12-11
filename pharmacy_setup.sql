-- ============================================================
-- MediCare AI — Pharmacy module setup
-- Paste this whole file into phpMyAdmin > SQL (or mysql client).
-- Safe to run more than once. It never drops tables or data.
--
-- Use this only when the pharmacy tables are missing, for example
-- on a new server or a new database. Your current database already
-- has these tables and the starter data.
--
-- IMPORTANT: the base MediCare AI tables (patients, doctors,
-- appointments, departments, medical_records) must already exist.
-- ============================================================

CREATE DATABASE IF NOT EXISTS medicare_ai
  CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE medicare_ai;

-- 1) Patient allergy note -------------------------------------
ALTER TABLE patients
  ADD COLUMN IF NOT EXISTS allergies TEXT NULL;

-- 2) Pharmacist accounts ---------------------------------------
CREATE TABLE IF NOT EXISTS pharmacists (
  pharmacist_id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(100) NOT NULL UNIQUE,
  password VARCHAR(255) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 3) Medicine catalogue ----------------------------------------
CREATE TABLE IF NOT EXISTS medicines (
  medicine_id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  generic_name VARCHAR(150) NULL,
  brand_name VARCHAR(150) NULL,
  strength VARCHAR(50) NULL,
  dosage_form VARCHAR(50) NULL,
  reorder_level INT NOT NULL DEFAULT 20,
  storage_info VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_medicine (name, strength, dosage_form),
  INDEX idx_medicine_name (name)
);

-- 4) Batch stock -----------------------------------------------
CREATE TABLE IF NOT EXISTS medicine_batches (
  batch_id INT AUTO_INCREMENT PRIMARY KEY,
  medicine_id INT NOT NULL,
  batch_number VARCHAR(60) NOT NULL,
  expiry_date DATE NOT NULL,
  quantity_received INT NOT NULL DEFAULT 0,
  quantity_available INT NOT NULL DEFAULT 0,
  supplier VARCHAR(150) NULL,
  received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_batch (medicine_id, batch_number),
  FOREIGN KEY (medicine_id) REFERENCES medicines(medicine_id) ON DELETE CASCADE,
  INDEX idx_batch_expiry (expiry_date)
);

-- 5) Prescription header ---------------------------------------
CREATE TABLE IF NOT EXISTS prescriptions (
  prescription_id INT AUTO_INCREMENT PRIMARY KEY,
  prescription_no VARCHAR(30) NOT NULL UNIQUE,
  patient_id INT NOT NULL,
  doctor_id INT NULL,
  appointment_id INT NULL,
  department_id INT NULL,
  record_id INT NULL,
  chief_complaint TEXT NULL,
  symptoms TEXT NULL,
  diagnosis TEXT NULL,
  clinical_notes TEXT NULL,
  vitals_json TEXT NULL,
  follow_up_date DATE NULL,
  allergies_snapshot TEXT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
  idempotency_key VARCHAR(64) NULL UNIQUE,
  cancel_reason TEXT NULL,
  cancelled_by VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  finalized_at TIMESTAMP NULL,
  dispensed_at TIMESTAMP NULL,
  FOREIGN KEY (patient_id) REFERENCES patients(patient_id) ON DELETE CASCADE,
  FOREIGN KEY (doctor_id) REFERENCES doctors(doctor_id) ON DELETE SET NULL,
  FOREIGN KEY (appointment_id) REFERENCES appointments(appointment_id) ON DELETE SET NULL,
  FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE SET NULL,
  INDEX idx_rx_patient (patient_id),
  INDEX idx_rx_doctor (doctor_id),
  INDEX idx_rx_status (status),
  INDEX idx_rx_created (created_at)
);

-- 6) Prescription lines ----------------------------------------
CREATE TABLE IF NOT EXISTS prescription_items (
  item_id INT AUTO_INCREMENT PRIMARY KEY,
  prescription_id INT NOT NULL,
  medicine_id INT NULL,
  medicine_name VARCHAR(150) NOT NULL,
  strength VARCHAR(50) NULL,
  dosage VARCHAR(80) NULL,
  route VARCHAR(40) NULL,
  frequency VARCHAR(80) NULL,
  duration_days INT NULL,
  quantity INT NOT NULL DEFAULT 1,
  instructions TEXT NULL,
  notes TEXT NULL,
  dispensed_qty INT NOT NULL DEFAULT 0,
  FOREIGN KEY (prescription_id) REFERENCES prescriptions(prescription_id) ON DELETE CASCADE,
  FOREIGN KEY (medicine_id) REFERENCES medicines(medicine_id) ON DELETE SET NULL,
  INDEX idx_rx_items (prescription_id)
);

-- 7) Dispensing transactions -----------------------------------
CREATE TABLE IF NOT EXISTS dispensing_transactions (
  dispense_id INT AUTO_INCREMENT PRIMARY KEY,
  dispense_no VARCHAR(30) NOT NULL UNIQUE,
  prescription_id INT NOT NULL,
  patient_id INT NOT NULL,
  pharmacist_id INT NULL,
  pharmacist_name VARCHAR(100) NULL,
  verified_method VARCHAR(30) NULL,
  verified_with VARCHAR(60) NULL,
  idempotency_key VARCHAR(80) NULL UNIQUE,
  notes TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (prescription_id) REFERENCES prescriptions(prescription_id) ON DELETE CASCADE,
  FOREIGN KEY (patient_id) REFERENCES patients(patient_id) ON DELETE CASCADE,
  FOREIGN KEY (pharmacist_id) REFERENCES pharmacists(pharmacist_id) ON DELETE SET NULL,
  INDEX idx_dispense_rx (prescription_id)
);

CREATE TABLE IF NOT EXISTS dispensing_items (
  dispense_item_id INT AUTO_INCREMENT PRIMARY KEY,
  dispense_id INT NOT NULL,
  prescription_item_id INT NOT NULL,
  medicine_id INT NULL,
  batch_id INT NULL,
  quantity INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dispense_id) REFERENCES dispensing_transactions(dispense_id) ON DELETE CASCADE,
  FOREIGN KEY (prescription_item_id) REFERENCES prescription_items(item_id) ON DELETE CASCADE,
  FOREIGN KEY (medicine_id) REFERENCES medicines(medicine_id) ON DELETE SET NULL,
  FOREIGN KEY (batch_id) REFERENCES medicine_batches(batch_id) ON DELETE SET NULL,
  UNIQUE KEY uq_dispense_line (dispense_id, prescription_item_id)
);

-- 8) Stock ledger ----------------------------------------------
CREATE TABLE IF NOT EXISTS stock_transactions (
  txn_id INT AUTO_INCREMENT PRIMARY KEY,
  medicine_id INT NULL,
  batch_id INT NULL,
  change_qty INT NOT NULL,
  txn_type VARCHAR(20) NOT NULL,
  reference_type VARCHAR(30) NULL,
  reference_id VARCHAR(30) NULL,
  note VARCHAR(255) NULL,
  user_label VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (medicine_id) REFERENCES medicines(medicine_id) ON DELETE SET NULL,
  FOREIGN KEY (batch_id) REFERENCES medicine_batches(batch_id) ON DELETE SET NULL,
  INDEX idx_stock_medicine (medicine_id),
  INDEX idx_stock_created (created_at)
);

-- ============================================================
-- STARTER DATA
-- ============================================================

-- Default pharmacist: pharmacist@medicare.ai / pharmacy123
INSERT INTO pharmacists (name, email, password)
VALUES ('Chief Pharmacist', 'pharmacist@medicare.ai',
        '$2b$12$xd2aJ.Gb/t3wIYAT1mbk0uPh9FQtYpQ7UWXbX/m.ECvp6BXPHXA0C')
ON DUPLICATE KEY UPDATE name = VALUES(name);

-- Medicine catalogue
INSERT INTO medicines (name, generic_name, brand_name, strength, dosage_form, reorder_level, storage_info) VALUES
('Paracetamol', 'Acetaminophen', 'Calpol', '500 mg', 'Tablet', 100, 'Store below 30 C, dry place'),
('Paracetamol', 'Acetaminophen', 'Calpol', '650 mg', 'Tablet', 80, 'Store below 30 C, dry place'),
('Ibuprofen', 'Ibuprofen', 'Brufen', '400 mg', 'Tablet', 60, 'Store below 30 C'),
('Amoxicillin', 'Amoxicillin', 'Mox', '500 mg', 'Capsule', 50, 'Store below 25 C, dry place'),
('Azithromycin', 'Azithromycin', 'Azithral', '500 mg', 'Tablet', 40, 'Store below 30 C'),
('Cetirizine', 'Cetirizine', 'Cetzine', '10 mg', 'Tablet', 80, 'Store below 30 C'),
('Omeprazole', 'Omeprazole', 'Omez', '20 mg', 'Capsule', 60, 'Protect from moisture'),
('Metformin', 'Metformin', 'Glycomet', '500 mg', 'Tablet', 60, 'Store below 30 C'),
('Amlodipine', 'Amlodipine', 'Amlokind', '5 mg', 'Tablet', 50, 'Store below 30 C'),
('Atorvastatin', 'Atorvastatin', 'Atorva', '10 mg', 'Tablet', 40, 'Store below 30 C'),
('Salbutamol Syrup', 'Salbutamol', 'Asthalin', '2 mg/5 ml', 'Syrup', 25, 'Protect from light'),
('ORS Sachet', 'Oral rehydration salts', 'Electral', '20.5 g', 'Sachet', 100, 'Dry place, away from moisture'),
('Diclofenac', 'Diclofenac sodium', 'Voveran', '50 mg', 'Tablet', 40, 'Store below 30 C'),
('Pantoprazole', 'Pantoprazole', 'Pan', '40 mg', 'Tablet', 50, 'Store below 30 C')
ON DUPLICATE KEY UPDATE name = VALUES(name);

-- One starter batch (200 units) for every medicine that has no batch yet
INSERT INTO medicine_batches (medicine_id, batch_number, expiry_date, quantity_received, quantity_available, supplier)
SELECT m.medicine_id, CONCAT('B', m.medicine_id, '-2601'),
       DATE_ADD(CURDATE(), INTERVAL 18 MONTH), 200, 200, 'MediCare Central Store'
FROM medicines m
LEFT JOIN medicine_batches b ON b.medicine_id = m.medicine_id
WHERE b.batch_id IS NULL;

-- Done. Sign in at /pharmacy-login with pharmacist@medicare.ai / pharmacy123
