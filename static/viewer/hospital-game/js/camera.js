// Third-person orbit camera with four modes, zoom, smoothing and collision.
import * as THREE from '../vendor/three/three.module.js';
import { rayBoxes, damp } from './collision.js?v=6';

export const CAMERA_MODES = [
  { id: 'standard', label: 'Standard third-person', dist: 4.4, min: 2.4, max: 6.2, shoulder: 0.58, height: 1.48, fov: 55, pitchMin: -0.32, pitchMax: 1.02 },
  { id: 'close', label: 'Close over-the-shoulder', dist: 2.6, min: 1.8, max: 3.6, shoulder: 0.74, height: 1.56, fov: 50, pitchMin: -0.30, pitchMax: 0.92 },
  { id: 'wide', label: 'Wide third-person', dist: 7.0, min: 4.8, max: 9.5, shoulder: 0.25, height: 1.40, fov: 62, pitchMin: -0.38, pitchMax: 1.12 },
  { id: 'inspection', label: 'Inspection camera', dist: 3.0, min: 1.5, max: 5.2, shoulder: 0.0, height: 1.05, fov: 45, pitchMin: -0.65, pitchMax: 1.25 },
];

// Free-flying cinematic overview presets. The overview camera is detached from
// the player so the whole hospital can be explored without moving the avatar.
export const OVERVIEW_PRESETS = {
  full: {
    id: 'full', label: '3D full view (all sides)',
    yaw: 0.62, pitch: 0.78, fov: 48, dist: 62,
    minDist: 14, maxDist: 240, pitchMin: 0.08, pitchMax: 1.46,
    target: [0, -3], autoOrbit: true,
  },
  cinematic: {
    id: 'cinematic', label: 'Cinematic tour (close-up)',
    yaw: 0, pitch: 0.2, fov: 52, dist: 4,
    minDist: 2, maxDist: 12, pitchMin: 0.08, pitchMax: 1.46,
    target: [0, -3], autoOrbit: true,
  },
  top: {
    id: 'top', label: 'Top view',
    yaw: 0, pitch: 1.505, fov: 46, dist: 60,
    minDist: 18, maxDist: 150, pitchMin: 1.44, pitchMax: 1.55,
    target: [0, -3], autoOrbit: false,
  },
};

// Cinematic tour: interior only. The camera glides at eye height through the
// real lobby and corridors, enters each of the 12 departments through its
// doorway, slows down to showcase the room and speeds up on the connecting
// walks. Every control point carries a speed factor (multiplied by
// CINEMATIC_TOUR_BASE_SPEED), so the pacing varies like a film shot: slow
// reveals, brisk travel, gentle stop at every department. The base speed is
// brisk (~8.5 m/s) so the full loop stays fast; the user can still scale it
// with W/S (see CinematicOverviewCamera.pan).
const CINEMATIC_TOUR_BASE_SPEED = 8.5;

const CINEMATIC_ROOMS = [
  // --- Row 3 (corridor B, z = -2.55): Billing, Imaging, Pharmacy, Pathology ---
  // la = right-side materials, lm = centre / back equipment, lb = left-side
  { code: 'BILL', cx: 10.75, doorZ: -1, dir: 1, laneZ: -2.55,
    la: [3.9, 6.0, 1.15], lm: [0.4, 7.0, 1.2], lb: [-3.3, 5.9, 1.15], out: [16.5, 1.55, -2.4] },
  { code: 'IMAG', cx: 26.25, doorZ: -1, dir: 1, laneZ: -2.55,
    la: [4.9, 6.2, 1.05], lm: [1.2, 7.8, 1.15], lb: [-5.3, 5.6, 1.15], out: [15.0, 1.55, -2.4] },
  { code: 'PHAR', cx: -26.25, doorZ: -1, dir: 1, laneZ: -2.55,
    la: [4.6, 3.8, 1.1], lm: [0.0, 8.4, 1.15], lb: [-4.2, 6.2, 1.1], out: [-10.75, 1.55, -1.5] },
  { code: 'PATH', cx: -10.75, doorZ: -1, dir: 1, laneZ: -2.55,
    la: [5.2, 7.2, 1.1], lm: [1.1, 7.6, 1.15], lb: [-4.2, 6.8, 1.1], out: [-2.0, 1.6, -6.0] },
  // --- Corridor A (z = -15.4): row 2 doors at z = -14, row 1 at z = -17 ---
  { code: 'NEURO', cx: 10.75, doorZ: -14, dir: 1, laneZ: -15.4,
    la: [4.4, 5.8, 1.15], lm: [0.5, 8.4, 1.15], lb: [-2.4, 6.2, 1.15], out: [10.75, 1.5, -17.0] },
  { code: 'DERM', cx: 10.75, doorZ: -17, dir: -1, laneZ: -15.4,
    la: [2.2, 6.4, 1.15], lm: [0.4, 8.4, 1.15], lb: [-4.9, 5.8, 1.15], out: [18.0, 1.55, -15.4] },
  { code: 'ENT', cx: 26.25, doorZ: -14, dir: 1, laneZ: -15.4,
    la: [4.2, 6.0, 1.05], lm: [0.4, 8.4, 1.15], lb: [-2.4, 6.0, 1.15], out: [26.25, 1.5, -17.0] },
  { code: 'OPHT', cx: 26.25, doorZ: -17, dir: -1, laneZ: -15.4,
    la: [2.2, 6.4, 1.15], lm: [0.4, 8.4, 1.15], lb: [-4.7, 5.8, 1.1], out: [13.0, 1.55, -15.4] },
  { code: 'PAED', cx: -10.75, doorZ: -14, dir: 1, laneZ: -15.4,
    la: [4.5, 6.2, 1.1], lm: [0.4, 8.3, 1.1], lb: [-3.3, 6.2, 1.1], out: [-10.75, 1.5, -17.0] },
  { code: 'CARD', cx: -10.75, doorZ: -17, dir: -1, laneZ: -15.4,
    la: [2.2, 6.3, 1.15], lm: [0.0, 8.4, 1.15], lb: [-4.7, 6.0, 1.15], out: [-18.5, 1.55, -15.4] },
  { code: 'ORTH', cx: -26.25, doorZ: -14, dir: 1, laneZ: -15.4,
    la: [4.4, 6.2, 1.15], lm: [0.9, 7.0, 1.1], lb: [-2.4, 6.0, 1.15], out: [-26.25, 1.5, -17.0] },
  { code: 'GM', cx: -26.25, doorZ: -17, dir: -1, laneZ: -15.4,
    la: [5.2, 6.8, 1.05], lm: [1.4, 7.6, 1.15], lb: [-2.2, 5.6, 1.1], out: [-18.0, 1.55, -15.4] },
];

