# -*- coding: utf-8 -*-
"""Indoor hospital map: waypoints and shortest walking route on the ground floor.

Everything (all eight departments plus pharmacy, lab, billing and imaging) sits
on one floor. Coordinates are "map units" on the floor-plan SVG (1000 x 700);
one unit is about 6 cm, so the building is roughly 60 m wide.
"""
import heapq
import math

METERS_PER_UNIT = 0.06
WALK_METERS_PER_MIN = 75.0   # comfortable indoor walking pace

FLOORS = [
    {'id': 'G', 'name': 'Ground floor',
     'image': '/static/map/ground-floor.svg', 'width': 1000, 'height': 700},
]

# Waypoints. kind: start | facility | corridor | room
NODES = {
    'entrance':  {'floor': 'G', 'x': 500, 'y': 662, 'label': 'Main entrance', 'kind': 'start'},
    'reception': {'floor': 'G', 'x': 500, 'y': 620, 'label': 'Reception desk', 'kind': 'facility'},
    'main_s':    {'floor': 'G', 'x': 500, 'y': 460, 'label': 'Main corridor', 'kind': 'corridor'},
    'main_n':    {'floor': 'G', 'x': 500, 'y': 290, 'label': 'Main corridor', 'kind': 'corridor'},

    'west_n':    {'floor': 'G', 'x': 170, 'y': 290, 'label': 'West corridor', 'kind': 'corridor'},
    'west_n2':   {'floor': 'G', 'x': 375, 'y': 290, 'label': 'West corridor', 'kind': 'corridor'},
    'east_n':    {'floor': 'G', 'x': 635, 'y': 290, 'label': 'East corridor', 'kind': 'corridor'},
    'east_n2':   {'floor': 'G', 'x': 840, 'y': 290, 'label': 'East corridor', 'kind': 'corridor'},
    'west_s':    {'floor': 'G', 'x': 170, 'y': 460, 'label': 'West corridor', 'kind': 'corridor'},
    'west_s2':   {'floor': 'G', 'x': 375, 'y': 460, 'label': 'West corridor', 'kind': 'corridor'},
    'east_s':    {'floor': 'G', 'x': 635, 'y': 460, 'label': 'East corridor', 'kind': 'corridor'},
    'east_s2':   {'floor': 'G', 'x': 840, 'y': 460, 'label': 'East corridor', 'kind': 'corridor'},

    'room_gm':   {'floor': 'G', 'x': 170, 'y': 258, 'label': 'General Medicine', 'kind': 'room'},
    'room_card': {'floor': 'G', 'x': 375, 'y': 258, 'label': 'Cardiology', 'kind': 'room'},
    'room_derm': {'floor': 'G', 'x': 635, 'y': 258, 'label': 'Dermatology', 'kind': 'room'},
    'room_oph':  {'floor': 'G', 'x': 840, 'y': 258, 'label': 'Ophthalmology', 'kind': 'room'},
    'room_orth': {'floor': 'G', 'x': 170, 'y': 428, 'label': 'Orthopaedics', 'kind': 'room'},
    'room_paed': {'floor': 'G', 'x': 375, 'y': 428, 'label': 'Paediatrics', 'kind': 'room'},
    'room_neuro': {'floor': 'G', 'x': 635, 'y': 428, 'label': 'Neurology', 'kind': 'room'},
    'room_ent':  {'floor': 'G', 'x': 840, 'y': 428, 'label': 'ENT', 'kind': 'room'},

    'pharmacy':  {'floor': 'G', 'x': 170, 'y': 570, 'label': 'Pharmacy', 'kind': 'facility'},
    'lab':       {'floor': 'G', 'x': 375, 'y': 570, 'label': 'Pathology lab', 'kind': 'facility'},
    'billing':   {'floor': 'G', 'x': 635, 'y': 570, 'label': 'Billing', 'kind': 'facility'},
    'imaging':   {'floor': 'G', 'x': 840, 'y': 570, 'label': 'Imaging', 'kind': 'facility'},
}

EDGES = [
    ('entrance', 'reception'), ('reception', 'main_s'),
    ('main_s', 'main_n'),
    ('main_n', 'west_n'), ('west_n', 'west_n2'),
    ('main_n', 'east_n'), ('east_n', 'east_n2'),
    ('main_s', 'west_s'), ('west_s', 'west_s2'),
    ('main_s', 'east_s'), ('east_s', 'east_s2'),
    ('west_n', 'room_gm'), ('west_n2', 'room_card'),
    ('east_n', 'room_derm'), ('east_n2', 'room_oph'),
    ('west_s', 'room_orth'), ('west_s2', 'room_paed'),
    ('east_s', 'room_neuro'), ('east_s2', 'room_ent'),
    ('west_s', 'pharmacy'), ('west_s2', 'lab'),
    ('east_s', 'billing'), ('east_s2', 'imaging'),
]

