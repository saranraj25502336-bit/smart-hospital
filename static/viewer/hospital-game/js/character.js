// Procedural articulated human character with vertex-colour PBR material.
// Faces +Z. Root origin is on the floor between the feet.
import * as THREE from '../vendor/three/three.module.js';
import { mergeGeometries } from '../vendor/three/addons/utils/BufferGeometryUtils.js';

const HUMAN_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.72,
  metalness: 0.02,
});
HUMAN_MATERIAL.name = 'human_vertexcolour';

const GEO_CACHE = new Map();
function cached(key, make) {
  if (!GEO_CACHE.has(key)) GEO_CACHE.set(key, make());
  return GEO_CACHE.get(key);
}

function capsule(r, len, segs, caps) {
  return cached('cap:' + r + ':' + len + ':' + segs + ':' + caps, () => new THREE.CapsuleGeometry(r, len, caps, segs));
}
function sphere(r, w, h, extraKey, params) {
  return cached('sph:' + r + ':' + w + ':' + h + ':' + extraKey, () => new THREE.SphereGeometry(r, w, h, ...(params || [])));
}

function colored(geometry, color, transform) {
  let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  if (transform) {
    const pos = transform.pos || [0, 0, 0];
    const rot = transform.rot || [0, 0, 0];
    const scl = transform.scale || [1, 1, 1];
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(pos[0], pos[1], pos[2]),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
      new THREE.Vector3(scl[0], scl[1], scl[2])
    );
    g.applyMatrix4(m);
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'color') g.deleteAttribute(key);
  }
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

function addBox(list, sx, sy, sz, color, transform) {
  list.push(colored(cached('box:' + sx + ':' + sy + ':' + sz, () => new THREE.BoxGeometry(sx, sy, sz)), color, transform));
}
function addCapsule(list, r, len, color, transform, segs = 8, caps = 3) {
  list.push(colored(capsule(r, len, segs, caps), color, transform));
}
function addSphere(list, r, color, transform, w = 10, h = 8, params = [], extraKey = '') {
  list.push(colored(sphere(r, w, h, extraKey, params), color, transform));
}
function addCylinder(list, rt, rb, h, color, transform, segs = 10) {
  list.push(colored(cached('cyl:' + rt + ':' + rb + ':' + h + ':' + segs, () => new THREE.CylinderGeometry(rt, rb, h, segs)), color, transform));
}