function buildCinematicTour() {
  const pts = [];
  // p = camera position, l = look target, s = speed factor, f = lens FOV
  const add = (p, l, s, f = 52) => pts.push({ p, l, s, f });

  // Enter a department through its door, swing slowly through the room to
  // showcase the equipment, turn round in the clear front area and come back
  // out into the corridor. `skipStart` avoids duplicating the lane point when
  // two departments share the same x (one on each side of corridor A).
  const addRoom = (r, opt = {}) => {
    const { cx, doorZ: d, dir, laneZ: lane, la, lm, lb, out } = r;
    const at = (u, v, y = 1.8) => [cx + u, y, d + dir * v];
    const look = (t) => [cx + t[0], t[2], d + dir * t[1]];
    const doorLook = [cx, 1.55, d + dir * 0.65];
    const lookA = look(la);
    const lookM = look(lm);
    const lookB = look(lb);
    // corridor lane -> doorway -> inside the room
    if (!opt.skipStart) add([cx, 1.85, lane], doorLook, 0.72);
    add([cx, 1.84, lane + dir * 0.8], doorLook, 0.56);
    add([cx, 1.83, d + dir * 0.06], lookA, 0.44);
    add(at(0.0, 1.05, 1.78), lookA, 0.42);
    // Slide left of the doorway to view the right-hand materials, then arc
    // across the front of the room so the equipment is surrounded from
    // different angles: left high/wide, centre close-up, right, then pan
    // across the left-hand materials on the way out.
    add(at(-1.20, 2.15, 1.86), lookA, 0.36);
    add(at(-2.15, 3.35, 1.98), lookM, 0.30);
    add(at(-0.55, 4.15, 1.70), lookM, 0.26);
    add(at(1.35, 4.05, 1.73), lookM, 0.27);
    add(at(2.25, 3.35, 1.92), lookB, 0.31);
    // sweep back to the door through the clear front zone and out
    add(at(-0.30, 2.45, 1.86), doorLook, 0.46);
    add(at(0.0, 0.75, 1.82), out, 0.54);
    add([cx, 1.83, d - dir * 0.06], out, 0.62);
    add([cx, 1.84, lane + dir * 0.8], out, 0.72);
    add([cx, 1.85, lane], out, 0.78);
  };

  // --- Lobby opening: wide establishing sweep that shows the whole hall ---
  add([0, 2.15, 19.65], [0, 1.35, 10.2], 0.30, 66);
  add([2.2, 2.12, 19.35], [7.5, 1.4, 12.0], 0.34, 64);
  add([-1.8, 2.08, 19.15], [-6.5, 1.4, 12.2], 0.36, 62);
  add([-4.0, 2.02, 18.2], [-9.5, 1.38, 12.8], 0.42, 60);
  add([-8.4, 1.94, 17.6], [-14.5, 1.38, 13.6], 0.52, 57);
  add([-13.8, 1.9, 17.55], [-20, 1.32, 15.0], 0.58, 54);
  add([-18.4, 1.88, 17.9], [-23.5, 1.15, 15.5], 0.46, 48);

  // --- West lounge: slow centred orbit around the talking group ---
  const cw = [-23.9, 1.08, 15.48];
  add([-22.1, 1.82, 17.65], cw, 0.26, 45);
  add([-23.9, 1.84, 18.5], cw, 0.23, 45);
  add([-25.6, 1.84, 18.1], cw, 0.23, 45);
  add([-27.6, 1.88, 17.9], cw, 0.24, 45);
  add([-28.1, 1.9, 15.5], cw, 0.24, 45);
  add([-27.9, 1.9, 12.4], cw, 0.25, 45);
  add([-24.0, 1.88, 12.4], cw, 0.24, 45);
  add([-22.15, 1.8, 13.1], cw, 0.24, 45);
  add([-21.05, 1.74, 15.3], cw, 0.22, 44);

  // --- Cross the lobby towards the east cafe ---
  add([-18.3, 1.82, 15.0], [-11, 1.35, 13.8], 0.55, 52);
  add([-13.0, 1.84, 14.0], [-6, 1.35, 13.55], 0.72, 52);
  add([-7.0, 1.85, 13.55], [0, 1.4, 13.5], 0.82, 52);
  add([-1.5, 1.85, 13.5], [5, 1.4, 13.6], 0.82, 52);
  add([4.0, 1.85, 13.55], [10, 1.35, 13.7], 0.76, 52);
  add([10.0, 1.85, 13.7], [16, 1.35, 14.0], 0.76, 52);
  add([16.0, 1.85, 14.2], [21, 1.25, 15.2], 0.62, 50);
  add([19.5, 1.82, 15.15], [23.7, 1.1, 15.25], 0.42, 46);

  // --- East cafe: slow centred orbit around the four people talking ---
  const ce = [23.9, 1.08, 15.25];
  add([21.05, 1.74, 15.25], ce, 0.24, 44);
  add([21.9, 1.84, 17.4], ce, 0.23, 45);
  add([23.9, 1.88, 18.15], ce, 0.23, 45);
  add([25.8, 1.84, 17.4], ce, 0.24, 45);
  add([26.4, 1.76, 15.2], ce, 0.23, 45);
  add([26.0, 1.84, 13.25], ce, 0.24, 45);
  add([23.9, 1.9, 12.4], ce, 0.24, 45);
  add([21.9, 1.86, 13.0], ce, 0.26, 45);
  add([18.6, 1.84, 11.4], [11, 1.4, 13.5], 0.54, 54);
  add([12.0, 1.85, 10.4], [4, 1.4, 12.5], 0.7, 54);
  add([6.0, 1.85, 10.5], [-1, 1.45, 13.0], 0.78, 52);
  add([1.5, 1.84, 10.6], [0, 1.45, 7.5], 0.8, 52);
  // --- Down the central spine towards the department corridors ---
  add([0, 1.84, 7.0], [0, 1.7, 0], 0.92);
  add([0, 1.85, 2.5], [0, 1.7, -1], 0.98);
  add([0, 1.85, -1.2], [4, 1.55, -1], 0.8);
  add([0, 1.85, -2.55], [10.75, 1.55, -1], 0.75);
  add([3.2, 1.85, -2.55], [10.75, 1.55, -1], 0.92);
  add([7.2, 1.85, -2.55], [10.75, 1.55, -1], 0.65);

  // --- Corridor B: Billing, Imaging, then across to Pharmacy, Pathology ---
  addRoom(CINEMATIC_ROOMS[0]); // BILL
  add([15.5, 1.85, -2.55], [26.25, 1.55, -1], 1.05);
  add([21.0, 1.85, -2.55], [26.25, 1.55, -1], 0.75);
  addRoom(CINEMATIC_ROOMS[1]); // IMAG
  add([21.5, 1.85, -2.55], [8, 1.55, -1.6], 1.15);
  add([14.0, 1.85, -2.55], [-4, 1.55, -1.6], 1.25);
  add([5.0, 1.85, -2.55], [-14, 1.55, -1.6], 1.25);
  add([-4.0, 1.85, -2.55], [-26.25, 1.55, -1], 1.15);
  add([-12.5, 1.85, -2.55], [-26.25, 1.55, -1], 1.1);
  add([-20.5, 1.85, -2.55], [-26.25, 1.55, -1], 0.75);
  addRoom(CINEMATIC_ROOMS[2]); // PHAR
  add([-20.5, 1.85, -2.55], [-10.75, 1.55, -1], 0.95);
  add([-15.5, 1.85, -2.55], [-10.75, 1.55, -1], 0.75);
  addRoom(CINEMATIC_ROOMS[3]); // PATH

  // --- Central spine south towards corridor A ---
  add([-6.0, 1.85, -2.55], [0, 1.7, -6], 0.85);
  add([-2.0, 1.85, -2.9], [0, 1.7, -9], 0.85);
  add([0, 1.85, -4.8], [0, 1.7, -11], 0.9);
  add([0, 1.85, -8.5], [0, 1.7, -15], 1.1);
  add([0, 1.85, -12.2], [0, 1.65, -15.4], 1.1);
  add([0, 1.85, -14.6], [4, 1.55, -15.2], 0.85);
  add([2.4, 1.85, -15.4], [10.75, 1.55, -14], 0.95);
  add([6.4, 1.85, -15.4], [10.75, 1.55, -14], 0.72);

  // --- Corridor A east side: Neurology, Dermatology, ENT, Ophthalmology ---
  addRoom(CINEMATIC_ROOMS[4]); // NEURO
  addRoom(CINEMATIC_ROOMS[5], { skipStart: true }); // DERM
  add([14.5, 1.85, -15.4], [26.25, 1.55, -14], 1.05);
  add([19.5, 1.85, -15.4], [26.25, 1.55, -14], 0.85);
  add([23.2, 1.85, -15.4], [26.25, 1.55, -14], 0.68);
  addRoom(CINEMATIC_ROOMS[6]); // ENT
  addRoom(CINEMATIC_ROOMS[7], { skipStart: true }); // OPHT

  // --- Fast run across the corridor to the west side ---
  add([21.0, 1.85, -15.4], [10, 1.55, -15.5], 1.18);
  add([14.0, 1.85, -15.4], [2, 1.55, -15.4], 1.28);
  add([7.0, 1.85, -15.4], [-6, 1.55, -15.4], 1.28);
  add([1.5, 1.85, -15.4], [-10.75, 1.55, -14], 1.05);
  add([-4.0, 1.85, -15.4], [-10.75, 1.55, -14], 0.88);
  add([-8.0, 1.85, -15.4], [-10.75, 1.55, -14], 0.7);
  addRoom(CINEMATIC_ROOMS[8]); // PAED
  addRoom(CINEMATIC_ROOMS[9], { skipStart: true }); // CARD
  add([-14.5, 1.85, -15.4], [-26.25, 1.55, -14], 1.0);
  add([-19.5, 1.85, -15.4], [-26.25, 1.55, -14], 0.85);
  add([-23.2, 1.85, -15.4], [-26.25, 1.55, -14], 0.68);
  addRoom(CINEMATIC_ROOMS[10]); // ORTH
  addRoom(CINEMATIC_ROOMS[11], { skipStart: true }); // GM

  // --- Back along corridor A, up the spine, through the lobby and outside ---
  add([-21.0, 1.85, -15.4], [-14, 1.55, -15.4], 1.2);
  add([-14.0, 1.85, -15.4], [-6, 1.55, -15.4], 1.3);
  add([-7.4, 1.85, -15.4], [-2, 1.55, -15.0], 1.1);
  add([-3.0, 1.85, -15.0], [0, 1.7, -10.5], 0.9);
  add([-0.7, 1.85, -13.6], [0, 1.7, -8], 0.85);
  add([0, 1.85, -11], [0, 1.7, -3], 1.15);
  add([0, 1.85, -7], [0, 1.7, 1], 1.22);
  add([0, 1.85, -3.2], [0, 1.7, 4], 1.02);
  add([0, 1.85, 1.5], [0, 1.7, 9], 1.02);
  add([0, 1.85, 6], [0, 1.7, 12.5], 0.92);
  add([0, 1.85, 10.5], [2, 1.55, 15], 0.74);
  // Small loop around the lobby waiting area so the closed tour flows back
  // into the opening shot without leaving the building.
  add([2.6, 1.85, 13.0], [4.2, 1.55, 15.5], 0.72);
  add([4.2, 1.85, 15.8], [2.8, 1.55, 18.5], 0.62);
  add([3.0, 1.85, 18.6], [0, 1.55, 16.5], 0.55);
  add([1.4, 1.85, 19.5], [0, 1.5, 13.5], 0.5);
  return pts;
}

