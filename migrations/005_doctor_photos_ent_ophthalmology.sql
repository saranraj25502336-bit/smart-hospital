-- ============================================================
-- MIGRATION 005: doctor profile photos + ENT / Ophthalmology coverage
-- Idempotent. Target: MySQL / MariaDB 10.4+
-- ============================================================
USE hospital_management;

-- Photo file name, relative to static/uploads/ (e.g. doctors/doctor_1.jpg)
ALTER TABLE doctors
  ADD COLUMN IF NOT EXISTS image VARCHAR(255) NULL;

-- The two departments that had no specialist
INSERT INTO doctors (name, specialization, email, phone, available_days, available_time)
SELECT 'Dr. Meera Iyer', 'ENT Specialist', 'meera.iyer@hospital.com', '9876500011',
       'Monday,Tuesday,Wednesday,Thursday,Friday', '09:00-17:00'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM doctors WHERE email = 'meera.iyer@hospital.com');

INSERT INTO doctors (name, specialization, email, phone, available_days, available_time)
SELECT 'Dr. Arjun Nair', 'Ophthalmologist', 'arjun.nair@hospital.com', '9876500012',
       'Monday,Tuesday,Wednesday,Thursday,Friday', '09:00-17:00'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM doctors WHERE email = 'arjun.nair@hospital.com');

-- One doctor per department: fill the two empty ones
UPDATE departments dep
JOIN doctors doc ON doc.email = 'meera.iyer@hospital.com'
SET dep.doctor_id = doc.doctor_id
WHERE dep.name = 'ENT' AND dep.doctor_id IS NULL;

UPDATE departments dep
JOIN doctors doc ON doc.email = 'arjun.nair@hospital.com'
SET dep.doctor_id = doc.doctor_id
WHERE dep.name = 'Ophthalmology' AND dep.doctor_id IS NULL;

-- Keep the legacy link table in sync (exactly one row per department)
DELETE dd FROM doctor_departments dd
JOIN departments dep ON dep.department_id = dd.department_id
WHERE dep.doctor_id IS NOT NULL AND dd.doctor_id <> dep.doctor_id;

INSERT IGNORE INTO doctor_departments (doctor_id, department_id)
SELECT doctor_id, department_id FROM departments WHERE doctor_id IS NOT NULL;

-- Existing tokens inherit the doctor who serves their department
UPDATE queue_tokens qt
JOIN departments dep ON dep.department_id = qt.department_id
SET qt.doctor_id = dep.doctor_id
WHERE qt.doctor_id IS NULL AND dep.doctor_id IS NOT NULL;

-- Sample profile photos (files: static/uploads/doctors/doctor_<id>.jpg)
UPDATE doctors SET image = 'doctors/doctor_1.jpg' WHERE email = 'rajesh.sharma@hospital.com' AND image IS NULL;
UPDATE doctors SET image = 'doctors/doctor_2.jpg' WHERE email = 'priya.patel@hospital.com' AND image IS NULL;
UPDATE doctors SET image = 'doctors/doctor_3.jpg' WHERE email = 'amit.verma@hospital.com' AND image IS NULL;
UPDATE doctors SET image = 'doctors/doctor_4.jpg' WHERE email = 'sunita.reddy@hospital.com' AND image IS NULL;
UPDATE doctors SET image = 'doctors/doctor_5.jpg' WHERE email = 'vikram.singh@hospital.com' AND image IS NULL;
UPDATE doctors SET image = 'doctors/doctor_6.jpg' WHERE email = 'ananya.gupta@hospital.com' AND image IS NULL;
UPDATE doctors SET image = 'doctors/doctor_7.jpg' WHERE email = 'meera.iyer@hospital.com' AND image IS NULL;
UPDATE doctors SET image = 'doctors/doctor_8.jpg' WHERE email = 'arjun.nair@hospital.com' AND image IS NULL;
