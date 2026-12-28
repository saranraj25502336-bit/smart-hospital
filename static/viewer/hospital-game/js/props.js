// Hospital décor props loaded from static/models/new/.
// Adds the user-supplied GLB models (seating, plants, lamps, beds, cabinets,
// reception / lobby kiosks, columns, an ambulance outside the entrance and a
// clinic cat) without blocking NPC navigation. Collision proxies are appended
// to env.boxes before the NavGraph is built.
import * as THREE from '../vendor/three/three.module.js';
import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from '../vendor/three/addons/utils/SkeletonUtils.js';

const PROP_ROOT = '/static/models/new/';
const PROP_VERSION = '3';

export const PROP_FILES = [
  'avatar-show-Arm_Chair.glb',
  'avatar-show-Long_Chair.glb',
  'avatar-show-Spectator_Chair.glb',
  'avatar-show-Table_Futuristic.glb',
  'avatar-show-Table_Round_01.glb',
  'building-kit-barricade-doorway-b.glb',
  'ca-world-Shelf_04_a.glb',
  'car-kit-ambulance.glb',
  'christmas-Door.glb',
  'crystal-crossroads-FlowerPot_Small_02.glb',
  'crystal-crossroads-Vase_Mid.glb',
  'furniture-bits-armchair_pillows.glb',
  'furniture-bits-bed_single_A.glb',
  'furniture-bits-cabinet_medium.glb',
  'furniture-bits-chair_B.glb',
  'furniture-bits-lamp_standing.glb',
  'furniture-bits-lamp_table.glb',
  'holiday-kit-bench.glb',
  'q-animals-2-Cat.glb',
  'retro-booth-Computer_Structure.glb',
  'tomb-chaser-2-Column01_Art.glb',
  'car-kit-sedan.glb',
  'car-kit-suv.glb',
  'car-kit-taxi.glb',
  'coaster-kit-tree-large.glb',
  'toy-car-kit-tree.glb',
  'transit-bench-01.glb',
  'wr_reception_chair.glb',
  'wr_reception_phone.glb',
  'wr_round_table.glb',
  'wr_coffee_table.glb',
  'wr_waiting_chair.glb',
];

const PI = Math.PI;
const HALF_PI = Math.PI / 2;