const CINEMATIC_TOUR = buildCinematicTour();
const CINEMATIC_TOUR_POS = CINEMATIC_TOUR.map((k) => k.p);
const CINEMATIC_TOUR_LOOK = CINEMATIC_TOUR.map((k) => k.l);
const CINEMATIC_TOUR_SPEED = CINEMATIC_TOUR.map((k) => k.s);
const CINEMATIC_TOUR_FOV = CINEMATIC_TOUR.map((k) => k.f);

export class ThirdPersonCamera {
  constructor(camera, domElement) {
    this.camera = camera;
    this.dom = domElement;
    this.modeIndex = 0;
    this.yaw = 0;            // direction from player to camera (0 = camera at +Z)
    this.controlYaw = 0;     // input frame for walking: follows mouse look only, not auto-follow
    this.autoFollow = true;  // swing behind the walking direction like a game camera
    this.pitch = 0.24;
    this.sensitivity = 1.0;
    this.zoomFactor = 0.0;   // -0.4 .. +0.6 multiplier
    this.currentDist = CAMERA_MODES[0].dist;
    this.collided = false;
    this.rayDist = CAMERA_MODES[0].dist;
    this.pos = new THREE.Vector3(0, 2.4, 22);
    this.target = new THREE.Vector3(0, 1.5, 16);
    this.tmpOffset = new THREE.Vector3();
    this.tmpDir = new THREE.Vector3();
    this.tmpRight = new THREE.Vector3();
    this.tmpDesired = new THREE.Vector3();
    this.tmpTarget = new THREE.Vector3();
    this._lead = new THREE.Vector2();
    this._lookHold = 0;
    this._spaceK = 0;
    this._fovKick = 0;
    this._bobPhase = 0;
    this._probeOrigin = new THREE.Vector3();
    this._probeDir = new THREE.Vector3();
    this.initialized = false;
  }

