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
  'avatar-show-Arm_Chair.glb',
  'avatar-show-Long_Chair.glb',
  'avatar-show-Spectator_Chair.glb',
  'avatar-show-Table_Futuristic.glb',
  'avatar-show-Table_Round_01.glb',
  'building-kit-barricade-doorway-b.glb',
  'ca-world-Shelf_04_a.glb',
  'car-kit-ambulance.glb',
  'christmas-Door.glb',
  'chromatic-chaos-ComputerScreen_Open_Retro.glb',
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
  { file: 'chromatic-chaos-ComputerScreen_Open_Retro.glb', places: [
    { x: 10.4, z: 13.6, ry: 0, scale: 0.45 },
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

  // ---- Exterior: ambulance parked on the drop-off apron -------------------
  { file: 'car-kit-ambulance.glb', places: [
    { x: -8.5, z: 27.6, ry: HALF_PI, scale: 1.45 },
  ] },
];

function configureMesh(obj) {
  obj.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      if ('envMapIntensity' in m) m.envMapIntensity = 0.75;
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

    this.ready = true;
    return this;
  }

  _addExterior() {
    // Drop-off apron and pavement outside the main entrance (south side).
    const mat = new THREE.MeshStandardMaterial({ color: 0x3c4248, roughness: 0.94, metalness: 0.02 });
    mat.name = 'exterior_asphalt';
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(54, 15.8), mat);
    apron.name = 'PROP_exterior_apron';
    apron.rotation.x = -HALF_PI;
    apron.position.set(0, 0.003, 29.05);
    apron.receiveShadow = true;
    this.group.add(apron);

    const walkMat = new THREE.MeshStandardMaterial({ color: 0x9ba4a8, roughness: 0.9, metalness: 0.02 });
    walkMat.name = 'exterior_pavement';
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(28, 1.6), walkMat);
    walk.name = 'PROP_exterior_pavement';
    walk.rotation.x = -HALF_PI;
    walk.position.set(0, 0.006, 21.95);
    walk.receiveShadow = true;
    this.group.add(walk);
  }

  _place(file, gltf, place) {
    const scale = place.scale != null ? place.scale : 1;
    const obj = cloneSkinned(gltf.scene);
    obj.name = 'PROP_' + file.replace(/\.glb$/i, '');
    obj.position.set(0, 0, 0);
    obj.rotation.set(0, place.ry || 0, 0);
    obj.scale.setScalar(scale);
    configureMesh(obj);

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
    }

    const collide = place.collide !== false;
    if (collide) {
      const box = new THREE.Box3().setFromObject(obj);
      if (isFiniteBox(box)) {
        this.env.boxes.push({
          minX: box.min.x, maxX: box.max.x,
          minZ: box.min.z, maxZ: box.max.z,
          minY: box.min.y, maxY: box.max.y,
          type: 'furniture',
          name: 'PROP_' + file.replace(/\.glb$/i, ''),
        });
      }
    }
    this.placed.push({ file, x: place.x, z: place.z, collide });
  }

  update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (const mixer of this.mixers) mixer.update(dt);
  }
}

function isFiniteBox(box) {
  return Number.isFinite(box.min.x) && Number.isFinite(box.max.x) &&
    Number.isFinite(box.min.z) && Number.isFinite(box.max.z);
}
