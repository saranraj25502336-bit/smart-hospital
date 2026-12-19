# -*- coding: utf-8 -*-
"""Automated tests for the Smart Check-In & Rule-Based Routing system."""
import json
from unittest.mock import patch


def _rule(rule_id, priority, condition, action, code='RULE'):
    return {
        'rule_id': rule_id, 'priority': priority, 'rule_code': code, 'name': code,
        'condition_json': json.dumps(condition),
        'action_json': json.dumps(action),
    }


class TestRoutingEngineRules:
    def test_rule_engine_routes_approved(self):
        from modules import routing_engine
        ctx = {
            'appointment': {'status': 'approved'}, 'appointment_status': 'approved',
            'doctor_available': True, 'department_available': True,
            'doctor_department_id': 2, 'default_department_id': 1,
            'has_active_checkin': False,
        }
        rules = [_rule(1, 10, {'appointment_status': 'approved', 'doctor_available': True},
                       {'action': 'route_to_department', 'department_id': 2}, 'RULE 001')]
        with patch('modules.routing_engine.get_routing_rules', return_value=rules):
            d = routing_engine.evaluate(ctx)
        assert d['applied_rule'] == 'RULE 001'
        assert d['assigned_department_id'] == 2
        assert d['blocked'] is False

    def test_rule_engine_blocks_rejected(self):
        from modules import routing_engine
        ctx = {'appointment': {'status': 'rejected'}, 'appointment_status': 'rejected',
               'default_department_id': 1, 'has_active_checkin': False}
        rules = [_rule(1, 10, {'appointment_status': 'rejected'},
                       {'action': 'block_checkin'}, 'RULE 004')]
        with patch('modules.routing_engine.get_routing_rules', return_value=rules):
            d = routing_engine.evaluate(ctx)
        assert d.get('action') == 'block_checkin'
        assert d.get('blocked') is True

    def test_rule_engine_walkin(self):
        from modules import routing_engine
        ctx = {'appointment_exists': False, 'appointment_status': None,
               'default_department_id': 1, 'has_active_checkin': False}
        rules = [_rule(1, 5, {'appointment_exists': False},
                       {'action': 'route_to_department', 'department_id': 1,
                        'queue_category': 'walkin'}, 'RULE 006')]
        with patch('modules.routing_engine.get_routing_rules', return_value=rules):
            d = routing_engine.evaluate(ctx)
        assert d['queue_category'] == 'walkin'

    def test_rule_engine_duplicate(self):
        from modules import routing_engine
        d = routing_engine.evaluate({'has_active_checkin': True,
                                     'default_department_id': 1})
        assert d['action'] == 'return_existing_token'

    def test_rule_engine_urgent_priority(self):
        from modules import routing_engine
        ctx = {'appointment': {'status': 'approved'}, 'appointment_status': 'approved',
               'clinical_priority': 'urgent', 'default_department_id': 1,
               'has_active_checkin': False}
        rules = [_rule(2, 15, {'clinical_priority': 'urgent'},
                       {'action': 'immediate_assessment'}, 'RULE 005')]
        with patch('modules.routing_engine.get_routing_rules', return_value=rules):
            d = routing_engine.evaluate(ctx)
        assert d['queue_category'] == 'clinically prioritized'


class TestQRService:
    def test_issue_and_verify_token(self):
        from modules import qr_service
        stored = {}

        def fake_create(appt_id, token_hash, expires):
            stored['hash'] = token_hash
            stored['appointment_id'] = appt_id
            return 1

        def fake_get(token_hash):
            if token_hash != stored.get('hash'):
                return None
            return {'qr_id': 1, 'token_hash': token_hash, 'appointment_id': 1,
                    'is_revoked': 0, 'used_at': None, 'expires_at': None}

        with patch('modules.qr_service.create_qr_token', side_effect=fake_create), \
             patch('modules.qr_service.get_qr_by_hash', side_effect=fake_get), \
             patch('modules.qr_service.mark_qr_used') as mark_used:
            token = qr_service.issue_for_appointment(1, None)
            assert token is not None
            v = qr_service.verify_token(token)
        assert v['valid'] is True and v['appointment_id'] == 1
        mark_used.assert_called_once_with(1)

    def test_revoked_or_used_token_rejected(self):
        from modules import qr_service
        with patch('modules.qr_service.get_qr_by_hash', return_value={
                'qr_id': 1, 'appointment_id': 1, 'is_revoked': 1,
                'used_at': None, 'expires_at': None}):
            assert qr_service.peek_token('abc')['valid'] is False
        with patch('modules.qr_service.get_qr_by_hash', return_value={
                'qr_id': 1, 'appointment_id': 1, 'is_revoked': 0,
                'used_at': '2026-01-01 10:00:00', 'expires_at': None}):
            assert qr_service.peek_token('abc')['valid'] is False