// Each entry: file, placements [{ x, z, ry, scale, y?, collide? }].
// Facing convention of the models: +Z is the front (backrest/headboard on -Z).
const LAYOUT = [
  // ---- Main lobby: west lounge (round table, armchair, sofa) --------------
  { file: 'avatar-show-Table_Round_01.glb', places: [
    { x: -24.2, z: 15.2, ry: 0, scale: 1.0 },
  ] },
  { file: 'avatar-show-Arm_Chair.glb', places: [
    { x: -25.65, z: 15.2, ry: HALF_PI, scale: 0.92 },
  ] },
  { file: 'avatar-show-Long_Chair.glb', places: [
    { x: -22.85, z: 15.2, ry: -HALF_PI, scale: 0.88 },
  ] },
  { file: 'furniture-bits-armchair_pillows.glb', places: [
    { x: -24.3, z: 16.95, ry: PI, scale: 0.82 },
  ] },
  { file: 'furniture-bits-lamp_standing.glb', places: [
    { x: -26.75, z: 16.3, ry: 0, scale: 0.74 },
    { x: 26.9, z: 16.5, ry: 0, scale: 0.7 },
  ] },
  { file: 'crystal-crossroads-FlowerPot_Small_02.glb', places: [
    { x: -26.7, z: 13.5, ry: 0.4, scale: 0.85 },
    { x: 28.6, z: 18.1, ry: 1.2, scale: 0.85, collide: false }, // inside balcony planter
  ] },

  // ---- Main lobby: east café seating --------------------------------------
  { file: 'avatar-show-Table_Futuristic.glb', places: [
    { x: 23.9, z: 15.25, ry: 0, scale: 1.0 },
  ] },
  { file: 'furniture-bits-chair_B.glb', places: [
    { x: 22.9, z: 13.85, ry: 0, scale: 0.95 },
    { x: 24.9, z: 13.85, ry: 0, scale: 0.95 },
    { x: 22.9, z: 16.65, ry: PI, scale: 0.95 },
    { x: 24.9, z: 16.65, ry: PI, scale: 0.95 },
  ] },
  { file: 'avatar-show-Spectator_Chair.glb', places: [
    { x: -11.4, z: 12.7, ry: 0, scale: 0.95 },
    { x: -10.0, z: 12.7, ry: 0, scale: 0.95 },
  ] },

  // ---- Entrance lobby accents ---------------------------------------------
  { file: 'crystal-crossroads-Vase_Mid.glb', places: [
    { x: -17.4, z: 19.1, ry: 0.3, scale: 0.8 },
    { x: 17.4, z: 19.1, ry: -0.3, scale: 0.8 },
  ] },
  { file: 'tomb-chaser-2-Column01_Art.glb', places: [
    { x: -5.6, z: 19.2, ry: 0, scale: 0.72 },
    { x: 5.6, z: 19.2, ry: 0, scale: 0.72 },
  ] },
  { file: 'retro-booth-Computer_Structure.glb', places: [
    { x: 19.8, z: 18.9, ry: 0, scale: 0.13 },
  ] },

  // ---- Lifelike lobby details ---------------------------------------------
  { file: 'q-animals-2-Cat.glb', places: [
    { x: 7.0, z: 18.8, ry: 2.4, scale: 0.08, collide: false },
  ] },
  { file: 'furniture-bits-lamp_table.glb', places: [
    { x: -7.6, z: 11.5, ry: 0, scale: 0.32, y: 1.02, collide: false },
    { x: 7.6, z: 11.5, ry: 0, scale: 0.32, y: 1.02, collide: false },
    { x: -24.2, z: 15.2, ry: 0.5, scale: 0.36, y: 0.68, collide: false },
  ] },

  // ---- Corridor A ---------------------------------------------------------
  { file: 'holiday-kit-bench.glb', places: [
    { x: 9.4, z: -16.56, ry: 0, scale: 1.0 },
    { x: -9.4, z: -16.56, ry: 0, scale: 1.0 },
    { x: 16.2, z: -16.56, ry: 0, scale: 1.0 },
    { x: -16.2, z: -16.56, ry: 0, scale: 1.0 },
  ] },
  { file: 'crystal-crossroads-FlowerPot_Small_02.glb', places: [
    { x: -20.4, z: -16.8, ry: 0.4, scale: 0.8 },
    { x: 20.4, z: -16.8, ry: 1.4, scale: 0.8 },
  ] },
  { file: 'building-kit-barricade-doorway-b.glb', places: [
    { x: 12.2, z: -16.82, ry: HALF_PI, scale: 1.0 },
  ] },

  // ---- Pharmacy storage / display -----------------------------------------
  { file: 'furniture-bits-cabinet_medium.glb', places: [
    { x: -22.6, z: 8.25, ry: 0, scale: 1.0 },
  ] },
  { file: 'ca-world-Shelf_04_a.glb', places: [
    { x: -20.4, z: 8.2, ry: 0, scale: 1.0 },
  ] },

  // ---- Paediatrics: festive door decoration -------------------------------
  { file: 'christmas-Door.glb', places: [
    { x: -15.2, z: -13.82, ry: 0, scale: 0.38 },
  ] },

  // ---- Examination rooms: extra beds --------------------------------------
  { file: 'furniture-bits-bed_single_A.glb', places: [
    { x: -25.3, z: -6.8, ry: 0, scale: 1.0 },
  ] },
  { file: 'furniture-bits-bed_single_A.glb', places: [
    { x: -20.7, z: -24.0, ry: 0, scale: 1.0 },
  ] },

  // ---- Extracted from Hospital+waiting+room_main_unbaked.obj --------------
  // Reception desk chairs (behind west & east counters)
  { file: 'wr_reception_chair.glb', places: [
    { x: -6.8, z: 10.2, ry: 0, scale: 0.72, collide: false },
    { x: 6.8, z: 10.2, ry: 0, scale: 0.72, collide: false },
  ] },
  // Reception desk phones (on counter top y = 1.02, inside the desk edge)
  { file: 'wr_reception_phone.glb', places: [
    { x: -6.42, z: 11.38, ry: PI, scale: 0.42, y: 1.02, collide: false },
    { x: 6.42, z: 11.38, ry: PI, scale: 0.42, y: 1.02, collide: false },
  ] },
  // Waiting room chair clusters in west & east lobby wings
  { file: 'wr_waiting_chair.glb', places: [
    { x: -16.5, z: 15.8, ry: 0, scale: 0.54, collide: false },
    { x: 16.5, z: 15.8, ry: PI, scale: 0.54, collide: false },
  ] },
  // Waiting room coffee tables & round side tables
  { file: 'wr_coffee_table.glb', places: [
    { x: -16.5, z: 13.6, ry: 0, scale: 0.42, collide: false },
    { x: 16.5, z: 13.6, ry: 0, scale: 0.42, collide: false },
  ] },
  { file: 'wr_round_table.glb', places: [
    { x: -19.8, z: 15.8, ry: 0, scale: 0.85, collide: false },
    { x: 19.8, z: 15.8, ry: 0, scale: 0.85, collide: false },
    { x: -12.6, z: -15.5, ry: 0, scale: 0.75, collide: false },
    { x: 12.6, z: -15.5, ry: 0, scale: 0.75, collide: false },
  ] },

  // ---- Exterior: ambulance parked on the drop-off apron -------------------
  { file: 'car-kit-ambulance.glb', places: [
    { x: -8.5, z: 27.6, ry: HALF_PI, scale: 1.45, collide: false },
    { x: -21.0, z: 27.6, ry: HALF_PI, scale: 1.45, collide: false },
  ] },

  // ---- Exterior: outdoor waiting benches on the front plaza ---------------
  { file: 'transit-bench-01.glb', places: [
    { x: -6.5, z: 23.0, ry: 0, scale: 1.05, collide: false },
    { x: 6.5, z: 23.0, ry: 0, scale: 1.05, collide: false },
    { x: -15.5, z: 23.0, ry: 0, scale: 1.05, collide: false },
    { x: 15.5, z: 23.0, ry: 0, scale: 1.05, collide: false },
  ] },

  // ---- Exterior fill: light cars, taxis, trees and park greenery ----------
  // Heavy realistic cars/trees were removed to cut ~8.6 MB from the first load.
  // Front parking lot, boulevard and rear staff lot now look busy instead of empty.
  { file: 'car-kit-suv.glb', places: [
    { x: 25.5, z: 29.0, ry: 0, scale: 1.45, collide: false },
    { x: -31.0, z: 29.0, ry: 0, scale: 1.45, collide: false },
    { x: -34.0, z: -33.2, ry: PI, scale: 1.45, collide: false },
    { x: 28.4, z: -33.2, ry: PI, scale: 1.45, collide: false },
  ] },
  { file: 'car-kit-sedan.glb', places: [
    { x: -17.5, z: -33.2, ry: PI, scale: 1.45, collide: false },
    { x: -10.5, z: -33.2, ry: PI, scale: 1.45, collide: false },
    { x: 4.5, z: -33.2, ry: PI, scale: 1.45, collide: false },
    { x: 24.0, z: -33.2, ry: PI, scale: 1.45, collide: false },
    { x: -29.0, z: 32.0, ry: HALF_PI, scale: 1.45, collide: false },
  ] },
  { file: 'car-kit-taxi.glb', places: [
    { x: -29.0, z: 38.0, ry: HALF_PI, scale: 1.45, collide: false },
    { x: 29.0, z: 38.0, ry: -HALF_PI, scale: 1.45, collide: false },
  ] },
  { file: 'coaster-kit-tree-large.glb', places: [
    { x: -50.0, z: 34.0, ry: 0.5, fitHeight: 7.5, collide: false },
    { x: 50.0, z: 34.0, ry: 1.7, fitHeight: 7.2, collide: false },
    { x: -50.0, z: -34.0, ry: 2.2, fitHeight: 8.0, collide: false },
    { x: 50.0, z: -34.0, ry: 0.9, fitHeight: 7.6, collide: false },
    { x: -50.0, z: 12.0, ry: 1.1, fitHeight: 7.0, collide: false },
    { x: 50.0, z: 12.0, ry: 2.6, fitHeight: 7.4, collide: false },
    { x: -50.0, z: -12.0, ry: 0.8, fitHeight: 7.2, collide: false },
    { x: 50.0, z: -12.0, ry: 2.0, fitHeight: 7.0, collide: false },
  ] },
  { file: 'toy-car-kit-tree.glb', places: [
    { x: -30.0, z: 41.5, ry: 0.4, fitHeight: 5.0, collide: false },
    { x: 30.0, z: 41.5, ry: 1.8, fitHeight: 5.2, collide: false },
    { x: -50.0, z: -20.0, ry: 2.4, fitHeight: 5.4, collide: false },
    { x: 50.0, z: -20.0, ry: 0.7, fitHeight: 5.0, collide: false },
    { x: -50.0, z: 26.0, ry: 1.3, fitHeight: 4.8, collide: false },
    { x: 50.0, z: 26.0, ry: 2.9, fitHeight: 5.1, collide: false },
    { x: -50.0, z: -2.0, ry: 1.0, fitHeight: 4.6, collide: false },
    { x: 50.0, z: -2.0, ry: 2.2, fitHeight: 4.9, collide: false },
  ] },
];

