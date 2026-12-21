# -*- coding: utf-8 -*-
"""Tests for the public, patient-facing voice appointment booking assistant.

These are automated unit/API tests with fake repositories and mocked HTTP.
They do NOT claim that a real Groq, TTS or MySQL/TiDB call succeeded.
Live integration checks are separate (see VOICE_BOOKING_SETUP.md).
"""

import io
import json
from datetime import date, datetime, timedelta
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

import pytest
import requests

from modules import voice_booking_core as core
from modules.voice_booking_core import (
    RepoError, VoiceBookingEngine, available_slots, fallback_extract,
    format_date, format_time, match_department, match_doctors, msg,
    normalize_time, resolve_date_text, sanitize_extraction,
)


# ---------------------------------------------------------------------------
# Fakes
# ---------------------------------------------------------------------------
class FakeRepo:
    def __init__(self):
        self.departments_data = [
            {'department_id': 2, 'name': 'Cardiology', 'doctor_id': 1,
             'doctor_name': 'Dr. Rajesh Sharma', 'specialization': 'Cardiologist',
             'doctor_active': 1},
            {'department_id': 1, 'name': 'General Medicine', 'doctor_id': 5,
             'doctor_name': 'Dr. Vikram Singh', 'specialization': 'General Physician',
             'doctor_active': 1},
            {'department_id': 6, 'name': 'Dermatology', 'doctor_id': None,
             'doctor_name': None, 'specialization': None, 'doctor_active': None},
        ]
        self.doctors_data = [
            {'doctor_id': 1, 'name': 'Dr. Rajesh Sharma', 'specialization': 'Cardiologist',
             'available_days': 'Monday,Tuesday,Wednesday,Thursday,Friday',
             'available_time': '09:00-12:00', 'is_active': 1, 'department_id': 2},
            {'doctor_id': 5, 'name': 'Dr. Vikram Singh', 'specialization': 'General Physician',
             'available_days': 'Monday,Tuesday,Wednesday,Thursday,Friday',
             'available_time': '09:00-13:00', 'is_active': 1, 'department_id': 1},
        ]
        self.confirmations = []
        self.confirm_result = True
        self.patients = [
            {'patient_id': 1025, 'name': 'Saran', 'age': 30, 'phone_last4': '4321'},
            {'patient_id': 1026, 'name': 'Saran Kumar', 'age': 41, 'phone_last4': '9999'},
            {'patient_id': 1030, 'name': 'Meena', 'age': 27, 'phone_last4': '1111'},
        ]
        self.schedules_map = {}
        self.booked_map = {}
        self.appointments = {}
        self.next_appointment_id = 501
        self.book_error = None
        self.raise_db = False
        self.book_calls = []
        self.requests = {}

    def departments(self):
        if self.raise_db:
            raise RepoError('down')
        return self.departments_data

    def doctors(self):
        if self.raise_db:
            raise RepoError('down')
        return self.doctors_data

    def find_patients(self, patient_id=None, name=None, phone=None, phone_last4=None):
        if self.raise_db:
            raise RepoError('down')
        if patient_id is not None:
            return [p for p in self.patients if str(p['patient_id']) == str(patient_id)]
        if phone:
            digits = str(phone)[-10:]
            if name:
                return [p for p in self.patients if name.lower() in p['name'].lower()
                        and (p['phone_last4'] == digits[-4:] or p['phone_last4'] in digits)]
            return [p for p in self.patients if p['phone_last4'] in digits]
        if phone_last4:
            p4 = str(phone_last4)[-4:]
            rows = [p for p in self.patients if p['phone_last4'] == p4]
            if name:
                rows = [p for p in rows if name.lower() in p['name'].lower()]
            return rows
        if name:
            return [p for p in self.patients if name.lower() in p['name'].lower()]
        return []

    def schedules(self, doctor_id):
        return self.schedules_map.get(doctor_id, [])

    def booked_times(self, doctor_id, date_str):
        if self.raise_db:
            raise RepoError('down')
        return self.booked_map.get((doctor_id, date_str), [])

    def book(self, patient_id, doctor_id, appointment_date, appointment_time,
             actor_type, actor_id, request_id):
        self.book_calls.append({
            'patient_id': patient_id, 'doctor_id': doctor_id,
            'date': appointment_date, 'time': appointment_time,
            'actor_type': actor_type, 'actor_id': actor_id, 'request_id': request_id,
        })
        if self.book_error:
            return {'ok': False, 'error': self.book_error}
        if request_id in self.requests:
            return {'ok': True, 'duplicate': True, 'appointment_id': self.requests[request_id]}
        if appointment_time in self.booked_map.get((doctor_id, appointment_date), []):
            # Another booking already holds this slot.
            return {'ok': False, 'error': 'slot_taken'}
        appointment_id = self.next_appointment_id
        self.next_appointment_id += 1
        self.requests[request_id] = appointment_id
        patient = next((p for p in self.patients if p['patient_id'] == patient_id), {})
        doctor = next((d for d in self.doctors_data if d['doctor_id'] == doctor_id), {})
        self.appointments[appointment_id] = {
            'appointment_id': appointment_id, 'patient_id': patient_id,
            'patient_name': patient.get('name'), 'doctor_id': doctor_id,
            'doctor_name': doctor.get('name'), 'appointment_date': appointment_date,
            'appointment_time': appointment_time, 'status': 'pending',
        }
        self.booked_map.setdefault((doctor_id, appointment_date), []).append(appointment_time)
        return {'ok': True, 'duplicate': False, 'appointment_id': appointment_id}

    def appointment(self, appointment_id):
        return self.appointments.get(appointment_id)

    def send_confirmation(self, patient_id, appointment_data):
        self.confirmations.append({'patient_id': patient_id, 'appointment': dict(appointment_data or {})})
        return bool(self.confirm_result)


class ScriptedExtractor:
    """Maps the receptionist utterance to the same JSON a LLM would return."""

    def __init__(self, script):
        self.script = script
        self.calls = []

    def extract(self, text, ctx):
        self.calls.append(text)
        for key, value in self.script.items():
            if key.lower() in (text or '').lower():
                return dict(value)
        return {'intent': 'provide_info'}


