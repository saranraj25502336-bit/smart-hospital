"""Tests for the rule-based routing engine (current rule schema)."""
from unittest.mock import patch


def _rule(rule_id, priority, condition, action, code='RULE'):
    import json
    return {
        'rule_id': rule_id, 'priority': priority, 'rule_code': code,
        'name': code,
        'condition_json': json.dumps(condition),
        'action_json': json.dumps(action),
    }


class TestRoutingEngine:
    def test_no_rules_goes_to_reception(self):
        from modules import routing_engine
        with patch('modules.routing_engine.get_routing_rules', return_value=[]):
            decision = routing_engine.evaluate({'appointment_exists': False})
        assert decision['blocked'] is True
        assert decision['action'] == 'reception_intervention'
        assert 'assigned_department_id' in decision
        assert 'queue_category' in decision

    def test_appointment_rule_routes_to_department(self):
        from modules import routing_engine
        rule = _rule(1, 10, {'appointment_exists': True, 'appointment_status': 'approved'},
                     {'action': 'route_to_department', 'department_id': 2,
                      'queue_category': 'regular'}, 'RULE 001')
        ctx = {'appointment_exists': True, 'appointment_status': 'approved',
               'doctor_department_id': 2, 'default_department_id': 1}
        with patch('modules.routing_engine.get_routing_rules', return_value=[rule]):
            decision = routing_engine.evaluate(ctx)
        assert decision['blocked'] is False
        assert decision['assigned_department_id'] == 2
        assert decision['queue_category'] == 'regular'

    def test_rejected_appointment_blocks_checkin(self):
        from modules import routing_engine
        rule = _rule(1, 10, {'appointment_status': 'rejected'},
                     {'action': 'block_checkin'}, 'RULE 004')
        with patch('modules.routing_engine.get_routing_rules', return_value=[rule]):
            decision = routing_engine.evaluate({'appointment_status': 'rejected'})
        assert decision['blocked'] is True
        assert decision['action'] == 'block_checkin'

    def test_urgent_priority_gets_clinical_queue(self):
        from modules import routing_engine
        rule = _rule(2, 15, {'clinical_priority': 'urgent'},
                     {'action': 'immediate_assessment'}, 'RULE 005')
        with patch('modules.routing_engine.get_routing_rules', return_value=[rule]):
            decision = routing_engine.evaluate({'clinical_priority': 'urgent'})
        assert decision['queue_category'] == 'clinically prioritized'

    def test_walkin_rule(self):
        from modules import routing_engine
        rule = _rule(3, 30, {'appointment_exists': False},
                     {'action': 'route_to_department', 'department_id': 1,
                      'queue_category': 'walkin'}, 'RULE 006')
        with patch('modules.routing_engine.get_routing_rules', return_value=[rule]):
            decision = routing_engine.evaluate({'appointment_exists': False,
                                                'default_department_id': 1})
        assert decision['queue_category'] == 'walkin'

    def test_active_checkin_wins(self):
        from modules import routing_engine
        decision = routing_engine.evaluate({'has_active_checkin': True,
                                            'existing_token_category': 'walkin'})
        assert decision['queue_category'] == 'walkin'
        assert decision['action'] == 'return_existing_token'

    def test_rules_run_in_priority_order(self):
        from modules import routing_engine
        rules = [
            _rule(2, 20, {'appointment_exists': False}, {'action': 'block_checkin'}, 'B'),
            _rule(1, 5, {'appointment_exists': False},
                  {'action': 'route_to_department', 'department_id': 1}, 'A'),
        ]
        with patch('modules.routing_engine.get_routing_rules', return_value=rules):
            decision = routing_engine.evaluate({'appointment_exists': False})
        assert decision['applied_rule'] == 'A'

    def test_record_routing_decision(self):
        from modules import routing_engine
        with patch('modules.routing_engine.create_routing_log') as create:
            routing_engine.record(1, {'assigned_department_id': 2,
                                      'queue_category': 'regular',
                                      'decision_reason': 'test',
                                      'rule_id': 1}, appointment_id=5,
                                  recorded_by='reception')
        create.assert_called_once()