class TestFullCheckinFlow:
    @patch('modules.checkin_service.get_doctor_for_department')
    @patch('modules.checkin_service.get_department_by_id')
    @patch('modules.checkin_service.get_default_department_id')
    @patch('modules.checkin_service.get_doctor_department_for_doctor')
    @patch('modules.checkin_service.get_doctor_by_id')
    @patch('modules.checkin_service.get_appointment_by_id')
    @patch('modules.checkin_service.is_department_available')
    @patch('modules.routing_engine.evaluate')
    @patch('modules.routing_engine.record')
    @patch('modules.queue_management.generate_token')
    @patch('modules.queue_management.estimate_wait_min')
    @patch('modules.checkin_service.create_checkin')
    @patch('modules.checkin_service.get_active_checkin')
    @patch('modules.checkin_service.get_patient_by_id')
    def test_full_checkin_flow_mocked(
            self, mock_get_patient, mock_active_checkin, mock_create_checkin,
            mock_est_wait, mock_gen_token, mock_record, mock_evaluate,
            mock_dept_avail, mock_get_appt, mock_get_doc, mock_doc_dept,
            mock_default_dept, mock_get_dept, mock_get_dept_doc):
        from modules import checkin_service, routing_engine
        mock_get_patient.return_value = {'patient_id': 1, 'name': 'Test Patient'}
        mock_active_checkin.return_value = None
        mock_get_appt.return_value = {'appointment_id': 1, 'doctor_id': 1,
                                      'status': 'approved', 'patient_id': 1}
        mock_get_doc.return_value = {'doctor_id': 1, 'is_active': 1, 'name': 'Dr Test'}
        mock_doc_dept.return_value = {'department_id': 1}
        mock_default_dept.return_value = 1
        mock_dept_avail.return_value = {'available': True}
        mock_get_dept.return_value = {'name': 'General Medicine'}
        mock_get_dept_doc.return_value = {'doctor_id': 1, 'name': 'Dr Test'}
        mock_est_wait.return_value = 15
        mock_create_checkin.return_value = 1
        mock_gen_token.return_value = {'token_code': 'GEN-001', 'token_id': 1}
        with patch.object(routing_engine, 'evaluate', return_value={
                'blocked': False, 'assigned_department_id': 1,
                'queue_category': 'regular', 'decision_reason': 'Approved'}):
            result = checkin_service.process_checkin(
                patient_id=1, method='qr', appointment_id=1,
                recorded_by='reception')
        assert result['success'] is True
        assert result['token']['token_code'] == 'GEN-001'
        assert result['checkin_id'] == 1

    def test_duplicate_checkin_prevented(self):
        from modules import checkin_service
        with patch('modules.checkin_service.get_patient_by_id',
                   return_value={'patient_id': 1, 'name': 'Test'}), \
             patch('modules.checkin_service.get_active_checkin',
                   return_value={'checkin_id': 1, 'appointment_id': None}), \
             patch('modules.checkin_service.get_active_token_for_patient',
                   return_value={'token_code': 'GEN-001'}), \
             patch('modules.routing_engine.record'):
            result = checkin_service.process_checkin(patient_id=1)
        assert result['success'] is True and result['duplicate'] is True


class TestUnauthorizedAccess:
    def test_patient_api_requires_auth(self, client):
        resp = client.get('/api/patient/1')
        assert resp.status_code in (401, 403, 302)

    def test_queue_api_requires_auth(self, client):
        resp = client.get('/api/queue/1')
        assert resp.status_code in (401, 403, 302)

    def test_admin_analytics_requires_admin(self, client):
        resp = client.get('/admin/analytics')
        assert resp.status_code in (302, 401, 403)

    def test_doctor_routes_require_doctor(self, client):
        resp = client.get('/doctor')
        assert resp.status_code in (302, 401, 403)
