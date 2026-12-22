"""Read-only: dump node/material names for GLBs + room-centre table.

Usage:
  python tools/inspect_nodes.py                 # default sample + room table
  python tools/inspect_nodes.py path/to/a.glb   # only the given GLB file(s)
"""
import json
import os
import struct
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
from inspect_glb import load_glb


def names(path, limit=60):
    g = load_glb(path)
    nodes = [n.get('name', '?') for n in g.get('nodes', [])]
    mats = [m.get('name', '?') for m in g.get('materials', [])]
    print('\n==', path)
    print('nodes:', ', '.join(nodes[:limit]))
    print('materials:', ', '.join(mats))


if len(sys.argv) > 1:
    for p in sys.argv[1:]:
        names(p)
    sys.exit(0)

for p in [
    'static/models/hospital/05_general_medicine/doctor_consultation_room.glb',
    'static/models/hospital/08_imaging/xray_imaging_room.glb',
    'static/models/hospital/01_building/hospital_building_exterior.glb',
]:
    names(p)

rooms = [
    ('gm', 60, 60, 220, 198), ('card', 300, 60, 150, 198),
    ('derm', 550, 60, 170, 198), ('oph', 740, 60, 200, 198),
    ('orth', 60, 320, 220, 108), ('paed', 300, 320, 150, 108),
    ('neuro', 550, 320, 170, 108), ('ent', 740, 320, 200, 108),
    ('pharmacy', 60, 490, 220, 160), ('lab', 300, 490, 150, 160),
    ('billing', 550, 490, 170, 160), ('imaging', 740, 490, 200, 160),
]
print('\nroom\tcentre_map\tworld_x_m\tworld_z_m\tfootprint_m\tfloor_m2')
for key, x, y, w, h in rooms:
    cx, cy = x + w / 2, y + h / 2
    print(f'{key}\t({cx:.0f},{cy:.0f})\t{(cx - 500) * 0.1:.2f}\t{(cy - 350) * 0.1:.2f}\t'
          f'{w * 0.1:.1f}x{h * 0.1:.1f}\t{w * h * 0.01:.0f}')
