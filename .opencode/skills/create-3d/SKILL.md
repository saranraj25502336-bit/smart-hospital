---
name: create-3d
description: Create, inspect, preview, and integrate 3D content (GLB/glTF models and Three.js scenes) for the Smart Hospital project. Use whenever the user asks to create a 3D model, 3D asset, 3D scene, low-poly prop, or to add, modify, or debug anything in the 3D hospital map / simulation.
---

# Create 3D Skill

Build 3D assets and scenes that work in this repo with zero external tooling.

## Stack at a glance

| Piece | Where | Notes |
| --- | --- | --- |
| Three.js **r128** (global `THREE`, no ES modules) | `static/vendor/three/three.min.js` | Loaded via `<script defer>`; no bundler, no Node/npm |
| `THREE.OrbitControls`, `THREE.GLTFLoader` | `static/vendor/three/OrbitControls.js`, `GLTFLoader.js` | Classic scripts; `dracoLoader` is `null` |
| 3D hospital simulation | `static/js/hospital-sim.js` + `templates/simulation.html` | Loaded in an iframe by `templates/my_queue.html`; embedded by `static/js/map3d-embed.js` |
| GLB models | `static/models/hospital/<NN_department>/<name>.glb` | Room kits referenced by `ROOM_MODELS` in `hospital-sim.js` |
| Extra GLB packs | `static/models/characters/`, `static/models/new/` | Characters (animated) and props/vehicles/trees |
| Inspect tools | `tools/inspect_glb.py`, `tools/inspect_nodes.py` | Pure Python, report bounds/size/tris/materials/extensions |
| Generator | `.opencode/skills/create-3d/scripts/make_glb.py` | Pure stdlib Python -> valid GLB 2.0 from primitives |
| Preview page | `.opencode/skills/create-3d/assets/preview.html` | Uses the vendored Three.js; `?model=/static/models/...` |

No Blender, Node, trimesh, or pygltflib are installed. Python is at `.venv\Scripts\python.exe` (numpy + Pillow available; stdlib is enough for GLB generation).

## Workflow

### 1. Clarify the target
Decide which of these the user wants:
- **A new model (GLB)** — e.g. "a hospital bed", "a pharmacy shelf".
- **A new/edited 3D scene or feature** — edit `static/js/hospital-sim.js` or a template.
- **A one-off standalone 3D asset** — just produce a `.glb` (plus preview).

### 2. Author the model with `make_glb.py`
Units are **metres**, **+Y up**, right-handed, matching Three.js.
For props placed into the hospital layout, **put the origin at the bottom centre** (`min.y = 0`) so the model sits on the floor when `pos.y = 0` (see `fitModel` in `hospital-sim.js`, which floors models at `-box.min.y + 0.02`).

Write a JSON spec (preferred for anything larger than a couple of boxes):

```json
{
  "name": "ward_bed",
  "shapes": [
    { "type": "box", "name": "bed_frame", "size": [0.95, 0.12, 2.0], "pos": [0, 0.5, 0], "color": "#cbd5e1", "metal": 0.3, "rough": 0.5 },
    { "type": "box", "name": "mattress", "size": [0.88, 0.16, 1.9], "pos": [0, 0.64, 0], "color": "#f8fafc", "rough": 0.9 },
    { "type": "cylinder", "name": "leg", "radius": 0.03, "height": 0.44, "pos": [-0.42, 0.22, -0.9], "color": "#64748b", "metal": 0.6 },
    { "type": "sphere", "name": "caster", "radius": 0.045, "pos": [-0.42, 0.045, -0.9], "color": "#1e293b" }
  ]
}
```

```powershell
.\.venv\Scripts\python.exe .opencode\skills\create-3d\scripts\make_glb.py static\models\hospital\05_general_medicine\ward_bed.glb --spec .opencode\skills\create-3d\examples\ward_bed.json
```

Or inline on the command line (one or more shapes after the output path):

```powershell
.\.venv\Scripts\python.exe .opencode\skills\create-3d\scripts\make_glb.py out.glb `
  box name=body size=1.6,0.9,0.7 pos=0,0.45,0 color=#3b82f6 `
  cylinder name=post radius=0.08 height=1 pos=0,0.7,0 color=#94a3b8 rot=0,45,0
```

**Shape reference**

| `type` | Fields (defaults) | Notes |
| --- | --- | --- |
| `box` | `size` `[x,y,z]` (1,1,1) | Centred on its own origin, flat normals |
| `cylinder` | `radius` 0.5, `height` 1, `segments` 24, `top_radius` = radius | Y axis; `top_radius` makes a frustum |
| `cone` | `radius` 0.5, `height` 1, `segments` 24 | Y axis, apex up |
| `sphere` | `radius` 0.5, `segments` 24, `rings` 16 | Smooth normals |
| `plane` | `size` `[w, d]` (1,1) | XZ plane facing +Y, `doubleSided` by default |

**Common fields** (all shapes): `name`, `pos` `[x,y,z]`, `rot` `[rx,ry,rz]` degrees (applied X, then Y, then Z), `color` (`#rrggbb` / `#rgb` / `[r,g,b]`), `metal` 0..1, `rough` 0..1, `opacity` 0..1, `double` bool.
Colors are converted sRGB -> linear for `baseColorFactor` (correct for glTF PBR).
Output nodes are named after each shape — useful for runtime code (`scene.getObjectByName('mattress')`).