  get mode() { return CAMERA_MODES[this.modeIndex]; }

  setMode(index) {
    const n = CAMERA_MODES.length;
    this.modeIndex = ((index % n) + n) % n;
    this.pitch = THREE.MathUtils.clamp(this.pitch, this.mode.pitchMin, this.mode.pitchMax);
    return this.mode;
  }

  cycleMode() {
    return this.setMode(this.modeIndex + 1);
  }

  rotate(dx, dy) {
    const s = 0.0022 * this.sensitivity;
    this.yaw -= dx * s;
    this.controlYaw -= dx * s;
    this.pitch += dy * s;
    this.pitch = THREE.MathUtils.clamp(this.pitch, this.mode.pitchMin, this.mode.pitchMax);
    this._lookHold = 1.25;
  }

  setAngles(yaw, pitch) {
    this.yaw = yaw;
    this.controlYaw = yaw;
    if (pitch !== undefined) this.pitch = THREE.MathUtils.clamp(pitch, this.mode.pitchMin, this.mode.pitchMax);
  }

  zoom(deltaY) {
    this.zoomFactor = THREE.MathUtils.clamp(this.zoomFactor + deltaY * 0.0011, -0.38, 0.65);
  }

  resetZoom() { this.zoomFactor = 0; }

  update(dt, playerPos, boxes, instant = false, drive = null) {
    const mode = this.mode;
    if (Number.isFinite(dt) && dt > 0) this._lookHold = Math.max(0, this._lookHold - dt);
    // Automatic game-style walk camera: leads slightly ahead of the walk
    // direction, tightens in narrow spaces, levels the pitch when the mouse is
    // idle, kicks the lens on a sprint and adds a small walking bob.
    let movingNow = false;
    if (drive && Number.isFinite(dt) && dt > 0 && !instant) {
      const mf = drive.forward || 0, mr = drive.right || 0;
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      let lx = fx * mf + rx * mr, lz = fz * mf + rz * mr;
      const ll = Math.hypot(lx, lz);
      movingNow = !!drive.moving && ll > 0.05;
      if (movingNow) { lx /= ll; lz /= ll; }
      this._lead.x = damp(this._lead.x, movingNow ? lx * 0.28 : 0, 4.2, dt);
      this._lead.y = damp(this._lead.y, movingNow ? lz * 0.28 : 0, 4.2, dt);
      this._probeOrigin.set(playerPos.x, 1.05, playerPos.z);
      this._probeDir.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const hitR = rayBoxes(this._probeOrigin, this._probeDir, 1.6, boxes);
      this._probeDir.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
      const hitL = rayBoxes(this._probeOrigin, this._probeDir, 1.6, boxes);
      const tight = Math.min(hitL, hitR) < 1.15;
      this._spaceK = damp(this._spaceK, tight ? -0.19 : 0, 2.2, dt);
      this._fovKick = damp(this._fovKick, drive.sprinting ? 4.5 : movingNow ? 1.5 : 0, 5, dt);
      if (movingNow && this._lookHold <= 0 && this.mode.id !== 'inspection') {
        const wantPitch = 0.23 + (this.collided ? 0.08 : 0) + (tight ? 0.05 : 0);
        this.pitch = damp(this.pitch, THREE.MathUtils.clamp(wantPitch, mode.pitchMin, mode.pitchMax), 1.7, dt);
      }
      // Auto-follow camera: while the player walks, the camera turns smoothly
      // to sit behind the walking direction. The walk direction comes from
      // controlYaw (mouse look only), so the path stays straight while the
      // camera swings around behind the character.
      // Changing movement keys takes the current camera view as the new walk
      // frame, so a new key press walks where the camera now looks.
      const inputKey = mf.toFixed(2) + ',' + mr.toFixed(2);
      if (movingNow && this._lastInputKey !== undefined && this._lastInputKey !== inputKey) {
        this.controlYaw = this.yaw;
      }
      this._lastInputKey = movingNow ? inputKey : undefined;
      if (this.autoFollow && movingNow && this._lookHold <= 0 && mode.id !== 'inspection') {
        const vx = Number.isFinite(drive.dirX) ? drive.dirX : 0;
        const vz = Number.isFinite(drive.dirZ) ? drive.dirZ : 0;
        const speed = Math.hypot(vx, vz);
        const allow = mf >= -0.05 || Math.abs(mr) > 0.35;
        if (allow && speed > 0.45) {
          const targetYaw = Math.atan2(-vx, -vz);
          let dYaw = targetYaw - this.yaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          const rate = drive.sprinting ? 4.2 : 3.2;
          this.yaw += dYaw * (1 - Math.exp(-dt * rate));
        }
      }
      if (movingNow) this._bobPhase += dt * (drive.sprinting ? 11.5 : 8.5);
      else this.controlYaw = this.yaw;
    } else if (Number.isFinite(dt) && dt > 0) {
      this._lead.x = damp(this._lead.x, 0, 4, dt);
      this._lead.y = damp(this._lead.y, 0, 4, dt);
      this._fovKick = damp(this._fovKick, 0, 5, dt);
      this.controlYaw = this.yaw;
    }
    const baseDist = THREE.MathUtils.clamp(mode.dist * (1 + this.zoomFactor) * (1 + this._spaceK), mode.min, mode.max);
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    // unit vector from target to camera
    this.tmpOffset.set(Math.sin(this.yaw) * cosP, sinP, Math.cos(this.yaw) * cosP);
    // right vector for shoulder offset
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    this.tmpTarget.set(playerPos.x + this._lead.x, playerPos.y + mode.height, playerPos.z + this._lead.y);
    // desired camera point (before collision)
    this.tmpDesired.copy(this.tmpTarget)
      .addScaledVector(this.tmpOffset, baseDist)
      .addScaledVector(this.tmpRight, mode.shoulder);

    // Keep the camera inside the building vertically.
    if (this.tmpDesired.y > 3.30) this.tmpDesired.y = 3.30;
    if (this.tmpDesired.y < 0.28) this.tmpDesired.y = 0.28;

    // Collision ray from target to desired point
    this.tmpDir.copy(this.tmpDesired).sub(this.tmpTarget);
    const wantDist = this.tmpDir.length();
    if (wantDist > 0.001) this.tmpDir.multiplyScalar(1 / wantDist);
    const hitDist = rayBoxes(this.tmpTarget, this.tmpDir, wantDist, boxes);
    this.collided = hitDist < wantDist - 0.02;
    const allowed = this.collided ? Math.max(0.55, hitDist - 0.22) : wantDist;
    this.rayDist = allowed;

    // Smooth the collision distance separately (snap in, ease out).
    if (instant || !this.initialized) {
      this.currentDist = allowed;
    } else if (allowed < this.currentDist) {
      this.currentDist = damp(this.currentDist, allowed, 30, dt);
    } else {
      this.currentDist = damp(this.currentDist, allowed, 7, dt);
    }
    this.currentDist = Math.min(this.currentDist, wantDist);
    const frac = wantDist > 0.001 ? this.currentDist / wantDist : 1;
    const desiredPos = this.tmpOffset.copy(this.tmpDesired).sub(this.tmpTarget).multiplyScalar(frac).add(this.tmpTarget);
    // Never go below floor or outside the building.
    desiredPos.y = Math.max(0.3, desiredPos.y);
    // Keep the camera inside the building while the player is indoors; when
    // the player walks out to the campus, let the camera follow outside too.
    if (playerPos.z < 20.0) desiredPos.z = Math.min(20.72, desiredPos.z);
    desiredPos.x = THREE.MathUtils.clamp(desiredPos.x, -66, 66);
    desiredPos.z = THREE.MathUtils.clamp(desiredPos.z, -52, 58);

    if (instant || !this.initialized) {
      this.pos.copy(desiredPos);
      this.target.copy(this.tmpTarget);
      this.initialized = true;
    } else {
      const kp = 1 - Math.exp(-dt * 16);
      const kt = 1 - Math.exp(-dt * 20);
      this.pos.lerp(desiredPos, kp);
      this.target.lerp(this.tmpTarget, kt);
    }

    const cam = this.camera;
    cam.position.copy(this.pos);
    if (drive && drive.moving && !instant) {
      cam.position.y += Math.sin(this._bobPhase) * (drive.sprinting ? 0.022 : 0.013);
    }
    cam.fov = mode.fov + this._fovKick;
    cam.updateProjectionMatrix();
    // Look slightly ahead of the character (not straight down at the feet).
    this.tmpDir.set(-Math.sin(this.yaw), -Math.sin(this.pitch) * 0.25, -Math.cos(this.yaw));
    const look = this.target.clone().addScaledVector(this.tmpDir, 0.35);
    cam.lookAt(look);
    cam.updateMatrixWorld();
  }

