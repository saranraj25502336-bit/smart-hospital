# -*- coding: utf-8 -*-
"""Logical scenario tests for the receptionist using the real DB structure.

Records mirror the live hospital_management schema:
- doctors(doctor_id, name, specialization, available_days, available_time, is_active)
- departments(department_id, name, doctor_id, is_active)
- doctor_departments(doctor_id, department_id)  (legacy many-to-many link)
- appointments(... status ENUM pending/approved/rejected/completed/cancelled/rescheduled)
- doctor_schedules(doctor_id, week_day, start_time, end_time, is_active)
"""

from datetime import date, datetime, timedelta
from unittest.mock import patch

import pytest

from modules.voice_booking_core import available_slots
from services.voice_receptionist import (
    appointment_service as appt_tools,
    conversation_manager,
    hospital_service as hosp_tools,
    receptionist_ai,
)


CARDIOLOGY = {'department_id': 2, 'name': 'Cardiology', 'is_active': 1}
NEUROLOGY = {'department_id': 5, 'name': 'Neurology', 'is_active': 1}
DOC_CARDIO = {
    'doctor_id': 1, 'name': 'Dr. Rajesh Sharma', 'specialization': 'Cardiologist',
    'available_days': 'Monday,Tuesday,Wednesday,Thursday,Friday',
    'available_time': '09:00-17:00', 'is_active': 1,
}
DOC_NEURO = {
    'doctor_id': 2, 'name': 'Dr. Priya Patel', 'specialization': 'Neurologist',
    'available_days': 'Monday,Tuesday,Wednesday,Thursday,Friday',
    'available_time': '09:00-17:00', 'is_active': 1,
}


@pytest.fixture(autouse=True)
def _request_ctx(app):
    """Conversation state is bound to the Flask session, so keep a request context."""
    with app.test_request_context('/api/voice/message', method='POST'):
        yield


def _reset_state(patient_id=21):
    state = conversation_manager.get_or_create(patient_id=patient_id)
    conversation_manager.clear_booking_state(state)
    state['history'] = []
    state['last_completed'] = None
    return state


def _stage_booking(state, doctor_id=1, doctor_name='Dr. Rajesh Sharma',
                   department_id=2, department_name='Cardiology',
                   display='Dr. Rajesh Sharma — Cardiology',
                   appt_date='2027-01-11', appt_time='10:00'):
    conversation_manager.set_pending_action(
        state, 'book',
        {
            'doctor_id': doctor_id, 'doctor_name': doctor_name,
            'doctor_display_name': display,
            'department_id': department_id, 'department_name': department_name,
            'date': appt_date, 'time': appt_time,
        },
        summary_en=f'Book appointment with {display} on {appt_date} at 10:00 AM',
    )


class TestScenarioADoctorTopicsAndTopicSwitch:
    def test_booking_completes_then_facilities_question_is_answered(self, app):
        state = _reset_state(31)
        _stage_booking(state)
        fake_appt = {
            'appointment_id': 901, 'doctor_id': 1, 'doctor_name': 'Dr. Rajesh Sharma',
            'doctor_display_name': 'Dr. Rajesh Sharma — Cardiology',
            'department_name': 'Cardiology', 'appointment_date': '2027-01-11',
            'appointment_time': '10:00', 'status': 'pending', 'is_past': False,
            'is_active': True,
        }
        with app.test_request_context('/api/voice/message', method='POST'):
            with patch('services.voice_receptionist.appointment_service.create_appointment',
                       return_value={'ok': True, 'appointment_id': 901, 'verified': True,
                                     'appointment': fake_appt}), \
                 patch('services.voice_receptionist.appointment_service.verify_saved_appointment',
                       return_value={'ok': True, 'verified': True, 'appointment': fake_appt}):
                res1 = receptionist_ai.handle_turn('Yes, confirm', patient_id=31, state=state)
            assert res1['action_result']['action'] == 'booked'
            assert 'Dr. Rajesh Sharma — Cardiology' in res1['response']
            assert conversation_manager.get_pending_action(state) is None
            assert state['booking_state']['step'] == 'idle'
            assert state['booking_state']['doctor_id'] is None

            with patch.object(receptionist_ai, '_groq_key', return_value=''), \
                 patch.object(receptionist_ai, '_gemini_key', return_value=''), \
                 patch('services.voice_receptionist.hospital_service.get_available_departments',
                       return_value=[CARDIOLOGY, NEUROLOGY]):
                res2 = receptionist_ai.handle_turn('What facilities are available?',
                                                   patient_id=31, state=state)
            assert res2['success'] is True
            assert res2['action_result'] is None
            low = res2['response'].lower()
            assert 'facilit' in low
            assert 'cardiology' in low or 'appointments' in low
            # The old booking flow is not continued and history is preserved.
            assert conversation_manager.get_pending_action(state) is None
            roles = [m['role'] for m in state['history']]
            assert roles.count('user') >= 2 and roles.count('assistant') >= 2


