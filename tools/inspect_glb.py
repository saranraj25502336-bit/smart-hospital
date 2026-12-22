"""Read-only GLB inspector: reports bbox size, mesh/material/texture stats, animations
and compression extensions for every .glb under static/models/hospital."""
import json
import os
import struct
import sys


def load_glb(path):
    with open(path, 'rb') as fh:
        data = fh.read()
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    assert magic == b'glTF', magic
    offset = 12
    gltf = None
    while offset < length:
        clen, ctype = struct.unpack_from('<II', data, offset)
        offset += 8
        chunk = data[offset:offset + clen]
        offset += clen
        if ctype == 0x4E4F534A:
            gltf = json.loads(chunk.decode('utf-8'))
            break
    return gltf


def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def node_matrix(node):
    if 'matrix' in node:
        m = node['matrix']
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    t = node.get('translation', [0, 0, 0])
    r = node.get('rotation', [0, 0, 0, 1])
    s = node.get('scale', [1, 1, 1])
    x, y, z, w = r
    rot = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0],
        [0, 0, 0, 1],
    ]
    for i in range(3):
        for j in range(3):
            rot[i][j] *= s[j]
    for i in range(3):
        rot[i][3] = t[i]
    return rot


def transform(m, p):
    return [sum(m[i][j] * p[j] for j in range(3)) + m[i][3] for i in range(3)]


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else 'static/models/hospital'
    for dirpath, _dirs, files in sorted(os.walk(root)):
        for name in sorted(files):
            if not name.lower().endswith('.glb'):
                continue
            path = os.path.join(dirpath, name)
            try:
                g = load_glb(path)
            except Exception as exc:  # noqa: BLE001
                print(f'{path}\tERROR\t{exc}')
                continue
            accessors = g.get('accessors', [])
            meshes = g.get('meshes', [])
            lo = [1e9] * 3
            hi = [-1e9] * 3
            stats = {'tris': 0}

            def walk(idx, parent):
                node = g['nodes'][idx]
                m = mat_mul(parent, node_matrix(node))
                if 'mesh' in node:
                    for prim in meshes[node['mesh']].get('primitives', []):
                        pos = prim.get('attributes', {}).get('POSITION')
                        if pos is None:
                            continue
                        acc = accessors[pos]
                        if 'min' not in acc or 'max' not in acc:
                            continue
                        amin, amax = acc['min'], acc['max']
                        for cx in (amin[0], amax[0]):
                            for cy in (amin[1], amax[1]):
                                for cz in (amin[2], amax[2]):
                                    p = transform(m, [cx, cy, cz])
                                    for i in range(3):
                                        lo[i] = min(lo[i], p[i])
                                        hi[i] = max(hi[i], p[i])
                        if 'indices' in prim:
                            stats['tris'] += accessors[prim['indices']]['count'] // 3
                        else:
                            stats['tris'] += acc['count'] // 3
                for child in node.get('children', []):
                    walk(child, m)

            scene = g.get('scenes', [{}])[g.get('scene', 0)]
            identity = [[1 if i == j else 0 for j in range(4)] for i in range(4)]
            for root_idx in scene.get('nodes', []):
                walk(root_idx, identity)

            dims = [round(hi[i] - lo[i], 3) if hi[i] > -1e8 else None for i in range(3)]
            anims = [a.get('name', '?') for a in g.get('animations', [])]
            ext = sorted(set(g.get('extensionsUsed', [])) | set(g.get('extensionsRequired', [])))
            tex = len(g.get('textures', []))
            mats = len(g.get('materials', []))
            nodes_n = len(g.get('nodes', []))
            print('\t'.join([
                path.replace('\\', '/'),
                f'{os.path.getsize(path) // 1024}KB',
                'size=' + 'x'.join(str(d) for d in dims),
                f'min=({lo[0]:.2f},{lo[1]:.2f},{lo[2]:.2f})' if dims[0] is not None else 'min=?',
                f'nodes={nodes_n}',
                f'meshes={len(meshes)}',
                f"tris={stats['tris']}",
                f'mat={mats}',
                f'tex={tex}',
                'anim=' + (','.join(anims) if anims else 'none'),
                'ext=' + (','.join(ext) if ext else 'none'),
                'gen=' + str(g.get('asset', {}).get('generator', '?')),
            ]))


if __name__ == '__main__':
    main()