function buildMesh(list, name) {
  const merged = mergeGeometries(list, false);
  list.forEach((g) => g.dispose());
  if (!merged) throw new Error('merge failed for ' + name);
  merged.computeBoundingSphere();
  const mesh = new THREE.Mesh(merged, HUMAN_MATERIAL);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export const HUMAN_PRESETS = {
  player: {
    coat: true, coatColor: '#f4f7f8', top: '#2a9d8f', pants: '#335c81', shoes: '#eef2f2', sole: '#c8d0d4',
    skin: '#d9a47c', hair: '#3b2519', hairStyle: 'bun', badge: true, stethoscope: true, detail: true,
  },
  doctor: {
    coat: true, coatColor: '#f4f7f8', top: '#2a9d8f', pants: '#335c81', shoes: '#eef2f2', sole: '#c8d0d4',
    skin: '#c98f66', hair: '#211712', hairStyle: 'short', badge: true, stethoscope: true, detail: false,
  },
  nurse: {
    coat: false, top: '#7bc8a4', pants: '#eef2f2', shoes: '#f5f7f7', sole: '#b8c2c2',
    skin: '#8d5a3c', hair: '#16110e', hairStyle: 'bun', badge: true, detail: false,
  },
  receptionist: {
    coat: false, top: '#8fd3c1', pants: '#335c81', shoes: '#e8eded', sole: '#b8c2c2',
    skin: '#dba983', hair: '#5a3a24', hairStyle: 'bun', badge: true, detail: false,
  },
  receptionist2: {
    coat: false, top: '#8fd3c1', pants: '#3a4a52', shoes: '#e8eded', sole: '#b8c2c2',
    skin: '#7a4b31', hair: '#17110d', hairStyle: 'bun', badge: true, detail: false,
  },
  visitorCoral: {
    coat: false, top: '#e07a5f', pants: '#2f3e4d', shoes: '#5d4a3a', sole: '#2f2a25',
    skin: '#d6a079', hair: '#2c1c13', hairStyle: 'long', shortSleeves: false, detail: false,
  },
  visitorBlue: {
    coat: false, top: '#5da9e9', pants: '#4c4f5a', shoes: '#4a4a4a', sole: '#e5e5e5',
    skin: '#e0b48f', hair: '#9a9a9a', hairStyle: 'short', detail: false,
  },
  visitorAmber: {
    coat: false, top: '#e9a23b', pants: '#335c81', shoes: '#f0f0f0', sole: '#bfc7c7',
    skin: '#b77d56', hair: '#1b1310', hairStyle: 'short', shortSleeves: true, detail: false,
  },
};

export function createHuman(opts) {
  const o = Object.assign({}, HUMAN_PRESETS.player, opts, opts.preset ? HUMAN_PRESETS[opts.preset] : {});
  const detail = !!o.detail;
  const seg = detail ? 8 : 6;
  const caps = detail ? 3 : 2;
  const root = new THREE.Group();
  root.name = 'human_root';
  const J = {};

  const hipY = 0.94;
  const hips = new THREE.Group();
  hips.position.y = hipY;
  root.add(hips);
  J.hips = hips;

  // pelvis
  const pelvisList = [];
  addCapsule(pelvisList, 0.145, 0.07, o.pants, { pos: [0, 0.0, 0], scale: [1.24, 0.72, 0.74] }, seg, caps);
  hips.add(buildMesh(pelvisList, 'pelvis'));

  // torso
  const torso = new THREE.Group();
  torso.position.y = 0.045;
  hips.add(torso);
  J.torso = torso;
  const t = [];
  addCapsule(t, 0.158, 0.20, o.coat ? o.coatColor : o.top, { pos: [0, 0.255, 0], scale: [1.28, 1.0, 0.72] }, seg, caps);
  // shoulders smoothing
  addSphere(t, 0.068, o.coat ? o.coatColor : o.top, { pos: [-0.205, 0.455, 0], scale: [1.0, 0.95, 0.95] }, 8, 6);
  addSphere(t, 0.068, o.coat ? o.coatColor : o.top, { pos: [0.205, 0.455, 0], scale: [1.0, 0.95, 0.95] }, 8, 6);
  if (o.coat) {
    // long white coat skirt and lapels
    addBox(t, 0.36, 0.26, 0.195, o.coatColor, { pos: [0, -0.075, -0.008] });
    addBox(t, 0.095, 0.012, 0.30, '#e9eff1', { pos: [-0.075, 0.37, 0.108], rot: [0, 0, -0.22] });
    addBox(t, 0.095, 0.012, 0.30, '#e9eff1', { pos: [0.075, 0.37, 0.108], rot: [0, 0, 0.22] });
    addBox(t, 0.105, 0.016, 0.31, o.top, { pos: [0, 0.36, 0.102] });
    // pockets
    addBox(t, 0.09, 0.065, 0.01, '#dfe7e9', { pos: [-0.125, 0.06, 0.104] });
    addBox(t, 0.09, 0.065, 0.01, '#dfe7e9', { pos: [0.125, 0.06, 0.104] });
  } else {
    // tunic / top hem and neckline
    addBox(t, 0.34, 0.05, 0.20, o.top, { pos: [0, 0.02, 0.0] });
    addBox(t, 0.15, 0.012, 0.035, '#f2f6f6', { pos: [0, 0.47, 0.085] });
    if (o.shortSleeves) {
      addBox(t, 0.045, 0.03, 0.01, '#f2f6f6', { pos: [0, 0.42, 0.118] });
    }
  }
  if (o.badge) {
    addBox(t, 0.062, 0.014, 0.082, '#f7f9fa', { pos: [0.105, 0.40, 0.119] });
    addBox(t, 0.05, 0.016, 0.028, o.top, { pos: [0.105, 0.438, 0.121] });
  }
  if (o.stethoscope) {
    addSphere(t, 0.078, '#22323a', { pos: [0, 0.495, 0.015], rot: [Math.PI / 2, 0, 0], scale: [1.05, 1.0, 0.42] }, 8, 4);
    addBox(t, 0.014, 0.17, 0.014, '#22323a', { pos: [-0.052, 0.40, 0.118] });
    addBox(t, 0.014, 0.17, 0.014, '#22323a', { pos: [0.052, 0.40, 0.118] });
    addCylinder(t, 0.028, 0.028, 0.016, '#c3ced3', { pos: [0.062, 0.315, 0.128], rot: [Math.PI / 2, 0, 0] }, 10);
  }
  torso.add(buildMesh(t, 'torso'));

  // head group
  const head = new THREE.Group();
  head.position.set(0, 0.50, 0);
  torso.add(head);
  J.head = head;
  const h = [];
  addCylinder(h, 0.047, 0.052, 0.075, o.skin, { pos: [0, 0.025, 0.002] }, detail ? 10 : 7);
  // head shape
  addSphere(h, 0.105, o.skin, { pos: [0, 0.155, 0], scale: [0.92, 1.12, 0.97] }, detail ? 12 : 9, detail ? 10 : 7);
  // ears
  addSphere(h, 0.024, o.skin, { pos: [-0.098, 0.155, 0.0], scale: [0.55, 1.05, 0.8] }, 6, 5);
  addSphere(h, 0.024, o.skin, { pos: [0.098, 0.155, 0.0], scale: [0.55, 1.05, 0.8] }, 6, 5);
  // nose
  addSphere(h, 0.023, o.skin, { pos: [0, 0.142, 0.102], scale: [0.82, 1.15, 1.0] }, 6, 5);
  // eyes
  const eyeColor = '#231b17';
  addSphere(h, 0.015, '#f6f3ef', { pos: [-0.038, 0.175, 0.089], scale: [1.15, 0.8, 0.55] }, 6, 5);
  addSphere(h, 0.015, '#f6f3ef', { pos: [0.038, 0.175, 0.089], scale: [1.15, 0.8, 0.55] }, 6, 5);
  addSphere(h, 0.0095, eyeColor, { pos: [-0.038, 0.175, 0.096], scale: [1, 1, 0.5] }, 6, 5);
  addSphere(h, 0.0095, eyeColor, { pos: [0.038, 0.175, 0.096], scale: [1, 1, 0.5] }, 6, 5);
  if (detail) {
    addBox(h, 0.042, 0.007, 0.008, o.hair, { pos: [-0.04, 0.204, 0.094], rot: [0, 0, 0.12] });
    addBox(h, 0.042, 0.007, 0.008, o.hair, { pos: [0.04, 0.204, 0.094], rot: [0, 0, -0.12] });
    addBox(h, 0.046, 0.009, 0.012, '#9c5a52', { pos: [0, 0.093, 0.095] });
  }
  // hair
  addSphere(h, 0.113, o.hair, { pos: [0, 0.172, -0.006], scale: [0.97, 0.92, 1.0] }, detail ? 12 : 9, detail ? 8 : 6, [0, Math.PI * 2, 0, Math.PI * 0.53], 'cap');
  addSphere(h, 0.104, o.hair, { pos: [0, 0.145, -0.036], scale: [0.97, 1.06, 0.9] }, detail ? 10 : 8, detail ? 8 : 6);
  if (o.hairStyle === 'bun') {
    addSphere(h, 0.058, o.hair, { pos: [0, 0.165, -0.118], scale: [1.0, 1.0, 0.9] }, 8, 6);
  } else if (o.hairStyle === 'long') {
    addCapsule(h, 0.075, 0.16, o.hair, { pos: [0, 0.055, -0.075], scale: [1.2, 0.9, 0.6] }, 7, 2);
  } else {
    // short sideburns
    addBox(h, 0.02, 0.075, 0.045, o.hair, { pos: [-0.093, 0.155, 0.02] });
    addBox(h, 0.02, 0.075, 0.045, o.hair, { pos: [0.093, 0.155, 0.02] });
  }
  head.add(buildMesh(h, 'head'));

  // arms
  const sleeveColor = o.coat ? o.coatColor : o.top;
  const foreColor = o.shortSleeves ? o.skin : sleeveColor;
  for (const side of [-1, 1]) {
    const key = side < 0 ? 'L' : 'R';
    const arm = new THREE.Group();
    arm.position.set(side * 0.215, 0.455, 0);
    torso.add(arm);
    J['arm' + key] = arm;
    const up = [];
    addCapsule(up, 0.057, 0.20, sleeveColor, { pos: [0, -0.155, 0] }, seg, caps);
    arm.add(buildMesh(up, 'upperArm' + key));
    const fore = new THREE.Group();
    fore.position.y = -0.30;
    arm.add(fore);
    J['fore' + key] = fore;
    const fo = [];
    addCapsule(fo, 0.048, 0.19, foreColor, { pos: [0, -0.14, 0] }, seg, caps);
    addSphere(fo, 0.044, o.skin, { pos: [0, -0.285, 0.008], scale: [0.82, 1.16, 0.95] }, 7, 5);
    if (detail) addBox(fo, 0.05, 0.012, 0.04, o.skin, { pos: [0, -0.28, 0.045] });
    fore.add(buildMesh(fo, 'foreArm' + key));
  }

  // legs
  for (const side of [-1, 1]) {
    const key = side < 0 ? 'L' : 'R';
    const leg = new THREE.Group();
    leg.position.set(side * 0.095, -0.02, 0);
    hips.add(leg);
    J['leg' + key] = leg;
    const th = [];
    addCapsule(th, 0.078, 0.27, o.pants, { pos: [0, -0.225, 0] }, seg, caps);
    leg.add(buildMesh(th, 'thigh' + key));
    const shin = new THREE.Group();
    shin.position.y = -0.45;
    leg.add(shin);
    J['shin' + key] = shin;
    const sh = [];
    addSphere(sh, 0.066, o.pants, { pos: [0, 0.0, 0.012], scale: [0.95, 0.9, 1.0] }, 7, 5);
    addCapsule(sh, 0.058, 0.26, o.pants, { pos: [0, -0.20, 0] }, seg, caps);
    // shoe
    addBox(sh, 0.105, 0.075, 0.255, o.shoes, { pos: [0, -0.445, 0.055] });
    addBox(sh, 0.112, 0.024, 0.265, o.sole || '#c8d0d4', { pos: [0, -0.491, 0.055] });
    addBox(sh, 0.102, 0.022, 0.07, o.shoes, { pos: [0, -0.42, -0.055] });
    shin.add(buildMesh(sh, 'shin' + key));
  }

  J.hipY = hipY;
  const human = new Humanoid(root, J, o);
  return human;
}

export class Humanoid {
  constructor(root, joints, opts) {
    this.root = root;
    this.j = joints;
    this.opts = opts;
    this.phase = Math.random() * Math.PI * 2;
    this.time = Math.random() * 10;
    this.moveBlend = 0;
    this.airBlend = 0;
    this.height = 1.74;
  }

  // opts: { speed, runSpeed, grounded, wave (0..1) }
  update(dt, opts = {}) {
    this.time += dt;
    const speed = opts.speed || 0;
    const runSpeed = opts.runSpeed || 4.4;
    const grounded = opts.grounded !== false;
    const wave = opts.wave || 0;
    const j = this.j;

    const moving = speed > 0.12 ? 1 : 0;
    this.moveBlend += (moving - this.moveBlend) * Math.min(1, dt * 10);
    this.airBlend += ((grounded ? 0 : 1) - this.airBlend) * Math.min(1, dt * 12);
    const mb = this.moveBlend;
    const idle = 1 - mb;
    const run = THREE.MathUtils.clamp((speed - 1.6) / (runSpeed - 1.6), 0, 1) * mb;
    const air = this.airBlend;
    if (speed > 0.05) this.phase += dt * (5.2 + speed * 2.5);
    const ph = this.phase;
    const sinP = Math.sin(ph);
    const t = this.time;
    // Layered idle motion so a standing character never freezes like a statue:
    // breathing, weight shifts, a slow look around the room and small hand fidgets.
    const breath = Math.sin(t * 1.7);
    const breath2 = Math.sin(t * 0.83 + 0.4);
    const shift = Math.sin(t * 0.52);
    const shift2 = Math.sin(t * 0.34 + 1.2);
    const fidget = Math.sin(t * 1.13 + 0.7);
    const lookYaw = (Math.sin(t * 0.31) + 0.45 * Math.sin(t * 0.73 + 1.1)) * idle;
    const lookNod = 0.5 + 0.5 * Math.sin(t * 0.27 + 0.5);

    // hip bob, weight shift and idle sway
    j.hips.position.x = shift * 0.016 * idle + sinP * 0.012 * mb;
    j.hips.position.y = j.hipY + Math.abs(sinP) * (0.018 + 0.028 * run) * mb - 0.02 * air
      + breath * 0.0035 * idle - Math.abs(shift) * 0.004 * idle;
    j.hips.rotation.z = sinP * 0.025 * mb + shift * 0.045 * idle;
    j.hips.rotation.y = sinP * 0.05 * mb + shift2 * 0.035 * idle;

    // torso lean, counter twist and breathing
    j.torso.rotation.x = 0.015 + run * 0.16 + air * 0.08 + breath * 0.012 * idle + breath2 * 0.004;
    j.torso.rotation.y = -sinP * 0.09 * mb + shift2 * 0.07 * idle;
    j.torso.rotation.z = -shift * 0.035 * idle;
    j.torso.position.y = 0.045 + breath * 0.004 * idle;

    // head: subtle idle/run motion plus a slow, natural look around
    j.head.rotation.x = -run * 0.07 - breath * 0.008 * idle + lookNod * 0.022 * idle;
    j.head.rotation.y = Math.sin(t * 0.45) * 0.10 * idle + Math.sin(t * 0.23) * 0.03
      + lookYaw * 0.42;
    j.head.rotation.z = shift * 0.025 * idle + Math.sin(t * 0.41) * 0.018 * idle;

    // legs: stride when moving, subtle knee/ankle life when standing
    const thighAmp = (0.36 + 0.38 * run) * mb;
    const kneeAmp = (0.55 + 0.65 * run) * mb;
    j.legL.rotation.x = -sinP * thighAmp - 0.38 * air + idle * (0.015 + 0.028 * shift);
    j.legR.rotation.x = sinP * thighAmp - 0.38 * air + idle * (0.015 - 0.028 * shift);
    j.shinL.rotation.x = Math.max(0, Math.sin(ph - 0.55)) * kneeAmp + 0.78 * air
      + idle * (0.045 + 0.038 * shift);
    j.shinR.rotation.x = Math.max(0, Math.sin(ph + Math.PI - 0.55)) * kneeAmp + 0.78 * air
      + idle * (0.045 - 0.038 * shift);
    j.legL.rotation.z = 0.02 + idle * 0.022 * shift;
    j.legR.rotation.z = -0.02 + idle * 0.022 * shift;

    // arms (opposite to legs while walking, relaxed with gentle fidgets while idle)
    const armAmp = (0.30 + 0.42 * run) * mb;
    const armSwingL = sinP * armAmp;
    const armSwingR = -sinP * armAmp;
    const idleSway = Math.sin(t * 0.9 + 0.3) * 0.032 * idle;
    let armUpL = armSwingL + idleSway + idle * 0.025 * Math.sin(t * 0.61);
    let armUpR = armSwingR - idleSway + idle * 0.02 * Math.sin(t * 0.58 + 1.4);
    let armOutL = -0.065 - idle * 0.032 * (0.5 + 0.5 * shift);
    let armOutR = 0.065 + idle * 0.032 * (0.5 + 0.5 * shift);
    let foreL = -(0.20 + 0.28 * mb) - Math.max(0, -sinP) * (0.28 + 0.38 * run)
      - idle * (0.10 + 0.055 * fidget);
    let foreR = -(0.20 + 0.28 * mb) - Math.max(0, sinP) * (0.28 + 0.38 * run)
      - idle * (0.10 + 0.055 * breath2);
    let foreOutL = idle * (0.07 + 0.06 * fidget);
    let foreOutR = -idle * (0.07 + 0.06 * Math.sin(t * 1.13 + 2.1));
    if (air > 0.02) {
      armUpL = armUpL * (1 - air) - 0.35 * air;
      armUpR = armUpR * (1 - air) - 0.35 * air;
      armOutL = armOutL * (1 - air) - 0.45 * air;
      armOutR = armOutR * (1 - air) + 0.45 * air;
      foreL = foreL * (1 - air) - 0.55 * air;
      foreR = foreR * (1 - air) - 0.55 * air;
    }
    if (wave > 0) {
      const waveAngle = Math.sin(t * 9.0) * 0.28;
      armOutR = THREE.MathUtils.lerp(armOutR, 2.15, wave);
      armUpR = THREE.MathUtils.lerp(armUpR, -0.25, wave);
      foreR = THREE.MathUtils.lerp(foreR, -0.35, wave);
      foreOutR = THREE.MathUtils.lerp(foreOutR, 0, wave);
      j.armR.rotation.z = armOutR + waveAngle * wave;
      j.armL.rotation.z = armOutL;
    } else {
      j.armL.rotation.z = armOutL;
      j.armR.rotation.z = armOutR;
    }
    j.armL.rotation.x = armUpL;
    j.armR.rotation.x = armUpR;
    j.foreL.rotation.x = foreL;
    j.foreR.rotation.x = foreR;
    j.foreL.rotation.z = foreOutL;
    j.foreR.rotation.z = foreOutR;
  }
}
