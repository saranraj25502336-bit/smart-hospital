# -*- coding: utf-8 -*-
"""Live hospital simulation state for the 3D dashboard.

Reads today's real queue tokens (never medical data), department routing and the
corridor graph already used by the 2D map. Three.js only animates; every
clinical decision still comes from the existing routing engine and queue tables.
"""
from datetime import datetime

from database import Database
from modules import hospital_map

ACTIVE_STATUSES = ('waiting', 'called', 'consulting')


def _initials(name):
    parts = [p for p in str(name or '').strip().split() if p]
    if not parts:
        return 'Patient'
    if len(parts) == 1:
        return parts[0]
    return '{} {}.'.format(parts[0], parts[-1][0].upper())


def _departments():
    db = Database()
    rows = db.fetch_all(
        "SELECT dep.department_id, dep.name, doc.name AS doctor_name, doc.specialization "
        "FROM departments dep LEFT JOIN doctors doc ON dep.doctor_id = doc.doctor_id "
        "WHERE dep.is_active = 1 ORDER BY dep.department_id"
    ) or []
    for row in rows:
        loc = hospital_map.DEPARTMENTS.get(row['department_id']) or {}
        row['room'] = loc.get('room')
        row['wing'] = loc.get('wing')
    return rows


def _today_tokens():
    db = Database()
    return db.fetch_all(
        "SELECT qt.token_id, qt.token_code, qt.department_id, qt.status, qt.created_at, "
        "p.name AS patient_name "
        "FROM queue_tokens qt LEFT JOIN patients p ON qt.patient_id = p.patient_id "
        "WHERE DATE(qt.created_at) = CURRENT_DATE() "
        "ORDER BY qt.token_id"
    ) or []


def state():
    departments = _departments()
    tokens = _today_tokens()

    by_dept = {}
    for token in tokens:
        by_dept.setdefault(token['department_id'], []).append(token)

    patients = []
    in_queue = 0
    consulting = 0
    for token in tokens:
        status = (token.get('status') or 'waiting').lower()
        if status in ACTIVE_STATUSES:
            in_queue += 1
        if status == 'consulting':
            consulting += 1
        patients.append({
            'token_id': token['token_id'],
            'code': token['token_code'],
            'department_id': token['department_id'],
            'status': status,
            'patient': _initials(token.get('patient_name')),
            'created_at': str(token.get('created_at') or ''),
        })

    for dept in departments:
        rows = by_dept.get(dept['department_id'], [])
        dept['tokens'] = [{
            'token_id': t['token_id'],
            'code': t['token_code'],
            'status': (t.get('status') or '').lower(),
            'patient': _initials(t.get('patient_name')),
        } for t in rows if (t.get('status') or '').lower() not in ('cancelled',)]
        dept['waiting'] = sum(1 for t in rows if (t.get('status') or '') == 'waiting')
        dept['consulting'] = sum(1 for t in rows if (t.get('status') or '') == 'consulting')
        dept['completed'] = sum(1 for t in rows if (t.get('status') or '') == 'completed')
        next_waiting = [t for t in rows if (t.get('status') or '') == 'waiting']
        dept['next_token'] = next_waiting[0]['token_code'] if next_waiting else None

    active_patients = len([p for p in patients if p['status'] in ACTIVE_STATUSES])

    return {
        'success': True,
        'generated_at': datetime.now().strftime('%H:%M:%S'),
        'departments': departments,
        'patients': patients,
        'stats': {
            'active': active_patients,
            'in_queue': in_queue,
            'consulting': consulting,
        },
        'rooms': hospital_map.ROOMS,
        'graph': {
            'nodes': {nid: [n['x'], n['y']] for nid, n in hospital_map.NODES.items()},
            'edges': [list(e) for e in hospital_map.EDGES],
            'department_nodes': {str(k): v['node'] for k, v in hospital_map.DEPARTMENTS.items()},
            'start': 'reception',
        },
    }
