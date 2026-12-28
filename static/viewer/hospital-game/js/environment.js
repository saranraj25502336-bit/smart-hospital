// Loads the hospital GLB, merges static meshes by material, extracts doors,
// entrance glass doors, furniture collision proxies and the analytic room walls.
import * as THREE from '../vendor/three/three.module.js';
import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from '../vendor/three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from '../vendor/three/addons/libs/meshopt_decoder.module.js';

// Resolves once the locally bundled meshopt decoder (WASM) is compiled and ready.
// GLTFLoader.setMeshoptDecoder() is an *instance* method, so each loader created
// below must be configured before loading compressed files.
const meshoptReady = MeshoptDecoder.ready.then(() => MeshoptDecoder);

export { meshoptReady };

const DOOR_RE = /^([A-Z]+)_Room_Door_(Leaf|VisionFrame|VisionGlass|KickPlate|Lever_.*)$/;
const ENTRANCE_RE = /^PUB_Door_Entrance_Leaf_(L|R)$/;

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function normalizeGeo(g) {
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'color') g.deleteAttribute(key);
  }
  g.morphAttributes = {};
  return g;
}

function coloredGeo(srcGeo, color, matrix) {
  let g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  g = normalizeGeo(g);
  if (matrix) g.applyMatrix4(matrix);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

// --- procedural PBR surface textures ------------------------------------------
// The hospital GLB ships without image textures, so surfaces look like flat
// untextured plastic. These small canvas textures (generated once at load)
// give floors real grout lines / gloss variation and add subtle grain to wood,
// walls and fabric. They are shared across every mesh that uses the material.
const TEXTURED_MAT_NAMES = new Set([
  'ceramic_tile', 'lobby_floor', 'wood_laminate', 'painted_plaster', 'fabric', 'medical_upholstery',
]);

function seededRandom(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvasTexture(size, draw, { srgb = true, anisotropy = 4 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if ('colorSpace' in tex) tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

// World-space triplanar UVs (in metres) so tile size is consistent everywhere.
function makeWorldUV(g) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (ny >= nx && ny >= nz) { u = x; v = z; }        // floors / ceilings
    else if (nx >= nz) { u = z; v = y; }               // walls facing X
    else { u = x; v = y; }                             // walls facing Z
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  return new THREE.BufferAttribute(uv, 2);
}

// White glazed porcelain floor tiles: 2x2 tiles per texture with light grey
// grout, per-tile tone variation, faint stone veining and bevelled edges.
function makeTileTextureSet(seed, tileMeters, anisotropy) {
  const SIZE = 512, N = 2, CELL = SIZE / N, GROUT = 5;
  const rnd = seededRandom(seed);
  const tones = [];
  for (let i = 0; i < N * N; i++) tones.push({ v: rnd() });

  const map = makeCanvasTexture(SIZE, (ctx) => {
    ctx.fillStyle = '#798583';
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let ty = 0; ty < N; ty++) {
      for (let tx = 0; tx < N; tx++) {
        const t = tones[ty * N + tx];
        const x = tx * CELL + GROUT / 2, y = ty * CELL + GROUT / 2;
        const w = CELL - GROUT, h = CELL - GROUT;
        const c = Math.round(235 + t.v * 6);
        ctx.fillStyle = `rgb(${c - 2},${c},${c})`;
        ctx.fillRect(x, y, w, h);

        const tr = seededRandom(seed * 31 + ty * 7 + tx * 13 + 5);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        // Soft cloudy polishing marks
        for (let k = 0; k < 5; k++) {
          const gx = x + tr() * w, gy = y + tr() * h, rad = 30 + tr() * 75;
          const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, rad);
          const light = tr() > 0.45;
          grad.addColorStop(0, light ? 'rgba(255,255,255,0.20)' : 'rgba(212,221,220,0.16)');
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(gx - rad, gy - rad, rad * 2, rad * 2);
        }
        // Faint marble veining
        for (let k = 0; k < 3; k++) {
          ctx.beginPath();
          let px = x + tr() * w, py = y - 4;
          ctx.moveTo(px, py);
          while (py < y + h + 4) {
            px += (tr() - 0.5) * 30;
            py += 14 + tr() * 22;
            ctx.lineTo(px, py);
          }
          ctx.strokeStyle = 'rgba(170,182,180,' + (0.24 + tr() * 0.16).toFixed(2) + ')';
          ctx.lineWidth = 0.9 + tr() * 1.0;
          ctx.stroke();
        }
        ctx.restore();

        // Micro-bevel: soft highlight on the top/left edge, shade bottom/right
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x + 1.5, y + h - 2);
        ctx.lineTo(x + 1.5, y + 1.5);
        ctx.lineTo(x + w - 2, y + 1.5);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(92,106,104,0.55)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(x + w - 1.5, y + 2);
        ctx.lineTo(x + w - 1.5, y + h - 1.5);
        ctx.lineTo(x + 2, y + h - 1.5);
        ctx.stroke();
      }
    }
  }, { srgb: true, anisotropy });

  // Roughness: tiles glossy (~0.13), grout matte (~0.88)
  const roughnessMap = makeCanvasTexture(SIZE, (ctx) => {
    ctx.fillStyle = '#e2e2e2';
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let ty = 0; ty < N; ty++) {
      for (let tx = 0; tx < N; tx++) {
        const x = tx * CELL + GROUT / 2, y = ty * CELL + GROUT / 2;
        const w = CELL - GROUT, h = CELL - GROUT;
        ctx.fillStyle = 'rgb(36,36,36)';
        ctx.fillRect(x, y, w, h);
        const tr = seededRandom(seed * 17 + ty * 5 + tx * 11 + 3);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        for (let k = 0; k < 7; k++) {
          const gx = x + tr() * w, gy = y + tr() * h, rad = 16 + tr() * 46;
          const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, rad);
          grad.addColorStop(0, `rgba(96,96,96,${0.10 + tr() * 0.08})`);
          grad.addColorStop(1, 'rgba(96,96,96,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(gx - rad, gy - rad, rad * 2, rad * 2);
        }
        ctx.restore();
        ctx.strokeStyle = 'rgba(150,150,150,0.5)';
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
      }
    }
  }, { srgb: false, anisotropy: 2 });

  // Bump: raised tile faces with a bevelled edge dropping into the grout
  const bumpMap = makeCanvasTexture(SIZE, (ctx) => {
    ctx.fillStyle = '#242424';
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let ty = 0; ty < N; ty++) {
      for (let tx = 0; tx < N; tx++) {
        const x = tx * CELL + GROUT / 2, y = ty * CELL + GROUT / 2;
        const w = CELL - GROUT, h = CELL - GROUT;
        ctx.fillStyle = '#8e8e8e';
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
        ctx.fillStyle = '#c6c6c6';
        ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
        ctx.fillStyle = '#d6d6d6';
        ctx.fillRect(x + 8, y + 8, w - 16, h - 16);
      }
    }
  }, { srgb: false, anisotropy: 2 });

  const repeat = 1 / (N * tileMeters);
  for (const t of [map, roughnessMap, bumpMap]) t.repeat.set(repeat, repeat);
  return { map, roughnessMap, bumpMap, tileMeters };
}

