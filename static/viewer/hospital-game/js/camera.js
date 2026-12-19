// Third-person orbit camera with four modes, zoom, smoothing and collision.
import * as THREE from 'three';
import { rayBoxes, damp } from './collision.js?v=2';

export const CAMERA_MODES = [
  { id: 'standard', label: 'Standard third-person', dist: 4.4, min: 2.4, max: 6.2, shoulder: 0.58, height: 1.48, fov: 55, pitchMin: -0.32, pitchMax: 1.02 },
  { id: 'close', label: 'Close over-the-shoulder', dist: 2.6, min: 1.8, max: 3.6, shoulder: 0.74, height: 1.56, fov: 50, pitchMin: -0.30, pitchMax: 0.92 },
  { id: 'wide', label: 'Wide third-person', dist: 7.0, min: 4.8, max: 9.5, shoulder: 0.25, height: 1.40, fov: 62, pitchMin: -0.38, pitchMax: 1.12 },
  { id: 'inspection', label: 'Inspection camera', dist: 3.0, min: 1.5, max: 5.2, shoulder: 0.0, height: 1.05, fov: 45, pitchMin: -0.65, pitchMax: 1.25 },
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