class TestScenarioBDoctorInformation:
    def test_find_doctor_returns_verified_department_label(self, app):
        with patch('services.voice_receptionist.hospital_service.get_all_doctors',
                   return_value=[DOC_CARDIO, DOC_NEURO]), \
             patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                   side_effect=lambda did: [CARDIOLOGY] if int(did) == 1 else [NEUROLOGY]):
            res = hosp_tools.find_doctor('Dr. Rajesh Sharma')
        assert res['ok'] is True
        assert len(res['doctors']) == 1
        doc = res['doctors'][0]
        assert doc['department_name'] == 'Cardiology'
        assert doc['display_name'] == 'Dr. Rajesh Sharma — Cardiology'
        assert doc['data_issue'] is None

    def test_doctor_question_answer_includes_department(self, app):
        state = _reset_state(32)
        with app.test_request_context('/api/voice/message', method='POST'):
            with patch.object(receptionist_ai, '_groq_key', return_value=''), \
                 patch.object(receptionist_ai, '_gemini_key', return_value=''), \
                 patch('services.voice_receptionist.hospital_service.get_all_doctors',
                       return_value=[DOC_CARDIO, DOC_NEURO]), \
                 patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                       side_effect=lambda did: [CARDIOLOGY] if int(did) == 1 else [NEUROLOGY]):
                res = receptionist_ai.handle_turn('Who is Dr. Rajesh Sharma?',
                                                  patient_id=32, state=state)
        assert 'Dr. Rajesh Sharma — Cardiology' in res['response']


class TestScenarioCDepartmentAmbiguity:
    def test_multiple_departments_requires_clarification(self, app):
        with patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                   return_value=[CARDIOLOGY, NEUROLOGY]):
            res = hosp_tools.resolve_doctor_department(1)
            assert res['ambiguous'] is True
            assert res['department_name'] == ''
            assert {d['department_id'] for d in res['departments']} == {2, 5}

            with app.test_request_context('/api/voice/message', method='POST'):
                state = _reset_state(33)
                check = {'ok': True, 'doctor': DOC_CARDIO,
                         'date': date(2027, 1, 11), 'time': '10:00'}
                with patch('services.voice_receptionist.appointment_service.validate_booking_candidate',
                           return_value=check):
                    staged = receptionist_ai._execute_tool(
                        'prepare_appointment_booking',
                        {'doctor_id': 1, 'date': '2027-01-11', 'time': '10:00'},
                        patient_id=33, lang='en', state=state,
                    )
                assert staged['ok'] is False
                assert staged['error'] == 'department_ambiguous'
                assert {d['department_id'] for d in staged['departments']} == {2, 5}
                assert conversation_manager.get_pending_action(state) is None

                # Relevant department from the request resolves the ambiguity.
                with patch('services.voice_receptionist.appointment_service.validate_booking_candidate',
                           return_value=check):
                    staged2 = receptionist_ai._execute_tool(
                        'prepare_appointment_booking',
                        {'doctor_id': 1, 'department_id': 5, 'date': '2027-01-11', 'time': '10:00'},
                        patient_id=33, lang='en', state=state,
                    )
                assert staged2['ok'] is True
                assert staged2['department_id'] == 5
                assert staged2['display_name'] == 'Dr. Rajesh Sharma — Neurology'
                assert 'Dr. Rajesh Sharma — Neurology' in staged2['summary']


