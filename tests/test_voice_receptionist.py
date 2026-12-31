# -*- coding: utf-8 -*-
"""Comprehensive tests for MediCare AI bilingual voice receptionist."""

import os
from unittest.mock import MagicMock, patch

import pytest

from services.voice_receptionist import conversation_manager, receptionist_ai
from services.voice_receptionist.security_service import (
    detect_language,
    is_explicit_cancellation,
    is_explicit_confirmation,
)


class TestLanguageAndConfirmation:
    def test_detect_tamil_script_and_tanglish(self):
        assert detect_language('எனக்கு நாளைக்கு appointment வேணும்') == 'ta'
        assert detect_language('vanakkam epdi irukka') == 'ta'
        assert detect_language('I need a cardiologist tomorrow morning') == 'en'

    def test_explicit_confirmation_accepts_clear_yes(self):
        for phrase in ('yes', 'Yes, confirm', 'book it', 'ஆம்', 'ஆம், உறுதி', 'confirm pannunga'):
            assert is_explicit_confirmation(phrase) is True, phrase

    def test_explicit_confirmation_rejects_vague_or_negative(self):
        for phrase in ('maybe', 'later', 'hmm ok what time', 'no thanks', 'cancel', 'வேண்டாம்', 'wait'):
            assert is_explicit_confirmation(phrase) is False, phrase

    def test_explicit_cancellation(self):
        assert is_explicit_cancellation('cancel') is True
        assert is_explicit_cancellation('வேண்டாம்') is True
        assert is_explicit_cancellation('yes confirm') is False


class TestEmergencyTriage:
    def test_english_emergency_returns_108_immediately(self, app):
        with app.test_request_context('/api/voice/message', method='POST'):
            res = receptionist_ai.handle_turn('I have severe chest pain and cannot breathe', patient_id=1)
        assert res['success'] is True
        assert res['emergency'] is True
        assert '108' in res['response']

    def test_tamil_emergency_returns_tamil_108(self, app):
        with app.test_request_context('/api/voice/message', method='POST'):
            res = receptionist_ai.handle_turn('எனக்கு நெஞ்சு வலி மற்றும் மூச்சுத் திணறல் உள்ளது', patient_id=1)
        assert res['success'] is True
        assert res['emergency'] is True
        assert '108' in res['response']
        assert res['language'] == 'ta'


class TestAuthAndSecurity:
    def test_unauthenticated_cannot_start_voice_session(self, client):
        resp = client.post('/api/voice/session/start', json={})
        assert resp.status_code == 401
        assert resp.get_json()['success'] is False

    def test_unauthenticated_cannot_access_appointments(self, client):
        assert client.get('/api/voice/appointments').status_code == 401
        assert client.post('/api/voice/appointments/book', json={'confirmed': True}).status_code == 401
        assert client.post('/api/voice/appointments/cancel', json={'confirmed': True}).status_code == 401
        assert client.post('/api/voice/appointments/reschedule', json={'confirmed': True}).status_code == 401

    def test_session_start_does_not_leak_api_keys(self, client):
        with client.session_transaction() as sess:
            sess['patient_id'] = 42
            sess['patient_name'] = 'Test User'
        resp = client.post('/api/voice/session/start', json={'language': 'ta'})
        assert resp.status_code == 200
        body = resp.get_data(as_text=True)
        assert 'GEMINI_API_KEY' not in body
        assert 'AQ.Ab8RN6' not in body
        data = resp.get_json()
        assert data['success'] is True
        assert 'privacy_notice' in data

    def test_spoofed_patient_id_is_ignored(self, client):
        with client.session_transaction() as sess:
            sess['patient_id'] = 7
            sess['patient_name'] = 'Real Patient'
        with patch('services.voice_receptionist.appointment_service.db_get_patient_appointments', return_value=[]) as mock_get:
            resp = client.get('/api/voice/appointments?patient_id=999')
        assert resp.status_code == 200
        mock_get.assert_called_once_with(7)