// Small woven-fabric texture so the procedural waiting chairs read as real
// upholstery instead of flat coloured boxes.
function makeFabricTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f0f0f0';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 4) {
    ctx.fillStyle = (y / 4) % 2 ? 'rgba(170,170,170,0.55)' : 'rgba(255,255,255,0.6)';
    ctx.fillRect(0, y, 128, 1.3);
  }
  for (let x = 0; x < 128; x += 4) {
    ctx.fillStyle = (x / 4) % 2 ? 'rgba(160,160,160,0.45)' : 'rgba(255,255,255,0.5)';
    ctx.fillRect(x, 0, 1.3, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function configureMesh(obj, castShadows = true) {
  obj.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = castShadows;
    o.receiveShadow = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      if ('envMapIntensity' in m) m.envMapIntensity = 0.95;
      if (m.map && 'anisotropy' in m.map) m.map.anisotropy = 4;
    }
  });
}

export class HospitalProps {
  constructor(scene, env) {
    this.scene = scene;
    this.env = env;
    this.group = new THREE.Group();
    this.group.name = 'HOSPITAL_PROPS';
    scene.add(this.group);
    this.loaded = {};
    this.mixers = [];
    this.cat = null;
    this.placed = [];
    this.errors = [];
    this.interactables = [];
    this.beacons = [];
    this.sirenOn = false;
    this.catBaseY = 0;
    this.catHop = 0;
    this.ready = false;
  }

