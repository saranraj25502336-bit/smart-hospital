---
name: create-3d
description: Create, inspect, preview, and integrate 3D content (GLB/glTF models and Three.js scenes) for the Smart Hospital project. Use whenever the user asks to create a 3D model, 3D asset, 3D scene, low-poly prop, or to add, modify, or debug anything in the 3D hospital map / simulation.
---

# Create 3D Skill

Build 3D assets and scenes that work in this repo with zero external tooling.

## Stack at a glance

| Piece | Where | Notes |
| --- | --- | --- |
| Active 3D hospital | `/hospital` -> `static/viewer/hospital-game/index.html` | Entry script `static/viewer/hospital-game/js/main.js`; embed card in `static/js/map3d-embed.js` points at `/hospital?embed=1` |
| Three.js (ES modules) | `static/viewer/hospital-game/vendor/three/three.module.js` | Loaded through the import map in `index.html`; no bundler, no Node/npm |
| Loader addons | `static/viewer/hospital-game/vendor/three/addons/` | `loaders/GLTFLoader.js`, `libs/meshopt_decoder.module.js`, `utils/BufferGeometryUtils.js`, `utils/SkeletonUtils.js` |
| GLB models | `static/models/new/` (props/vehicles), `static/models/characters/` (skinned characters) | Registered in `PROP_FILES`/`LAYOUT` (`js/props.js`) or `CHARACTER_MANIFEST` (`js/gltf-characters.js`) |
| Hospital shell model | `static/models/sculta/hospital/hospital.glb.gz` | Served pre-compressed at `/hospital-model`; layout data in `sculta/hospital/game_data.json` |
| Pre-compressed GLB siblings | `*.glb.gz` next to active `.glb` files | `app.py` serves the `.gz` sibling with `Content-Encoding: gzip` when a `.glb` URL is requested by a gzip-capable client |
| Inspect tools | `tools/inspect_glb.py`, `tools/inspect_nodes.py` | Pure Python; report bounds/size/tris/materials/extensions and node names |
| Generator | `.opencode/skills/create-3d/scripts/make_glb.py` | Pure stdlib Python -> valid GLB 2.0 from primitives |
| Preview page | `.opencode/skills/create-3d/assets/preview.html` | ES-module preview using the vendored Three.js; `?model=/static/models/...` |

No Blender, Node, trimesh, or pygltflib are installed. Python is at `.venv\Scripts\python.exe` (numpy + Pillow available; stdlib is enough for GLB generation).

## Workflow

### 1. Clarify the target
Decide which of these the user wants:
- **A new model (GLB)** - e.g. "a hospital bed", "a pharmacy shelf".
- **A new/edited 3D scene or feature** - edit `static/viewer/hospital-game/js/*.js` and/or `static/viewer/hospital-game/index.html`.
- **A one-off standalone 3D asset** - just produce a `.glb` (plus preview).

### 2. Author the model with `make_glb.py`
Units are **metres**, **+Y up**, right-handed, matching Three.js.
For props placed into the hospital layout, **put the origin at the bottom centre** (`min.y = 0`) so the model sits on the floor when placed at `y = 0`. `HospitalProps` computes collision bounds from the template bounding box and lifts the model by `-min.y * scale`.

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
.\.venv\Scripts\python.exe .opencode\skills\create-3d\scripts\make_glb.py static\models\new\ward_bed.glb --spec .opencode\skills\create-3d\examples\ward_bed.json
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
Output nodes are named after each shape - useful for runtime code (`scene.getObjectByName('mattress')`).

**Complex/organic models** that primitives cannot express: write a small Python script that emits raw vertex/normal/index arrays, or export from an external tool, then **only ship verified GLB 2.0** files (validate with `tools/inspect_glb.py`). Avoid DRACO / KTX2 / Basis compression - the vendored loaders have no decoders for those. Existing assets may use `EXT_meshopt_compression` (the bundled `meshopt_decoder.module.js` handles it).

### 3. Validate before wiring anything up
```powershell
.\.venv\Scripts\python.exe tools\inspect_glb.py static\models\new
.\.venv\Scripts\python.exe tools\inspect_nodes.py static\models\new\ward_bed.glb
```
Check: size is plausible in metres, `min` y >= 0 for floor props, `tris` is modest (keep props in the low thousands; exterior vehicles/trees can be heavier but avoid multi-100k-triangle props), `ext=none` (or meshopt for existing compressed assets), `tex=0` unless needed.

For every active `.glb`, also write the pre-compressed sibling so production serves it smaller:
```powershell
.\.venv\Scripts\python.exe -c "import gzip, pathlib; p = pathlib.Path('static/models/new/ward_bed.glb'); pathlib.Path(str(p) + '.gz').write_bytes(gzip.compress(p.read_bytes(), compresslevel=9, mtime=0))"
```
Keep the raw `.glb` file as the fallback for clients without gzip support.

### 4. Preview it
```powershell
.\.venv\Scripts\python.exe app.py
```
or for raw static files:
```powershell
.\.venv\Scripts\python.exe -m http.server 8080
```
Open `http://localhost:8080/.opencode/skills/create-3d/assets/preview.html?model=/static/models/new/ward_bed.glb` (orbit = drag, zoom = wheel, pan = right-drag). The HUD shows dimensions, mesh/tri counts and animations. If the page needs to live under `static/`, copy `assets/preview.html` there temporarily and delete it afterwards.