# department_id -> room on the plan
DEPARTMENTS = {
    1: {'node': 'room_gm', 'room': '104', 'x': 170, 'y': 258, 'wing': 'West wing'},
    2: {'node': 'room_card', 'room': '108', 'x': 375, 'y': 258, 'wing': 'West wing'},
    3: {'node': 'room_orth', 'room': '203', 'x': 170, 'y': 428, 'wing': 'West wing'},
    4: {'node': 'room_paed', 'room': '205', 'x': 375, 'y': 428, 'wing': 'West wing'},
    5: {'node': 'room_neuro', 'room': '210', 'x': 635, 'y': 428, 'wing': 'East wing'},
    6: {'node': 'room_derm', 'room': '112', 'x': 635, 'y': 258, 'wing': 'East wing'},
    7: {'node': 'room_ent', 'room': '215', 'x': 840, 'y': 428, 'wing': 'East wing'},
    8: {'node': 'room_oph', 'room': '116', 'x': 840, 'y': 258, 'wing': 'East wing'},
}

# Room rectangles on the plan, used by the 2D map and the 3D walk-through.
ROOMS = [
    {'key': 'gm', 'name': 'General Medicine', 'room': '104', 'x': 60, 'y': 60, 'w': 220, 'h': 198,
     'wing': 'West wing', 'department_id': 1, 'door': 'bottom', 'door_x': 170},
    {'key': 'card', 'name': 'Cardiology', 'room': '108', 'x': 300, 'y': 60, 'w': 150, 'h': 198,
     'wing': 'West wing', 'department_id': 2, 'door': 'bottom', 'door_x': 375},
    {'key': 'derm', 'name': 'Dermatology', 'room': '112', 'x': 550, 'y': 60, 'w': 170, 'h': 198,
     'wing': 'East wing', 'department_id': 6, 'door': 'bottom', 'door_x': 635},
    {'key': 'oph', 'name': 'Ophthalmology', 'room': '116', 'x': 740, 'y': 60, 'w': 200, 'h': 198,
     'wing': 'East wing', 'department_id': 8, 'door': 'bottom', 'door_x': 840},
    {'key': 'orth', 'name': 'Orthopaedics', 'room': '203', 'x': 60, 'y': 320, 'w': 220, 'h': 108,
     'wing': 'West wing', 'department_id': 3, 'door': 'bottom', 'door_x': 170},
    {'key': 'paed', 'name': 'Paediatrics', 'room': '205', 'x': 300, 'y': 320, 'w': 150, 'h': 108,
     'wing': 'West wing', 'department_id': 4, 'door': 'bottom', 'door_x': 375},
    {'key': 'neuro', 'name': 'Neurology', 'room': '210', 'x': 550, 'y': 320, 'w': 170, 'h': 108,
     'wing': 'East wing', 'department_id': 5, 'door': 'bottom', 'door_x': 635},
    {'key': 'ent', 'name': 'ENT', 'room': '215', 'x': 740, 'y': 320, 'w': 200, 'h': 108,
     'wing': 'East wing', 'department_id': 7, 'door': 'bottom', 'door_x': 840},
    {'key': 'pharmacy', 'name': 'Pharmacy', 'room': '', 'x': 60, 'y': 490, 'w': 220, 'h': 160,
     'wing': 'West wing', 'department_id': None, 'door': 'top', 'door_x': 170},
    {'key': 'lab', 'name': 'Pathology lab', 'room': '', 'x': 300, 'y': 490, 'w': 150, 'h': 160,
     'wing': 'West wing', 'department_id': None, 'door': 'top', 'door_x': 375},
    {'key': 'billing', 'name': 'Billing', 'room': '', 'x': 550, 'y': 490, 'w': 170, 'h': 160,
     'wing': 'East wing', 'department_id': None, 'door': 'top', 'door_x': 635},
    {'key': 'imaging', 'name': 'Imaging', 'room': '', 'x': 740, 'y': 490, 'w': 200, 'h': 160,
     'wing': 'East wing', 'department_id': None, 'door': 'top', 'door_x': 840},
]

STARTS = [
    ('entrance', 'Main entrance'),
    ('reception', 'Reception'),
    ('pharmacy', 'Pharmacy'),
    ('lab', 'Pathology lab'),
    ('billing', 'Billing'),
    ('imaging', 'Imaging'),
]

_DEPARTMENT_NAMES = {
    1: 'General Medicine', 2: 'Cardiology', 3: 'Orthopaedics', 4: 'Paediatrics',
    5: 'Neurology', 6: 'Dermatology', 7: 'ENT', 8: 'Ophthalmology',
}


