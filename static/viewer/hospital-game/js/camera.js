// Third-person orbit camera with four modes, zoom, smoothing and collision.
import * as THREE from 'three';
import { rayBoxes, damp } from './collision.js?v=5';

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

// Close-up cinematic tour through the lobby: camera positions and look targets.
// The camera glides from the entrance to reception, waiting patients, lounge,
// pharmacy side and cafe, with smooth speed changes at every turn.
const CINEMATIC_TOUR_POS = [
  [0.0, 2.0, 18.6],
  [-4.4, 1.72, 15.2],
  [-8.2, 1.66, 13.8],
  [-12.8, 1.70, 14.4],
  [-20.4, 1.82, 16.2],
  [-12.2, 1.90, 17.2],
  [0.6, 1.95, 16.6],
  [5.2, 1.70, 14.8],
  [12.8, 1.70, 14.4],
  [20.0, 1.82, 16.0],
  [13.0, 1.92, 17.6],
  [4.4, 2.02, 18.3],
];
const CINEMATIC_TOUR_LOOK = [
  [0.0, 1.35, 12.5],
  [-6.8, 1.25, 10.7],
  [-7.0, 1.25, 10.5],
  [-16.6, 1.10, 12.6],
  [-24.2, 1.05, 15.2],
  [-4.5, 1.30, 14.8],
  [4.0, 1.30, 12.8],
  [7.0, 1.25, 10.5],
  [16.6, 1.10, 12.6],
  [23.8, 1.10, 15.2],
  [5.5, 1.35, 14.8],
  [0.0, 1.30, 13.4],
];

export class ThirdPersonCamera {
  constructor(camera, domElement) {
    this.camera = camera;
    this.dom = domElement;
    this.modeIndex = 0;
    this.yaw = 0;            // direction from player to camera (0 = camera at +Z)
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
    this.pitch += dy * s;
    this.pitch = THREE.MathUtils.clamp(this.pitch, this.mode.pitchMin, this.mode.pitchMax);
  }

  setAngles(yaw, pitch) {
    this.yaw = yaw;
    if (pitch !== undefined) this.pitch = THREE.MathUtils.clamp(pitch, this.mode.pitchMin, this.mode.pitchMax);
  }

  zoom(deltaY) {
    this.zoomFactor = THREE.MathUtils.clamp(this.zoomFactor + deltaY * 0.0011, -0.38, 0.65);
  }

  resetZoom() { this.zoomFactor = 0; }

  update(dt, playerPos, boxes, instant = false) {
    const mode = this.mode;
    const baseDist = THREE.MathUtils.clamp(mode.dist * (1 + this.zoomFactor), mode.min, mode.max);
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    // unit vector from target to camera
    this.tmpOffset.set(Math.sin(this.yaw) * cosP, sinP, Math.cos(this.yaw) * cosP);
    // right vector for shoulder offset
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    this.tmpTarget.set(playerPos.x, playerPos.y + mode.height, playerPos.z);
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
    desiredPos.z = Math.min(20.72, desiredPos.z);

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
    cam.fov = mode.fov;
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
    this._tourPos = null;
    this._tourLook = null;
    this._tourLen = 0;
    this._cPos = new THREE.Vector3();
    this._cLook = new THREE.Vector3();
  }

  get preset() {
    return OVERVIEW_PRESETS[this.presetName] || OVERVIEW_PRESETS.full;
  }

  _ensureTour() {
    if (this._tourPos) return;
    this._tourPos = new THREE.CatmullRomCurve3(
      CINEMATIC_TOUR_POS.map((p) => new THREE.Vector3(p[0], p[1], p[2])), true, 'catmullrom', 0.5);
    this._tourLook = new THREE.CatmullRomCurve3(
      CINEMATIC_TOUR_LOOK.map((p) => new THREE.Vector3(p[0], p[1], p[2])), true, 'catmullrom', 0.5);
    this._tourLen = Math.max(1, this._tourPos.getLength());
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
      this.tourU = 0;
      this._cineYaw = 0;
      this._cinePitch = 0;
      this._updateCinematic(0, true);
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
      this.tourU = 0;
      this._cineYaw = 0;
      this._cinePitch = 0;
      this._updateCinematic(0, true);
      return;
    }
    this.autoOrbit = true;
  }

  reset() {
    if (this.presetName === 'cinematic') {
      this.tourU = 0;
      this._cineYaw = 0;
      this._cinePitch = 0;
      this._updateCinematic(0, true);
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

  orbit(dx, dy) {
    if (!this.active) return;
    const p = this.preset;
    if (this.presetName === 'cinematic') {
      // Small look-around offset while the close-up tour keeps playing.
      this._cineYaw = THREE.MathUtils.clamp(this._cineYaw - dx * 0.0022, -1.0, 1.0);
      this._cinePitch = THREE.MathUtils.clamp(this._cinePitch + dy * 0.0018, -0.35, 0.5);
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
    if (!this.active || this.presetName === 'cinematic') return;
    const p = this.preset;
    this.distance = THREE.MathUtils.clamp(
      this.distance * Math.exp(deltaY * 0.0010), p.minDist, p.maxDist);
    this._userZoomed = true;
    this.lastInput = this.time;
  }

  zoomStep(factor) {
    if (!this.active || this.presetName === 'cinematic') return;
    const p = this.preset;
    this.distance = THREE.MathUtils.clamp(this.distance * factor, p.minDist, p.maxDist);
    this._userZoomed = true;
    this.lastInput = this.time;
  }

  pan(forward, right, dt) {
    if (!this.active || this.presetName === 'cinematic' || (!forward && !right)) return;
    const p = this.preset;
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
    this.fov = p.fov;
    // Speed goes from slow to faster and back while the camera glides forward.
    const speed = 1.55 * (0.72 + 0.55 * (0.5 + 0.5 * Math.sin(this.time * 0.55 + 0.7)));
    this.tourSpeed = speed;
    if (dt > 0 && this._tourLen > 0) {
      this.tourU = (this.tourU + (dt * speed) / this._tourLen) % 1;
    }
    this._tourPos.getPointAt(this.tourU, this._cPos);
    this._tourLook.getPointAt(this.tourU, this._cLook);
    // Gentle hand-held sway.
    this._cPos.x += Math.sin(this.time * 0.7) * 0.03;
    this._cPos.y += Math.sin(this.time * 1.15) * 0.022;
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
      const kp = 1 - Math.exp(-dt * 9);
      this.pos.lerp(this._cPos, kp);
      this.smoothTarget.lerp(this._cLook, kp);
      this.target.copy(this._cLook);
      this._cineYaw *= Math.exp(-dt * 0.4);
      this._cinePitch *= Math.exp(-dt * 0.4);
    }
    const cam = this.camera;
    cam.position.copy(this.pos);
    cam.fov += (this.fov - cam.fov) * (snap ? 1 : 1 - Math.exp(-dt * 6));
    cam.updateProjectionMatrix();
    cam.up.set(0, 1, 0);
    cam.lookAt(this.smoothTarget);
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
      target: this.target.toArray().map((v) => +v.toFixed(3)),
      position: this.pos.toArray().map((v) => +v.toFixed(3)),
    };
  }
}