  getState() {
    return {
      mode: this.mode.id,
      modeLabel: this.mode.label,
      yaw: this.yaw,
      pitch: this.pitch,
      distance: this.currentDist,
      baseDistance: this.mode.dist,
      collided: this.collided,
      rayDist: this.rayDist,
      position: this.pos.toArray().map((v) => +v.toFixed(3)),
      target: this.target.toArray().map((v) => +v.toFixed(3)),
      sensitivity: this.sensitivity,
      zoomFactor: this.zoomFactor,
      controlYaw: +this.controlYaw.toFixed(3),
      autoFollow: this.autoFollow,
      spaceAdjust: +this._spaceK.toFixed(3),
      fovKick: +this._fovKick.toFixed(2),
      lead: [+this._lead.x.toFixed(2), +this._lead.y.toFixed(2)],
    };
  }
}

// Detached cinematic overview camera with interactive orbit, pan, zoom and a
// true top-down mode. Drag/wheel orbit and zoom, WASD pans the focus point.
export class CinematicOverviewCamera {
  constructor(camera) {
    this.camera = camera;
    this.active = false;
    this.presetName = 'full';
    this.yaw = OVERVIEW_PRESETS.full.yaw;
    this.pitch = OVERVIEW_PRESETS.full.pitch;
    this.distance = OVERVIEW_PRESETS.full.dist;
    this.fov = OVERVIEW_PRESETS.full.fov;
    this.target = new THREE.Vector3(0, 0, -3);
    this.smoothTarget = new THREE.Vector3(0, 0, -3);
    this.pos = new THREE.Vector3(0, 24, 26);
    this.autoOrbit = true;
    this.time = 0;
    this.lastInput = -100;
    this._userZoomed = false;
    this.tmp = new THREE.Vector3();
    // Cinematic tour state
    this.tourU = 0;
    this.tourSpeed = 1.8;
    this._cineYaw = 0;
    this._cinePitch = 0;
    this._cineZoom = 0;
    // Interactive tour controls: user pace multiplier (W/S), eased pause
    // factor and the Shift fast-forward boost.
    this._cineSpeedMult = 1;
    this._cineSpeedEase = 1;
    this._tourPaused = false;
    this._cineSprint = false;
    this._tourPos = null;
    this._tourLook = null;
    this._tourLen = 0;
    this._tourKeyU = [];
    this._cPos = new THREE.Vector3();
    this._cLook = new THREE.Vector3();
    // Premium gimbal feel: banks gently into turns, breathes the lens and lifts
    // slightly on the move (drone-orbit + dolly + crane mix).
    this._cineRoll = 0;
    this._cPrev = new THREE.Vector3();
    this._cNext = new THREE.Vector3();
  }