### 5. Integrate into the app
**A. New hospital prop** - copy the GLB into `static/models/new/` (plus its `.glb.gz`), then:
- Add the filename to `PROP_FILES` in `static/viewer/hospital-game/js/props.js`.
- Add a `LAYOUT` entry with one or more placements `{ x, z, ry, scale, y?, collide? }` (use `fitHeight` to normalise oversized source models). Keep its placement on the ground; `HospitalProps` appends collision boxes to `env.boxes` automatically unless `collide: false`.
- Bump `PROP_VERSION` in `props.js` and the `props.js?v=N` import query in `js/main.js` when replacing GLBs so caches refresh.
- Optional custom interactions: push an entry into `this.interactables` inside `HospitalProps._registerPlacement` (see ambulance/cars/cat). `InteractionSystem.refreshDynamicItems()` picks these up after the deferred prop load finishes.
- No single prop should block first paint: `HospitalProps.load()` runs after the first playable frame alongside wall art/decor, and its collision boxes are registered before the NPC nav graph and background cast start. Keep that ordering.

**B. New character model** - copy the skinned GLB into `static/models/characters/` (plus its `.glb.gz`), register the filename in `CHARACTER_MANIFEST` in `static/viewer/hospital-game/js/gltf-characters.js`, and bump `CHARACTER_VERSION` (plus the `gltf-characters.js?v=N` imports if the module changed). Characters are cloned with `SkeletonUtils.clone`; animations in the GLB play through `THREE.AnimationMixer`, and models without clips still get the procedural pose system.

**C. New Three.js scenes/pages** - follow the existing ES-module pattern in `static/viewer/hospital-game/index.html`:
```html
<script type="module" src="/static/viewer/hospital-game/js/your-scene.js?v=1"></script>
```
- **Import the vendored Three.js with relative paths, not bare specifiers.** `import * as THREE from '../vendor/three/three.module.js'` and `import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js'` (from `js/` files). Bare `import ... from 'three'` only works through the page's `<script type="importmap">`, which browsers without import-map support (iOS Safari < 16.4, Firefox < 108, Chrome < 89, older Android WebViews/in-app browsers) cannot resolve - the page dies with `Failed to resolve module specifier "three"` and the `/hospital-model` preload never gets used. The vendored addons already import `../../three.module.js` directly for the same reason; keep it that way. The import map in `index.html` is only a safety net for snippets that still use bare specifiers.
- Add `<link rel="modulepreload">` for heavy shared modules (`three.module.js`, loaders) in the page head.
- Use `url_for('static', filename=...)` in Flask templates and increment `?v=N` in import/script URLs when editing JS.
- Pause/stop the render loop and dispose geometry/material/renderer on `pagehide` if the page is embedded in an auto-refreshing dashboard.
- The legacy `static/js/hospital-sim.js`, `templates/simulation.html`, `ROOM_MODELS` and `static/models/hospital/` were removed - do not reference them. `/simulation` redirects to `/hospital`.

### 6. Verify end-to-end
- Re-run `tools/inspect_glb.py` on the final folder.
- Start the Flask app and open `/hospital` (or the page you touched); check the browser console for `THREE.GLTFLoader` errors and confirm `window.__game.ready` becomes true and `window.__game.stats.npcs` is non-zero after the background cast loads.
- Check that `/static/models/.../file.glb` returns `Content-Encoding: gzip` with `Accept-Encoding: gzip` and raw GLB without it.
- Run the existing test suite if you touched Python: `.\.venv\Scripts\python.exe -m pytest -q`.

## Conventions & gotchas
- Units: metres, +Y up, right-handed. Door/room heights around 2.4-2.6 m; beds ~0.95 x 2.0 m; counters ~1.1 m tall.
- Put the origin at ground centre for props; keep node translations in the GLB (generator does this automatically so rotations stay intact).
- Emissive/transparent materials: use `opacity < 1` (generator sets `alphaMode: BLEND`); avoid heavy blending over large surfaces.
- Material count = shape count with `make_glb.py`; for big scenes reuse similar colors or merge parts to keep draw calls low.
- Do not edit or regenerate anything inside `static/viewer/hospital-game/vendor/three/`; it is the vendored runtime. The only local change is that the addons' internal `from 'three'` was rewritten to `from '../../three.module.js'` so the page works without import maps - do not revert it to a bare specifier.
- Clean up temporary preview files; keep assets under `static/models/new/` or `static/models/characters/` named in snake_case or matching the existing pack style (`ward_bed.glb`).
- The generator is deterministic and safe to re-run; keep the spec JSON next to the asset (or in `.opencode/skills/create-3d/examples/`) so the model can be rebuilt later.

## Quick checklist
- [ ] Spec or command produces the GLB without errors
- [ ] `inspect_glb.py` shows sensible dimensions, `min y >= 0`, supported `ext`
- [ ] `.glb.gz` sibling generated for active `.glb`
- [ ] Previewed in `preview.html` (no console errors, looks right from all angles)
- [ ] Registered in `PROP_FILES`/`LAYOUT` or `CHARACTER_MANIFEST`, cache-busters bumped
- [ ] `/hospital` loads it with `window.__game.ready == true` and no loader errors
