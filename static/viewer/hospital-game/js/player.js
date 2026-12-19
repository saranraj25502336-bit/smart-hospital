// Player character controller: movement, sprint, jump, gravity and collisions.
import * as THREE from 'three';
import { resolveCircle, damp, dampAngle } from './collision.js?v=4';

export class Player {
  constructor(humanoid, spawn = { x: 0, z: 16.0, yaw: Math.PI }) {
    this.humanoid = humanoid;
    this.pos = new THREE.Vector3(spawn.x, 0, spawn.z);
    this.vel = new THREE.Vector2(0, 0); // x, z
    this.vy = 0;
    this.yaw = spawn.yaw;
    this.grounded = true;
    this.radius = 0.30;
    this.walkSpeed = 2.15;
    this.sprintSpeed = 4.55;
    this.accel = 16.0;
    this.decel = 20.0;
    this.gravity = 20.0;
    this.jumpSpeed = 6.0;
    this.stepDistance = 0;
    this.sprinting = false;
    this.moving = false;
    this.speed = 0;
    this.humanoid.root.position.copy(this.pos);
    this.humanoid.root.rotation.y = this.yaw;
    this.humanoid.update(0, { speed: 0 });
  }

  teleport(x, z, yaw) {
    this.pos.set(x, 0, z);
    this.vel.set(0, 0);
    this.vy = 0;
    this.grounded = true;
    if (yaw !== undefined) this.yaw = yaw;
    this.humanoid.root.position.copy(this.pos);
    this.humanoid.root.rotation.y = this.yaw;
  }

  // move: { forward: -1..1, right: -1..1, sprint: bool, jump: bool }
  // camYaw: camera yaw (direction from player to camera)
  update(dt, move, camYaw, boxes, npcCircles) {
    // camera-relative basis on the ground
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);   // forward
    const rx = Math.cos(camYaw), rz = -Math.sin(camYaw);    // right
    let mx = fx * move.forward + rx * move.right;
    let mz = fz * move.forward + rz * move.right;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    const inputMag = Math.min(1, len);
    this.sprinting = !!move.sprint && inputMag > 0.1 && this.grounded;
    const maxSpeed = this.sprinting ? this.sprintSpeed : this.walkSpeed;
    const targetVx = mx * maxSpeed;
    const targetVz = mz * maxSpeed;
    const rate = inputMag > 0.05 ? this.accel : this.decel;
    this.vel.x = damp(this.vel.x, targetVx, rate, dt);
    this.vel.y = damp(this.vel.y, targetVz, rate, dt);

    // Jump and gravity
    if (move.jump && this.grounded) {
      this.vy = this.jumpSpeed;
      this.grounded = false;
    }
    if (!this.grounded) {
      this.vy -= this.gravity * dt;
    }

    // Horizontal move + collision
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.y * dt;
    resolveCircle(this.pos, this.radius, boxes);
    // Soft collision with NPCs
    if (npcCircles) {
      for (const n of npcCircles) {
        const dx = this.pos.x - n.x;
        const dz = this.pos.z - n.z;
        const d = Math.hypot(dx, dz);
        const min = this.radius + 0.32;
        if (d > 1e-4 && d < min) {
          this.pos.x += (dx / d) * (min - d);
          this.pos.z += (dz / d) * (min - d);
        }
      }
    }
    // Outer boundary safety clamp
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -33.45, 33.45);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, -26.45, 20.60);

    // Vertical move (flat hospital floor at y = 0)
    this.pos.y += this.vy * dt;
    if (this.pos.y <= 0) {
      this.pos.y = 0;
      this.vy = 0;
      this.grounded = true;
    }

    // Speed and facing
    this.speed = Math.hypot(this.vel.x, this.vel.y);
    this.moving = this.speed > 0.15;
    if (this.speed > 0.25) {
      const targetYaw = Math.atan2(this.vel.x, this.vel.y);
      this.yaw = dampAngle(this.yaw, targetYaw, 13, dt);
    }

    // Sync character
    const root = this.humanoid.root;
    root.position.copy(this.pos);
    root.rotation.y = this.yaw;
    this.humanoid.update(dt, { speed: this.speed, runSpeed: this.sprintSpeed, grounded: this.grounded });

    // Footstep events (returned to caller for audio)
    let stepped = false;
    if (this.grounded && this.speed > 0.4) {
      this.stepDistance += this.speed * dt;
      const stride = this.sprinting ? 1.55 : 1.25;
      if (this.stepDistance >= stride) {
        this.stepDistance = 0;
        stepped = true;
      }
    }
    return stepped;
  }

  // Keep the idle animation alive while the detached overview camera is active
  // without moving or rotating the player.
  idle(dt) {
    this.vel.set(0, 0);
    this.vy = 0;
    this.speed = 0;
    this.moving = false;
    this.sprinting = false;
    this.humanoid.update(dt, { speed: 0, runSpeed: this.sprintSpeed, grounded: true });
  }

  getState() {
    return {
      x: +this.pos.x.toFixed(3), y: +this.pos.y.toFixed(3), z: +this.pos.z.toFixed(3),
      yaw: +this.yaw.toFixed(3), speed: +this.speed.toFixed(3),
      sprinting: this.sprinting, grounded: this.grounded, moving: this.moving,
      model: this.humanoid.getState ? this.humanoid.getState() : 'procedural',
    };
  }
}