  get preset() {
    return OVERVIEW_PRESETS[this.presetName] || OVERVIEW_PRESETS.full;
  }

  _ensureTour() {
    if (this._tourPos) return;
    // Centripetal Catmull-Rom avoids overshoot at tight corridor corners.
    const pts = CINEMATIC_TOUR_POS.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    this._tourPos = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    this._tourLook = new THREE.CatmullRomCurve3(
      CINEMATIC_TOUR_LOOK.map((p) => new THREE.Vector3(p[0], p[1], p[2])), true, 'centripetal');
    this._tourLen = Math.max(1, this._tourPos.getLength());

    // Arc-length position of each control point, used to blend its speed factor.
    this._tourKeyU = [0];
    let cum = 0;
    for (let i = 0; i < pts.length; i++) {
      cum += pts[i].distanceTo(pts[(i + 1) % pts.length]);
      this._tourKeyU.push(cum);
    }
    const total = Math.max(0.001, cum);
    for (let i = 0; i < this._tourKeyU.length; i++) this._tourKeyU[i] /= total;
  }

  // Smoothly blend the per-point speed factors along the tour.
  _tourSpeedAt(u) {
    const key = this._tourKeyU;
    const n = CINEMATIC_TOUR_SPEED.length;
    const uu = ((u % 1) + 1) % 1;
    let i = 0;
    while (i < n - 1 && key[i + 1] <= uu) i++;
    const a = key[i], b = key[i + 1] || 1;
    const t = b > a ? (uu - a) / (b - a) : 0;
    const smooth = t * t * (3 - 2 * t);
    const s0 = CINEMATIC_TOUR_SPEED[i % n];
    const s1 = CINEMATIC_TOUR_SPEED[(i + 1) % n];
    return s0 + (s1 - s0) * smooth;
  }

  // Smoothly blend the per-point lens FOV along the tour (wide hall shots vs
  // tighter, centred conversation shots).
  _tourFovAt(u) {
    const key = this._tourKeyU;
    const n = CINEMATIC_TOUR_FOV.length;
    const uu = ((u % 1) + 1) % 1;
    let i = 0;
    while (i < n - 1 && key[i + 1] <= uu) i++;
    const a = key[i], b = key[i + 1] || 1;
    const t = b > a ? (uu - a) / (b - a) : 0;
    const smooth = t * t * (3 - 2 * t);
    const f0 = CINEMATIC_TOUR_FOV[i % n];
    const f1 = CINEMATIC_TOUR_FOV[(i + 1) % n];
    return f0 + (f1 - f0) * smooth;
  }

  // Distance that frames the whole 68 x 48 m floor-plan in top view for the
  // current aspect ratio, so the map stays readable on desktop and mobile.
  fitDistance(name) {
    const p = OVERVIEW_PRESETS[name] || OVERVIEW_PRESETS.full;
    if (p.id === 'cinematic') return p.dist;
    const aspect = Math.max(0.35, this.camera.aspect || 1.6);
    const halfTan = Math.tan(THREE.MathUtils.degToRad(p.fov * 0.5));
    if (p.id === 'top') {
      const fitDepth = 50 / (2 * halfTan);
      const fitWidth = 70 / (2 * halfTan * aspect);
      return THREE.MathUtils.clamp(Math.max(fitDepth, fitWidth), p.minDist, p.maxDist);
    }
    // 3D full view: frame the whole 68 x 48 m floor-plan from a tilted angle,
    // on both desktop and portrait phones, so every side can be viewed.
    const fitDepth = 68 / (2 * halfTan);
    const fitWidth = 90 / (2 * halfTan * aspect);
    return THREE.MathUtils.clamp(Math.max(fitDepth, fitWidth), p.minDist, p.maxDist);
  }

  // Reset every interactive tour state and snap back to the opening shot.
  _resetCinematic() {
    this.tourU = 0;
    this._cineYaw = 0;
    this._cinePitch = 0;
    this._cineZoom = 0;
    this._cineSpeedMult = 1;
    this._cineSpeedEase = 1;
    this._tourPaused = false;
    this._cineSprint = false;
    this._updateCinematic(0, true);
  }

  enter(presetName = 'full', fromPos = null, fromTarget = null) {
    const name = OVERVIEW_PRESETS[presetName] ? presetName : 'full';
    const p = OVERVIEW_PRESETS[name];
    this.active = true;
    this.presetName = name;
    this.time = 0;
    this.lastInput = 0;
    this.autoOrbit = true;
    this._userZoomed = false;
    this.yaw = p.yaw;
    this.pitch = p.pitch;
    this.fov = p.fov;
    this.distance = this.fitDistance(name);
    this.target.set(p.target[0], 0, p.target[1]);
    if (name === 'cinematic') {
      this._resetCinematic();
      return;
    }
    if (fromPos) this.pos.copy(fromPos);
    else this.pos.set(0, 24, 26);
    if (fromTarget) this.smoothTarget.copy(fromTarget);
    else this.smoothTarget.copy(this.target);
  }

  exit() {
    this.active = false;
  }

  setPreset(presetName = 'full') {
    const name = OVERVIEW_PRESETS[presetName] ? presetName : 'full';
    const p = OVERVIEW_PRESETS[name];
    this.presetName = name;
    this.yaw = p.yaw;
    this.pitch = p.pitch;
    this.fov = p.fov;
    this.distance = this.fitDistance(name);
    this.target.set(p.target[0], 0, p.target[1]);
    this._userZoomed = false;
    this.lastInput = this.time;
    if (name === 'cinematic') {
      this._resetCinematic();
      return;
    }
    this.autoOrbit = true;
  }

  reset() {
    if (this.presetName === 'cinematic') {
      this._resetCinematic();
      return;
    }
    this.setPreset(this.presetName);
  }

  toggleAutoOrbit() {
    if (this.presetName === 'cinematic') return true;
    this.autoOrbit = !this.autoOrbit;
    this.lastInput = this.time;
    return this.autoOrbit;
  }

  // Pause / resume the cinematic tour (Space key or the tour button). The
  // camera eases to a stop and glides back instead of jerking.
  get tourPaused() { return this._tourPaused; }