class TestScenarioDMissingDepartment:
    def test_missing_department_is_not_invented(self, app):
        with patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                   return_value=[]):
            res = hosp_tools.resolve_doctor_department(1)
            assert res['missing'] is True
            assert res['department_name'] == ''
            view = hosp_tools.doctor_view(DOC_CARDIO)
            assert view['department_missing'] is True
            assert view['data_issue'] == 'doctor_department_missing'
            # No department is fabricated in the label.
            assert view['display_name'] == 'Dr. Rajesh Sharma'
            assert '—' not in view['display_name']

            with app.test_request_context('/api/voice/message', method='POST'):
                state = _reset_state(34)
                check = {'ok': True, 'doctor': DOC_CARDIO,
                         'date': date(2027, 1, 11), 'time': '10:00'}
                with patch('services.voice_receptionist.appointment_service.validate_booking_candidate',
                           return_value=check):
                    staged = receptionist_ai._execute_tool(
                        'prepare_appointment_booking',
                        {'doctor_id': 1, 'date': '2027-01-11', 'time': '10:00'},
                        patient_id=34, lang='en', state=state,
                    )
                assert staged['ok'] is True
                assert staged['department_missing'] is True
                assert staged['data_issue'] == 'doctor_department_missing'
                assert staged['display_name'] == 'Dr. Rajesh Sharma'
                assert 'missing' in staged['instruction'].lower()
                assert 'Do not invent' in staged['instruction']


class TestScenarioECancelledAppointment:
    def test_cancelled_appointment_keeps_real_status(self, app):
        rows = [
            {'appointment_id': 50, 'doctor_id': 1, 'doctor_name': 'Dr. Rajesh Sharma',
             'specialization': 'Cardiologist', 'appointment_date': '2027-01-05',
             'appointment_time': '10:00:00', 'status': 'cancelled', 'symptoms': ''},
            {'appointment_id': 51, 'doctor_id': 1, 'doctor_name': 'Dr. Rajesh Sharma',
             'specialization': 'Cardiologist', 'appointment_date': '2027-01-20',
             'appointment_time': '11:00:00', 'status': 'approved', 'symptoms': ''},
        ]
        with patch('services.voice_receptionist.appointment_service.db_get_patient_appointments',
                   return_value=rows), \
             patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                   return_value=[CARDIOLOGY]):
            active = appt_tools.get_patient_appointments(1)
            assert [a['appointment_id'] for a in active['appointments']] == [51]
            assert active['past_count'] == 1

            full = appt_tools.get_patient_appointments(1, include_past=True)
            by_id = {a['appointment_id']: a for a in full['appointments']}
            assert by_id[50]['status'] == 'cancelled'
            assert by_id[50]['is_active'] is False
            assert by_id[50]['doctor_display_name'] == 'Dr. Rajesh Sharma — Cardiology'

    def test_past_approved_is_not_active_and_cannot_be_cancelled(self, app):
        state = _reset_state(35)
        with app.test_request_context('/api/voice/message', method='POST'):
            with patch('services.voice_receptionist.appointment_service.get_appointment_details',
                       return_value={'ok': True, 'appointment': {
                           'appointment_id': 52, 'doctor_id': 1,
                           'doctor_name': 'Dr. Rajesh Sharma',
                           'doctor_display_name': 'Dr. Rajesh Sharma — Cardiology',
                           'appointment_date': '2026-12-08', 'appointment_time': '15:00',
                           'status': 'approved', 'is_past': True, 'is_active': False,
                       }}):
                res = receptionist_ai._execute_tool(
                    'prepare_appointment_cancellation', {'appointment_id': 52},
                    patient_id=35, lang='en', state=state,
                )
            assert res['ok'] is False
            assert 'approved' in res['message']
            assert conversation_manager.get_pending_action(state) is None


