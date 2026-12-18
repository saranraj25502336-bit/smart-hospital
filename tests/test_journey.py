from modules import journey


def _stub_journey_sources(monkeypatch, appointment=None, checkin=None, token=None):
    monkeypatch.setattr(journey, '_upcoming_appointment', lambda _patient_id: appointment)
    monkeypatch.setattr(journey, '_latest_appointment', lambda _patient_id: appointment)
    monkeypatch.setattr(journey, '_today_checkin', lambda _patient_id: checkin)
    monkeypatch.setattr(journey, '_today_token', lambda _patient_id: token)


def test_empty_journey_explains_how_to_reach_each_step(monkeypatch):
    _stub_journey_sources(monkeypatch)

    result = journey.build(7)

    assert [step['hint'] for step in result['steps']] == [
        'Book an appointment',
        'Book an appointment to begin',
        'Available after approval',
        'Available after check-in',
        'After your consultation',
    ]


def test_pending_appointment_shows_approval_and_followup_guidance(monkeypatch):
    _stub_journey_sources(
        monkeypatch,
        appointment={
            'status': 'pending',
            'doctor_name': 'Dr. Example',
            'appointment_date': '2026-12-20',
            'appointment_time': '09:30',
        },
    )

    result = journey.build(7)

    assert [step['hint'] for step in result['steps']] == [
        'Dr. Example · 2026-12-20 09:30',
        'Awaiting doctor approval',
        'Available after approval',
        'Available after check-in',
        'After your consultation',
    ]