**Complex/organic models** that primitives cannot express: write a small Python script that emits raw vertex/normal/index arrays, or export from an external tool, then **only ship verified GLB 2.0** files (validate with `tools/inspect_glb.py`). Avoid DRACO / meshopt / KTX2 / Basis compression — the vendored loader has **no decoders**, so compressed files will fail to load.

### 3. Validate before wiring anything up
```powershell
.\.venv\Scripts\python.exe tools\inspect_glb.py static\models\hospital\05_general_medicine
.\.venv\Scripts\python.exe tools\inspect_nodes.py static\models\hospital\05_general_medicine\ward_bed.glb
```
Check: size is plausible in metres, `min` y ≈ 0 for floor props, `tris` is modest (keep props in the low thousands; room kits are tens of thousands max), `ext=none`, `tex=0` unless needed.

### 4. Preview it
```powershell
.\.venv\Scripts\python.exe -m http.server 8080
```
Open `http://localhost:8080/.opencode/skills/create-3d/assets/preview.html?model=/static/models/hospital/05_general_medicine/ward_bed.glb` (orbit = drag, zoom = wheel, pan = right-drag). The HUD shows dimensions, mesh/tri counts and animations. If the page needs to live under `static/`, copy `assets/preview.html` there temporarily and delete it afterwards.

### 5. Integrate into the app
**A. Room-kit GLB in the simulation** — add/point an entry in `ROOM_MODELS` (near the top of the model section in `static/js/hospital-sim.js`):
```js
var ROOM_MODELS = {
    1: '05_general_medicine/doctor_consultation_room.glb',
    // ...
    ward_bed: '05_general_medicine/ward_bed.glb'
};
```
- **Name nodes carefully**: `pruneShell(root)` strips any node whose name matches `/(room|wall|floor|ceiling|door|window|sign|signage|booth|shell)/i`. Never include those words in prop names you want kept. Conversely, name shell geometry after them to have it stripped so the kit fits inside the building.
- Models are auto-fitted into the target slot (max height 2.6 m) and floor-aligned by `fitModel`, so exact scale is forgiving — but keep real-world proportions.
- GLBs are loaded two at a time via `loadModel`/`enqueueModel`; the loaded scene is cached in `modelCache` and cloned. Meshes are static (`matrixAutoUpdate = false`) and only `receiveShadow = true` in the room path.
- Always ship a fallback (the existing code draws box/primitive fallbacks on load failure); don't remove them.

**B. Other placements** — characters live in `static/models/characters/` (skinned, animated; use `THREE.AnimationMixer` + `gltf.animations`), free props/vehicles in `static/models/new/`. Reference them through `loadModel('/static/models/...')` or `<iframe src="/hospital">`.

**C. New Three.js scenes/pages** — follow the existing pattern:
```html
<script defer src="{{ url_for('static', filename='vendor/three/three.min.js') }}"></script>
<script defer src="{{ url_for('static', filename='vendor/three/OrbitControls.js') }}"></script>
<script defer src="{{ url_for('static', filename='vendor/three/GLTFLoader.js') }}"></script>
<script defer src="{{ url_for('static', filename='js/your-scene.js') }}?v=1"></script>
```
- Three.js **r128** API: `renderer.outputEncoding = THREE.sRGBEncoding` (not `outputColorSpace`), `THREE.PCFSoftShadowMap`, `MeshStandardMaterial`, `Box3().setFromObject(root)`. `CapsuleGeometry` does **not** exist in r128 (use Cylinder + Sphere).
- No `import`/`export`; everything is an IIFE using the global `THREE`.
- Use `url_for('static', filename=...)` in Flask templates and add/increment `?v=N` to bust caches when editing JS.
- Pause/stop the render loop and dispose geometry/material/renderer on `pagehide` if the page is embedded in an auto-refreshing dashboard (see `templates/my_queue.html`, which intentionally does not reload the page because the 3D iframe stays live).

### 6. Verify end-to-end
- Re-run `tools/inspect_glb.py` on the final folder.
- Start the Flask app (`python app.py`) and open `/hospital` (or the page you touched); check the browser console for `THREE.GLTFLoader` errors and confirm `window.__mchModels.loaded` / `.failed`.
- Run the existing test suite if you touched Python: `.\.venv\Scripts\python.exe -m pytest -q`.

## Conventions & gotchas
- Units: metres, +Y up, right-handed. Door/room heights around 2.4–2.6 m; beds ~0.95 × 2.0 m; counters ~1.1 m tall.
- Put the origin at ground centre for props; keep node translations in the GLB (generator does this automatically so rotations stay intact).
- Emissive/transparent materials: use `opacity < 1` (generator sets `alphaMode: BLEND`); avoid heavy blending over large surfaces.
- Material count = shape count with `make_glb.py`; for big scenes reuse similar colors or merge parts to keep draw calls low.
- Do not edit or regenerate anything inside `static/vendor/three/`.
- Clean up temporary preview files; keep assets under the matching `static/models/...` folder named in snake_case (`ward_bed.glb`).
- The generator is deterministic and safe to re-run; keep the spec JSON next to the asset (or in `.opencode/skills/create-3d/examples/`) so the model can be rebuilt later.

## Quick checklist
- [ ] Spec or command produces the GLB without errors
- [ ] `inspect_glb.py` shows sensible dimensions, `min y ≈ 0`, `ext=none`
- [ ] Previewed in `preview.html` (no console errors, looks right from all angles)
- [ ] Names avoid `pruneShell` regex for props; use them for shell parts
- [ ] Wired into `ROOM_MODELS` / scene code with fallback kept
- [ ] Flask page / simulation loads it with `modelStats.failed == 0`
