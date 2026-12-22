#!/usr/bin/env python3
"""Build simple GLB (glTF 2.0 binary) models from primitives. Stdlib only.

Coordinates match three.js: +Y up, right-handed, metres.
Rotation [rx, ry, rz] is in degrees, applied about X, then Y, then Z.
Every shape is placed relative to its own origin; node translation = pos.

Examples:
  python make_glb.py bed.glb --spec bed.json
  python make_glb.py desk.glb \
      box name=body size=1.6,0.9,0.7 pos=0,0.45,0 color=#3b82f6 \
      box name=top size=1.7,0.06,0.8 pos=0,0.93,0 color=#e2e8f0 \
      cylinder name=leg radius=0.04 height=0.45 pos=-0.75,0.225,-0.3 color=#64748b

Spec JSON shape keys:
  type      box | cylinder | cone | sphere | plane   (default: box)
  name      node/material name
  pos       [x, y, z] centre position                 (default [0,0,0])
  rot       [rx, ry, rz] degrees                      (default [0,0,0])
  color     "#rrggbb" / "#rgb" / [r,g,b] 0..1
  metal     0..1  metallicFactor                      (default 0)
  rough     0..1  roughnessFactor                     (default 0.75)
  opacity   0..1  alpha                               (default 1)
  double    true/false doubleSided                    (default true for plane)
Shape-specific:
  box       size=[x,y,z]
  cylinder  radius, height, segments, top_radius (frustum)
  cone      radius, height, segments
  sphere    radius, segments, rings
  plane     size=[w, d]  (lies in XZ plane, facing +Y)
"""
import json
import math
import os
import struct
import sys

SHAPE_TYPES = ('box', 'cylinder', 'cone', 'sphere', 'plane')
TUPLE_KEYS = {'size', 'pos', 'rot'}
DEFAULT_COLOR = '#94a3b8'
GENERATOR = 'create-3d make_glb.py'

# --------------------------------------------------------------------------- #
# small vector / matrix helpers
# --------------------------------------------------------------------------- #


def v_add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def v_sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def v_cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def v_norm(a):
    length = math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) or 1.0
    return (a[0] / length, a[1] / length, a[2] / length)


def euler_matrix(rot):
    """Column-vector rotation matrix R = Rz * Ry * Rx (degrees)."""
    rx, ry, rz = (math.radians(float(v)) for v in (list(rot) + [0, 0, 0])[:3])
    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)
    mx = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]]
    my = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]
    mz = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]

    def mul(a, b):
        return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)]
                for i in range(3)]

    return mul(mz, mul(my, mx))


def mat_apply(m, v):
    return (m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
            m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
            m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2])


# --------------------------------------------------------------------------- #
# primitive geometry (each returns positions, normals, indices)
# --------------------------------------------------------------------------- #


def make_quad(center, u, v, n):
    """Quad with corners center +- u +- v, CCW seen from n (u x v = n)."""
    c = center
    corners = [
        v_sub(v_sub(c, u), v),
        v_sub(v_add(c, u), v),
        v_add(v_add(c, u), v),
        v_add(v_sub(c, u), v),
    ]
    return corners, [n, n, n, n], [0, 1, 2, 0, 2, 3]


def make_box(size):
    sx, sy, sz = [float(v) / 2.0 for v in (list(size) + [1, 1, 1])[:3]]
    faces = [
        ((sx, 0, 0), (0, 0, -sz), (0, sy, 0), (1, 0, 0)),    # +X
        ((-sx, 0, 0), (0, 0, sz), (0, sy, 0), (-1, 0, 0)),   # -X
        ((0, sy, 0), (sx, 0, 0), (0, 0, -sz), (0, 1, 0)),    # +Y
        ((0, -sy, 0), (sx, 0, 0), (0, 0, sz), (0, -1, 0)),   # -Y
        ((0, 0, sz), (sx, 0, 0), (0, sy, 0), (0, 0, 1)),     # +Z
        ((0, 0, -sz), (-sx, 0, 0), (0, sy, 0), (0, 0, -1)),  # -Z
    ]
    positions, normals, indices = [], [], []
    for center, u, v, n in faces:
        p, nr, ix = make_quad(center, u, v, n)
        base = len(positions)
        positions += p
        normals += nr
        indices += [base + i for i in ix]
    return positions, normals, indices