  async load() {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    // Stream the props with only 3 downloads in flight at a time. Loading all
    // 30+ GLBs at once saturated the connection and froze the first seconds.
    const results = new Array(PROP_FILES.length);
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < PROP_FILES.length) {
        const i = nextIndex++;
        const file = PROP_FILES[i];
        try {
          const value = await loader.loadAsync(PROP_ROOT + encodeURIComponent(file) + '?v=' + PROP_VERSION);
          results[i] = { status: 'fulfilled', value };
        } catch (reason) {
          results[i] = { status: 'rejected', reason };
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    results.forEach((res, i) => {
      const file = PROP_FILES[i];
      if (res.status === 'fulfilled') {
        this.loaded[file] = res.value;
      } else {
        this.errors.push({ file, message: String(res.reason && res.reason.message ? res.reason.message : res.reason) });
        console.error('[HospitalProps] Failed to load ' + file, res.reason);
      }
    });

    this._addExterior();

    for (const entry of LAYOUT) {
      const gltf = this.loaded[entry.file];
      if (!gltf) continue;
      gltf.scene.updateMatrixWorld(true);
      const tplBox = new THREE.Box3().setFromObject(gltf.scene);
      const animated = (gltf.animations && gltf.animations.length) || /Cat/i.test(entry.file);
      if (!animated && entry.places.length > 1 && this._placeInstanced(entry.file, gltf, entry.places, tplBox)) continue;
      for (const place of entry.places) {
        this._place(entry.file, gltf, place, tplBox);
      }
    }

    this._addProceduralFurniture();

    this.ready = true;
    return this;
  }

  // Lightweight procedural grass: 24 flat 14 m patches (48 triangles total
  // instead of ~434k from the old 18k-triangle GLB instanced 24 times).
  _makeGrassTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#56824d';
    ctx.fillRect(0, 0, 256, 256);
    let seed = 1337;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * 256, y = rnd() * 256;
      const len = 4 + rnd() * 9;
      const shade = 55 + Math.floor(rnd() * 65);
      ctx.strokeStyle = 'rgba(' + (shade - 18) + ',' + (shade + 62) + ',' + (shade - 24) + ',' + (0.35 + rnd() * 0.45) + ')';
      ctx.lineWidth = 1 + rnd() * 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rnd() - 0.5) * 4, y - len);
      ctx.stroke();
    }
    // Subtle broad mottling so the tiled patches read as lawn, not wallpaper.
    for (let i = 0; i < 12; i++) {
      const g = ctx.createRadialGradient(rnd() * 256, rnd() * 256, 4, rnd() * 256, rnd() * 256, 70);
      g.addColorStop(0, 'rgba(120,160,96,0.10)');
      g.addColorStop(1, 'rgba(30,60,30,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
    }
    const tex = new THREE.CanvasTexture(c);
    if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    tex.anisotropy = 4;
    return tex;
  }

  _addGrassGround(ext) {
    // 14 m lawn patches around the front, rear and side lawns, matching the
    // hospital footprint. Flat planes keep vertex load negligible.
    const TILE = 14;
    const spots = [];
    for (let x = -49; x <= 49; x += TILE) spots.push([x, 46]);
    for (let z = -25; z <= 17; z += TILE) {
      spots.push([-52, z]);
      spots.push([52, z]);
    }
    for (let x = -49; x <= 49; x += TILE) spots.push([x, -46]);

    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: this._makeGrassTexture() });
    const geo = new THREE.PlaneGeometry(1, 1);
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    mesh.name = 'CAMPUS_GRASS_GROUND';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3(TILE, TILE, 1);
    spots.forEach((spot, i) => {
      p.set(spot[0], -0.034, spot[1]);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.computeBoundingSphere) mesh.computeBoundingSphere();
    ext.add(mesh);
    this.groundTiles = spots.length;
  }

  _makeCampusSignTexture(line1, line2, bgHex, accentHex) {
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 192;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bgHex || '#0b3d35';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = accentHex || '#14b8a6';
    ctx.fillRect(0, 0, c.width, 14);
    ctx.fillRect(0, c.height - 14, c.width, 14);
    // Medical cross emblem on the left
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(92, 96, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#15803d';
    ctx.fillRect(79, 60, 26, 72);
    ctx.fillRect(56, 83, 72, 26);
    // Hospital title
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 58px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(line1, 168, 78);
    ctx.fillStyle = '#99f6e4';
    ctx.font = 'bold 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText(line2, 168, 134);
    const tex = new THREE.CanvasTexture(c);
    if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  _addExterior() {
    const ext = new THREE.Group();
    ext.name = 'HOSPITAL_EXTERIOR_CAMPUS';
    this.group.add(ext);

    const grassMat = new THREE.MeshLambertMaterial({ color: 0x67ad5f });
    const asphaltMat = new THREE.MeshLambertMaterial({ color: 0x3f4750 });
    const walkMat = new THREE.MeshLambertMaterial({ color: 0xd6dfdb });
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf7fbfa });
    const redBayMat = new THREE.MeshBasicMaterial({ color: 0xe11d2e });
    const tealMat = new THREE.MeshStandardMaterial({ color: 0x0f9d8f, roughness: 0.32, metalness: 0.28 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xb3bec6, roughness: 0.24, metalness: 0.82 });
    const canopyGlassMat = new THREE.MeshStandardMaterial({
      color: 0x8ee6da, transparent: true, opacity: 0.5, roughness: 0.08, metalness: 0.12, depthWrite: false,
    });
    const whiteTrimMat = new THREE.MeshStandardMaterial({ color: 0xf5faf9, roughness: 0.5, metalness: 0.08 });
    const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xfff3cf });

    // 1. Broad landscaped campus lawn (eliminates floating empty void)
    const lawn = new THREE.Mesh(new THREE.PlaneGeometry(180, 145), grassMat);
    lawn.rotation.x = -HALF_PI;
    lawn.position.set(0, -0.04, 2);
    lawn.receiveShadow = true;
    ext.add(lawn);

    // 1b. Campus ground set: the grass-mat GLB is tiled as instanced lawn
    // patches around the building and roads, so the ground is real 3D grass.
    this._addGrassGround(ext);

    // 2. Concrete perimeter sidewalks & front plaza around the building
    const perimeterPad = new THREE.Mesh(new THREE.PlaneGeometry(73.6, 54.4), walkMat);
    perimeterPad.rotation.x = -HALF_PI;
    perimeterPad.position.set(0, -0.015, -2.2);
    perimeterPad.receiveShadow = true;
    ext.add(perimeterPad);

    // 3. Front drop-off driveway, parking apron & main boulevard road
    const frontApron = new THREE.Mesh(new THREE.PlaneGeometry(76, 15.2), asphaltMat);
    frontApron.rotation.x = -HALF_PI;
    frontApron.position.set(0, 0.002, 31.8);
    frontApron.receiveShadow = true;
    ext.add(frontApron);

    // Connecting side service roads (west & east)
    for (const sx of [-42.5, 42.5]) {
      const sideRoad = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 68), asphaltMat);
      sideRoad.rotation.x = -HALF_PI;
      sideRoad.position.set(sx, 0.001, -0.5);
      sideRoad.receiveShadow = true;
      ext.add(sideRoad);
    }

    // Rear staff parking lot
    const rearLot = new THREE.Mesh(new THREE.PlaneGeometry(82, 11.2), asphaltMat);
    rearLot.rotation.x = -HALF_PI;
    rearLot.position.set(0, 0.002, -33.4);
    rearLot.receiveShadow = true;
    ext.add(rearLot);

    // 4. Painted road markings: dashed centerline, zebra crosswalk, parking stalls & ambulance bay
    // All stripes share one instanced unit plane per material (2 draw calls
    // instead of ~38 tiny plane meshes).
    const unitPlane = new THREE.PlaneGeometry(1, 1);
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const flatQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -HALF_PI);
    const addFlatBatch = (mat, items, name) => {
      const inst = new THREE.InstancedMesh(unitPlane, mat, items.length);
      const mm = new THREE.Matrix4();
      const vv = new THREE.Vector3();
      const ss = new THREE.Vector3();
      items.forEach(([x, y, z, w, d], i) => {
        mm.compose(vv.set(x, y, z), flatQ, ss.set(w, d, 1));
        inst.setMatrixAt(i, mm);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.computeBoundingSphere) inst.computeBoundingSphere();
      inst.name = name || 'PROP_exterior_markings';
      inst.castShadow = false;
      inst.receiveShadow = false;
      ext.add(inst);
    };
    const whiteMarks = [];
    for (let x = -36; x <= 36; x += 6) whiteMarks.push([x, 0.012, 35.6, 2.6, 0.22]);
    for (let i = -3; i <= 3; i++) whiteMarks.push([i * 1.15, 0.013, 35.6, 0.62, 3.8]);
    for (let x = 6.2; x <= 27.2; x += 3.5) whiteMarks.push([x, 0.012, 29.0, 0.14, 5.2]);
    for (let x = -30; x <= 24; x += 6) whiteMarks.push([x, 0.012, -33.2, 0.14, 5.0]);
    addFlatBatch(stripeMat, whiteMarks, 'PROP_exterior_road_stripes');
    addFlatBatch(redBayMat, [[-14.5, 0.013, 25.1, 22, 0.24]], 'PROP_exterior_ambulance_bay');

    // 5. Architectural Main Entrance Canopy / Porte-Cochère + Fascia Sign
    const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.34, 6.2), tealMat);
    canopyRoof.position.set(0, 4.15, 24.0);
    canopyRoof.castShadow = false;
    canopyRoof.receiveShadow = true;
    ext.add(canopyRoof);

    const canopyGlass = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.08, 5.2), canopyGlassMat);
    canopyGlass.position.set(0, 4.02, 24.0);
    ext.add(canopyGlass);

    for (const cx of [-4.6, 4.6]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 4.05, 16), steelMat);
      col.position.set(cx, 2.025, 26.2);
      col.castShadow = false;
      ext.add(col);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.36, 0.82), whiteTrimMat);
      base.position.set(cx, 0.18, 26.2);
      ext.add(base);
    }

    const fasciaTex = this._makeCampusSignTexture('SM SMART HOSPITAL', '24/7 EMERGENCY · OUTPATIENT · DIAGNOSTICS', '#0b3d35', '#14b8a6');
    const fasciaMat = new THREE.MeshStandardMaterial({
      map: fasciaTex, emissive: new THREE.Color(0xffffff), emissiveMap: fasciaTex, emissiveIntensity: 0.55, roughness: 0.32,
    });
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(11.4, 2.1, 0.28), [
      tealMat, tealMat, tealMat, tealMat, fasciaMat, tealMat,
    ]);
    fascia.position.set(0, 5.25, 26.92);
    fascia.castShadow = true;
    ext.add(fascia);

    // 6. Clean modern parapet roof trim around the 68 × 48 m hospital shell
    // (two instanced boxes — one teal beam batch, one white cap batch).
    const parapets = [
      [0, -26.85, 68.2, 0.45], [0, 20.85, 68.2, 0.45],
      [-33.85, -3.0, 0.45, 48.1], [33.85, -3.0, 0.45, 48.1],
    ];
    const addBoxBatch = (mat, list, name) => {
      const inst = new THREE.InstancedMesh(unitBox, mat, list.length);
      const mm = new THREE.Matrix4(), vv = new THREE.Vector3(), ss = new THREE.Vector3(), qq = new THREE.Quaternion();
      list.forEach(([x, y, z, w, h, d], i) => {
        mm.compose(vv.set(x, y, z), qq, ss.set(w, h, d));
        inst.setMatrixAt(i, mm);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.computeBoundingSphere) inst.computeBoundingSphere();
      inst.name = name;
      inst.castShadow = false;
      inst.receiveShadow = true;
      ext.add(inst);
    };
    addBoxBatch(tealMat, parapets.map(([x, z, w, d]) => [x, 3.82, z, w, 0.38, d]), 'PROP_roof_parapet_beams');
    addBoxBatch(whiteTrimMat, parapets.map(([x, z, w, d]) => [x, 4.05, z, w + 0.08, 0.12, d + 0.08]), 'PROP_roof_parapet_caps');

    // 7. Front boulevard monument sign
    const monBase = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.65, 0.55), whiteTrimMat);
    monBase.position.set(-10.5, 0.325, 40.6);
    monBase.castShadow = true;
    ext.add(monBase);
    const monBoard = new THREE.Mesh(new THREE.BoxGeometry(4.1, 1.35, 0.26), [
      tealMat, tealMat, tealMat, tealMat, fasciaMat, fasciaMat,
    ]);
    monBoard.position.set(-10.5, 1.32, 40.6);
    monBoard.castShadow = true;
    ext.add(monBoard);

    // 8. Campus streetlamps along the front driveway & rear lot (instanced)
    const lampSpots = [];
    for (const lx of [-28, -14, 14, 28]) lampSpots.push([lx, 39.2]);
    for (const lx of [-24, 0, 24]) lampSpots.push([lx, -39.0]);
    {
      const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.11, 4.8, 10), steelMat, lampSpots.length);
      const heads = new THREE.InstancedMesh(unitBox, lampGlowMat, lampSpots.length);
      const mm = new THREE.Matrix4(), vv = new THREE.Vector3(), qq = new THREE.Quaternion(), ss = new THREE.Vector3();
      poles.name = 'PROP_campus_lamp_poles';
      heads.name = 'PROP_campus_lamp_heads';
      lampSpots.forEach(([lx, lz], i) => {
        mm.compose(vv.set(lx, 2.4, lz), qq, ss.set(1, 1, 1));
        poles.setMatrixAt(i, mm);
        mm.compose(vv.set(lx, 4.82, lz), qq, ss.set(0.55, 0.16, 0.28));
        heads.setMatrixAt(i, mm);
      });
      poles.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
      if (poles.computeBoundingSphere) poles.computeBoundingSphere();
      if (heads.computeBoundingSphere) heads.computeBoundingSphere();
      ext.add(poles, heads);
    }
  }

  // Builds one InstancedMesh per source mesh for repeated static placements
  // (rows of chairs, benches, lamps, trees, parked cars, ...): all copies of a
  // prop collapse into a handful of draw calls instead of one clone per copy.
  // Returns false if the model is not eligible (skinned/multi-material), in
  // which case the caller falls back to per-placement clones.
  _placeInstanced(file, gltf, places, tplBox) {
    const sources = [];
    let eligible = true;
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      if (o.isSkinnedMesh || Array.isArray(o.material)) { eligible = false; return; }
      sources.push({ mesh: o, geometry: o.geometry, material: o.material, matrix: o.matrixWorld.clone() });
    });
    if (!eligible || !sources.length) return false;

    const fitH = tplBox && isFiniteBox(tplBox) ? tplBox.max.y - tplBox.min.y : 0;
    const repo = file.replace(/\.glb$/i, '');
    const isHeavyExterior = /^car-kit-|^coaster-kit|^toy-car-kit-tree|^transit-bench|^wr_/i.test(file);
    const rootM = new THREE.Matrix4();
    const finalM = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const axisY = new THREE.Vector3(0, 1, 0);

    const meshRecords = sources.map((src) => {
      const inst = new THREE.InstancedMesh(src.geometry, src.material, places.length);
      inst.name = 'PROP_' + repo;
      inst.castShadow = false; // props skip the shadow pass; keeps weak GPUs smooth
      inst.receiveShadow = true;
      const mats = Array.isArray(src.material) ? src.material : [src.material];
      for (const m of mats) {
        if (!m) continue;
        if ('envMapIntensity' in m) m.envMapIntensity = 0.95;
        if (m.map && 'anisotropy' in m.map) m.map.anisotropy = 4;
      }
      this.group.add(inst);
      return { inst, src, idx: 0 };
    });

    let pIndex = 0;
    for (const place of places) {
      let scale = place.scale != null ? place.scale : 1;
      if (place.fitHeight && fitH > 0.0001) scale = place.fitHeight / fitH;
      const baseY = place.y != null ? place.y : 0;
      const lift = Number.isFinite(tplBox.min.y) ? baseY - tplBox.min.y * scale : baseY;
      quat.setFromAxisAngle(axisY, place.ry || 0);
      pos.set(place.x, lift, place.z);
      scl.setScalar(scale);
      rootM.compose(pos, quat, scl);

      for (const rec of meshRecords) {
        finalM.multiplyMatrices(rootM, rec.src.matrix);
        rec.inst.setMatrixAt(pIndex, finalM);
      }
      pIndex++;
      this._registerPlacement(file, place, tplBox ? new THREE.Box3().copy(tplBox).applyMatrix4(rootM) : null, isHeavyExterior, repo);
    }
    for (const rec of meshRecords) {
      rec.inst.instanceMatrix.needsUpdate = true;
      if (rec.inst.computeBoundingSphere) rec.inst.computeBoundingSphere();
    }
    return true;
  }

  // Collision proxy, interactive entry and placed bookkeeping shared by the
  // cloned and instanced placement paths.
  _registerPlacement(file, place, placeBox, isHeavyExterior, repo) {
    const collide = place.collide !== false;
    if (collide && isFiniteBox(placeBox)) {
      this.env.boxes.push({
        minX: placeBox.min.x, maxX: placeBox.max.x,
        minZ: placeBox.min.z, maxZ: placeBox.max.z,
        minY: placeBox.min.y, maxY: placeBox.max.y,
        type: 'furniture',
        name: 'PROP_' + repo,
      });
    }

    if (/^car-kit-ambulance/i.test(file)) {
      this.interactables.push({
        id: 'ambulance_' + this.placed.length, type: 'siren', dept: 'PUB',
        name: 'Ambulance', prompt: 'Toggle ambulance siren',
        x: place.x, z: place.z, y: 2.1, radius: 3.4, color: '#dc2626',
      });
      const topY = (isFiniteBox(placeBox) ? placeBox.max.y : 2.8) + 0.12;
      const redMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xef4444, emissiveIntensity: 0.4, roughness: 0.3 });
      const blueMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, emissive: 0x3b82f6, emissiveIntensity: 0.4, roughness: 0.3 });
      const addBeacon = (mat2, dz) => {
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), mat2);
        beacon.position.set(place.x, topY, place.z + dz);
        beacon.castShadow = false;
        beacon.visible = false;
        this.group.add(beacon);
        return beacon;
      };
      this.beacons.push({ red: addBeacon(redMat, -0.42), blue: addBeacon(blueMat, 0.42) });
    } else if (/(sedan|suv|taxi)/i.test(file)) {
      this.interactables.push({
        id: 'car_' + this.placed.length, type: 'car', dept: 'PUB',
        name: 'Parked car', prompt: 'Honk the car horn',
        x: place.x, z: place.z, y: 1.2, radius: 2.8, color: '#2563eb',
      });
    } else if (/Cat/i.test(file)) {
      this.interactables.push({
        id: 'cat', type: 'pet', dept: 'PUB',
        name: 'Clinic cat', prompt: 'Pet the cat',
        x: place.x, z: place.z, y: 0.55, radius: 1.9, color: '#f59e0b',
      });
    }
    this.placed.push({ file, x: place.x, z: place.z, collide });
  }

  _place(file, gltf, place, tplBox) {
    const obj = cloneSkinned(gltf.scene);
    obj.name = 'PROP_' + file.replace(/\.glb$/i, '');
    obj.position.set(0, 0, 0);
    obj.rotation.set(0, place.ry || 0, 0);
    let scale = place.scale != null ? place.scale : 1;
    // Newer exterior models ship in their own units: fitHeight scales a model
    // to a target real-world height (metres), so trees and props never float
    // or come out giant.
    if (place.fitHeight) {
      const box = tplBox || new THREE.Box3().setFromObject(obj);
      const fitH = box.max.y - box.min.y;
      if (Number.isFinite(fitH) && fitH > 0.0001) scale = place.fitHeight / fitH;
    }
    obj.scale.setScalar(scale);
    // High-poly exterior trees & cars skip shadow casting to keep FPS smooth on
    // integrated GPUs; props stay out of the shadow pass altogether.
    const isHeavyExterior = /^car-kit-|^coaster-kit|^toy-car-kit-tree|^transit-bench|^wr_/i.test(file);
    configureMesh(obj, false);

    // The lift and collision bounds come from the shared template box, so no
    // per-placement Box3.setFromObject traversals are needed.
    const baseY = place.y != null ? place.y : 0;
    const lift = tplBox && Number.isFinite(tplBox.min.y) ? baseY - tplBox.min.y * scale : baseY;
    obj.position.set(place.x, lift, place.z);
    obj.updateMatrixWorld(true);
    this.group.add(obj);

    // Keep the cat animated (its GLB ships Idle / Walking clips).
    if (gltf.animations && gltf.animations.length && /Cat/i.test(file)) {
      const mixer = new THREE.AnimationMixer(obj);
      const clip = gltf.animations.find((c) => /idle/i.test(c.name)) || gltf.animations[0];
      const action = mixer.clipAction(clip);
      action.play();
      this.mixers.push(mixer);
      this.cat = { object: obj, mixer, action, clipName: clip.name };
      this.catBaseY = obj.position.y;
    }

    let placeBox;
    if (tplBox) {
      const rootM = new THREE.Matrix4().compose(
        new THREE.Vector3(place.x, lift, place.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), place.ry || 0),
        new THREE.Vector3(scale, scale, scale)
      );
      placeBox = new THREE.Box3().copy(tplBox).applyMatrix4(rootM);
    } else {
      placeBox = new THREE.Box3().setFromObject(obj);
    }
    this._registerPlacement(file, place, placeBox, isHeavyExterior, file.replace(/\.glb$/i, ''));
  }

  // Waiting-chair rows, hand-sanitiser stands and parked wheelchairs built from
  // simple meshes. The chairs are registered as seats so patients can sit on
  // them, and small collision boxes stop the player walking through furniture.
  _addProceduralFurniture() {
    const env = this.env;
    env.extraSeats = env.extraSeats || [];
    const weave = makeFabricTexture();
    const fabric = new THREE.MeshStandardMaterial({ color: 0x2f7f8f, map: weave, roughness: 0.82, metalness: 0.04 });
    const fabric2 = new THREE.MeshStandardMaterial({ color: 0x3b6ea5, map: weave, roughness: 0.82, metalness: 0.04 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xc7ced3, roughness: 0.35, metalness: 0.75 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2b3238, roughness: 0.6, metalness: 0.25 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf2f5f6, roughness: 0.5, metalness: 0.05 });
    const group = new THREE.Group();
    group.name = 'PROP_waiting_chairs';

    // All procedural furniture parts are unit boxes (plus two torus wheel
    // sizes). Collect them per material and emit one InstancedMesh per
    // material/geometry: the ~190 little meshes collapse to ~12 draw calls.
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const boxBuckets = new Map();
    const tempM = new THREE.Matrix4();
    const localM = new THREE.Matrix4();
    const addBox = (mat, w, h, d, x, y, z, parentM) => {
      let bucket = boxBuckets.get(mat);
      if (!bucket) { bucket = { mat, matrices: [] }; boxBuckets.set(mat, bucket); }
      localM.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(w, h, d));
      tempM.multiplyMatrices(parentM, localM);
      bucket.matrices.push(tempM.clone());
    };
    const addInstanced = (targetGroup, name, geo, mat, matrices, castShadow, receiveShadow = true) => {
      const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
      inst.name = name;
      matrices.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.instanceMatrix.needsUpdate = true;
      if (inst.computeBoundingSphere) inst.computeBoundingSphere();
      inst.castShadow = castShadow;
      inst.receiveShadow = receiveShadow;
      targetGroup.add(inst);
      return inst;
    };

    const chairPositions = [
      // West lobby row
      [-18.9, 12.5, 0, 1], [-17.2, 12.5, 0, 0], [-15.5, 12.5, 0, 1],
      // East lobby row
      [15.5, 12.5, 0, 1], [17.2, 12.5, 0, 0], [18.9, 12.5, 0, 1],
      // South lobby row near the entrance
      [9.6, 16.9, Math.PI, 1], [11.3, 16.9, Math.PI, 0], [13.0, 16.9, Math.PI, 1],
      // Corridor B row: along the wall, clear of the main walking lane
      [-14.6, -3.48, 0, 0], [-12.9, -3.48, 0, 1],
    ];

    for (const [cx, cz, yaw, alt] of chairPositions) {
      const chairM = new THREE.Matrix4().makeRotationY(yaw).setPosition(cx, 0, cz);
      const backM = new THREE.Matrix4().makeRotationX(-0.12).setPosition(0, 0.53, -0.25);
      const backWorld = new THREE.Matrix4().multiplyMatrices(chairM, backM);
      const mat = alt ? fabric2 : fabric;
      // Padded seat cushion, reclined back cushion and padded armrests so
      // waiting patients sit comfortably.
      addBox(dark, 0.56, 0.07, 0.52, 0, 0.40, 0, chairM);
      addBox(mat, 0.58, 0.10, 0.54, 0, 0.455, 0.01, chairM);
      addBox(mat, 0.56, 0.52, 0.09, 0, 0.25, 0, backWorld);
      addBox(dark, 0.60, 0.56, 0.03, 0, 0.25, -0.06, backWorld);
      for (const side of [-1, 1]) {
        addBox(mat, 0.07, 0.05, 0.44, side * 0.33, 0.65, 0.01, chairM);
        addBox(steel, 0.04, 0.22, 0.04, side * 0.33, 0.535, -0.17, chairM);
        addBox(steel, 0.035, 0.22, 0.035, side * 0.33, 0.535, 0.17, chairM);
        addBox(steel, 0.055, 0.35, 0.055, side * 0.25, 0.175, -0.2, chairM);
        addBox(steel, 0.055, 0.35, 0.055, side * 0.25, 0.175, 0.2, chairM);
      }
      env.extraSeats.push({ x: cx, z: cz, yaw, seatTop: 0.50, label: 'waiting_chair' });
      env.boxes.push({
        minX: cx - 0.35, maxX: cx + 0.35, minZ: cz - 0.34, maxZ: cz + 0.34,
        minY: 0, maxY: 1.05, type: 'furniture', name: 'PROP_WaitingChair',
      });
    }

    // Hand-sanitiser stands at lobby and corridor pillars.
    const sanitiserPositions = [[-21.0, 19.4], [21.0, 19.4], [-4.4, -16.72], [4.4, -16.72]];
    for (const [sx, sz] of sanitiserPositions) {
      const standM = new THREE.Matrix4().makeTranslation(sx, 0, sz);
      addBox(dark, 0.34, 0.04, 0.34, 0, 0.02, 0, standM);
      addBox(steel, 0.05, 1.05, 0.05, 0, 0.54, 0, standM);
      addBox(dark, 0.2, 0.06, 0.16, 0, 1.09, 0, standM);
      addBox(white, 0.11, 0.2, 0.1, 0, 1.23, 0, standM);
      addBox(white, 0.04, 0.05, 0.04, 0, 1.11, 0.07, standM);
      env.boxes.push({
        minX: sx - 0.2, maxX: sx + 0.2, minZ: sz - 0.2, maxZ: sz + 0.2,
        minY: 0, maxY: 1.35, type: 'furniture', name: 'PROP_SanitiserStand',
      });
    }

    // Parked wheelchairs near the entrance lobby.
    const wheelPositions = [[-12.6, 18.6, 0.6], [12.6, 18.6, -0.6]];
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1c1f22, roughness: 0.9 });
    const wheelMats = [];
    const casterMats = [];
    for (const [wx, wz, yaw] of wheelPositions) {
      const wcM = new THREE.Matrix4().makeRotationY(yaw).setPosition(wx, 0, wz);
      addBox(fabric2, 0.48, 0.07, 0.46, 0, 0.48, 0, wcM);
      addBox(fabric2, 0.48, 0.48, 0.07, 0, 0.74, -0.21, wcM);
      addBox(steel, 0.04, 0.03, 0.42, -0.27, 0.74, -0.02, wcM);
      addBox(steel, 0.04, 0.03, 0.42, 0.27, 0.74, -0.02, wcM);
      addBox(steel, 0.04, 0.5, 0.04, -0.25, 0.5, 0.16, wcM);
      addBox(steel, 0.04, 0.5, 0.04, 0.25, 0.5, 0.16, wcM);
      addBox(dark, 0.46, 0.03, 0.3, 0, 0.28, 0.18, wcM);
      for (const side of [-1, 1]) {
        const wM = new THREE.Matrix4().compose(
          new THREE.Vector3(side * 0.3, 0.3, -0.06),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
          new THREE.Vector3(1, 1, 1)
        );
        wheelMats.push(new THREE.Matrix4().multiplyMatrices(wcM, wM));
        const cM = new THREE.Matrix4().compose(
          new THREE.Vector3(side * 0.22, 0.1, 0.3),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
          new THREE.Vector3(1, 1, 1)
        );
        casterMats.push(new THREE.Matrix4().multiplyMatrices(wcM, cM));
      }
      env.boxes.push({
        minX: wx - 0.42, maxX: wx + 0.42, minZ: wz - 0.42, maxZ: wz + 0.42,
        minY: 0, maxY: 1.0, type: 'furniture', name: 'PROP_Wheelchair',
      });
    }

    for (const { mat, matrices } of boxBuckets.values()) {
      const nm = (mat === fabric || mat === fabric2) ? 'PROP_WaitingChair'
        : (mat === steel || mat === dark || mat === white) ? 'PROP_procedural_furniture' : 'PROP_procedural_furniture';
      addInstanced(group, nm, boxGeo, mat, matrices, true);
    }
    addInstanced(group, 'PROP_Wheelchair', new THREE.TorusGeometry(0.27, 0.035, 8, 20), tyreMat, wheelMats, true);
    addInstanced(group, 'PROP_Wheelchair', new THREE.TorusGeometry(0.09, 0.025, 6, 12), tyreMat, casterMats, false);
    this.group.add(group);
  }

  setSiren(on) {
    this.sirenOn = !!on;
    return this.sirenOn;
  }

  petCat() {
    if (this.cat) this.catHop = 0.6;
  }

  update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (const mixer of this.mixers) mixer.update(dt);
    // Flashing red / blue roof beacons while the ambulance siren is on.
    if (this.beacons.length) {
      this._beaconT = (this._beaconT || 0) + dt;
      const phase = Math.floor(this._beaconT * 6) % 2;
      const pulse = 1 + 0.16 * Math.sin(this._beaconT * 24);
      for (const b of this.beacons) {
        b.red.visible = this.sirenOn && phase === 0;
        b.blue.visible = this.sirenOn && phase === 1;
        b.red.scale.setScalar(pulse);
        b.blue.scale.setScalar(pulse);
      }
    }
    // Small happy hop when the player pets the lobby cat.
    if (this.cat && this.catHop > 0) {
      this.catHop = Math.max(0, this.catHop - dt);
      const t = 1 - this.catHop / 0.6;
      this.cat.object.position.y = this.catBaseY + Math.abs(Math.sin(t * Math.PI * 2)) * 0.05;
      if (this.catHop === 0) this.cat.object.position.y = this.catBaseY;
    }
  }
}

function isFiniteBox(box) {
  return Number.isFinite(box.min.x) && Number.isFinite(box.max.x) &&
    Number.isFinite(box.min.z) && Number.isFinite(box.max.z);
}