// Warm oak wood laminate with plank seams and fine grain.
function makeWoodTextureSet(anisotropy) {
  const SIZE = 256;
  const map = makeCanvasTexture(SIZE, (ctx) => {
    const rnd = seededRandom(101);
    ctx.fillStyle = '#b48a5c';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const planks = 4, pw = SIZE / planks;
    for (let p = 0; p < planks; p++) {
      const x = p * pw;
      const tone = (rnd() - 0.5) * 26;
      ctx.fillStyle = `rgb(${Math.round(180 + tone)},${Math.round(138 + tone * 0.8)},${Math.round(92 + tone * 0.6)})`;
      ctx.fillRect(x + 1, 0, pw - 2, SIZE);
      for (let k = 0; k < 11; k++) {
        ctx.beginPath();
        let gx = x + 4 + rnd() * (pw - 8), gy = 0;
        ctx.moveTo(gx, gy);
        while (gy < SIZE) {
          gy += 12 + rnd() * 16;
          gx += (rnd() - 0.5) * 4;
          ctx.lineTo(gx, gy);
        }
        ctx.strokeStyle = `rgba(${Math.round(100 + rnd() * 30)},${Math.round(70 + rnd() * 20)},${Math.round(40 + rnd() * 15)},${(0.18 + rnd() * 0.16).toFixed(2)})`;
        ctx.lineWidth = 0.8 + rnd();
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(84,58,34,0.55)';
      ctx.fillRect(x, 0, 1.5, SIZE);
    }
  }, { srgb: true, anisotropy });
  map.repeat.set(1 / 1.2, 1 / 1.2);
  return { map };
}

// Clean satin wall paint with very soft roller mottling.
function makePlasterTextureSet(anisotropy) {
  const SIZE = 256;
  const map = makeCanvasTexture(SIZE, (ctx) => {
    const rnd = seededRandom(202);
    ctx.fillStyle = '#f5f8f5';
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 320; i++) {
      const x = rnd() * SIZE, y = rnd() * SIZE, r = 8 + rnd() * 30;
      const light = rnd() > 0.5;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, light ? 'rgba(255,255,255,0.08)' : 'rgba(205,212,209,0.06)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }, { srgb: true, anisotropy });
  map.repeat.set(1 / 2.6, 1 / 2.6);
  return { map };
}

// Architectural wall-protection accent band: matte painted panel with faint
// vertical joints every metre and a darker shadow line at the bottom, so the
// band reads as part of the wall instead of a flat coloured sticker.
function makeAccentPanelTextureSet(anisotropy) {
  const SIZE = 256;
  const map = makeCanvasTexture(SIZE, (ctx) => {
    const rnd = seededRandom(311);
    ctx.fillStyle = '#f7f9f7';
    ctx.fillRect(0, 0, SIZE, SIZE);
    // Soft vertical tone variation between panels
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.22)' : 'rgba(198,206,203,0.16)';
      ctx.fillRect(i * (SIZE / 4), 0, SIZE / 4, SIZE);
    }
    // Fine roller / paint texture
    for (let i = 0; i < 260; i++) {
      const x = rnd() * SIZE, y = rnd() * SIZE, r = 6 + rnd() * 22;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rnd() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(190,198,195,0.08)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Panel joints: recessed shadow + highlight
    for (let i = 0; i <= 4; i++) {
      const x = Math.round(i * (SIZE / 4)) % SIZE;
      ctx.fillStyle = 'rgba(120,132,128,0.35)';
      ctx.fillRect(x, 0, 1.5, SIZE);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(x + 1.5, 0, 1, SIZE);
    }
    // Bottom shadow line (wall protection capping)
    ctx.fillStyle = 'rgba(120,132,128,0.20)';
    ctx.fillRect(0, SIZE - 10, SIZE, 10);
  }, { srgb: true, anisotropy });
  map.repeat.set(1 / 4, 1);   // one 4 m block of panels, joints every metre
  return { map };
}

// Fine woven fabric / upholstery micro-pattern (tinted by the material colour).
function makeWeaveTextureSet(anisotropy) {
  const SIZE = 128;
  const draw = (ctx) => {
    ctx.fillStyle = '#ededed';
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let y = 0; y < SIZE; y += 4) {
      ctx.fillStyle = (y / 4) % 2 ? 'rgba(180,180,180,0.55)' : 'rgba(255,255,255,0.6)';
      ctx.fillRect(0, y, SIZE, 1.4);
    }
    for (let x = 0; x < SIZE; x += 4) {
      ctx.fillStyle = (x / 4) % 2 ? 'rgba(165,165,165,0.45)' : 'rgba(255,255,255,0.5)';
      ctx.fillRect(x, 0, 1.4, SIZE);
    }
  };
  const map = makeCanvasTexture(SIZE, draw, { srgb: true, anisotropy });
  const bumpMap = makeCanvasTexture(SIZE, draw, { srgb: false, anisotropy: 2 });
  map.repeat.set(1 / 0.16, 1 / 0.16);
  bumpMap.repeat.set(1 / 0.16, 1 / 0.16);
  return { map, bumpMap };
}

export class Environment {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.root = new THREE.Group();
    this.root.name = 'HOSPITAL_ENVIRONMENT';
    scene.add(this.root);
    this.staticMeshes = [];
    this.boxes = [];          // static collision proxies
    this.benches = [];        // public bench metadata (seat centre, facing, top)
    this.doors = [];          // room doors (movable)
    this.doorsByCode = {};
    this.entranceLeaves = [];
    this.stats = null;
    this.ready = false;
  }

  load(url, data, onProgress) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    return new Promise((resolve, reject) => {
      loader.load(url, (gltf) => {
        try {
          this.process(gltf, data);
          resolve(this);
        } catch (err) {
          reject(err);
        }
      }, (evt) => {
        if (onProgress) {
          const pct = evt && evt.total ? Math.min(1, evt.loaded / evt.total) : 0.5;
          onProgress(pct);
        }
      }, (err) => reject(err));
    });
  }

  process(gltf, data) {
    const model = gltf.scene;
    model.updateMatrixWorld(true);
    const depts = data.departments;
    const deptByCode = {};
    depts.forEach((d) => { deptByCode[d.code] = d; });

    const meshes = [];
    model.traverse((o) => { if (o.isMesh) meshes.push(o); });

    const resolveName = (mesh) => {
      let cur = mesh;
      while (cur && cur !== model) {
        const nm = cur.name || '';
        if (nm && !nm.startsWith('DEPT_') && nm !== 'PUB_ROOT' && !/^[A-Z]+_Room$/.test(nm)) return nm;
        cur = cur.parent;
      }
      return mesh.name || '';
    };

    const nodeBoxes = new Map();
    const staticByMat = new Map();
    const doorParts = {};
    const entranceParts = {};
    // Keep the entrance glass cheap: a basic transparent tint (no PBR env
    // reflections) reads almost the same on sliding doors at a fraction of
    // the fragment cost on integrated GPUs.
    const glassMat = new THREE.MeshBasicMaterial({
      color: 0xa8e2ec, transparent: true, opacity: 0.36,
      depthWrite: false, side: THREE.DoubleSide,
    });
    glassMat.name = 'entrance_glass';
    let triangles = 0;
    const materialNames = new Set();

    for (const obj of meshes) {
      const name = resolveName(obj);
      const geo = obj.geometry;
      triangles += geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;

      // Hidden in game: roof and ceilings (interior view, saves draw calls).
      if (name === 'PUB_Roof' || /_Room_Ceiling$/.test(name) || /^PUB_Ceiling_/.test(name)) continue;

      // Moving room door parts.
      const dm = DOOR_RE.exec(name);
      if (dm) {
        const code = dm[1];
        if (!doorParts[code]) doorParts[code] = [];
        doorParts[code].push({ geo, matrix: obj.matrixWorld.clone(), mat: obj.material });
        continue;
      }
      // Moving entrance glass leaves.
      const em = ENTRANCE_RE.exec(name);
      if (em) {
        entranceParts[em[1]] = { geo, matrix: obj.matrixWorld.clone() };
        continue;
      }

      // Collect world AABB for furniture collision proxies.
      if (geo.boundingBox === null) geo.computeBoundingBox();
      const wb = geo.boundingBox.clone().applyMatrix4(obj.matrixWorld);
      const prev = nodeBoxes.get(name);
      if (prev) prev.union(wb); else nodeBoxes.set(name, wb);

      // Static geometry, merged by material.
      const mat = obj.material;
      if (!mat) continue;
      materialNames.add(mat.name || '');
      const g = geo.clone();
      g.applyMatrix4(obj.matrixWorld);
      // Textured surfaces need world-space UVs (the source model has none).
      const matName = (mat.name || '').toLowerCase();
      if (TEXTURED_MAT_NAMES.has(matName) || matName.startsWith('wall_accent_')) {
        g.setAttribute('uv', makeWorldUV(g));
      }
      if (!staticByMat.has(mat.uuid)) staticByMat.set(mat.uuid, { mat, geos: [] });
      staticByMat.get(mat.uuid).geos.push(g);
    }

    // --- furniture collision boxes --------------------------------------
    const skipCollision = (nm) =>
      /_Room_/.test(nm) ||
      /^PUB_(Floor|Ceiling|Wall|Roof|Light|Door_Entrance|Entrance|Panel|Sign_|Mat|Handrail|Art)/.test(nm);
    for (const [nm, b] of nodeBoxes.entries()) {
      if (skipCollision(nm)) continue;
      const w = b.max.x - b.min.x;
      const d = b.max.z - b.min.z;
      const h = b.max.y - b.min.y;
      if (b.min.y < 0.42 && h > 0.22 && w * d > 0.07) {
        this.boxes.push({ minX: b.min.x, maxX: b.max.x, minZ: b.min.z, maxZ: b.max.z, minY: b.min.y, maxY: b.max.y, type: 'furniture', name: nm });
      }
    }

    // --- public bench metadata (accurate seat centre + facing) -----------
    // Each bench is composed of *_Seats, *_Backs and *_Steel meshes. The seat
    // faces away from the backrest; deriving that direction from the real mesh
    // bounds keeps seated NPCs from facing (and clipping into) the backrest.
    const benchParts = new Map();
    for (const [nm, b] of nodeBoxes.entries()) {
      const bm = /^(PUB_Bench_.+)_(Steel|Seats|Backs)$/.exec(nm);
      if (!bm) continue;
      if (!benchParts.has(bm[1])) benchParts.set(bm[1], {});
      benchParts.get(bm[1])[bm[2]] = b.clone();
    }
    this.benches = [];
    for (const [name, parts] of benchParts.entries()) {
      const seat = parts.Seats || parts.Steel;
      if (!seat) continue;
      const sc = seat.getCenter(new THREE.Vector3());
      let fx = 0, fz = 1;
      if (parts.Backs) {
        const bc = parts.Backs.getCenter(new THREE.Vector3());
        const dx = sc.x - bc.x, dz = sc.z - bc.z;
        if (Math.abs(dx) > Math.abs(dz)) { fx = Math.sign(dx) || 1; fz = 0; }
        else { fz = Math.sign(dz) || 1; fx = 0; }
      }
      const seatW = seat.max.x - seat.min.x;
      const seatD = seat.max.z - seat.min.z;
      const alongX = seatW >= seatD;
      this.benches.push({
        name,
        x: sc.x, z: sc.z,
        fx, fz,
        yaw: Math.atan2(fx, fz),
        alongX,
        length: alongX ? seatW : seatD,
        depth: alongX ? seatD : seatW,
        seatTop: seat.max.y,
      });
    }

    // --- analytic room walls + outer envelope ----------------------------
    const addWall = (minX, maxX, minZ, maxZ, name) => {
      this.boxes.push({ minX, maxX, minZ, maxZ, minY: 0, maxY: 3.6, type: 'wall', name });
    };
    const T = 0.1; // half wall thickness
    for (const d of depts) {
      const cx = d.cx, cz = d.cz;
      const xL = cx - 7.75, xR = cx + 7.75, zN = cz - 5, zS = cz + 5;
      addWall(xL - T, xL + T, cz - 5.1, cz + 5.1, d.code + '_wall_W');
      addWall(xR - T, xR + T, cz - 5.1, cz + 5.1, d.code + '_wall_E');
      const doorOnSouth = d.door === 'south';
      // full wall on the non-door side
      if (doorOnSouth) addWall(cx - 7.85, cx + 7.85, zN - T, zN + T, d.code + '_wall_N');
      else addWall(cx - 7.85, cx + 7.85, zS - T, zS + T, d.code + '_wall_S');
      // door wall with a 1.4 m opening
      const zDoor = doorOnSouth ? zS : zN;
      addWall(cx - 7.85, cx - 0.7, zDoor - T, zDoor + T, d.code + '_wall_door_L');
      addWall(cx + 0.7, cx + 7.85, zDoor - T, zDoor + T, d.code + '_wall_door_R');
    }
    // outer envelope (interior face)
    addWall(-34.1, -33.7, -27.1, 21.1, 'outer_W');
    addWall(33.7, 34.1, -27.1, 21.1, 'outer_E');
    addWall(-34.1, 34.1, -27.1, -26.7, 'outer_N');
    addWall(-34.1, -1.25, 20.7, 21.1, 'outer_S_L');
    addWall(1.25, 34.1, 20.7, 21.1, 'outer_S_R');
    // The entrance opening is not a fixed wall: getBoxes() adds it back while
    // the sliding glass leaves are closed, so the player can walk outside.

    // --- build room doors ------------------------------------------------
    const doorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.14, envMapIntensity: 1.05 });
    doorMat.name = 'door_leaf_vertexcolor';
    const frameAlumMat = new THREE.MeshStandardMaterial({ color: 0xb7c4c2, roughness: 0.28, metalness: 0.72, envMapIntensity: 1.2 });
    const thresholdMat = new THREE.MeshStandardMaterial({ color: 0x8d9b99, roughness: 0.32, metalness: 0.65 });
    const frameGroup = new THREE.Group();
    frameGroup.name = 'DOOR_FRAMES_GROUP';
    const jambGeo = new THREE.BoxGeometry(0.11, 2.26, 0.26);
    const lintelGeo = new THREE.BoxGeometry(1.62, 0.12, 0.28);
    const threshGeo = new THREE.BoxGeometry(1.44, 0.018, 0.26);
    const allDoorCodes = new Set([...Object.keys(doorParts), ...depts.map((d) => d.code)]);
    // Collect doorway casings so all 48 frame boxes become 3 instanced draws.
    const jambMats = [], lintelMats = [], threshMats = [];
    for (const code of allDoorCodes) {
      const d = deptByCode[code];
      if (!d) continue;
      const zDoor = d.doorZ;
      const hingeX = d.cx - 0.67;

      // Brushed-aluminum doorway casing + stainless threshold (non-colliding, lightweight)
      const m = new THREE.Matrix4();
      jambMats.push(m.makeTranslation(d.cx - 0.73, 1.13, zDoor).clone());
      jambMats.push(m.makeTranslation(d.cx + 0.73, 1.13, zDoor).clone());
      lintelMats.push(m.makeTranslation(d.cx, 2.28, zDoor).clone());
      threshMats.push(m.makeTranslation(d.cx, 0.009, zDoor).clone());

      const group = new THREE.Group();
      group.name = 'DOOR_' + code;
      group.position.set(hingeX, 0, zDoor);
      const parts = doorParts[code] || [];
      if (parts.length) {
        const geos = [];
        for (const p of parts) {
          const col = p.mat && p.mat.color ? p.mat.color.clone() : new THREE.Color(0x9a7550);
          const g = coloredGeo(p.geo, col, p.matrix);
          g.deleteAttribute('color');
          // re-add color as linear values from the material colour
          const n = g.attributes.position.count;
          const arr = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
          g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
          geos.push(g);
        }
        const merged = mergeGeometries(geos, false);
        if (merged) {
          merged.translate(-hingeX, 0, -zDoor);
          const mesh = new THREE.Mesh(merged, doorMat);
          mesh.name = 'DOOR_' + code + '_leaf';
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          group.add(mesh);
        }
      }
      this.root.add(group);
      const maxAngle = d.door === 'south' ? 1.42 : -1.42;
      const door = {
        code, name: d.name, x: d.cx, z: zDoor, group,
        side: d.door === 'south' ? -1 : 1,
        open: false, progress: 0, angle: 0, maxAngle,
        box: { minX: d.cx - 0.7, maxX: d.cx + 0.7, minZ: zDoor - 0.12, maxZ: zDoor + 0.12, minY: 0, maxY: 2.2, type: 'door', name: 'door_' + code }
      };
      this.doors.push(door);
      this.doorsByCode[code] = door;
    }
    const addInstancedFrames = (geo, mat, mats, name) => {
      if (!mats.length) return;
      const inst = new THREE.InstancedMesh(geo, mat, mats.length);
      inst.name = name;
      mats.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.instanceMatrix.needsUpdate = true;
      if (inst.computeBoundingSphere) inst.computeBoundingSphere();
      inst.castShadow = false;
      inst.receiveShadow = false;
      frameGroup.add(inst);
    };
    addInstancedFrames(jambGeo, frameAlumMat, jambMats, 'DOOR_FRAME_JAMBS');
    addInstancedFrames(lintelGeo, frameAlumMat, lintelMats, 'DOOR_FRAME_LINTELS');
    addInstancedFrames(threshGeo, thresholdMat, threshMats, 'DOOR_FRAME_THRESHOLDS');
    this.root.add(frameGroup);

    // --- entrance sliding glass leaves -----------------------------------
    for (const side of ['L', 'R']) {
      const part = entranceParts[side];
      if (!part) continue;
      let g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
      g.applyMatrix4(part.matrix);
      const mesh = new THREE.Mesh(g, glassMat);
      mesh.name = 'ENTRANCE_LEAF_' + side;
      this.root.add(mesh);
      this.entranceLeaves.push({ mesh, dir: side === 'L' ? -1 : 1 });
    }

    // --- merge static meshes by material ---------------------------------
    staticByMat.forEach((entry, uid) => {
      let mat = entry.mat;
      const matName = mat.name || '';
      if (matName === 'architectural_glass') {
        // The huge glass shells covered most of the screen and made every
        // frame pay for a transparent physical/PBR shader (measured ~25-30 ms
        // per frame on Intel HD). A light basic tint keeps the look and skips
        // lighting, roughness and environment-map sampling for the glass.
        const oldMat = mat;
        mat = new THREE.MeshBasicMaterial({
          name: 'architectural_glass',
          color: 0xbfe6ee,
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        if (oldMat.map) mat.map = oldMat.map;
        entry.mat = mat;
        oldMat.dispose();
      } else if (matName === 'entrance_glass') {
        // Already a lightweight basic glass material created above.
        entry.mat = mat;
      } else {
        this.tuneMaterial(mat);
      }
      const merged = entry.geos.length === 1 ? entry.geos[0] : mergeGeometries(entry.geos, false);
      if (!merged) return;
      if (entry.geos.length > 1) entry.geos.forEach((g) => g.dispose());
      if (merged !== entry.geos[0]) entry.geos[0].dispose && entry.geos[0].dispose();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = 'STATIC_' + (mat.name || uid);
      const glass = (mat.name || '').includes('glass');
      // The merged static shell + built-in furniture is the largest shadow
      // pass by far (~190k triangles every frame). Props, decor and the
      // moving cast still cast shadows for grounding, so drop the huge
      // static batches from the shadow map and keep them receiving shadows.
      mesh.castShadow = false;
      mesh.receiveShadow = !glass;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.staticMeshes.push(mesh);
    });

    // --- colorful realistic wall signage ("WAY TO → Dept Name") ------------
    this.buildWallSignage(depts);

    // --- sleek ceiling LED linear light strips (open-top friendly) ---------
    this.buildCeilingLighting();

    // hide the source model (geometries are now cloned/merged)
    model.visible = false;

    const totalNodes = (gltf.parser && gltf.parser.json && gltf.parser.json.nodes) ? gltf.parser.json.nodes.length : 0;
    this.stats = {
      triangles: Math.round(triangles),
      nodes: totalNodes,
      materials: materialNames.size,
      staticMeshes: this.staticMeshes.length,
      doors: this.doors.length,
      furnitureBoxes: this.boxes.filter((b) => b.type === 'furniture').length,
      walls: this.boxes.filter((b) => b.type === 'wall').length,
    };
    this.ready = true;
  }

  _getProceduralTextures() {
    if (this._tex) return this._tex;
    const maxAniso = (this.renderer && this.renderer.capabilities && this.renderer.capabilities.getMaxAnisotropy)
      ? this.renderer.capabilities.getMaxAnisotropy() : 4;
    const aniso = Math.min(16, Math.max(1, maxAniso));
    this._tex = {
      tileRoom: makeTileTextureSet(7, 0.8, aniso),      // 80 cm white porcelain (rooms/corridors)
      tileLobby: makeTileTextureSet(23, 1.2, aniso),    // 120 cm large-format lobby tiles
      wood: makeWoodTextureSet(aniso),
      plaster: makePlasterTextureSet(aniso),
      weave: makeWeaveTextureSet(aniso),
      accent: makeAccentPanelTextureSet(aniso),
    };
    return this._tex;
  }

  _applyTileTextures(m, set) {
    m.map = set.map;
    m.roughnessMap = set.roughnessMap;
    m.bumpMap = set.bumpMap;
    m.bumpScale = 0.018;
    m.color.set(0xffffff);
    m.roughness = 1.0;      // driven by the roughness map (tiles glossy, grout matte)
    m.metalness = 0.03;
    m.envMapIntensity = 1.3;
  }

  tuneMaterial(m) {
    if (!m) return;
    const n = (m.name || '').toLowerCase();
    if (n.includes('glass')) {
      m.transparent = true;
      if (n === 'architectural_glass') {
        m.opacity = 0.30;
        m.depthWrite = false;
        m.roughness = 0.04;
        m.metalness = 0.08;
        m.envMapIntensity = 2.0;
      } else if (n === 'display_glass') {
        m.transparent = false;
        m.roughness = 0.08;
        m.metalness = 0.1;
        m.emissiveIntensity = Math.max(m.emissiveIntensity || 0.6, 1.25);
        m.envMapIntensity = 1.55;
      } else {
        m.envMapIntensity = 1.35;
      }
    } else if (n === 'light_panel') {
      m.emissiveIntensity = 1.55;
      m.envMapIntensity = 0.55;
      m.roughness = 0.35;
    } else if (n === 'stainless_steel') {
      m.metalness = 0.9;
      m.roughness = 0.2;
      m.envMapIntensity = 1.85;
    } else if (n === 'brushed_aluminium') {
      m.metalness = 0.8;
      m.roughness = 0.3;
      m.envMapIntensity = 1.55;
    } else if (n === 'ceramic_tile') {
      // Bright white glazed porcelain tiles with visible grout (rooms & corridors)
      this._applyTileTextures(m, this._getProceduralTextures().tileRoom);
      m.color.set('#eef8f7');
    } else if (n === 'lobby_floor') {
      // Large-format polished ivory lobby tiles give the entrance a warm glow.
      this._applyTileTextures(m, this._getProceduralTextures().tileLobby);
      m.color.set('#ecdcc0');
    } else if (n === 'polished_concrete') {
      m.color.set(0xd4dcd8);
      m.roughness = 0.28;
      m.metalness = 0.06;
      m.envMapIntensity = 1.2;
    } else if (n === 'wood_laminate') {
      m.map = this._getProceduralTextures().wood.map;
      m.color.set('#fff7ea');
      m.roughness = 0.4;
      m.metalness = 0.02;
      m.envMapIntensity = 1.05;
    } else if (n === 'medical_plastic') {
      m.color.set('#eef7f4');
      m.roughness = 0.24;
      m.metalness = 0.02;
      m.envMapIntensity = 1.2;
    } else if (n === 'medical_upholstery') {
      const w = this._getProceduralTextures().weave;
      m.map = w.map;
      m.bumpMap = w.bumpMap;
      m.bumpScale = 0.004;
      m.color.set('#3f8f99');
      m.roughness = 0.56;
      m.metalness = 0.0;
      m.envMapIntensity = 0.8;
    } else if (n === 'painted_plaster') {
      // Clean warm-white satin wall paint with faint roller texture so walls
      // read bright and fresh instead of grey.
      m.map = this._getProceduralTextures().plaster.map;
      m.color.set('#ede7dc');
      m.roughness = 0.82;
      m.metalness = 0.0;
      m.envMapIntensity = 0.55;
    } else if (n === 'wall_accent_public') {
      // Seafoam wall-protection accent band with panel joints.
      m.color.set('#78c8b6');
      m.map = this._getProceduralTextures().accent.map;
      m.roughness = 0.78;
      m.metalness = 0.01;
      m.envMapIntensity = 0.6;
    } else if (n === 'accent_public') {
      m.color.set('#129c8c');
      m.roughness = 0.56;
      m.metalness = 0.03;
      m.envMapIntensity = 0.85;
    } else if (n.startsWith('wall_accent_')) {
      // Richer painted accent walls with a subtle roller texture so each
      // department has a clear, cheerful colour identity.
      m.map = this._getProceduralTextures().plaster.map;
      m.color.offsetHSL(0, 0.2, 0.02);
      m.roughness = 0.78;
      m.metalness = 0.01;
      m.envMapIntensity = 0.62;
    } else if (n.startsWith('accent_')) {
      m.color.offsetHSL(0, 0.2, 0.02);
      m.roughness = 0.52;
      m.metalness = 0.03;
      m.envMapIntensity = 0.9;
    } else if (n === 'navy_sign') {
      m.roughness = 0.42;
      m.metalness = 0.14;
      m.envMapIntensity = 1.0;
    } else if (n === 'fabric') {
      const w = this._getProceduralTextures().weave;
      m.map = w.map;
      m.bumpMap = w.bumpMap;
      m.bumpScale = 0.004;
      m.color.set('#237e78');
      m.roughness = 0.88;
      m.metalness = 0.0;
      m.envMapIntensity = 0.42;
    } else if (n === 'rubber') {
      m.roughness = 0.95;
      m.metalness = 0.0;
      m.envMapIntensity = 0.25;
    } else if ('envMapIntensity' in m) {
      m.envMapIntensity = 0.95;
    }
    m.needsUpdate = true;
  }

  _makeSignCanvas(title, subtitle, accentHex, opts = {}) {
    const w = opts.width || 512;
    const h = opts.height || 160;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    // Real hospital wayfinding: a deep department-coloured backlit panel with
    // a brushed-metal bezel, glossy sheen and white lettering. This replaces
    // the old flat white "sticker" plaque.
    const accent = new THREE.Color(accentHex || '#0f766e');
    const deep = accent.clone().multiplyScalar(0.72);
    const mid = accent.clone().lerp(new THREE.Color(0xffffff), 0.2);
    const light = accent.clone().lerp(new THREE.Color(0xffffff), 0.5);
    const hex = (c) => '#' + c.getHexString();

    // Brushed-aluminium bezel
    ctx.fillStyle = '#b9c4c2';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#8b9896';
    ctx.fillRect(0, h - 4, w, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(0, 0, w, 2);

    // Dark seam between bezel and panel
    ctx.fillStyle = '#243330';
    ctx.fillRect(3, 3, w - 6, h - 6);

    // Department-coloured panel with a soft vertical gradient
    const panel = ctx.createLinearGradient(0, 0, w * 0.35, h);
    panel.addColorStop(0, hex(light));
    panel.addColorStop(0.5, hex(mid));
    panel.addColorStop(1, hex(deep));
    ctx.fillStyle = panel;
    ctx.fillRect(6, 6, w - 12, h - 12);

    // Glossy diagonal sheen + inner hairlines (backlit acrylic look)
    const sheen = ctx.createLinearGradient(0, 0, w, h);
    sheen.addColorStop(0, 'rgba(255,255,255,0.20)');
    sheen.addColorStop(0.42, 'rgba(255,255,255,0.02)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.18)');
    ctx.fillStyle = sheen;
    ctx.fillRect(6, 6, w - 12, h - 12);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(6, 6, w - 12, 2);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(6, h - 8, w - 12, 2);

    // Subtitle / "WAY TO →"
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = '600 ' + (opts.subSize || 24) + 'px "Segoe UI", Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(subtitle || 'WAY TO', 34, 32);

    // Main department name
    ctx.fillStyle = '#ffffff';
    let titleSize = opts.titleSize || 44;
    ctx.font = 'bold ' + titleSize + 'px "Segoe UI", Arial, sans-serif';
    const maxTextW = w - 56 - (opts.arrow ? 66 : 0);
    while (ctx.measureText(title).width > maxTextW && titleSize > 22) {
      titleSize -= 2;
      ctx.font = 'bold ' + titleSize + 'px "Segoe UI", Arial, sans-serif';
    }
    ctx.fillText(title, 34, h * 0.62);

    // Optional directional arrow badge on the right
    if (opts.arrow) {
      const cx = w - 44;
      const cy = h * 0.56;
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.beginPath();
      ctx.arc(cx, cy, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hex(deep);
      ctx.font = 'bold 30px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(opts.arrow, cx, cy + 2);
    }

    return canvas;
  }

  buildWallSignage(depts) {
    if (!depts || !depts.length) return;
    const group = new THREE.Group();
    group.name = 'WALL_SIGNAGE_GROUP';

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0xaeb9b7,
      roughness: 0.3,
      metalness: 0.82,
      envMapIntensity: 1.35,
    });
    const signs = [];
    const addSign = (x, y, z, rotY, width, height, title, subtitle, accent, arrow) => {
      signs.push({ x, y, z, rotY, width, height, title, subtitle, accent, arrow });
    };

    for (const d of depts) {
      const doorOnSouth = d.door === 'south';
      const side = doorOnSouth ? 1 : -1;
      const zWall = d.doorZ + side * 0.14;
      const rotY = doorOnSouth ? 0 : Math.PI;
      const accent = d.accent || '#0f766e';

      // 1. Entrance header plaque above the department door
      addSign(d.cx, 2.74, zWall, rotY, 2.05, 0.62, d.name, d.code + ' · SM SMART HOSPITAL', accent, '↓');

      // 2. Flanking corridor "WAY TO →" wall signs on both sides of the door
      const offX = 3.1;
      const leftArrow = doorOnSouth ? '→' : '←';
      const rightArrow = doorOnSouth ? '←' : '→';
      addSign(d.cx - offX, 1.88, zWall, rotY, 1.75, 0.54, d.name, 'WAY TO', accent, leftArrow);
      addSign(d.cx + offX, 1.88, zWall, rotY, 1.75, 0.54, d.name, 'WAY TO', accent, rightArrow);
    }

    // 3. Corridor junction directional boards (West & East wings) facing the main lobby approach
    addSign(-5.6, 2.25, -1.14, Math.PI, 2.35, 0.72, 'Pharmacy & Lab', 'WAY TO · WEST WING', '#258419', '→');
    addSign(5.6, 2.25, -1.14, Math.PI, 2.35, 0.72, 'Billing & Imaging', 'WAY TO · EAST WING', '#5335ba', '←');

    // Also on the lobby-facing south side of Row 3 so visitors walking up from entrance see them immediately
    addSign(-10.75, 2.22, 9.16, 0, 2.45, 0.74, 'West Wing Depts', 'WAY TO · GM / CARD / ORTH', '#2A9D8F', '↑');
    addSign(10.75, 2.22, 9.16, 0, 2.45, 0.74, 'East Wing Depts', 'WAY TO · DERM / OPHT / ENT', '#5DA9E9', '↑');

    // All aluminium housings share one instanced box (1 draw call instead of
    // one per sign). The 40 backlit faces are packed into one texture atlas
    // and merged into a single mesh (1 draw call + 1 texture instead of 40).
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const backingMesh = new THREE.InstancedMesh(unitBox, frameMat, signs.length);
    backingMesh.name = 'WALL_SIGNAGE_BACKINGS';
    const dummy = new THREE.Object3D();
    const cols = 4, cellW = 512, cellH = 160;
    const rows = Math.max(1, Math.ceil(signs.length / cols));
    const atlas = document.createElement('canvas');
    atlas.width = cols * cellW;
    atlas.height = rows * cellH;
    const actx = atlas.getContext('2d');
    const pos = new Float32Array(signs.length * 4 * 3);
    const nor = new Float32Array(signs.length * 4 * 3);
    const uv = new Float32Array(signs.length * 4 * 2);
    const idx = new Uint16Array(signs.length * 6);
    let p = 0, n = 0, u = 0, ix = 0;
    signs.forEach((s, i) => {
      // Render the sign to its own canvas, then copy into the atlas cell.
      const cellX = (i % cols) * cellW, cellY = Math.floor(i / cols) * cellH;
      actx.drawImage(this._makeSignCanvas(s.title, s.subtitle, s.accent, { arrow: s.arrow }), cellX, cellY);
      const u0 = cellX / atlas.width, u1 = (cellX + cellW) / atlas.width;
      const v1 = 1 - cellY / atlas.height, v0 = 1 - (cellY + cellH) / atlas.height;

      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.rotY, 0);
      dummy.scale.set(s.width + 0.09, s.height + 0.09, 0.06);
      dummy.updateMatrix();
      backingMesh.setMatrixAt(i, dummy.matrix);

      const fx = s.x + Math.sin(s.rotY) * 0.036;
      const fz = s.z + Math.cos(s.rotY) * 0.036;
      const hw = s.width / 2, hh = s.height / 2;
      const c = Math.cos(s.rotY), sn = Math.sin(s.rotY);
      // Corners: TL, TR, BL, BR (rotated plane facing +Z in local space).
      const corners = [[-hw, hh, u0, v1], [hw, hh, u1, v1], [-hw, -hh, u0, v0], [hw, -hh, u1, v0]];
      for (const [lx, ly, uu, vv] of corners) {
        pos[p++] = fx + lx * c;
        pos[p++] = s.y + ly;
        pos[p++] = fz - lx * sn;
        nor[n++] = sn; nor[n++] = 0; nor[n++] = c;
        uv[u++] = uu; uv[u++] = vv;
      }
      const b = i * 4;
      idx[ix++] = b; idx[ix++] = b + 2; idx[ix++] = b + 3;
      idx[ix++] = b; idx[ix++] = b + 3; idx[ix++] = b + 1;
    });
    backingMesh.instanceMatrix.needsUpdate = true;
    if (backingMesh.computeBoundingSphere) backingMesh.computeBoundingSphere();
    backingMesh.castShadow = false;
    backingMesh.receiveShadow = false;
    group.add(backingMesh);

    const atlasTex = new THREE.CanvasTexture(atlas);
    if ('colorSpace' in atlasTex) atlasTex.colorSpace = THREE.SRGBColorSpace;
    atlasTex.anisotropy = 4;
    const faceGeo = new THREE.BufferGeometry();
    faceGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    faceGeo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    faceGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    faceGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    if (faceGeo.computeBoundingSphere) faceGeo.computeBoundingSphere();
    const faces = new THREE.Mesh(faceGeo, new THREE.MeshBasicMaterial({ map: atlasTex, toneMapped: false }));
    faces.name = 'WALL_SIGNAGE_FACE';
    faces.castShadow = false;
    faces.receiveShadow = false;
    group.add(faces);

    this.root.add(group);
  }

  buildCeilingLighting() {
    const group = new THREE.Group();
    group.name = 'CEILING_LED_STRIPS';
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xfff8ea, toneMapped: false });
    const housingMat = new THREE.MeshStandardMaterial({ color: 0xdbe6e3, roughness: 0.45, metalness: 0.3 });
    const strips = [];
    const addStrip = (x, z, w, d) => strips.push({ x, z, w, d });
    // Warm recessed LED linear bars along Corridor A, Corridor B & central spine
    for (const z of [-15.5, -2.5]) {
      for (const x of [-26, -15, 0, 15, 26]) addStrip(x, z, 4.2, 0.24);
    }
    // Reception & main lobby accent light bars
    for (const x of [-12, 0, 12]) addStrip(x, 12.2, 4.6, 0.26);
    for (const x of [-10, 10]) addStrip(x, 16.8, 3.8, 0.24);

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const housings = new THREE.InstancedMesh(unitBox, housingMat, strips.length);
    const bars = new THREE.InstancedMesh(unitBox, stripMat, strips.length);
    housings.name = 'CEILING_LED_HOUSINGS';
    bars.name = 'CEILING_LED_BARS';
    const dummy = new THREE.Object3D();
    strips.forEach((s, i) => {
      dummy.position.set(s.x, 3.535, s.z);
      dummy.scale.set(s.w, 0.05, s.d);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      housings.setMatrixAt(i, dummy.matrix);
      dummy.position.set(s.x, 3.51, s.z);
      dummy.scale.set(s.w - 0.08, 0.025, s.d - 0.08);
      dummy.updateMatrix();
      bars.setMatrixAt(i, dummy.matrix);
    });
    housings.instanceMatrix.needsUpdate = true;
    bars.instanceMatrix.needsUpdate = true;
    if (housings.computeBoundingSphere) housings.computeBoundingSphere();
    if (bars.computeBoundingSphere) bars.computeBoundingSphere();
    housings.castShadow = false;
    bars.castShadow = false;
    group.add(housings, bars);
    this.root.add(group);
  }

  getBoxes() {
    // Reuse a single pre-allocated array to avoid per-frame GC spikes.
    if (this._allBoxes === undefined) this._allBoxes = [];
    const out = this._allBoxes;
    out.length = 0;
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) out.push(boxes[i]);
    const doors = this.doors;
    for (let i = 0; i < doors.length; i++) {
      if (doors[i].progress < 0.45) out.push(doors[i].box);
    }
    // Entrance glass doors: solid until the sliding leaves have opened enough.
    const leaves = this.entranceLeaves;
    let entranceOpen = leaves.length > 0;
    for (let i = 0; i < leaves.length; i++) {
      if ((leaves[i].progress || 0) < 0.45) { entranceOpen = false; break; }
    }
    if (!entranceOpen) {
      if (!this._entranceBox) {
        this._entranceBox = { minX: -1.25, maxX: 1.25, minZ: 20.85, maxZ: 21.05, minY: 0, maxY: 2.4, type: 'wall', name: 'outer_entrance' };
      }
      out.push(this._entranceBox);
    }
    return out;
  }

  update(dt, playerPos) {
    for (const d of this.doors) {
      const target = d.open ? 1 : 0;
      if (d.progress !== target) {
        const step = dt * 3.0;
        if (d.progress < target) d.progress = Math.min(target, d.progress + step);
        else d.progress = Math.max(target, d.progress - step);
        d.angle = easeInOut(d.progress) * d.maxAngle;
        d.group.rotation.y = d.angle;
      }
    }
    // Room doors open automatically when the cinematic camera approaches a
    // department, stay open while the camera sweeps around the room, then
    // swing shut again once the camera has moved on.
    const cine = this.cinematicFocus;
    for (const d of this.doors) {
      const side = d.side || 1;
      const dz = ((cine ? cine.z : 0) - d.z) * side;
      const near = !!(cine
        && Math.abs(cine.x - d.x) < 2.9
        && dz > -1.25
        && dz < 4.9);
      if (near) {
        d.cineHold = 0.9;
        if (!d.open) {
          this.toggleDoor(d);
          d.cineOpened = true;
        }
      } else if (d.cineHold > 0) {
        d.cineHold -= dt;
        if (d.cineHold <= 0 && d.open && d.cineOpened) {
          if (this.closeDoor(d, playerPos)) d.cineOpened = false;
          else d.cineHold = 0.35; // never shut a door on the player
        }
      } else if (!d.open) {
        d.cineOpened = false;
      }
    }
    // automatic sliding entrance doors (also open for the cinematic camera)
    const dist = Math.hypot(playerPos.x, playerPos.z - 20.9);
    const focus = this.entranceFocus;
    const focusDist = focus ? Math.hypot(focus.x, focus.z - 20.9) : Infinity;
    const wantOpen = dist < 4.4 || focusDist < 4.4;
    for (const leaf of this.entranceLeaves) {
      leaf.progress = leaf.progress === undefined ? 0 : leaf.progress;
      const target = wantOpen ? 1 : 0;
      if (leaf.progress !== target) {
        const step = dt * 2.2;
        leaf.progress = leaf.progress < target ? Math.min(target, leaf.progress + step) : Math.max(target, leaf.progress - step);
      }
      leaf.mesh.position.x = leaf.dir * 0.62 * easeInOut(leaf.progress);
    }
  }

  toggleDoor(door) {
    if (door.open) {
      // do not close a door while the player stands in the doorway
      return false;
    }
    door.open = true;
    door.progress = Math.max(door.progress, 0.001);
    return true;
  }

  closeDoor(door, playerPos) {
    if (!door.open) return true;
    const inDoorway = Math.abs(playerPos.x - door.x) < 0.95 && Math.abs(playerPos.z - door.z) < 0.85;
    if (inDoorway) return false;
    door.open = false;
    return true;
  }
}