def make_plane(size):
    vals = list(size) + [1, 1] if isinstance(size, (list, tuple)) else [size, size]
    w = float(vals[0])
    d = float(vals[2]) if len(vals) > 2 else float(vals[1])
    return make_quad((0, 0, 0), (w / 2.0, 0, 0), (0, 0, -d / 2.0), (0, 1, 0))


def make_cylinder(radius, height, segments=24, top_radius=None):
    r_bot = float(radius)
    r_top = r_bot if top_radius is None else float(top_radius)
    segments = max(3, int(segments))
    h = float(height)
    h2 = h / 2.0
    positions, normals, indices = [], [], []

    # side wall (smooth normals, duplicated seam)
    dr = r_bot - r_top
    nl = math.hypot(h, dr) or 1.0
    for i in range(segments + 1):
        a = 2.0 * math.pi * i / segments
        s, c = math.sin(a), math.cos(a)
        n = (s * h / nl, dr / nl, c * h / nl)
        positions.append((s * r_bot, -h2, c * r_bot))
        normals.append(n)
        positions.append((s * r_top, h2, c * r_top))
        normals.append(n)
    for i in range(segments):
        b0, t0 = 2 * i, 2 * i + 1
        b1, t1 = 2 * i + 2, 2 * i + 3
        indices += [b0, b1, t1, b0, t1, t0]

    # top cap (+Y)
    if r_top > 1e-9:
        base = len(positions)
        positions.append((0, h2, 0))
        normals.append((0, 1, 0))
        start = len(positions)
        for i in range(segments):
            a = 2.0 * math.pi * i / segments
            positions.append((math.sin(a) * r_top, h2, math.cos(a) * r_top))
            normals.append((0, 1, 0))
        for i in range(segments):
            indices += [base, start + i, start + (i + 1) % segments]

    # bottom cap (-Y)
    if r_bot > 1e-9:
        base = len(positions)
        positions.append((0, -h2, 0))
        normals.append((0, -1, 0))
        start = len(positions)
        for i in range(segments):
            a = 2.0 * math.pi * i / segments
            positions.append((math.sin(a) * r_bot, -h2, math.cos(a) * r_bot))
            normals.append((0, -1, 0))
        for i in range(segments):
            indices += [base, start + (i + 1) % segments, start + i]

    return positions, normals, indices


def make_sphere(radius, segments=24, rings=16):
    r = float(radius)
    segments = max(3, int(segments))
    rings = max(2, int(rings))
    positions, normals, indices = [], [], []
    for j in range(rings + 1):
        phi = math.pi * j / rings
        sp, cp = math.sin(phi), math.cos(phi)
        for i in range(segments + 1):
            th = 2.0 * math.pi * i / segments
            d = (sp * math.sin(th), cp, sp * math.cos(th))
            positions.append((d[0] * r, d[1] * r, d[2] * r))
            normals.append(d)

    def idx(j, i):
        return j * (segments + 1) + i

    for j in range(rings):
        for i in range(segments):
            a, b = idx(j, i), idx(j + 1, i)
            c, d = idx(j + 1, i + 1), idx(j, i + 1)
            if j != 0:
                indices += [a, b, c]
            if j != rings - 1:
                indices += [a, c, d]
    return positions, normals, indices


# --------------------------------------------------------------------------- #
# colors / materials
# --------------------------------------------------------------------------- #