class TestScenarioFUnavailableDoctor:
    def test_no_working_day_slots_are_empty(self, app):
        # Pick the next Sunday, a day this doctor does not work.
        today = date.today()
        days_ahead = (6 - today.weekday()) % 7 or 7
        sunday = (today + timedelta(days=days_ahead)).isoformat()
        slots = available_slots(DOC_CARDIO, [], date.fromisoformat(sunday), [], datetime.now(), 30)
        assert slots == []

        with app.test_request_context('/api/voice/message', method='POST'):
            with patch('services.appointments.get_doctor_by_id', return_value=DOC_CARDIO), \
                 patch('services.appointments.get_doctor_schedules', return_value=[]), \
                 patch('services.appointments.get_doctor_leave_dates', return_value=[]), \
                 patch('services.appointments.get_booked_times', return_value=[]), \
                 patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                       return_value=[CARDIOLOGY]):
                payload, status = hosp_tools.get_available_slots(1, sunday)
        assert status == 200
        assert payload['success'] is True
        assert payload['slots'] == []
        assert 'does not work' in payload['message']
        assert payload['display_name'] == 'Dr. Rajesh Sharma — Cardiology'

    def test_free_slots_include_verified_department(self, app):
        # Pick the next Monday (working day) within the booking window.
        today = date.today()
        days_ahead = (0 - today.weekday()) % 7 or 7
        monday = (today + timedelta(days=days_ahead)).isoformat()
        with app.test_request_context('/api/voice/message', method='POST'):
            with patch('services.appointments.get_doctor_by_id', return_value=DOC_CARDIO), \
                 patch('services.appointments.get_doctor_schedules', return_value=[]), \
                 patch('services.appointments.get_doctor_leave_dates', return_value=[]), \
                 patch('services.appointments.get_booked_times', return_value=[]), \
                 patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                       return_value=[CARDIOLOGY]):
                payload, status = hosp_tools.get_available_slots(1, monday)
        assert status == 200
        assert payload['success'] is True
        assert len(payload['slots']) > 0
        assert payload['display_name'] == 'Dr. Rajesh Sharma — Cardiology'


class TestScenarioGDatabaseFailure:
    def test_failed_booking_is_never_reported_as_confirmed(self, app):
        state = _reset_state(36)
        _stage_booking(state)
        with app.test_request_context('/api/voice/message', method='POST'):
            with patch('services.voice_receptionist.appointment_service.create_appointment',
                       return_value={'ok': False, 'error': 'db_error',
                                     'message': 'Could not save the appointment. Please try again.'}):
                res = receptionist_ai.handle_turn('yes confirm', patient_id=36, state=state)
        assert res['action_result']['action'] == 'book_failed'
        assert res['action_result']['ok'] is False
        assert 'NOT booked' in res['response']
        assert 'confirmed' not in res['response'].lower()
        assert conversation_manager.get_pending_action(state) is None
        assert state['booking_state']['step'] == 'failed'

    def test_unverified_booking_is_never_reported_as_confirmed(self, app):
        state = _reset_state(37)
        _stage_booking(state)
        with app.test_request_context('/api/voice/message', method='POST'):
            with patch('services.voice_receptionist.appointment_service.create_appointment',
                       return_value={'ok': True, 'appointment_id': 902, 'verified': True,
                                     'appointment': {'appointment_id': 902, 'status': 'pending'}}), \
                 patch('services.voice_receptionist.appointment_service.verify_saved_appointment',
                       return_value={'ok': False, 'error': 'verification_failed',
                                     'message': 'The saved appointment was not found in the database.'}):
                res = receptionist_ai.handle_turn('yes confirm', patient_id=37, state=state)
        assert res['action_result']['action'] == 'book_failed'
        assert res['action_result']['error'] == 'verification_failed'
        assert 'could not be verified' in res['response'].lower()