  toggleTourPause() {
    if (this.presetName !== 'cinematic') return false;
    this._tourPaused = !this._tourPaused;
    this.lastInput = this.time;
    return this._tourPaused;
  }

  orbit(dx, dy) {
    if (!this.active) return;
    const p = this.preset;
    if (this.presetName === 'cinematic') {
      // Interactive look-around while the close-up tour keeps playing: drag
      // freely around the current shot, then it eases back after a pause.
      this._cineYaw = THREE.MathUtils.clamp(this._cineYaw - dx * 0.0024, -1.35, 1.35);
      this._cinePitch = THREE.MathUtils.clamp(this._cinePitch + dy * 0.0020, -0.45, 0.62);
      this.lastInput = this.time;
      return;
    }
    this.yaw -= dx * 0.0031;
    if (this.presetName === 'top') {
      // Keep the top view locked overhead; horizontal drag still rotates the map.
      this.pitch = p.pitch;
    } else {
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0026, p.pitchMin, p.pitchMax);
    }
    this.lastInput = this.time;
  }

  zoom(deltaY) {
    if (!this.active) return;
    if (this.presetName === 'cinematic') {
      // Wheel zoom during the tour: negative = zoom in on materials/equipment,
      // positive = wider establishing view of the room.
      this._cineZoom = THREE.MathUtils.clamp(this._cineZoom + deltaY * 0.0009, -0.65, 0.75);
      this.lastInput = this.time;
      return;
    }
    const p = this.preset;
    this.distance = THREE.MathUtils.clamp(
      this.distance * Math.exp(deltaY * 0.0010), p.minDist, p.maxDist);
    this._userZoomed = true;
    this.lastInput = this.time;
  }

  zoomStep(factor) {
    if (!this.active) return;
    if (this.presetName === 'cinematic') {
      this._cineZoom = THREE.MathUtils.clamp(
        this._cineZoom + Math.log(factor), -0.65, 0.75);
      this.lastInput = this.time;
      return;
    }
    const p = this.preset;
    this.distance = THREE.MathUtils.clamp(this.distance * factor, p.minDist, p.maxDist);
    this._userZoomed = true;
    this.lastInput = this.time;
  }

  pan(forward, right, dt, sprint = false) {
    if (!this.active) return;
    const p = this.preset;
    if (this.presetName === 'cinematic') {
      // Video-player style controls while the tour keeps rolling: W/S (or the
      // joystick) set the pace, A/D scrub along the timeline and Shift
      // fast-forwards. The shot never stops unless paused with Space.
      this._cineSprint = !!sprint;
      if (forward) {
        this._cineSpeedMult = THREE.MathUtils.clamp(
          this._cineSpeedMult + forward * dt * 1.7, 0.2, 3.2);
        this.lastInput = this.time;
      }
      if (right) {
        this.tourU = (((this.tourU + right * dt * 0.03) % 1) + 1) % 1;
        this.lastInput = this.time;
      }
      return;
    }
    if (!forward && !right) return;
    const speed = Math.max(8, this.distance * (this.presetName === 'top' ? 0.42 : 0.58)) * dt;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    this.target.x += (fx * forward + rx * right) * speed;
    this.target.z += (fz * forward + rz * right) * speed;
    this.target.x = THREE.MathUtils.clamp(this.target.x, -33, 33);
    this.target.z = THREE.MathUtils.clamp(this.target.z, -25, 21);
    this.target.y = 0;
    this.lastInput = this.time;
  }

  snap() {
    if (!this.active) return;
    if (this.presetName === 'cinematic') { this._updateCinematic(0, true); return; }
    const p = this.preset;
    this.pitch = THREE.MathUtils.clamp(this.pitch, p.pitchMin, p.pitchMax);
    this.distance = THREE.MathUtils.clamp(this.distance, p.minDist, p.maxDist);
    this.smoothTarget.copy(this.target);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    this.pos.set(
      this.smoothTarget.x + Math.sin(this.yaw) * cp * this.distance,
      Math.max(1.2, sp * this.distance + 0.9),
      this.smoothTarget.z + Math.cos(this.yaw) * cp * this.distance
    );
    const cam = this.camera;
    cam.position.copy(this.pos);
    cam.fov = this.fov;
    cam.updateProjectionMatrix();
    cam.up.set(0, 1, 0);
    cam.lookAt(this.smoothTarget.x, 0.9, this.smoothTarget.z);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
  }

  // Close-up cinematic camera tour with smooth easing and changing speed.
  _updateCinematic(dt, snap = false) {
    this._ensureTour();
    const p = this.preset;
    // Interactive wheel / button zoom adjusts the lens while keeping the
    // camera on its collision-free path.
    const shotFov = this._tourFovAt(this.tourU);
    // Slow lens breathing (about +-0.8 deg) gives every shot a live, filmic feel.
    const lensBreath = Math.sin(this.time * 0.31 + 0.4) * 0.8;
    this.fov = THREE.MathUtils.clamp((shotFov + lensBreath) * (1 + this._cineZoom * 0.55), 28, 82);
    // Vary the speed with the planned shot: slow near each department sign,
    // faster on long walks. The user pace multiplier (W/S), the Shift boost
    // and the eased pause factor scale it, so pausing glides to a stop and
    // resuming accelerates back like a real camera move. A small breathing
    // change keeps it organic.
    const factor = this._tourSpeedAt(this.tourU);
    const easeTarget = this._tourPaused ? 0 : 1;
    this._cineSpeedEase += (easeTarget - this._cineSpeedEase) * (1 - Math.exp(-dt * 4.5));
    const sprintBoost = this._cineSprint ? 2.1 : 1.0;
    const speed = CINEMATIC_TOUR_BASE_SPEED * factor * this._cineSpeedMult * sprintBoost
      * this._cineSpeedEase * (0.94 + 0.06 * Math.sin(this.time * 0.45 + 0.8));
    this.tourSpeed = speed;
    if (dt > 0 && this._tourLen > 0) {
      this.tourU = (this.tourU + (dt * speed) / this._tourLen) % 1;
    }
    // Map the arc-length progress back to the shared control-point parameter so
    // the camera position and its look target always belong to the same shot.
    const wasSnapped = snap;
    const t = this._tourPos.getUtoTmapping(this.tourU);
    this._tourPos.getPoint(t, this._cPos);
    this._tourLook.getPoint(t, this._cLook);

    // Gimbal banking: read the turn between the tangent just behind and just
    // ahead, then tilt the horizon into the curve (slow shots bank less).
    const uPrev = (this.tourU + 0.997) % 1;
    const uNext = (this.tourU + 0.006) % 1;
    this._tourPos.getPoint(this._tourPos.getUtoTmapping(uPrev), this._cPrev);
    this._tourPos.getPoint(this._tourPos.getUtoTmapping(uNext), this._cNext);
    const v1x = this._cPos.x - this._cPrev.x, v1z = this._cPos.z - this._cPrev.z;
    const v2x = this._cNext.x - this._cPos.x, v2z = this._cNext.z - this._cPos.z;
    const turn = Math.atan2(v1x * v2z - v1z * v2x, v1x * v2x + v1z * v2z);
    const speedEase = this._cineSpeedEase === undefined ? 1 : this._cineSpeedEase;
    const bankTarget = THREE.MathUtils.clamp(turn * 0.17, -0.055, 0.055) * Math.min(1, 0.55 + speedEase * 0.45);
    if (snap) this._cineRoll = bankTarget;
    else this._cineRoll += (bankTarget - this._cineRoll) * (1 - Math.exp(-dt * 2.2));

    // Gentle hand-held sway plus a slow crane breath.
    this._cPos.x += Math.sin(this.time * 0.7) * 0.03 + Math.sin(this.time * 0.39) * 0.022;
    this._cPos.y += Math.sin(this.time * 1.15) * 0.022 + Math.sin(this.time * 0.55) * 0.045;
    // Optional player look-around offset around the current look target.
    if (this._cineYaw || this._cinePitch) {
      const dx = this._cPos.x - this._cLook.x;
      const dz = this._cPos.z - this._cLook.z;
      const dy = this._cPos.y - this._cLook.y;
      const cy = Math.cos(this._cineYaw), sy = Math.sin(this._cineYaw);
      this._cPos.x = this._cLook.x + dx * cy + dz * sy;
      this._cPos.z = this._cLook.z - dx * sy + dz * cy;
      this._cPos.y = Math.max(0.55, this._cLook.y + dy + this._cinePitch * 1.6);
    }
    if (snap) {
      this.pos.copy(this._cPos);
      this.smoothTarget.copy(this._cLook);
      this.target.copy(this._cLook);
    } else {
      const kp = 1 - Math.exp(-dt * 10);
      this.pos.lerp(this._cPos, kp);
      this.smoothTarget.lerp(this._cLook, 1 - Math.exp(-dt * 7));
      this.target.copy(this._cLook);
      // Hold the user's look-around for a moment, then gently return to shot.
      if (this.time - this.lastInput > 1.6) {
        const decay = Math.exp(-dt * 0.7);
        this._cineYaw *= decay;
        this._cinePitch *= decay;
      }
    }
    const cam = this.camera;
    cam.position.copy(this.pos);
    cam.fov += (this.fov - cam.fov) * (snap ? 1 : 1 - Math.exp(-dt * 6));
    cam.updateProjectionMatrix();
    cam.up.set(0, 1, 0);
    cam.lookAt(this.smoothTarget);
    // Subtle dutch roll after lookAt; 0.055 rad is about 3 degrees at most.
    if (!wasSnapped || Math.abs(this._cineRoll) > 0.0002) cam.rotateZ(this._cineRoll);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
  }

  update(dt) {
    if (!this.active) return;
    dt = Math.min(Math.max(dt || 0, 0), 0.05);
    this.time += dt;
    if (this.presetName === 'cinematic') {
      this._updateCinematic(dt);
      return;
    }
    const p = this.preset;

    // Keep the full view fitted to the whole floor-plan until the user zooms.
    if (!this._userZoomed) {
      const fit = this.fitDistance(this.presetName);
      this.distance += (fit - this.distance) * Math.min(1, dt * 4);
    }
    if (this.autoOrbit && this.presetName === 'full' && this.time - this.lastInput > 1.5) {
      this.yaw += dt * 0.14;
    }
    this.pitch = THREE.MathUtils.clamp(this.pitch, p.pitchMin, p.pitchMax);
    this.distance = THREE.MathUtils.clamp(this.distance, p.minDist, p.maxDist);
    this.target.x = THREE.MathUtils.clamp(this.target.x, -33, 33);
    this.target.z = THREE.MathUtils.clamp(this.target.z, -25, 21);
    this.target.y = 0;

    const kt = 1 - Math.exp(-dt * 7.5);
    this.smoothTarget.lerp(this.target, kt);

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const desiredX = this.smoothTarget.x + Math.sin(this.yaw) * cp * this.distance;
    const desiredY = Math.max(1.2, sp * this.distance + 0.9);
    const desiredZ = this.smoothTarget.z + Math.cos(this.yaw) * cp * this.distance;
    const kp = 1 - Math.exp(-dt * 6.5);
    this.pos.x += (desiredX - this.pos.x) * kp;
    this.pos.y += (desiredY - this.pos.y) * kp;
    this.pos.z += (desiredZ - this.pos.z) * kp;

    const cam = this.camera;
    cam.position.copy(this.pos);
    cam.fov += (this.fov - cam.fov) * (1 - Math.exp(-dt * 6));
    cam.updateProjectionMatrix();
    cam.up.set(0, 1, 0);
    cam.lookAt(this.smoothTarget.x, 0.9, this.smoothTarget.z);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
  }

  getState() {
    return {
      mode: 'overview',
      modeLabel: this.preset.label,
      preset: this.presetName,
      active: this.active,
      yaw: this.yaw,
      pitch: this.pitch,
      distance: this.distance,
      fov: this.fov,
      autoOrbit: this.autoOrbit,
      tourU: +this.tourU.toFixed(4),
      tourSpeed: +this.tourSpeed.toFixed(2),
      cineYaw: +this._cineYaw.toFixed(3),
      cinePitch: +this._cinePitch.toFixed(3),
      cineZoom: +this._cineZoom.toFixed(3),
      tourPaused: this._tourPaused,
      cineRollDeg: +(this._cineRoll * 180 / Math.PI).toFixed(2),
      speedMult: +this._cineSpeedMult.toFixed(2),
      target: this.target.toArray().map((v) => +v.toFixed(3)),
      position: this.pos.toArray().map((v) => +v.toFixed(3)),
    };
  }
}
