-- MIGRATION 010: remove the Exotel and Piper voice features
-- The automatic call now goes only through CallGate (migration 007).
-- Run once:  python migrations/run_migrations.py
-- Or:        mysql -u root -p medicare_ai < migrations/010_remove_exotel_and_voice.sql
--
-- DROP TABLE removes the old Exotel call log, the Exotel pause switch and the
-- voice recordings. Review the tables before you run this on a live database.

DROP TABLE IF EXISTS exotel_call_logs;
DROP TABLE IF EXISTS exotel_settings;
DROP TABLE IF EXISTS patient_communication_preferences;
DROP TABLE IF EXISTS voice_announcements;
DROP TABLE IF EXISTS voice_generation_jobs;
DROP TABLE IF EXISTS voice_announcement_templates;