class TestScenarioHVoiceAndTextConsistency:
    def test_same_question_same_answer_in_text_and_voice(self, client):
        with client.session_transaction() as sess:
            sess['patient_id'] = 38
            sess['patient_name'] = 'Voice User'
        with patch.object(receptionist_ai, '_groq_key', return_value=''), \
             patch.object(receptionist_ai, '_gemini_key', return_value=''), \
             patch('services.voice_receptionist.hospital_service.get_available_departments',
                   return_value=[CARDIOLOGY, NEUROLOGY]):
            text_resp = client.post('/api/voice/message',
                                    json={'message': 'Which departments do you have?', 'mode': 'text'})
            voice_resp = client.post('/api/voice/message',
                                     json={'message': 'Which departments do you have?', 'mode': 'voice'})
        assert text_resp.status_code == 200 and voice_resp.status_code == 200
        text_data = text_resp.get_json()
        voice_data = voice_resp.get_json()
        assert text_data['response'] == voice_data['response']
        assert text_data['conversation']['conversation_id'] == voice_data['conversation']['conversation_id']
        assert 'Cardiology' in text_data['response']

    def test_old_chatbot_route_uses_same_engine(self, client):
        with patch.object(receptionist_ai, '_groq_key', return_value=''), \
             patch.object(receptionist_ai, '_gemini_key', return_value=''):
            resp = client.post('/chatbot', json={'message': 'What are your working hours?'})
        assert resp.status_code == 200
        assert resp.get_json()['success'] is True


class TestDoctorFormattingEverywhere:
    def test_doctor_list_and_schedule_include_department(self, app):
        with patch('services.voice_receptionist.hospital_service.get_all_doctors',
                   return_value=[DOC_CARDIO]), \
             patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                   return_value=[CARDIOLOGY]):
            res = hosp_tools.get_doctors_by_department()
        assert res['doctors'][0]['display_name'] == 'Dr. Rajesh Sharma — Cardiology'

        with app.test_request_context('/api/voice/message', method='POST'):
            with patch('services.voice_receptionist.hospital_service.get_doctor_by_id',
                       return_value=DOC_CARDIO), \
                 patch('services.voice_receptionist.hospital_service.get_doctor_schedules',
                       return_value=[]), \
                 patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                       return_value=[CARDIOLOGY]):
                sched = hosp_tools.get_doctor_schedule(1)
        assert sched['display_name'] == 'Dr. Rajesh Sharma — Cardiology'
        # doctors.available_days is used when doctor_schedules has no rows.
        assert sched['schedules']
        assert sched['schedules'][0]['day'] == 'Monday'
        assert sched['schedules'][0]['source'] == 'doctors.available_days'

    def test_doctor_schedules_row_uses_week_day_column(self, app):
        rows = [{'week_day': 'Monday', 'start_time': '09:00:00', 'end_time': '13:00:00'}]
        with app.test_request_context('/api/voice/message', method='POST'):
            with patch('services.voice_receptionist.hospital_service.get_doctor_by_id',
                       return_value=DOC_CARDIO), \
                 patch('services.voice_receptionist.hospital_service.get_doctor_schedules',
                       return_value=rows), \
                 patch('services.voice_receptionist.hospital_service.get_departments_for_doctor',
                       return_value=[CARDIOLOGY]):
                sched = hosp_tools.get_doctor_schedule(1)
        assert sched['schedules'][0]['day'] == 'Monday'
        assert sched['schedules'][0]['start_time'] == '09:00'
        assert sched['schedules'][0]['source'] == 'doctor_schedules'
