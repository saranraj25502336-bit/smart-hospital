-- ============================================================
-- MIGRATION 004: one doctor per department (single-doctor routing)
-- Idempotent. Target: MySQL / MariaDB 10.4+
-- ============================================================
USE hospital_management;

-- The authoritative department -> doctor link (exactly one doctor per department)
ALTER TABLE departments
  ADD COLUMN IF NOT EXISTS doctor_id INT NULL;

-- Backfill from the legacy many-to-many link (oldest doctor wins)
UPDATE departments dep
SET dep.doctor_id = (
  SELECT MIN(dd.doctor_id) FROM doctor_departments dd
  WHERE dd.department_id = dep.department_id
)
WHERE dep.doctor_id IS NULL;

-- Seed by matching specialization -> department name for anything still empty.
-- Prefix match (not substring): 'Orthopedic' must never match 'Ped' for Paediatrics.
UPDATE departments dep
JOIN doctors doc ON doc.specialization LIKE CONCAT(CASE dep.name
    WHEN 'General Medicine' THEN 'General'
    WHEN 'Cardiology'      THEN 'Cardi'
    WHEN 'Orthopaedics'    THEN 'Ortho'
    WHEN 'Paediatrics'     THEN 'Pediatric'
    WHEN 'Neurology'       THEN 'Neurolog'
    WHEN 'Dermatology'     THEN 'Dermatolog'
    WHEN 'ENT'             THEN 'Otolaryng'
    WHEN 'Ophthalmology'   THEN 'Ophthalm'
    ELSE '__no_match__' END, '%')
SET dep.doctor_id = doc.doctor_id
WHERE dep.doctor_id IS NULL;

-- Keep the legacy link table in sync: one row per department, matching doctor_id
DELETE dd FROM doctor_departments dd
JOIN departments dep ON dep.department_id = dd.department_id
WHERE dep.doctor_id IS NOT NULL AND dd.doctor_id <> dep.doctor_id;

INSERT IGNORE INTO doctor_departments (doctor_id, department_id)
SELECT doctor_id, department_id FROM departments WHERE doctor_id IS NOT NULL;