class TestConfirmationGateAndBooking:
    def test_vague_reply_does_not_book_pending_action(self, app):
        with app.test_request_context('/api/voice/message', method='POST'):
            state = conversation_manager.get_or_create(patient_id=10)
            conversation_manager.set_pending_action(
                state,
                'book',
                {'doctor_id': 1, 'doctor_name': 'Dr. A', 'date': '2027-01-10', 'time': '10:00'},
                summary_en='Book appointment with Dr. A on 2027-01-10 at 10:00 AM',
            )
            with patch('services.voice_receptionist.appointment_service.create_appointment') as mock_create, \
                 patch.object(receptionist_ai, '_gemini_key', return_value=''):
                res = receptionist_ai.handle_turn('maybe later', patient_id=10, state=state)
            mock_create.assert_not_called()
            assert res['success'] is True

    def test_explicit_confirmation_commits_booking(self, app):
        with app.test_request_context('/api/voice/message', method='POST'):
            state = conversation_manager.get_or_create(patient_id=10)
            conversation_manager.set_pending_action(
                state,
                'book',
                {'doctor_id': 2, 'doctor_name': 'Dr. Priya', 'date': '2027-01-11', 'time': '11:00'},
                summary_en='Book appointment with Dr. Priya on 2027-01-11 at 11:00 AM',
            )
            fake_result = {
                'ok': True,
                'appointment_id': 555,
                'verified': True,
                'appointment': {
                    'appointment_id': 555,
                    'doctor_id': 2,
                    'doctor_name': 'Dr. Priya',
                    'doctor_display_name': 'Dr. Priya — Neurology',
                    'department_name': 'Neurology',
                    'appointment_date': '2027-01-11',
                    'appointment_time': '11:00',
                    'status': 'pending',
                },
            }
            fake_verified = {'ok': True, 'verified': True, 'appointment': fake_result['appointment']}
            with patch('services.voice_receptionist.appointment_service.create_appointment', return_value=fake_result) as mock_create, \
                 patch('services.voice_receptionist.appointment_service.verify_saved_appointment', return_value=fake_verified):
                res = receptionist_ai.handle_turn('Yes, confirm', patient_id=10, state=state)
            mock_create.assert_called_once()
            assert res['action_result']['action'] == 'booked'
            assert res['action_result']['verified'] is True
            assert 'Dr. Priya — Neurology' in res['response']
            assert 'pending' in res['response']
            assert '#555' in res['response']
            assert conversation_manager.get_pending_action(state) is None
            assert state['booking_state']['step'] == 'idle'
            assert state['last_completed']['action'] == 'book'
            # Conversation history is preserved after the workflow completes.
            assert len(state['history']) >= 2

    def test_tamil_explicit_confirmation_commits_booking(self, app):
        with app.test_request_context('/api/voice/message', method='POST'):
            state = conversation_manager.get_or_create(patient_id=11)
            conversation_manager.set_pending_action(
                state,
                'book',
                {'doctor_id': 3, 'doctor_name': 'Dr. Kumar', 'date': '2027-01-12', 'time': '09:30'},
                summary_en='Book Dr. Kumar',
                summary_ta='Dr. Kumar சந்திப்பு பதிவு',
            )
            fake_result = {
                'ok': True,
                'appointment_id': 777,
                'verified': True,
                'appointment': {
                    'appointment_id': 777,
                    'doctor_id': 3,
                    'doctor_name': 'Dr. Kumar',
                    'doctor_display_name': 'Dr. Kumar — Orthopaedics',
                    'department_name': 'Orthopaedics',
                    'appointment_date': '2027-01-12',
                    'appointment_time': '09:30',
                    'status': 'pending',
                },
            }
            fake_verified = {'ok': True, 'verified': True, 'appointment': fake_result['appointment']}
            with patch('services.voice_receptionist.appointment_service.create_appointment', return_value=fake_result) as mock_create, \
                 patch('services.voice_receptionist.appointment_service.verify_saved_appointment', return_value=fake_verified):
                res = receptionist_ai.handle_turn('ஆம், உறுதி', patient_id=11, state=state)
            mock_create.assert_called_once()
            assert res['action_result']['action'] == 'booked'
            assert '#777' in res['response']
            assert 'Dr. Kumar — Orthopaedics' in res['response']

    def test_cancel_rejects_other_patients_appointment(self, client):
        with client.session_transaction() as sess:
            sess['patient_id'] = 10
        with patch('services.appointments.cancel_for_patient',
                   return_value={'ok': False, 'error': 'forbidden', 'message': 'You do not have access to this appointment.', 'status': 403}):
            resp = client.post('/api/voice/appointments/cancel', json={'appointment_id': 99, 'confirmed': True})
        assert resp.status_code == 403


