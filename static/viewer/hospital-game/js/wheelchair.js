// A patient sitting in a wheelchair, moved by a helper (nurse) who walks behind
// and pushes it around the lobby. The pair follows a smooth oval path, turns
// with the path, and the big wheels roll with the distance travelled.
import * as THREE from '../vendor/three/three.module.js';
import { createNPCCharacter } from './gltf-characters.js?v=23';

const HALF_PI = Math.PI / 2;

export class WheelchairPair {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'WHEELCHAIR_PAIR';
    scene.add(this.group);
    this.ready = false;
    this.overviewActive = false;

    // Oval route in the main lobby (clear of reception, benches and tables).
    this.cx = 0;
    this.cz = 13.75;
    this.rx = 11.2;
    this.rz = 1.12;
    this.angle = -Math.PI / 2;
    this.angularSpeed = 0.085;
    this.time = 0;
    this.speed = 0;
    this.roll = 0;
    this._lastX = null;
    this._lastZ = null;
    this._lastDt = 1 / 60;
    this.wheels = [];
    this.patient = null;
    this.nurse = null;
  }

  async init() {
    try {
      this._buildChair();
      const patient = await createNPCCharacter('patient', { variant: 2, castShadow: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const nurse = await createNPCCharacter('nurse', { variant: 1, castShadow: false });
      this.patient = patient;
      this.nurse = nurse;

      // Patient sits on the wheelchair seat, facing forward.
      if (patient.setSeatTop) patient.setSeatTop(0.5);
      patient.root.position.set(0, 0, 0.06);
      patient.root.rotation.y = 0;
      patient.crossfadeTo('sit_wait', 0);
      this.group.add(patient.root);

      // Helper stands right behind the push handles.
      nurse.root.position.set(0, 0, -0.66);
      nurse.root.rotation.y = 0;
      nurse.crossfadeTo('walk', 0);
      this.group.add(nurse.root);

      this.ready = true;
      this._applyPosition(0);
    } catch (err) {
      console.warn('[WheelchairPair] Could not create wheelchair patient:', err);
    }
  }

  _buildChair() {
    const steel = new THREE.MeshStandardMaterial({ color: 0xc6ced4, roughness: 0.35, metalness: 0.75 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x22282c, roughness: 0.65, metalness: 0.25 });
    const fabric = new THREE.MeshStandardMaterial({ color: 0x2f6f8f, roughness: 0.78, metalness: 0.04 });
    const tyre = new THREE.MeshStandardMaterial({ color: 0x1b1f22, roughness: 0.92 });
    const chair = new THREE.Group();
    chair.name = 'PROP_moving_wheelchair';

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const boxBuckets = new Map();
    const box = (w, h, d, x, y, z, mat, shadow = true) => {
      let bucket = boxBuckets.get(mat);
      if (!bucket) { bucket = { mat, matrices: [], shadow }; boxBuckets.set(mat, bucket); }
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(w, h, d)
      );
      bucket.matrices.push(m);
    };

    // Seat and backrest
    box(0.48, 0.07, 0.46, 0, 0.49, 0.02, fabric);
    box(0.48, 0.5, 0.07, 0, 0.76, -0.22, fabric);
    // Armrests
    box(0.05, 0.04, 0.42, -0.27, 0.73, -0.01, steel);
    box(0.05, 0.04, 0.42, 0.27, 0.73, -0.01, steel);
    box(0.04, 0.03, 0.04, -0.27, 0.7, 0.16, steel);
    box(0.04, 0.03, 0.04, 0.27, 0.7, 0.16, steel);
    // Side frame
    box(0.04, 0.48, 0.04, -0.27, 0.27, -0.15, steel);
    box(0.04, 0.48, 0.04, 0.27, 0.27, -0.15, steel);
    box(0.04, 0.05, 0.5, -0.27, 0.22, 0.02, steel);
    box(0.04, 0.05, 0.5, 0.27, 0.22, 0.02, steel);
    // Push handles behind the backrest
    box(0.035, 0.36, 0.035, -0.25, 0.94, -0.3, steel);
    box(0.035, 0.36, 0.035, 0.25, 0.94, -0.3, steel);
    box(0.15, 0.045, 0.045, -0.32, 1.11, -0.3, dark);
    box(0.15, 0.045, 0.045, 0.32, 1.11, -0.3, dark);
    // Footrests
    box(0.4, 0.035, 0.17, 0, 0.12, 0.45, dark);
    box(0.03, 0.2, 0.03, -0.18, 0.22, 0.4, steel);
    box(0.03, 0.2, 0.03, 0.18, 0.22, 0.4, steel);

    // Collapse all ~24 box parts into one InstancedMesh per material (3 draw
    // calls instead of 24) while keeping the rolling wheel pivots separate.
    for (const { mat, matrices, shadow } of boxBuckets.values()) {
      const inst = new THREE.InstancedMesh(boxGeo, mat, matrices.length);
      matrices.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.instanceMatrix.needsUpdate = true;
      if (inst.computeBoundingSphere) inst.computeBoundingSphere();
      inst.castShadow = shadow;
      inst.receiveShadow = true;
      chair.add(inst);
    }

    // Big rear wheels (pivot groups rotate around X so they roll on the floor)
    const spokeGeo = new THREE.BoxGeometry(0.018, 0.56, 0.018);
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.32, 0.3, -0.08);
      const tire = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.038, 10, 26), tyre);
      tire.rotation.y = HALF_PI;
      tire.castShadow = true;
      pivot.add(tire);
      // Spokes make the rolling easy to see (one instanced mesh per wheel).
      const spokes = new THREE.InstancedMesh(spokeGeo, steel, 4);
      const sm = new THREE.Matrix4();
      const sq = new THREE.Quaternion();
      const sv = new THREE.Vector3(0, 0, 0);
      const ss = new THREE.Vector3(1, 1, 1);
      for (let i = 0; i < 4; i++) {
        sq.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (i * Math.PI) / 4);
        sm.compose(sv, sq, ss);
        spokes.setMatrixAt(i, sm);
      }
      spokes.instanceMatrix.needsUpdate = true;
      pivot.add(spokes);
      chair.add(pivot);
      this.wheels.push(pivot);

      const caster = new THREE.Group();
      caster.position.set(side * 0.22, 0.1, 0.35);
      const cTire = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.024, 8, 14), tyre);
      cTire.rotation.y = HALF_PI;
      caster.add(cTire);
      chair.add(caster);
    }

    this.chair = chair;
    this.group.add(chair);
  }

  update(dt, focusPos) {
    if (!this.ready) return;
    dt = Math.min(Math.max(dt || 0, 0), 0.05);
    this.time += dt;
    // Slight speed change through the loop for a natural push rhythm.
    const pulse = 0.86 + 0.14 * Math.sin(this.time * 0.5);
    this.angle += this.angularSpeed * pulse * dt;
    this._applyPosition(dt);

    if (this.patient) this.patient.update(dt);
    if (this.nurse) this.nurse.update(dt);

    // Hide when far in walk view; always visible in overview modes.
    if (focusPos) {
      const dx = this.group.position.x - focusPos.x;
      const dz = this.group.position.z - focusPos.z;
      this.group.visible = this.overviewActive || (dx * dx + dz * dz) < 28 * 28;
    } else {
      this.group.visible = true;
    }
  }

  _applyPosition(dt) {
    const a = this.angle;
    const x = this.cx + this.rx * Math.cos(a);
    const z = this.cz + this.rz * Math.sin(a);
    // Tangent of the oval gives the direction of travel.
    const tx = -this.rx * Math.sin(a);
    const tz = this.rz * Math.cos(a);
    const yaw = Math.atan2(tx, tz);
    this.group.position.set(x, 0, z);
    this.group.rotation.y = yaw;

    if (this._lastX != null) {
      const dist = Math.hypot(x - this._lastX, z - this._lastZ);
      this.roll += dist / 0.3;
      if (dt > 0) this.speed = dist / dt;
      for (const w of this.wheels) w.rotation.x = -this.roll;
    }
    this._lastX = x;
    this._lastZ = z;
    this._lastDt = dt || 1 / 60;
  }

  getState() {
    const p = this.group.position;
    return {
      ready: this.ready,
      x: +p.x.toFixed(2),
      z: +p.z.toFixed(2),
      yaw: +this.group.rotation.y.toFixed(2),
      speed: +this.speed.toFixed(2),
      patient: this.patient ? this.patient.modelName : null,
      nurse: this.nurse ? this.nurse.modelName : null,
      visible: this.group.visible,
    };
  }
}
