"""Tests for queue management (current token/queue API)."""
from unittest.mock import patch


class TestQueueHelpers:
    def test_dept_prefix(self):
        from modules import queue_management
        assert queue_management.dept_prefix('General Medicine') == 'GEN'
        assert queue_management.dept_prefix('Cardiology') == 'CARD'
        assert queue_management.dept_prefix('') == 'GEN'

    def test_generate_token_uses_sequence(self):
        from modules import queue_management
        created = {}

        def fake_create(**kwargs):
            created.update(kwargs)
            return 7

        with patch('modules.queue_management.get_queue_count_before', return_value=0), \
             patch('modules.queue_management.get_token_by_code', return_value=None), \
             patch('modules.queue_management.create_queue_token', side_effect=fake_create):
            token = queue_management.generate_token(
                department_id=1, department_name='General Medicine', patient_id=1,
                category='regular', checkin_id=1,
            )
        assert token['token_code'] == 'GEN-001'
        assert created['token_code'] == 'GEN-001'
        assert created['patient_id'] == 1

    def test_generate_token_increments_sequence(self):
        from modules import queue_management
        with patch('modules.queue_management.get_queue_count_before', return_value=5), \
             patch('modules.queue_management.get_token_by_code', return_value=None), \
             patch('modules.queue_management.create_queue_token', return_value=9):
            token = queue_management.generate_token(
                department_id=1, department_name='General Medicine', patient_id=1,
            )
        assert token['token_code'] == 'GEN-006'

    def test_priority_sorting(self):
        from modules import queue_management
        rows = [
            {'token_id': 1, 'queue_category': 'regular', 'created_at': '2025-01-01 10:00:00'},
            {'token_id': 2, 'queue_category': 'clinically prioritized', 'created_at': '2025-01-01 10:05:00'},
            {'token_id': 3, 'queue_category': 'followup', 'created_at': '2025-01-01 10:03:00'},
            {'token_id': 4, 'queue_category': 'walkin', 'created_at': '2025-01-01 10:02:00'},
        ]
        with patch('modules.queue_management.get_active_tokens_for_department', return_value=rows):
            queue = queue_management.build_department_queue(1)
        assert [item['queue_category'] for item in queue] == [
            'clinically prioritized', 'followup', 'walkin', 'regular']

    def test_estimate_wait_time(self):
        from modules import queue_management
        rows = [{'status': 'waiting'}, {'status': 'waiting'}, {'status': 'called'}]
        with patch('modules.queue_management.get_active_tokens_for_department', return_value=rows):
            wait = queue_management.estimate_wait_min(1, avg_consult_min=10)
        assert wait == 20

    def test_call_next_token(self):
        from modules import queue_management
        rows = [
            {'token_id': 1, 'token_code': 'GEN-001', 'status': 'waiting',
             'queue_category': 'regular', 'created_at': '2025-01-01 10:00:00'},
        ]
        with patch('modules.queue_management.get_active_tokens_for_department', return_value=rows), \
             patch('modules.queue_management.update_token_status') as update, \
             patch('modules.queue_management.create_queue_event_row'), \
             patch('modules.queue_management.get_token_by_code',
                   return_value=dict(rows[0], status='called')):
            result = queue_management.call_next(1, 1)
        assert result['success'] is True
        assert result['token']['token_code'] == 'GEN-001'
        update.assert_called_once()

    def test_advance_status_complete_and_skip(self):
        from modules import queue_management
        with patch('modules.queue_management.update_token_status') as update, \
             patch('modules.queue_management.create_queue_event_row'), \
             patch('modules.queue_management.Database'):
            ok = queue_management.advance_status(1, 'completed')
            skipped = queue_management.advance_status(1, 'skipped', note='not present')
            bad = queue_management.advance_status(1, 'bogus')
        assert ok['success'] is True and skipped['success'] is True
        assert bad['success'] is False
        assert update.call_count == 2

    def test_mask_patient_name(self):
        from modules import queue_management
        assert queue_management.mask_patient_name('Saran Kumar') == 'Saran K.'
        assert queue_management.mask_patient_name('Meena') == 'Meena'