AUTH_PATIENT = {'patient_id': 1030, 'name': 'Meena'}


def _today():
    return datetime.now(ZoneInfo('Asia/Kolkata')).date()


def _next_weekday(target=0, days_ahead=1):
    d = _today() + timedelta(days=days_ahead)
    while d.weekday() != target:
        d += timedelta(days=1)
    return d


def _tomorrow_weekday():
    d = _today() + timedelta(days=1)
    while d.weekday() > 4:
        d += timedelta(days=1)
    return d


def _run(engine, state, said, expect_lang=None, patient=None):
    return engine.handle_turn(state, said, 'en' if expect_lang is None else expect_lang,
                              patient=patient or AUTH_PATIENT)


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------
class TestDateTimeHelpers:
    def test_normalize_time_variants(self):
        assert normalize_time('10 am') == '10:00'
        assert normalize_time('10:30 pm') == '22:30'
        assert normalize_time('12 am') == '00:00'
        assert normalize_time('12 pm') == '12:00'
        assert normalize_time('15:45') == '15:45'
        assert normalize_time('garbage') is None

    def test_resolve_date_relative(self):
        today = date(2026, 12, 16)  # Wednesday
        assert resolve_date_text('tomorrow', today) == (date(2026, 12, 17), False)
        assert resolve_date_text('today', today) == (date(2026, 12, 16), False)
        assert resolve_date_text('20 December', today) == (date(2026, 12, 20), False)
        # weekday only -> ambiguous, must be confirmed
        d, amb = resolve_date_text('next Friday', today)
        assert d == date(2026, 12, 18) and amb is True
        d, amb = resolve_date_text('Friday', today)
        assert d == date(2026, 12, 18) and amb is True
        assert resolve_date_text('2026-12-21', today) == (date(2026, 12, 21), False)

    def test_format_date_and_time_tamil(self):
        d = date(2026, 12, 18)
        assert '18' in format_date('ta', d) and 'டிசம்பர்' in format_date('ta', d)
        assert 'December' in format_date('en', d)
        assert format_time('en', '10:00') == '10:00 AM'
        assert format_time('en', '15:30') == '3:30 PM'
        assert 'காலை' in format_time('ta', '10:00')
        assert 'மாலை' in format_time('ta', '18:00')

    def test_department_and_doctor_matching(self):
        deps = [{'department_id': 2, 'name': 'Cardiology'}, {'department_id': 4, 'name': 'Paediatrics'}]
        assert match_department('heart doctor', deps)['name'] == 'Cardiology'
        assert match_department('child', deps)['name'] == 'Paediatrics'
        assert match_department('unknown', deps) is None
        docs = [{'doctor_id': 1, 'name': 'Dr. Rajesh Sharma'}, {'doctor_id': 5, 'name': 'Dr. Vikram Singh'}]
        assert match_doctors('Rajesh', docs)[0]['doctor_id'] == 1
        assert match_doctors('doctor vikram', docs)[0]['doctor_id'] == 5

    def test_slots_use_schedule_and_remove_booked_and_past(self):
        doctor = {'available_days': 'Monday,Tuesday,Wednesday,Thursday,Friday',
                  'available_time': '09:00-11:00'}
        d = _next_weekday(0)  # Monday in the future
        now = datetime.combine(_today(), datetime.min.time()).replace(hour=8)
        slots = available_slots(doctor, [], d, ['09:30'], now, 30)
        assert slots == ['09:00', '10:00', '10:30']
        # doctor_schedules row wins over doctors.available_time
        rows = [{'week_day': 'Monday', 'start_time': '10:00:00', 'end_time': '12:00:00'}]
        assert available_slots(doctor, rows, d, [], now, 30) == ['10:00', '10:30', '11:00', '11:30']
        # Sunday is not a working day
        sunday = _next_weekday(6)
        assert available_slots(doctor, [], sunday, [], now, 30) == []
        # today's past slots are not offered
        today_monday = now  # not necessarily Monday; test with explicit now on same weekday
        d_work = _next_weekday(0)
        now_on_day = datetime.combine(d_work, datetime.min.time()).replace(hour=9, minute=30)
        assert available_slots(doctor, [], d_work, [], now_on_day, 30) == ['10:00', '10:30']

    def test_sanitize_extraction_rejects_bad_types(self):
        clean = sanitize_extraction({
            'intent': 'confirm', 'patient_id': '12ab', 'time': '10:99',
            'date': 'not-a-date', 'phone_last4': '12', 'department': 'X' * 500,
        })
        assert clean == {'intent': 'confirm', 'department': 'X' * 80}
        assert sanitize_extraction('not a dict') == {}


