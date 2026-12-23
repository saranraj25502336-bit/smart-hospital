// Hospital décor props loaded from static/models/new/.
// Adds the user-supplied GLB models (seating, plants, lamps, beds, cabinets,
// reception / lobby kiosks, columns, an ambulance outside the entrance and a
// clinic cat) without blocking NPC navigation. Collision proxies are appended
// to env.boxes before the NavGraph is built.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const PROP_ROOT = '/static/models/new/';
const PROP_VERSION = '1';

export const PROP_FILES = [
  '3d-grass-mat.glb',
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
  'q-fantasy-props-Bed_Twin2.glb',
  'q-medieval-megakit-Balcony_Cross_Corner.glb',
  'retro-booth-Computer_Structure.glb',
  'tomb-chaser-2-Column01_Art.glb',
  '3d-palm-tree.glb',
  '3d-tree-fruit.glb',
  '3d-silver-sedan-car-with-black-wheels.glb',
  '3d-red-perodua-bezza-sedan-car.glb',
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
  { file: 'q-medieval-megakit-Balcony_Cross_Corner.glb', places: [
    { x: 28.6, z: 18.1, ry: 0, scale: 0.82 },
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
  { file: 'q-fantasy-props-Bed_Twin2.glb', places: [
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

  // ---- Exterior: realistic parked visitor & staff cars --------------------
  { file: '3d-silver-sedan-car-with-black-wheels.glb', places: [
    { x: 11.5, z: 29.0, ry: 0, scale: 2.3, collide: false },
    { x: 18.5, z: 29.0, ry: 0, scale: 2.3, collide: false },
    { x: -28.0, z: -33.2, ry: PI, scale: 2.3, collide: false },
    { x: 12.0, z: -33.2, ry: PI, scale: 2.3, collide: false },
  ] },
  { file: '3d-red-perodua-bezza-sedan-car.glb', places: [
    { x: 8.0, z: 29.0, ry: 0, scale: 2.25, collide: false },
    { x: 15.0, z: 29.0, ry: 0, scale: 2.25, collide: false },
    { x: 22.0, z: 29.0, ry: 0, scale: 2.25, collide: false },
    { x: -22.0, z: -33.2, ry: PI, scale: 2.25, collide: false },
    { x: 18.0, z: -33.2, ry: PI, scale: 2.25, collide: false },
    { x: 2.0, z: 33.4, ry: -HALF_PI, scale: 2.25, collide: false },
  ] },

  // ---- Exterior: outdoor waiting benches on the front plaza ---------------
  { file: 'transit-bench-01.glb', places: [
    { x: -6.5, z: 23.0, ry: 0, scale: 1.05, collide: false },
    { x: 6.5, z: 23.0, ry: 0, scale: 1.05, collide: false },
    { x: -15.5, z: 23.0, ry: 0, scale: 1.05, collide: false },
    { x: 15.5, z: 23.0, ry: 0, scale: 1.05, collide: false },
  ] },

  // ---- Exterior: realistic palm & fruit shade trees -----------------------
  { file: '3d-palm-tree.glb', places: [
    { x: -39.5, z: 23.5, ry: 0.4, scale: 7.8, collide: false },
    { x: -39.5, z: -4.0, ry: 1.2, scale: 8.4, collide: false },
    { x: -39.5, z: -26.0, ry: 2.1, scale: 7.4, collide: false },
    { x: 39.5, z: 23.5, ry: 1.7, scale: 8.0, collide: false },
    { x: 39.5, z: -4.0, ry: 2.6, scale: 8.2, collide: false },
    { x: 39.5, z: -26.0, ry: 0.3, scale: 7.5, collide: false },
    { x: -14.0, z: 42.5, ry: 1.9, scale: 7.6, collide: false },
    { x: 14.0, z: 42.5, ry: 2.4, scale: 7.9, collide: false },
    { x: -12.0, z: 22.3, ry: 0.4, scale: 5.8, collide: false },
    { x: 12.0, z: 22.3, ry: 1.4, scale: 5.8, collide: false },
  ] },
  { file: '3d-tree-fruit.glb', places: [
    { x: -39.5, z: 9.5, ry: 0.6, scale: 6.2, collide: false },
    { x: -39.5, z: -15.5, ry: 1.8, scale: 5.9, collide: false },
    { x: 39.5, z: 9.5, ry: 1.1, scale: 6.3, collide: false },
    { x: 39.5, z: -15.5, ry: 2.5, scale: 5.8, collide: false },
    { x: -30.0, z: 42.5, ry: 0.6, scale: 6.4, collide: false },
    { x: 30.0, z: 42.5, ry: 0.2, scale: 6.2, collide: false },
    { x: -32.0, z: -41.0, ry: 0.8, scale: 6.6, collide: false },
    { x: -6.0, z: -41.0, ry: 2.0, scale: 6.0, collide: false },
    { x: 6.0, z: -41.0, ry: 1.1, scale: 6.2, collide: false },
    { x: 32.0, z: -41.0, ry: 2.7, scale: 6.5, collide: false },
  ] },

  // ---- Exterior fill: more cars, taxis, trees and park greenery -----------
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
    const results = await Promise.allSettled(
      PROP_FILES.map((file) => loader.loadAsync(PROP_ROOT + encodeURIComponent(file) + '?v=' + PROP_VERSION))
    );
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
      for (const place of entry.places) {
        this._place(entry.file, gltf, place);
      }
    }

    this._addProceduralFurniture();

    this.ready = true;
    return this;
  }

  _addGrassGround(ext) {
    const gltf = this.loaded['3d-grass-mat.glb'];
    if (!gltf) return;
    let srcMesh = null;
    gltf.scene.traverse((o) => { if (!srcMesh && o.isMesh && o.geometry) srcMesh = o; });
    if (!srcMesh) return;

    const geo = srcMesh.geometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const mat = srcMesh.material && srcMesh.material.clone ? srcMesh.material.clone() : srcMesh.material;
    if (mat) {
      if (mat.map) {
        mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping;
        mat.map.anisotropy = 4;
        if ('colorSpace' in mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
        mat.map.needsUpdate = true;
      }
      mat.side = THREE.DoubleSide;
      mat.roughness = 1.0;
      mat.metalness = 0.0;
      if ('envMapIntensity' in mat) mat.envMapIntensity = 0.4;
      mat.needsUpdate = true;
    }

    // 14 m lawn patches around the front, rear and side lawns. The footprint
    // tiles the ground, while the short height scale keeps blades at lawn height.
    const TILE = 14;
    const SY = 1.7;
    const baseY = -0.042;
    const spots = [];
    for (let x = -49; x <= 49; x += TILE) spots.push([x, 46]);
    for (let z = -25; z <= 17; z += TILE) {
      spots.push([-52, z]);
      spots.push([52, z]);
    }
    for (let x = -49; x <= 49; x += TILE) spots.push([x, -46]);

    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    mesh.name = 'CAMPUS_GRASS_GROUND';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3(TILE, SY, TILE);
    const lift = baseY - bb.min.y * SY;
    spots.forEach((spot, i) => {
      p.set(spot[0], lift, spot[1]);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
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

    const grassMat = new THREE.MeshStandardMaterial({ color: 0x5d8c52, roughness: 0.96, metalness: 0.0 });
    const asphaltMat = new THREE.MeshStandardMaterial({ color: 0x3b4249, roughness: 0.92, metalness: 0.02 });
    const walkMat = new THREE.MeshStandardMaterial({ color: 0xc2cbc9, roughness: 0.86, metalness: 0.02 });
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f4 });
    const redBayMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });
    const tealMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.36, metalness: 0.25 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x9aa5ad, roughness: 0.28, metalness: 0.78 });
    const canopyGlassMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3c8, transparent: true, opacity: 0.42, roughness: 0.08, metalness: 0.12, depthWrite: false,
    });
    const whiteTrimMat = new THREE.MeshStandardMaterial({ color: 0xeef4f2, roughness: 0.55, metalness: 0.08 });
    const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xfff7dc });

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
    for (let x = -36; x <= 36; x += 6) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.22), stripeMat);
      dash.rotation.x = -HALF_PI;
      dash.position.set(x, 0.012, 35.6);
      ext.add(dash);
    }
    // Zebra crosswalk straight into Main Entrance
    for (let i = -3; i <= 3; i++) {
      const zebra = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 3.8), stripeMat);
      zebra.rotation.x = -HALF_PI;
      zebra.position.set(i * 1.15, 0.013, 35.6);
      ext.add(zebra);
    }
    // East front visitor parking stalls
    for (let x = 6.2; x <= 27.2; x += 3.5) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 5.2), stripeMat);
      line.rotation.x = -HALF_PI;
      line.position.set(x, 0.012, 29.0);
      ext.add(line);
    }
    // Rear staff parking stalls
    for (let x = -30; x <= 24; x += 6) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 5.0), stripeMat);
      line.rotation.x = -HALF_PI;
      line.position.set(x, 0.012, -33.2);
      ext.add(line);
    }
    // Red ambulance emergency bay outline
    const ambStrip = new THREE.Mesh(new THREE.PlaneGeometry(22, 0.24), redBayMat);
    ambStrip.rotation.x = -HALF_PI;
    ambStrip.position.set(-14.5, 0.013, 25.1);
    ext.add(ambStrip);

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
      map: fasciaTex, emissive: new THREE.Color(0xffffff), emissiveMap: fasciaTex, emissiveIntensity: 0.28, roughness: 0.35,
    });
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(11.4, 2.1, 0.28), [
      tealMat, tealMat, tealMat, tealMat, fasciaMat, tealMat,
    ]);
    fascia.position.set(0, 5.25, 26.92);
    fascia.castShadow = true;
    ext.add(fascia);

    // 6. Clean modern parapet roof trim around the 68 × 48 m hospital shell
    const addParapet = (x, z, w, d) => {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(w, 0.38, d), tealMat);
      beam.position.set(x, 3.82, z);
      ext.add(beam);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.12, d + 0.08), whiteTrimMat);
      cap.position.set(x, 4.05, z);
      ext.add(cap);
    };
    addParapet(0, -26.85, 68.2, 0.45);
    addParapet(0, 20.85, 68.2, 0.45);
    addParapet(-33.85, -3.0, 0.45, 48.1);
    addParapet(33.85, -3.0, 0.45, 48.1);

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

    // 8. Campus streetlamps along the front driveway & rear lot
    const addLamp = (x, z) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 4.8, 10), steelMat);
      pole.position.set(x, 2.4, z);
      ext.add(pole);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.28), lampGlowMat);
      head.position.set(x, 4.82, z);
      ext.add(head);
    };
    for (const lx of [-28, -14, 14, 28]) addLamp(lx, 39.2);
    for (const lx of [-24, 0, 24]) addLamp(lx, -39.0);
  }

  _place(file, gltf, place) {
    const obj = cloneSkinned(gltf.scene);
    obj.name = 'PROP_' + file.replace(/\.glb$/i, '');
    obj.position.set(0, 0, 0);
    obj.rotation.set(0, place.ry || 0, 0);
    let scale = place.scale != null ? place.scale : 1;
    // Newer exterior models ship in their own units: fitHeight scales a model
    // to a target real-world height (metres), so trees and props never float
    // or come out giant.
    if (place.fitHeight) {
      obj.scale.setScalar(1);
      obj.updateMatrixWorld(true);
      const fitBox = new THREE.Box3().setFromObject(obj);
      const fitH = fitBox.max.y - fitBox.min.y;
      if (Number.isFinite(fitH) && fitH > 0.0001) scale = place.fitHeight / fitH;
    }
    obj.scale.setScalar(scale);
    // High-poly exterior trees & cars skip shadow casting to keep FPS smooth on integrated GPUs.
    const isHeavyExterior = /^3d-(palm-tree|tree-fruit|silver-sedan|red-perodua)|^car-kit-|^coaster-kit|^toy-car-kit-tree|^transit-bench|^wr_/i.test(file);
    configureMesh(obj, !isHeavyExterior);

    // Measure at the origin so any authored pivot offset is compensated and
    // the prop rests exactly on the floor (or on a specified surface height).
    obj.updateMatrixWorld(true);
    const localBox = new THREE.Box3().setFromObject(obj);
    const baseY = place.y != null ? place.y : 0;
    const lift = Number.isFinite(localBox.min.y) ? baseY - localBox.min.y : baseY;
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

    const collide = place.collide !== false;
    const placeBox = new THREE.Box3().setFromObject(obj);
    if (collide) {
      if (isFiniteBox(placeBox)) {
        this.env.boxes.push({
          minX: placeBox.min.x, maxX: placeBox.max.x,
          minZ: placeBox.min.z, maxZ: placeBox.max.z,
          minY: placeBox.min.y, maxY: placeBox.max.y,
          type: 'furniture',
          name: 'PROP_' + file.replace(/\.glb$/i, ''),
        });
      }
    }

    // Interactive exterior / lobby objects handled with the E key.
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
    } else if (/(sedan|perodua|suv|taxi)/i.test(file)) {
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

    const addBox = (parent, w, h, d, x, y, z, mat, shadow = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = shadow;
      m.receiveShadow = true;
      parent.add(m);
      return m;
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
      const chair = new THREE.Group();
      chair.name = 'PROP_WaitingChair';
      chair.position.set(cx, 0, cz);
      chair.rotation.y = yaw;
      const mat = alt ? fabric2 : fabric;
      // Padded seat cushion, reclined back cushion and padded armrests so
      // waiting patients sit comfortably.
      addBox(chair, 0.56, 0.07, 0.52, 0, 0.40, 0, dark);
      addBox(chair, 0.58, 0.10, 0.54, 0, 0.455, 0.01, mat);
      const back = new THREE.Group();
      back.position.set(0, 0.53, -0.25);
      back.rotation.x = -0.12;
      addBox(back, 0.56, 0.52, 0.09, 0, 0.25, 0, mat);
      addBox(back, 0.60, 0.56, 0.03, 0, 0.25, -0.06, dark);
      chair.add(back);
      for (const side of [-1, 1]) {
        addBox(chair, 0.07, 0.05, 0.44, side * 0.33, 0.65, 0.01, mat);
        addBox(chair, 0.04, 0.22, 0.04, side * 0.33, 0.535, -0.17, steel);
        addBox(chair, 0.035, 0.22, 0.035, side * 0.33, 0.535, 0.17, steel);
        addBox(chair, 0.055, 0.35, 0.055, side * 0.25, 0.175, -0.2, steel);
        addBox(chair, 0.055, 0.35, 0.055, side * 0.25, 0.175, 0.2, steel);
      }
      group.add(chair);
      env.extraSeats.push({ x: cx, z: cz, yaw, seatTop: 0.50, label: 'waiting_chair' });
      env.boxes.push({
        minX: cx - 0.35, maxX: cx + 0.35, minZ: cz - 0.34, maxZ: cz + 0.34,
        minY: 0, maxY: 1.05, type: 'furniture', name: 'PROP_WaitingChair',
      });
    }
    this.group.add(group);

    // Hand-sanitiser stands at lobby and corridor pillars.
    const sanitiserPositions = [[-21.0, 19.4], [21.0, 19.4], [-4.4, -16.72], [4.4, -16.72]];
    const sanGroup = new THREE.Group();
    sanGroup.name = 'PROP_sanitiser_stands';
    for (const [sx, sz] of sanitiserPositions) {
      const stand = new THREE.Group();
      stand.position.set(sx, 0, sz);
      addBox(stand, 0.34, 0.04, 0.34, 0, 0.02, 0, dark);
      addBox(stand, 0.05, 1.05, 0.05, 0, 0.54, 0, steel);
      addBox(stand, 0.2, 0.06, 0.16, 0, 1.09, 0, dark);
      addBox(stand, 0.11, 0.2, 0.1, 0, 1.23, 0, white);
      addBox(stand, 0.04, 0.05, 0.04, 0, 1.11, 0.07, white);
      sanGroup.add(stand);
      env.boxes.push({
        minX: sx - 0.2, maxX: sx + 0.2, minZ: sz - 0.2, maxZ: sz + 0.2,
        minY: 0, maxY: 1.35, type: 'furniture', name: 'PROP_SanitiserStand',
      });
    }
    this.group.add(sanGroup);

    // Parked wheelchairs near the entrance lobby.
    const wheelPositions = [[-12.6, 18.6, 0.6], [12.6, 18.6, -0.6]];
    const wheelGroup = new THREE.Group();
    wheelGroup.name = 'PROP_wheelchairs';
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1c1f22, roughness: 0.9 });
    for (const [wx, wz, yaw] of wheelPositions) {
      const wc = new THREE.Group();
      wc.position.set(wx, 0, wz);
      wc.rotation.y = yaw;
      addBox(wc, 0.48, 0.07, 0.46, 0, 0.48, 0, fabric2);
      addBox(wc, 0.48, 0.48, 0.07, 0, 0.74, -0.21, fabric2);
      addBox(wc, 0.04, 0.03, 0.42, -0.27, 0.74, -0.02, steel);
      addBox(wc, 0.04, 0.03, 0.42, 0.27, 0.74, -0.02, steel);
      addBox(wc, 0.04, 0.5, 0.04, -0.25, 0.5, 0.16, steel);
      addBox(wc, 0.04, 0.5, 0.04, 0.25, 0.5, 0.16, steel);
      addBox(wc, 0.46, 0.03, 0.3, 0, 0.28, 0.18, dark);
      for (const side of [-1, 1]) {
        const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.035, 8, 20), tyreMat);
        wheel.position.set(side * 0.3, 0.3, -0.06);
        wheel.rotation.y = Math.PI / 2;
        wheel.castShadow = true;
        wc.add(wheel);
        const caster = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.025, 6, 12), tyreMat);
        caster.position.set(side * 0.22, 0.1, 0.3);
        caster.rotation.y = Math.PI / 2;
        wc.add(caster);
      }
      wheelGroup.add(wc);
      env.boxes.push({
        minX: wx - 0.42, maxX: wx + 0.42, minZ: wz - 0.42, maxZ: wz + 0.42,
        minY: 0, maxY: 1.0, type: 'furniture', name: 'PROP_Wheelchair',
      });
    }
    this.group.add(wheelGroup);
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