def srgb_to_linear(c):
    c = min(1.0, max(0.0, float(c)))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def parse_color(color):
    """Return (r, g, b) in 0..1 sRGB from '#rrggbb', '#rgb', or [r,g,b]."""
    if isinstance(color, (list, tuple)) and len(color) >= 3:
        vals = [float(v) for v in color[:3]]
        if max(vals) > 1.0:
            vals = [v / 255.0 for v in vals]
        return tuple(vals)
    text = str(color).strip().lstrip('#')
    if len(text) == 3:
        text = ''.join(ch * 2 for ch in text)
    if len(text) != 6:
        raise ValueError(f'invalid color {color!r} (expected #rrggbb)')
    return tuple(int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


# --------------------------------------------------------------------------- #
# shape -> node / mesh / material
# --------------------------------------------------------------------------- #


def build_shape(spec, index):
    kind = str(spec.get('type', 'box')).lower()
    if kind not in SHAPE_TYPES:
        raise ValueError(f'unknown shape type {kind!r}; use one of {SHAPE_TYPES}')
    name = str(spec.get('name') or f'{kind}_{index + 1}')
    if kind == 'box':
        positions, normals, indices = make_box(spec.get('size', (1, 1, 1)))
    elif kind == 'plane':
        positions, normals, indices = make_plane(spec.get('size', (1, 1)))
    elif kind == 'cylinder':
        positions, normals, indices = make_cylinder(
            spec.get('radius', 0.5), spec.get('height', 1.0),
            spec.get('segments', 24), spec.get('top_radius'))
    elif kind == 'cone':
        positions, normals, indices = make_cylinder(
            spec.get('radius', 0.5), spec.get('height', 1.0),
            spec.get('segments', 24), 0.0)
    else:  # sphere
        positions, normals, indices = make_sphere(
            spec.get('radius', 0.5), spec.get('segments', 24), spec.get('rings', 16))

    # Rotation is baked into the mesh; translation stays on the node.
    rot = euler_matrix(spec.get('rot', (0, 0, 0)))
    positions = [mat_apply(rot, p) for p in positions]
    normals = [v_norm(mat_apply(rot, n)) for n in normals]

    srgb = parse_color(spec.get('color', DEFAULT_COLOR))
    opacity = float(spec.get('opacity', 1.0))
    double = spec.get('double')
    if double is None:
        double = (kind == 'plane')
    material = {
        'name': name,
        'pbrMetallicRoughness': {
            'baseColorFactor': [srgb_to_linear(srgb[0]), srgb_to_linear(srgb[1]),
                                srgb_to_linear(srgb[2]), opacity],
            'metallicFactor': float(spec.get('metal', 0.0)),
            'roughnessFactor': float(spec.get('rough', 0.75)),
        },
        'doubleSided': bool(double),
    }
    if opacity < 1.0:
        material['alphaMode'] = 'BLEND'
    return name, positions, normals, indices, material


class GlbBuilder:
    def __init__(self):
        self.bin = b''
        self.views = []
        self.accessors = []

    def _view(self, data, target):
        while len(self.bin) % 4:
            self.bin += b'\x00'
        offset = len(self.bin)
        self.bin += data
        view = {'buffer': 0, 'byteOffset': offset, 'byteLength': len(data)}
        if target:
            view['target'] = target
        self.views.append(view)
        return len(self.views) - 1

    def vec3(self, values, with_bounds=False):
        flat = [float(c) for p in values for c in p]
        data = struct.pack('<%df' % len(flat), *flat)
        acc = {
            'bufferView': self._view(data, 34962),
            'componentType': 5126,
            'count': len(values),
            'type': 'VEC3',
        }
        if with_bounds:
            acc['min'] = [min(p[i] for p in values) for i in range(3)]
            acc['max'] = [max(p[i] for p in values) for i in range(3)]
        self.accessors.append(acc)
        return len(self.accessors) - 1

    def indices(self, values):
        if max(values) <= 0xFFFF:
            data = struct.pack('<%dH' % len(values), *values)
            comp = 5123
        else:
            data = struct.pack('<%dI' % len(values), *values)
            comp = 5125
        self.accessors.append({
            'bufferView': self._view(data, 34963),
            'componentType': comp,
            'count': len(values),
            'type': 'SCALAR',
        })
        return len(self.accessors) - 1


def build_glb(scene_name, shapes):
    if not shapes:
        raise ValueError('no shapes given; pass a spec or shape tokens')
    builder = GlbBuilder()
    nodes, meshes, materials = [], [], []
    for i, spec in enumerate(shapes):
        name, positions, normals, indices, material = build_shape(spec, i)
        pos = tuple(float(v) for v in (list(spec.get('pos', (0, 0, 0))) + [0, 0, 0])[:3])
        pos_acc = builder.vec3(positions, with_bounds=True)
        nrm_acc = builder.vec3(normals)
        idx_acc = builder.indices(indices)
        materials.append(material)
        meshes.append({
            'name': name,
            'primitives': [{
                'attributes': {'POSITION': pos_acc, 'NORMAL': nrm_acc},
                'indices': idx_acc,
                'material': len(materials) - 1,
                'mode': 4,
            }],
        })
        node = {'name': name, 'mesh': len(meshes) - 1}
        if any(abs(v) > 1e-12 for v in pos):
            node['translation'] = list(pos)
        nodes.append(node)

    while len(builder.bin) % 4:
        builder.bin += b'\x00'
    gltf = {
        'asset': {'version': '2.0', 'generator': GENERATOR},
        'scene': 0,
        'scenes': [{'name': scene_name, 'nodes': list(range(len(nodes)))}],
        'nodes': nodes,
        'meshes': meshes,
        'materials': materials,
        'accessors': builder.accessors,
        'bufferViews': builder.views,
        'buffers': [{'byteLength': len(builder.bin)}],
    }
    json_bytes = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    while len(json_bytes) % 4:
        json_bytes += b' '
    total = 12 + 8 + len(json_bytes) + 8 + len(builder.bin)
    out = bytearray()
    out += struct.pack('<4sII', b'glTF', 2, total)
    out += struct.pack('<II', len(json_bytes), 0x4E4F534A) + json_bytes
    out += struct.pack('<II', len(builder.bin), 0x004E4942) + builder.bin
    return bytes(out), gltf


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #


def parse_value(key, raw):
    if key in TUPLE_KEYS:
        return tuple(float(v) for v in raw.split(',') if v != '')
    if key == 'double':
        return raw.lower() in ('1', 'true', 'yes', 'on')
    if key == 'segments' or key == 'rings':
        return int(raw)
    if key in ('radius', 'height', 'top_radius', 'metal', 'rough', 'opacity'):
        return float(raw)
    return raw


def parse_tokens(tokens):
    shapes, cur = [], None
    for tok in tokens:
        if tok.lower() in SHAPE_TYPES:
            cur = {'type': tok.lower()}
            shapes.append(cur)
        elif cur is None:
            raise SystemExit(f'expected a shape type {SHAPE_TYPES} first, got {tok!r}')
        elif '=' in tok:
            key, val = tok.split('=', 1)
            cur[key] = parse_value(key, val)
        else:
            raise SystemExit(f'expected key=value, got {tok!r}')
    return shapes


def main(argv):
    args = list(argv)
    spec_path = None
    out_name = None
    if '--spec' in args:
        i = args.index('--spec')
        if i + 1 >= len(args):
            raise SystemExit('--spec needs a JSON file path')
        spec_path = args[i + 1]
        del args[i:i + 2]
    for i, a in enumerate(args):
        if a == '--name' and i + 1 < len(args):
            out_name = args[i + 1]
            del args[i:i + 2]
            break
    if not args:
        raise SystemExit(__doc__)
    out_path = args[0]
    tokens = args[1:]
    if spec_path:
        with open(spec_path, 'r', encoding='utf-8') as fh:
            spec = json.load(fh)
        shapes = spec.get('shapes', [])
        scene_name = out_name or spec.get('name') or os.path.splitext(os.path.basename(out_path))[0]
    else:
        shapes = parse_tokens(tokens)
        scene_name = out_name or os.path.splitext(os.path.basename(out_path))[0]

    data, gltf = build_glb(scene_name, shapes)
    parent = os.path.dirname(os.path.abspath(out_path))
    os.makedirs(parent, exist_ok=True)
    with open(out_path, 'wb') as fh:
        fh.write(data)
    tris = sum(
        gltf['accessors'][prim['indices']]['count'] // 3
        for mesh in gltf['meshes'] for prim in mesh['primitives']
    )
    print(f'wrote {out_path}: {len(data) / 1024:.1f} KB, {len(shapes)} shapes, {tris} tris')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