# ---------------------------------------------------------------------------
# Conversation engine
# ---------------------------------------------------------------------------
class TestConversationEngine:
    def _engine(self, repo, script=None):
        return VoiceBookingEngine(repo, ScriptedExtractor(script or {}))

    def _say(self, engine, state, text, ext=None, lang='en', patient=None):
        extractor = ScriptedExtractor(ext) if ext else None
        patient_arg = AUTH_PATIENT if patient is None else patient
        return engine.handle_turn(state, text, lang, extractor=extractor, patient=patient_arg)

    def _to_confirm(self, engine, repo, name='Meena'):
        d = _tomorrow_weekday()
        r = self._say(engine, {}, f'Book {name} Cardiology tomorrow', {
            name.lower(): {'intent': 'provide_info', 'patient_name': name,
                           'department': 'Cardiology', 'date': d.isoformat()}})
        slot = r['state']['offered_slots'][0]
        return r, slot, self._say(engine, r['state'], slot, {
            slot: {'intent': 'provide_info', 'time': slot}})

    def test_public_flow_direct_booking_english_no_otp(self):
        repo = FakeRepo()
        d = _tomorrow_weekday()
        repo.booked_map[(1, d.isoformat())] = ['10:00']
        engine = self._engine(repo)
        r = self._say(engine, {}, 'Book an appointment for Meena in Cardiology tomorrow morning',
                      {'meena': {'intent': 'provide_info', 'patient_name': 'Meena',
                                 'department': 'Cardiology', 'date': d.isoformat()}})
        # Identity comes from the authenticated session, not from the speech.
        assert r['stage'] == 'time'
        assert r['state']['verified'] is True and r['state']['patient']['patient_id'] == 1030
        assert r['state']['auth_patient_id'] == 1030
        assert repo.book_calls == []
        r3 = self._say(engine, r['state'], '10 AM', {'10 am': {'intent': 'provide_info', 'time': '10:00'}})
        # 10:00 is already booked, so the engine offers real free slots.
        assert r3['code'] == 'time_not_available' and r3['state']['time'] is None
        r4 = self._say(engine, r3['state'], '11 AM', {'11 am': {'intent': 'provide_info', 'time': '11:00'}})
        assert r4['stage'] == 'confirm' and '11' in r4['reply']
        assert repo.book_calls == []
        r5 = self._say(engine, r4['state'], 'Yes, confirm', {'yes': {'intent': 'confirm'}})
        assert r5['code'] == 'booked' and r5['done'] is True
        assert r5['booking']['appointment_id'] == 501
        assert r5['booking']['patient_id'] == 1030 and r5['booking']['time'] == '11:00'
        call = repo.book_calls[-1]
        assert call['actor_type'] == 'patient_voice' and call['actor_id'] == '1030'
        assert call['patient_id'] == 1030
        assert len(repo.confirmations) == 1 and repo.confirmations[0]['patient_id'] == 1030
        assert 'confirmation has been sent' in r5['reply']

    def test_confirmation_send_failure_still_reports_booking(self):
        repo = FakeRepo()
        repo.confirm_result = False
        d = _tomorrow_weekday()
        repo.booked_map[(1, d.isoformat())] = ['09:00', '10:00', '11:00', '12:00']
        engine = self._engine(repo)
        state = self._say(engine, {}, 'Meena', {'meena': {'intent': 'provide_info', 'patient_name': 'Meena'}})['state']
        r = self._say(engine, state, 'Cardiology tomorrow', {
            'cardiology': {'intent': 'provide_info', 'department': 'Cardiology', 'date': d.isoformat()}})
        assert r['stage'] == 'time' and r['state']['offered_slots']
        slot = r['state']['offered_slots'][-1]
        r2 = self._say(engine, r['state'], slot, {slot: {'intent': 'provide_info', 'time': slot}})
        r3 = self._say(engine, r2['state'], 'yes', {'yes': {'intent': 'confirm'}})
        assert r3['code'] == 'booked'
        assert 'confirmation has been sent' not in r3['reply']

    def test_login_required_when_no_authenticated_patient(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r = self._say(engine, {}, 'Cardiology tomorrow', {
            'cardiology': {'intent': 'provide_info', 'department': 'Cardiology'}}, patient=None) \
            if False else engine.handle_turn({}, 'Cardiology tomorrow', 'en', patient=None)
        assert r['code'] == 'login_required'
        assert r['stage'] == 'login'
        assert repo.book_calls == []
        assert engine.start('en', patient=None)['code'] == 'login_required'

    def test_spoken_name_or_patient_id_cannot_change_identity(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r = self._say(engine, {}, 'I am Saran Kumar patient id 1026', {
            'saran': {'intent': 'provide_info', 'patient_name': 'Saran Kumar',
                      'patient_id': '1026', 'phone': '9999999999', 'phone_last4': '9999'}})
        # The session patient stays Meena (1030); speech identity is ignored.
        assert r['state']['patient']['patient_id'] == 1030
        assert r['state']['auth_patient_id'] == 1030
        assert r['state']['verified'] is True

    def test_state_from_another_patient_is_discarded(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        d = _tomorrow_weekday()
        r = self._say(engine, {}, 'Cardiology tomorrow', {
            'cardiology': {'intent': 'provide_info', 'department': 'Cardiology',
                           'date': d.isoformat()}})
        assert r['state']['auth_patient_id'] == 1030 and r['state']['department_id']
        # Another signed-in patient reuses the stored state: it must reset and
        # never keep the first patient's selection.
        other = {'patient_id': 1025, 'name': 'Saran'}
        r2 = self._say(engine, r['state'], 'hello', {}, patient=other)
        assert r2['state']['auth_patient_id'] == 1025
        assert r2['state']['patient']['patient_id'] == 1025
        assert r2['state']['department_id'] is None
        assert repo.book_calls == []

    def test_start_with_authenticated_patient_asks_department(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r = engine.start('en', patient=AUTH_PATIENT)
        assert r['stage'] == 'department' and r['state']['verified'] is True
        assert r['state']['patient']['patient_id'] == 1030
        assert 'Cardiology' in r['reply']

    def test_tamil_booking_flow(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        d = _tomorrow_weekday()
        r = engine.start('ta', patient=AUTH_PATIENT)
        assert r['reply_lang'] == 'ta' and r['stage'] == 'department'
        r3 = engine.handle_turn(r['state'], 'இதயவியல் நாளை', 'ta', patient=AUTH_PATIENT,
                               extractor=ScriptedExtractor({
                                   'இதய': {'intent': 'provide_info', 'department': 'Cardiology', 'date': d.isoformat()}}))
        assert r3['reply_lang'] == 'ta' and r3['stage'] == 'time' and r3['state']['offered_slots']
        slot = r3['state']['offered_slots'][0]
        r4 = engine.handle_turn(r3['state'], slot, 'ta', patient=AUTH_PATIENT,
                                extractor=ScriptedExtractor({
                                    slot: {'intent': 'provide_info', 'time': slot}}))
        assert r4['stage'] == 'confirm' and r4['reply_lang'] == 'ta'
        r5 = engine.handle_turn(r4['state'], 'ஆம் உறுதி', 'ta', patient=AUTH_PATIENT,
                                extractor=ScriptedExtractor({'ஆம்': {'intent': 'confirm'}}))
        assert r5['code'] == 'booked' and r5['reply_lang'] == 'ta'
        assert 'சந்திப்பு' in r5['reply']

    def test_ambiguous_date_must_be_confirmed(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        state = self._say(engine, {}, 'Meena', {'meena': {'intent': 'provide_info', 'patient_name': 'Meena'}})['state']
        d = _tomorrow_weekday()
        r = self._say(engine, state, 'Cardiology', {
            'cardiology': {'intent': 'provide_info', 'department': 'Cardiology', 'date': d.isoformat(),
                           'date_is_ambiguous': True}})
        assert r['stage'] == 'date' and r['state']['date'] == d.isoformat()
        r2 = self._say(engine, r['state'], 'no', {'no': {'intent': 'deny'}})
        assert r2['state']['date'] is None
        r3 = self._say(engine, r2['state'], 'tomorrow', {
            'tomorrow': {'intent': 'provide_info', 'date': d.isoformat(), 'date_is_ambiguous': True}})
        r4 = self._say(engine, r3['state'], 'yes', {'yes': {'intent': 'confirm'}})
        assert r4['state']['date_pending'] is False and r4['state']['date'] == d.isoformat()

    def test_past_and_too_far_dates_rejected(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        state = self._say(engine, {}, 'Meena', {'meena': {'intent': 'provide_info', 'patient_name': 'Meena'}})['state']
        r = self._say(engine, state, 'Cardiology yesterday', {
            'cardiology': {'intent': 'provide_info', 'department': 'Cardiology',
                           'date': (_today() - timedelta(days=1)).isoformat()}})
        assert r['code'] is None and 'past' in r['reply'].lower() and r['state']['date'] is None
        far = (_today() + timedelta(days=90)).isoformat()
        r2 = self._say(engine, r['state'], 'Cardiology ' + far, {
            'cardiology': {'intent': 'provide_info', 'department': 'Cardiology', 'date': far}})
        assert 'days ahead' in r2['reply'].lower() and r2['state']['date'] is None

    def test_non_working_day_offers_next_dates(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        state = self._say(engine, {}, 'Meena', {'meena': {'intent': 'provide_info', 'patient_name': 'Meena'}})['state']
        sunday = _next_weekday(6, 1)
        r = self._say(engine, state, 'Cardiology Sunday', {
            'cardiology': {'intent': 'provide_info', 'department': 'Cardiology', 'date': sunday.isoformat()}})
        assert 'not available' in r['reply'].lower() and r['state']['date'] is None
        assert r['stage'] == 'date'

    def test_department_without_doctor(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        state = self._say(engine, {}, 'Meena', {'meena': {'intent': 'provide_info', 'patient_name': 'Meena'}})['state']
        r = self._say(engine, state, 'Dermatology', {
            'dermatology': {'intent': 'provide_info', 'department': 'Dermatology'}})
        assert 'no doctor' in r['reply'].lower() and r['state']['department_id'] is None

    def test_department_with_multiple_doctors_asks_doctor(self):
        repo = FakeRepo()
        repo.departments_data[0]['doctor_id'] = None
        repo.departments_data[0]['doctor_active'] = None
        repo.doctors_data.append({
            'doctor_id': 2, 'name': 'Dr. Anitha Rao', 'specialization': 'Cardiologist',
            'available_days': 'Monday,Tuesday,Wednesday,Thursday,Friday',
            'available_time': '09:00-12:00', 'is_active': 1, 'department_id': 2,
        })
        engine = self._engine(repo)
        state = self._say(engine, {}, 'Meena', {'meena': {'intent': 'provide_info', 'patient_name': 'Meena'}})['state']
        r = self._say(engine, state, 'Cardiology', {'cardiology': {'intent': 'provide_info', 'department': 'Cardiology'}})
        assert r['stage'] == 'doctor' and 'Rajesh Sharma' in r['reply'] and 'Anitha Rao' in r['reply']
        r2 = self._say(engine, r['state'], 'Dr. Anitha Rao', {'anitha': {'intent': 'provide_info', 'doctor_name': 'Dr. Anitha Rao'}})
        assert r2['state']['doctor_id'] == 2

    def test_confirmation_rejected_no_booking_and_correction_repeats_summary(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r, slot, r2 = self._to_confirm(engine, repo)
        assert r2['stage'] == 'confirm'
        r3 = self._say(engine, r2['state'], 'no', {'no': {'intent': 'deny'}})
        assert r3['stage'] == 'collect' and repo.book_calls == []
        r4 = self._say(engine, r3['state'], 'sorry wrong', {'wrong': {'intent': 'deny'}})
        assert 'change' in r4['reply'].lower() and r4['state']['stage'] != 'confirm'
        other = r['state']['offered_slots'][1]
        r5 = self._say(engine, r4['state'], other, {other: {'intent': 'provide_info', 'time': other}})
        assert r5['stage'] == 'confirm' and 'confirm' in r5['reply'].lower()
        assert repo.book_calls == []

    def test_slot_taken_during_booking_offers_real_free_slots(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r, slot, r2 = self._to_confirm(engine, repo)
        d = _tomorrow_weekday()
        repo.booked_map.setdefault((1, d.isoformat()), []).append(slot)
        r3 = self._say(engine, r2['state'], 'yes', {'yes': {'intent': 'confirm'}})
        assert r3['code'] == 'slot_taken' and r3['stage'] == 'time'
        assert slot not in r3['state']['offered_slots']
        assert r3['state']['offered_slots'] and r3['state']['time'] is None

    def test_db_error_never_reports_success_and_retry_is_idempotent(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r, slot, r2 = self._to_confirm(engine, repo)
        repo.book_error = 'db_error'
        r3 = self._say(engine, r2['state'], 'yes', {'yes': {'intent': 'confirm'}})
        assert r3['code'] == 'booking_failed' and r3['done'] is False and r3['booking'] is None
        request_id = r3['state']['request_id']
        assert request_id == r2['state']['request_id']
        repo.book_error = None
        r4 = self._say(engine, r3['state'], 'yes', {'yes': {'intent': 'confirm'}})
        assert r4['code'] == 'booked' and repo.book_calls[-1]['request_id'] == request_id
        assert len(repo.appointments) == 1

    def test_duplicate_booking_returns_same_appointment(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r, slot, r2 = self._to_confirm(engine, repo)
        r3 = self._say(engine, r2['state'], 'yes', {'yes': {'intent': 'confirm'}})
        assert r3['code'] == 'booked'
        # Client retries the same confirm turn (lost response): same request id.
        r4 = self._say(engine, r2['state'], 'yes', {'yes': {'intent': 'confirm'}})
        assert r4['code'] == 'booked'
        assert r4['booking']['appointment_id'] == r3['booking']['appointment_id']
        assert len(repo.appointments) == 1

    def test_booking_complete_says_done_hint(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r, slot, r2 = self._to_confirm(engine, repo)
        r3 = self._say(engine, r2['state'], 'yes', {'yes': {'intent': 'confirm'}})
        assert r3['done'] is True and r3['state']['stage'] == 'done'
        r4 = self._say(engine, r3['state'], 'hello')
        assert r4['code'] == 'done' and r4['stage'] == 'done'
        assert len(repo.appointments) == 1

    def test_tamil_reply_and_english_choice(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r = engine.start('ta', patient=AUTH_PATIENT)
        assert r['reply_lang'] == 'ta'
        r2 = engine.handle_turn(r['state'], 'hello', 'en', patient=AUTH_PATIENT,
                                extractor=ScriptedExtractor({}))
        assert r2['reply_lang'] == 'en'

    def test_restart_clears_previous_state(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        d = _tomorrow_weekday()
        state = self._say(engine, {}, 'Cardiology tomorrow', {
            'cardiology': {'intent': 'provide_info', 'department': 'Cardiology', 'date': d.isoformat()}})['state']
        assert state['department_id']
        r = engine.handle_turn(state, 'start again', 'en', patient=AUTH_PATIENT)
        assert r['stage'] == 'department' and r['state']['verified'] is True
        assert r['state']['patient']['patient_id'] == 1030
        assert r['state']['department_id'] is None

    def test_fallback_extractor_without_llm(self):
        repo = FakeRepo()
        engine = VoiceBookingEngine(repo, None)
        r = engine.handle_turn({}, 'Book an appointment in Cardiology tomorrow at 10 am',
                               'en', patient=AUTH_PATIENT)
        assert r['reply_lang'] == 'en'
        assert r['stage'] == 'confirm' or r['stage'] == 'time' or r['stage'] == 'date'

    def test_extraction_never_creates_patients_or_slots(self):
        repo = FakeRepo()
        engine = self._engine(repo)
        r = self._say(engine, {}, 'My name is Ghost', {'ghost': {
            'intent': 'provide_info', 'patient_name': 'Ghost', 'department': 'Cardiology',
            'date': _tomorrow_weekday().isoformat(), 'time': '09:00'}})
        # No patient row is created or changed by speech.
        assert len(repo.patients) == 3 and repo.book_calls == []
        assert r['state']['patient']['patient_id'] == 1030


# ---------------------------------------------------------------------------
# TTS service (mocked HTTP)
# ---------------------------------------------------------------------------
class TestTTSService:
    def _service(self, **cfg):
        from modules.tts_service import TTSService
        return TTSService()

    def test_provider_selection_and_browser_fallback(self):
        svc = self._service()
        # auto prefers edge-tts when installed; pin it off to test the no-provider path.
        with patch('config.Config.GOOGLE_TTS_API_KEY', ''), \
             patch('config.Config.ELEVENLABS_API_KEY', ''), \
             patch('modules.tts_service._edge_tts', None), \
             patch('config.Config.TTS_PROVIDER', 'auto'):
            assert svc.configured_provider() == 'browser'
            res = svc.synthesize('Hello', 'en')
            assert res['ok'] is False and res['provider'] == 'browser'

    def test_auto_prefers_free_edge_when_installed(self):
        svc = self._service()
        with patch('modules.tts_service._edge_tts', object()), \
             patch('config.Config.TTS_PROVIDER', 'auto'):
            assert svc.configured_provider() == 'edge'
            assert svc.voice_for('edge', 'ta') == 'ta-IN-PallaviNeural'
            assert svc.voice_for('edge', 'en').startswith('en-IN-')

    def test_google_tts_tamil_and_english_voice_names(self):
        svc = self._service()
        captured = {}

        def fake_post(url, headers=None, json=None, timeout=None):
            captured['url'] = url
            captured['headers'] = headers
            captured['json'] = json
            resp = MagicMock()
            resp.status_code = 200
            resp.json.return_value = {'audioContent': 'QUJD'}
            return resp

        with patch('config.Config.GOOGLE_TTS_API_KEY', 'test-key'), \
             patch('modules.tts_service._edge_tts', None), \
             patch('config.Config.TTS_PROVIDER', 'auto'), \
             patch('config.Config.GOOGLE_TTS_VOICE_TA', 'ta-IN-Standard-B'), \
             patch('config.Config.GOOGLE_TTS_VOICE_EN', 'en-IN-Standard-B'), \
             patch('modules.tts_service.requests.post', side_effect=fake_post):
            ta = svc.synthesize('வணக்கம்', 'ta')
            assert ta['ok'] is True and ta['voice'] == 'ta-IN-Standard-B'
            assert captured['json']['voice'] == {'languageCode': 'ta-IN', 'name': 'ta-IN-Standard-B'}
            assert captured['url'].endswith('/v1/text:synthesize')
            assert captured['headers']['X-Goog-Api-Key'] == 'test-key'
            en = svc.synthesize('Good morning', 'en')
            assert en['voice'] == 'en-IN-Standard-B'
            assert captured['json']['voice']['languageCode'] == 'en-IN'
            # Auto language detection from script
            ta2 = svc.synthesize('சந்திப்பு பதிவாகிவிட்டது', None)
            assert ta2['voice'] == 'ta-IN-Standard-B'
            assert 'test-key' not in json.dumps(ta2)

    def test_google_http_error_is_reported_not_switched_silently(self):
        svc = self._service()
        resp = MagicMock(status_code=403)
        with patch('config.Config.GOOGLE_TTS_API_KEY', 'test-key'), \
             patch('modules.tts_service._edge_tts', None), \
             patch('config.Config.TTS_PROVIDER', 'auto'), \
             patch('modules.tts_service.requests.post', return_value=resp):
            res = svc.synthesize('Hello', 'en')
            assert res['ok'] is False and res['provider'] == 'google'
            assert res['reason'] == 'http_403'

    def test_tts_timeout(self):
        svc = self._service()
        with patch('config.Config.GOOGLE_TTS_API_KEY', 'test-key'), \
             patch('modules.tts_service._edge_tts', None), \
             patch('config.Config.TTS_PROVIDER', 'auto'), \
             patch('modules.tts_service.requests.post', side_effect=requests.Timeout()):
            res = svc.synthesize('Hello', 'en')
            assert res['ok'] is False and res['reason'] == 'timeout'


# ---------------------------------------------------------------------------
# Whisper transcription (mocked HTTP)
# ---------------------------------------------------------------------------
class TestBookingSTT:
    def _chatbot(self):
        from chatbot import MedicalChatbot
        with patch('chatbot.get_all_training_data', return_value=[]):
            bot = MedicalChatbot()
        bot.groq_api_key = 'test-groq-key'
        return bot

    def test_transcribe_uses_whisper_large_v3_verbose_json(self):
        bot = self._chatbot()
        captured = {}

        def fake_post(url, headers=None, files=None, data=None, timeout=None):
            captured.update({'url': url, 'files': files, 'data': data, 'headers': headers})
            resp = MagicMock(status_code=200)
            resp.json.return_value = {
                'text': 'Cardiology la appointment venum', 'language': 'ta', 'duration': 2.4,
                'segments': [{'avg_logprob': -0.2, 'no_speech_prob': 0.05}],
            }
            return resp

        with patch('chatbot.requests.post', side_effect=fake_post):
            res = bot.transcribe_for_booking(b'RIFFfakewav', 'audio/wav;codecs=1', language='ta', prompt='Departments: Cardiology')
        assert res['ok'] is True and res['transcript'] == 'Cardiology la appointment venum'
        assert res['model'] == 'whisper-large-v3'
        assert captured['url'].endswith('/audio/transcriptions')
        assert captured['data']['model'] == 'whisper-large-v3'
        assert captured['data']['language'] == 'ta'
        assert captured['data']['response_format'] == 'verbose_json'
        assert captured['files']['file'][1] == b'RIFFfakewav'
        assert res['avg_logprob'] == -0.2

    def test_transcribe_error_mapping(self):
        bot = self._chatbot()
        cases = [
            (requests.Timeout(), 'timeout'),
            (requests.ConnectionError('x'), 'network'),
        ]
        for err, expected in cases:
            with patch('chatbot.requests.post', side_effect=err):
                assert bot.transcribe_for_booking(b'abc', 'audio/webm')['error'] == expected
        for status, expected in [(401, 'not_configured'), (429, 'rate_limited'),
                                 (413, 'too_large'), (500, 'network'), (400, 'api_error')]:
            resp = MagicMock(status_code=status)
            with patch('chatbot.requests.post', return_value=resp):
                assert bot.transcribe_for_booking(b'abc', 'audio/webm')['error'] == expected
        resp = MagicMock(status_code=200)
        resp.json.return_value = {'text': '', 'segments': []}
        with patch('chatbot.requests.post', return_value=resp):
            res = bot.transcribe_for_booking(b'abc', 'audio/webm')
            assert res['ok'] is False and res['error'] == 'no_speech'
        assert bot.transcribe_for_booking(b'', 'audio/webm')['error'] == 'empty'

    def test_language_auto_omits_language_parameter(self):
        bot = self._chatbot()
        captured = {}

        def fake_post(url, headers=None, files=None, data=None, timeout=None):
            captured['data'] = data
            resp = MagicMock(status_code=200)
            resp.json.return_value = {'text': 'Hello', 'segments': []}
            return resp

        with patch('chatbot.requests.post', side_effect=fake_post):
            bot.transcribe_for_booking(b'abc', 'audio/webm', language='auto')
        assert 'language' not in captured['data']


# ---------------------------------------------------------------------------
# API routes (Flask test client, no real DB/network)
# ---------------------------------------------------------------------------
class TestVoiceBookingAPI:
    @pytest.fixture(autouse=True)
    def _auth_patient(self):
        with patch('database.get_patient_by_id', return_value=dict(AUTH_PATIENT)):
            yield

    def _public_client(self, app):
        """Authenticated patient client (name kept for the existing tests)."""
        client = app.test_client()
        with client.session_transaction() as sess:
            sess['_csrf_token'] = 'test-csrf-token'
            sess['patient_id'] = AUTH_PATIENT['patient_id']
            sess['patient_name'] = AUTH_PATIENT['name']
        return client

    def _anon_client(self, app):
        client = app.test_client()
        with client.session_transaction() as sess:
            sess['_csrf_token'] = 'test-csrf-token'
        return client

    def test_anonymous_booking_requires_login(self, app):
        client = self._anon_client(app)
        r = client.post('/api/voice-booking/reset', headers={'X-CSRF-Token': 'test-csrf-token'})
        assert r.status_code == 401 and r.get_json()['code'] == 'login_required'
        r2 = client.post('/api/voice-booking/turn', data={'text': 'hello'},
                         headers={'X-CSRF-Token': 'test-csrf-token'})
        assert r2.status_code == 401 and r2.get_json()['code'] == 'login_required'

    def test_authenticated_reset_works(self, app):
        client = self._public_client(app)
        with patch('modules.voice_booking.engine.start', return_value={
                'reply': 'Which department?', 'reply_lang': 'en', 'stage': 'department',
                'code': None, 'booking': None, 'done': False, 'state': {'v': 4, 'lang': 'en'}}):
            with patch('modules.voice_booking.tts_service.synthesize',
                       return_value={'ok': False, 'provider': 'browser', 'reason': 'not_configured'}):
                r = client.post('/api/voice-booking/reset', headers={'X-CSRF-Token': 'test-csrf-token'})
        assert r.status_code == 200 and r.get_json()['success'] is True

    def test_requires_csrf_token(self, app):
        client = self._public_client(app)
        old = app.config.get('WTF_CSRF_ENABLED')
        app.config['WTF_CSRF_ENABLED'] = True
        try:
            r = client.post('/api/voice-booking/turn', data={'text': 'hello'})
        finally:
            app.config['WTF_CSRF_ENABLED'] = old
        assert r.status_code == 403

    def test_text_turn_success_with_mocked_engine(self, app):
        client = self._public_client(app)
        fake_result = {
            'reply': 'Which department?', 'reply_lang': 'en', 'stage': 'department',
            'code': None, 'booking': None, 'done': False,
            'state': {'v': 3, 'lang': 'en'},
        }
        with patch('modules.voice_booking.engine.handle_turn', return_value=fake_result) as handle:
            with patch('modules.voice_booking.tts_service.synthesize',
                       return_value={'ok': False, 'provider': 'browser', 'reason': 'not_configured'}):
                r = client.post('/api/voice-booking/turn',
                                data={'text': 'Book Cardiology', 'language': 'en'},
                                headers={'X-CSRF-Token': 'test-csrf-token'})
        assert r.status_code == 200
        data = r.get_json()
        assert data['success'] is True and data['reply'] == 'Which department?'
        assert data['audio'] is None and data['tts']['provider'] == 'browser'
        assert handle.call_args[0][1] == 'Book Cardiology'
        assert handle.call_args[0][2] == 'en'

    def test_audio_turn_uses_whisper_and_speaks(self, app):
        client = self._public_client(app)
        fake_result = {'reply': 'Please confirm.', 'reply_lang': 'en', 'stage': 'confirm',
                       'code': None, 'booking': None, 'done': False, 'state': {'v': 3, 'lang': 'en'}}
        fake_bot = MagicMock()
        fake_bot.transcribe_for_booking.return_value = {
            'ok': True, 'transcript': 'Yes confirm', 'language': 'en',
            'avg_logprob': -0.1, 'no_speech_prob': 0.02, 'error': None,
        }
        with patch('modules.voice_booking.get_chatbot', return_value=fake_bot), \
             patch('modules.voice_booking.engine.handle_turn', return_value=fake_result), \
             patch('modules.voice_booking.tts_service.synthesize',
                   return_value={'ok': True, 'provider': 'google', 'voice': 'en-IN-Standard-B',
                                 'mime': 'audio/mpeg', 'audio_b64': 'QUJD'}):
            r = client.post('/api/voice-booking/turn',
                            data={'audio': (io.BytesIO(b'fake-webm-bytes'), 'recording.webm', 'audio/webm'),
                                  'language': 'auto'},
                            headers={'X-CSRF-Token': 'test-csrf-token'},
                            content_type='multipart/form-data')
        assert r.status_code == 200
        data = r.get_json()
        assert data['success'] is True and data['transcript'] == 'Yes confirm'
        assert data['audio']['audio_b64'] == 'QUJD' and data['tts']['ok'] is True
        fake_bot.transcribe_for_booking.assert_called_once()

    def test_empty_audio_rejected(self, app):
        client = self._public_client(app)
        r = client.post('/api/voice-booking/turn',
                        data={'audio': (io.BytesIO(b''), 'recording.webm', 'audio/webm')},
                        headers={'X-CSRF-Token': 'test-csrf-token'},
                        content_type='multipart/form-data')
        assert r.status_code == 400 and r.get_json()['code'] == 'empty_audio'

    def test_unsupported_audio_format_rejected(self, app):
        client = self._public_client(app)
        r = client.post('/api/voice-booking/turn',
                        data={'audio': (io.BytesIO(b'MZ'), 'virus.exe', 'application/x-msdownload')},
                        headers={'X-CSRF-Token': 'test-csrf-token'},
                        content_type='multipart/form-data')
        assert r.status_code == 415 and r.get_json()['code'] == 'unsupported_audio'

    def test_audio_size_limit(self, app):
        client = self._public_client(app)
        with patch('modules.voice_booking.Config.VOICE_MAX_AUDIO_BYTES', 10), \
             patch('modules.voice_booking.Config.VOICE_MAX_RECORD_SECONDS', 1):
            r = client.post('/api/voice-booking/turn',
                            data={'audio': (io.BytesIO(b'x' * 50), 'recording.webm', 'audio/webm')},
                            headers={'X-CSRF-Token': 'test-csrf-token'},
                            content_type='multipart/form-data')
        assert r.status_code == 413

    def test_stt_failure_returns_error_not_success(self, app):
        client = self._public_client(app)
        fake_bot = MagicMock()
        fake_bot.transcribe_for_booking.return_value = {
            'ok': False, 'error': 'timeout', 'transcript': '', 'language': None,
            'avg_logprob': None, 'no_speech_prob': None,
        }
        with patch('modules.voice_booking.get_chatbot', return_value=fake_bot), \
             patch('modules.voice_booking.engine.handle_turn') as handle:
            r = client.post('/api/voice-booking/turn',
                            data={'audio': (io.BytesIO(b'abc'), 'recording.webm', 'audio/webm')},
                            headers={'X-CSRF-Token': 'test-csrf-token'},
                            content_type='multipart/form-data')
        assert r.status_code == 504 and r.get_json()['code'] == 'stt_timeout'
        assert handle.called is False

    def test_uncertain_transcript_is_not_acted_on(self, app):
        client = self._public_client(app)
        fake_bot = MagicMock()
        fake_bot.transcribe_for_booking.return_value = {
            'ok': True, 'transcript': 'hmm', 'language': 'en',
            'avg_logprob': -1.8, 'no_speech_prob': 0.2, 'error': None,
        }
        with patch('modules.voice_booking.get_chatbot', return_value=fake_bot), \
             patch('modules.voice_booking.engine.handle_turn') as handle, \
             patch('modules.voice_booking.tts_service.synthesize',
                   return_value={'ok': False, 'provider': 'browser', 'reason': 'not_configured'}):
            r = client.post('/api/voice-booking/turn',
                            data={'audio': (io.BytesIO(b'abc'), 'recording.webm', 'audio/webm')},
                            headers={'X-CSRF-Token': 'test-csrf-token'},
                            content_type='multipart/form-data')
        assert r.status_code == 200
        data = r.get_json()
        assert data['uncertain'] is True and data['code'] == 'unclear_transcript'
        assert handle.called is False

    def test_reset_authenticated_returns_greeting(self, app):
        client = self._public_client(app)
        with patch('modules.voice_booking.engine.start', return_value={
                'reply': 'எந்த பிரிவு?', 'reply_lang': 'ta', 'stage': 'department',
                'code': None, 'booking': None, 'done': False, 'state': {'v': 4, 'lang': 'ta'}}), \
             patch('modules.voice_booking.tts_service.synthesize',
                   return_value={'ok': False, 'provider': 'browser', 'reason': 'not_configured'}):
            r = client.post('/api/voice-booking/reset', data={'language': 'ta'},
                            headers={'X-CSRF-Token': 'test-csrf-token'})
        assert r.status_code == 200 and r.get_json()['reply_lang'] == 'ta'

    def test_gateway_send_confirmation_uses_notifier(self, app):
        from modules import voice_booking
        gw = _gateway()
        fake_notifier = MagicMock()
        fake_notifier.send_appointment_confirmation.return_value = True
        with patch.object(voice_booking, 'get_notifier', return_value=fake_notifier):
            assert gw.send_confirmation(1025, {'appointment_id': 501}) is True
        fake_notifier.send_appointment_confirmation.assert_called_once_with(1025, {'appointment_id': 501})
        fake_notifier.send_appointment_confirmation.side_effect = RuntimeError('boom')
        with patch.object(voice_booking, 'get_notifier', return_value=fake_notifier):
            assert gw.send_confirmation(1025, {'appointment_id': 501}) is False

    def test_security_headers_present(self, app):
        client = app.test_client()
        r = client.get('/healthz')
        assert r.headers.get('X-Content-Type-Options') == 'nosniff'
        assert r.headers.get('X-Frame-Options') == 'SAMEORIGIN'
        assert 'Content-Security-Policy' in r.headers
        assert app.config.get('SESSION_COOKIE_HTTPONLY') is True


def _gateway():
    from modules import voice_booking
    from modules.voice_booking_core import RepoError  # noqa: F401
    # The gateway class was renamed; find the real repository gateway class.
    for name in ('PatientGateway', 'Gateway', 'PatientGateway'):
        cls = getattr(voice_booking, name, None)
        if cls is not None:
            return cls()
    raise AssertionError('gateway class not found')


# ---------------------------------------------------------------------------
# Atomic booking SQL logic (fake connection; no real database)
# ---------------------------------------------------------------------------
class _FakeCursor:
    def __init__(self, conn):
        self.conn = conn
        self.lastrowid = None
        self._result = None
        self.rowcount = 1

    def execute(self, sql, params=None):
        self.conn.sql.append((' '.join(sql.split()), params))
        low = sql.strip().lower()
        if low.startswith('select request_id'):
            self._result = self.conn.responses.get('request')
        elif low.startswith('select doctor_id'):
            self._result = self.conn.responses.get('doctor', {'doctor_id': 1, 'is_active': 1})
        elif low.startswith('select appointment_id'):
            self._result = self.conn.responses.get('conflict')
        elif low.startswith('insert into appointments'):
            if self.conn.fail_insert:
                raise self.conn.fail_insert
            self.lastrowid = 777
        else:
            self._result = None

    def fetchone(self):
        return self._result

    def fetchall(self):
        return []

    def close(self):
        pass


class _FakeConn:
    def __init__(self):
        self.sql = []
        self.responses = {}
        self.fail_insert = None
        self.committed = False
        self.rolled_back = False
        self.closed = False

    def start_transaction(self):
        pass

    def cursor(self, **kwargs):
        return _FakeCursor(self)

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


class TestAtomicBooking:
    def _call(self, conn):
        import database
        with patch('database._get_live_connection', return_value=conn), \
             patch('database.log_audit_row'):
            return database.book_appointment_atomic(
                patient_id=1025, doctor_id=1, appointment_date='2026-12-18',
                appointment_time='10:00', actor_type='patient_voice', actor_id='1025',
                request_id='req-abc-123')

    def test_uses_locking_reads_and_commits_once(self):
        conn = _FakeConn()
        res = self._call(conn)
        assert res == {'ok': True, 'duplicate': False, 'appointment_id': 777}
        assert conn.committed is True and conn.closed is True
        sqls = [s for s, _ in conn.sql]
        assert any('FROM voice_booking_requests WHERE request_id = %s FOR UPDATE' in s for s in sqls)
        assert any('FROM doctors WHERE doctor_id = %s FOR UPDATE' in s for s in sqls)
        assert any("status IN ('pending','approved') FOR UPDATE" in s for s in sqls)
        assert any(s.startswith('INSERT INTO appointments') for s in sqls)
        assert any("UPDATE voice_booking_requests SET status = 'booked'" in s for s in sqls)

    def test_existing_request_returns_same_appointment_without_insert(self):
        conn = _FakeConn()
        conn.responses['request'] = {'request_id': 'req-abc-123', 'appointment_id': 555, 'status': 'booked'}
        res = self._call(conn)
        assert res == {'ok': True, 'duplicate': True, 'appointment_id': 555}
        assert conn.rolled_back is True
        assert not any(s.startswith('INSERT INTO appointments') for s, _ in conn.sql)

    def test_slot_conflict_rolls_back(self):
        conn = _FakeConn()
        conn.responses['conflict'] = {'appointment_id': 900}
        res = self._call(conn)
        assert res == {'ok': False, 'error': 'slot_taken'}
        assert conn.rolled_back is True and conn.committed is False
        assert not any(s.startswith('INSERT INTO appointments') for s, _ in conn.sql)

    def test_inactive_or_missing_doctor_rejected(self):
        conn = _FakeConn()
        conn.responses['doctor'] = None
        res = self._call(conn)
        assert res == {'ok': False, 'error': 'doctor_not_found'}
        conn2 = _FakeConn()
        conn2.responses['doctor'] = {'doctor_id': 1, 'is_active': 0}
        assert self._call(conn2) == {'ok': False, 'error': 'doctor_not_found'}

    def test_database_error_rolls_back_and_does_not_claim_success(self):
        from mysql.connector import Error as MySQLError
        conn = _FakeConn()
        conn.fail_insert = MySQLError('gone away')
        res = self._call(conn)
        assert res == {'ok': False, 'error': 'db_error'}
        assert conn.rolled_back is True and conn.committed is False