class TestGeminiToolCallingLoop:
    def test_calls_department_tool_then_answers(self, app):
        tool_call_resp = {
            'candidates': [{
                'content': {
                    'role': 'model',
                    'parts': [{'functionCall': {'name': 'get_available_departments', 'args': {}}}],
                }
            }]
        }
        final_resp = {
            'candidates': [{
                'content': {
                    'role': 'model',
                    'parts': [{'text': 'We have Cardiology and General Medicine available.'}],
                }
            }]
        }
        with app.test_request_context('/api/voice/message', method='POST'):
            state = conversation_manager.get_or_create(patient_id=1)
            with patch.object(receptionist_ai, '_gemini_key', return_value='mock-key'), \
                 patch.object(receptionist_ai, '_call_gemini', side_effect=[(tool_call_resp, None), (final_resp, None)]), \
                 patch('services.voice_receptionist.hospital_service.get_available_departments',
                       return_value=[{'department_id': 1, 'name': 'Cardiology'}]) as mock_dept:
                res = receptionist_ai.handle_turn('Which departments do you have?', patient_id=1, state=state)
        assert res['success'] is True
        assert res['provider'] == 'gemini'
        assert 'Cardiology' in res['response']
        mock_dept.assert_called_once()


class TestSharedConversationAndFrontend:
    def test_text_and_voice_share_same_conversation_id(self, client):
        with client.session_transaction() as sess:
            sess['patient_id'] = 15
            sess['patient_name'] = 'Shared User'
        with patch.object(receptionist_ai, '_gemini_key', return_value=''):
            r1 = client.post('/api/voice/message', json={'message': 'What are your hours?', 'mode': 'text'})
            r2 = client.post('/api/voice/message', json={'message': 'Which departments?', 'mode': 'voice'})
        assert r1.status_code == 200 and r2.status_code == 200
        c1 = r1.get_json()['conversation']['conversation_id']
        c2 = r2.get_json()['conversation']['conversation_id']
        assert c1 == c2

    def test_existing_chatbot_route_still_works(self, client):
        with patch.object(receptionist_ai, '_gemini_key', return_value=''):
            resp = client.post('/chatbot', json={'message': 'What are your working hours?'})
        assert resp.status_code == 200
        data = resp.get_json()
        assert data['success'] is True
        assert isinstance(data['response'], str) and len(data['response']) > 0

    def test_separate_chat_voice_mode_removed_and_voice_booking_kept(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        assert not os.path.isfile(os.path.join(root, 'static', 'css', 'voice-receptionist.css'))
        assert not os.path.isfile(os.path.join(root, 'static', 'js', 'voice-receptionist.js'))
        partial_path = os.path.join(root, 'templates', '_chatbot_widget.html')
        with open(partial_path, 'r', encoding='utf-8') as f:
            partial_html = f.read()
        assert 'voice-receptionist.css' not in partial_html
        assert 'voice-receptionist.js' not in partial_html
        assert 'chatbot.js' in partial_html
        for tpl in ('dashboard.html', 'appointments.html', 'index.html'):
            path = os.path.join(root, 'templates', tpl)
            with open(path, 'r', encoding='utf-8') as f:
                html = f.read()
            assert 'voice-receptionist.css' not in html, tpl
            assert 'voice-receptionist.js' not in html, tpl
            assert 'MediCareVoice' not in html, tpl
        index_path = os.path.join(root, 'templates', 'index.html')
        with open(index_path, 'r', encoding='utf-8') as f:
            index_html = f.read()
        assert 'voice-booking.css' in index_html
        assert 'voice_booking.js' in index_html
        assert 'id="vbPanel"' in index_html
        assert 'id="vbOpenBtn"' in index_html