def _department_name(department_id):
    return _DEPARTMENT_NAMES.get(department_id, 'Department')


def _distance(a, b):
    return math.hypot(NODES[a]['x'] - NODES[b]['x'], NODES[a]['y'] - NODES[b]['y'])


def _graph():
    graph = {node: {} for node in NODES}
    for a, b in EDGES:
        d = _distance(a, b)
        graph[a][b] = d
        graph[b][a] = d
    return graph


def shortest_path(start, goal):
    """Dijkstra over the corridor waypoints. Returns a list of node ids."""
    if start not in NODES or goal not in NODES:
        return []
    graph = _graph()
    dist = {start: 0.0}
    prev = {}
    heap = [(0.0, start)]
    while heap:
        cost, node = heapq.heappop(heap)
        if node == goal:
            break
        if cost > dist.get(node, float('inf')):
            continue
        for neighbour, weight in graph[node].items():
            new_cost = cost + weight
            if new_cost < dist.get(neighbour, float('inf')):
                dist[neighbour] = new_cost
                prev[neighbour] = node
                heapq.heappush(heap, (new_cost, neighbour))
    if goal not in prev and goal != start:
        return []
    path = [goal]
    while path[-1] != start:
        path.append(prev[path[-1]])
    return list(reversed(path))


def _dept_info(department_id):
    from database import get_department_by_id, get_doctor_for_department
    department = get_department_by_id(department_id) or {}
    doctor = get_doctor_for_department(department_id) or {}
    return department, doctor


def _steps(path_nodes, department, location):
    """Plain-English directions derived from the waypoint path."""
    steps = [{'text': 'Start at the %s' % NODES[path_nodes[0]]['label'].lower(),
              'icon': 'walk'}]

    if len(path_nodes) > 3:
        side = 'left' if location['x'] < 500 else 'right'
        wing = location['wing']
        steps.append({'text': 'Walk down the main corridor and turn %s into the %s'
                              % (side, wing.lower()),
                      'icon': 'walk'})

    steps.append({'text': 'Arrive at %s — Room %s (%s, ground floor)'
                          % (department.get('name') or _department_name(location.get('department_id')),
                             location['room'], location['wing'].lower()),
                  'icon': 'pin'})
    return steps


def build_route(department_id, start='entrance'):
    """Route data for the minimap: polyline, markers, distance and directions."""
    try:
        department_id = int(department_id)
    except (TypeError, ValueError):
        return {'success': False, 'message': 'Unknown department.'}

    location = DEPARTMENTS.get(department_id)
    if not location:
        return {'success': False, 'message': 'This department has no location on the map yet.'}

    if start not in NODES:
        start = 'entrance'

    department, doctor = _dept_info(department_id)
    path = shortest_path(start, location['node'])
    if not path:
        return {'success': False, 'message': 'No route found on the map.'}

    points = [[NODES[node]['x'], NODES[node]['y']] for node in path]
    distance_units = sum(_distance(a, b) for a, b in zip(path, path[1:]))
    distance_m = max(10, round(distance_units * METERS_PER_UNIT))
    minutes = max(1, int(round(distance_m / WALK_METERS_PER_MIN)))

    markers = []
    for dep_id, dep_loc in DEPARTMENTS.items():
        markers.append({
            'department_id': dep_id,
            'name': department.get('name') if dep_id == department_id else _department_name(dep_id),
            'room': dep_loc['room'],
            'wing': dep_loc['wing'],
            'floor': 'G',
            'x': dep_loc['x'],
            'y': dep_loc['y'],
            'destination': dep_id == department_id,
        })

    facilities = [
        {'id': nid, 'label': NODES[nid]['label'], 'floor': NODES[nid]['floor'],
         'x': NODES[nid]['x'], 'y': NODES[nid]['y'], 'kind': NODES[nid]['kind']}
        for nid in NODES
        if NODES[nid]['kind'] in ('start', 'facility')
    ]

    location = dict(location, department_id=department_id)

    return {
        'success': True,
        'destination': {
            'department_id': department_id,
            'department': department.get('name') or _department_name(department_id),
            'room': location['room'],
            'wing': location['wing'],
            'floor': 'G',
            'floor_name': 'Ground floor',
            'doctor': doctor.get('name'),
            'x': location['x'],
            'y': location['y'],
        },
        'start': {'id': start, 'label': NODES[start]['label']},
        'floors': FLOORS,
        'rooms': ROOMS,
        'markers': markers,
        'facilities': facilities,
        'route': [{'floor': 'G', 'points': points}],
        'steps': _steps(path, department, location),
        'distance_m': distance_m,
        'minutes': minutes,
        'active_floor': 'G',
        'starts': [{'id': sid, 'label': label} for sid, label in STARTS],
    }
