// Animated hospital NPCs: receptionists and walking staff/visitors on clear paths.
import * as THREE from 'three';
import { createHuman } from './character.js?v=4';
import { damp, dampAngle, circleHitsBoxes } from './collision.js?v=4';

export class NPCSystem {
  constructor(scene, env, data) {
    this.scene = scene;
    this.env = env;
    this.list = [];
    this.pathIssues = [];
    this.receptionWave = 0;
    const group = new THREE.Group();
    group.name = 'NPCS';
    scene.add(group);
    this.group = group;

    const configs = [
      { name: 'Receptionist West', role: 'receptionist', preset: 'receptionist', mode: 'reception', x: -7.0, z: 10.80, yaw: 0 },
      { name: 'Receptionist East', role: 'receptionist', preset: 'receptionist2', mode: 'reception', x: 7.0, z: 10.80, yaw: 0 },
      { name: 'Dr. Okafor (Cardiology)', role: 'doctor', preset: 'doctor', mode: 'path', loop: 'pingpong', speed: 1.50, path: [[-31, -15.55], [31, -15.55]], start: 0.30 },
      { name: 'Nurse Li (Corridor B)', role: 'nurse', preset: 'nurse', mode: 'path', loop: 'pingpong', speed: 1.55, path: [[-31, -2.45], [31, -2.45]], start: 0.18 },
      { name: 'Visitor (Lobby)', role: 'visitor', preset: 'visitorCoral', mode: 'path', loop: 'loop', speed: 1.30, path: [[-24, 14.6], [-24, 19.2], [24, 19.2], [24, 14.6]], start: 0.42 },
      { name: 'Patient (Spine)', role: 'patient', preset: 'visitorBlue', mode: 'path', loop: 'pingpong', speed: 1.00, path: [[1.15, 19.0], [1.15, -24.0]], start: 0.55 },
      { name: 'Visitor (Corridor A)', role: 'visitor', preset: 'visitorAmber', mode: 'path', loop: 'pingpong', speed: 1.35, path: [[31, -14.65], [-31, -14.65]], start: 0.35 },
    ];

    for (const cfg of configs) {
      const human = createHuman({ preset: cfg.preset });
      human.root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      let pos, targetIdx = 1, dir = 1, segT = 0;
      if (cfg.mode === 'reception') {
        pos = new THREE.Vector3(cfg.x, 0, cfg.z);
      } else {
        // start somewhere along the first segment
        const a = cfg.path[0], b = cfg.path[1];
        const t = cfg.start !== undefined ? cfg.start : 0;
        pos = new THREE.Vector3(a[0] + (b[0] - a[0]) * t, 0, a[1] + (b[1] - a[1]) * t);
        targetIdx = 1;
      }
      const yaw = cfg.mode === 'reception' ? cfg.yaw : Math.atan2(cfg.path[1][0] - cfg.path[0][0], cfg.path[1][1] - cfg.path[0][1]);
      human.root.position.copy(pos);
      human.root.rotation.y = yaw;
      human.update(0, { speed: 0 });
      group.add(human.root);
      const npc = {
        cfg, human, pos, yaw, targetYaw: yaw, targetIdx, dir, speedCur: 0,
        waveTimer: 0, pause: 0, isReception: cfg.mode === 'reception',
      };
      this.list.push(npc);
    }
    this.validatePaths();
  }

  validatePaths() {
    // Verify every path segment stays clear of walls and furniture proxies.
    const boxes = this.env.boxes;
    for (const npc of this.list) {
      const cfg = npc.cfg;
      if (cfg.mode !== 'path') continue;
      let bad = null;
      for (let i = 0; i < cfg.path.length - 1; i++) {
        const a = cfg.path[i], b = cfg.path[i + 1];
        const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(2, Math.ceil(dist / 0.25));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const x = a[0] + (b[0] - a[0]) * t;
          const z = a[1] + (b[1] - a[1]) * t;
          const hit = circleHitsBoxes(x, z, 0.30, boxes);
          if (hit) { bad = { x: +x.toFixed(2), z: +z.toFixed(2), box: hit.name }; break; }
        }
        if (bad) break;
      }
      if (bad) {
        this.pathIssues.push({ name: cfg.name, at: bad });
        console.warn('NPC path blocked:', cfg.name, bad);
      }
    }
  }

  triggerReceptionWave() {
    this.receptionWave = 3.2;
    for (const npc of this.list) {
      if (npc.isReception) npc.waveTimer = 3.2;
    }
  }

  getCircles() {
    return this.list.map((n) => ({ x: n.pos.x, z: n.pos.z }));
  }

  update(dt, playerPos) {
    if (this.receptionWave > 0) this.receptionWave = Math.max(0, this.receptionWave - dt);
    for (let npcIndex = 0; npcIndex < this.list.length; npcIndex++) {
      const npc = this.list[npcIndex];
      const cfg = npc.cfg;
      if (cfg.mode === 'reception') {
        if (npc.waveTimer > 0) npc.waveTimer = Math.max(0, npc.waveTimer - dt);
        const wave = Math.min(1, npc.waveTimer * 2.2);
        npc.yaw = dampAngle(npc.yaw, cfg.yaw, 6, dt);
        npc.human.root.position.copy(npc.pos);
        npc.human.root.rotation.y = npc.yaw + Math.sin(npc.human.time * 0.6) * 0.08;
        npc.human.update(dt, { speed: 0, wave });
        continue;
      }
      // walking NPC
      const path = cfg.path;
      const target = path[npc.targetIdx];
      let dx = target[0] - npc.pos.x;
      let dz = target[1] - npc.pos.z;
      const distToTarget = Math.hypot(dx, dz);
      let desiredSpeed = cfg.speed;
      // Pause for the player or another NPC directly in front.
      let blocked = false;
      const checkAhead = (ox, oz, minDist) => {
        const ax = ox - npc.pos.x, az = oz - npc.pos.z;
        const d = Math.hypot(ax, az);
        if (d < minDist) return true;
        if (d < minDist + 0.8) {
          const dot = (ax * dx + az * dz) / ((d || 1) * (distToTarget || 1));
          if (dot > 0.55) return true;
        }
        return false;
      };
      if (checkAhead(playerPos.x, playerPos.z, 0.85)) blocked = true;
      if (!blocked) {
        for (let j = 0; j < this.list.length; j++) {
          const other = this.list[j];
          if (other === npc) continue;
          const dOther = Math.hypot(other.pos.x - npc.pos.x, other.pos.z - npc.pos.z);
          // Hard separation for everyone; only a higher-index NPC yields to one ahead,
          // so two NPCs meeting head-on can never deadlock each other.
          if (dOther < 0.68 || (j < npcIndex && checkAhead(other.pos.x, other.pos.z, 0.95))) { blocked = true; break; }
        }
      }
      if (blocked) desiredSpeed = 0;
      if (distToTarget < 0.12) {
        // advance waypoint
        if (cfg.loop === 'loop') {
          npc.targetIdx = (npc.targetIdx + 1) % path.length;
        } else {
          // ping-pong
          if (npc.targetIdx === path.length - 1) { npc.dir = -1; npc.targetIdx = path.length - 2; }
          else if (npc.targetIdx === 0) { npc.dir = 1; npc.targetIdx = 1; }
          else npc.targetIdx += npc.dir;
          const nt = path[npc.targetIdx];
          npc.targetYaw = Math.atan2(nt[0] - npc.pos.x, nt[1] - npc.pos.z);
        }
      } else {
        npc.targetYaw = Math.atan2(dx, dz);
      }
      npc.speedCur = damp(npc.speedCur, desiredSpeed, 5.5, dt);
      npc.yaw = dampAngle(npc.yaw, npc.targetYaw, 7, dt);
      if (npc.speedCur > 0.02 && distToTarget > 0.08) {
        const step = Math.min(npc.speedCur * dt, distToTarget);
        npc.pos.x += (dx / distToTarget) * step;
        npc.pos.z += (dz / distToTarget) * step;
      }
      npc.human.root.position.copy(npc.pos);
      npc.human.root.rotation.y = npc.yaw;
      npc.human.update(dt, { speed: npc.speedCur, runSpeed: 4.4, grounded: true });
    }
  }

  getState() {
    return this.list.map((n) => ({
      name: n.cfg.name, role: n.cfg.role, mode: n.cfg.mode,
      x: +n.pos.x.toFixed(2), z: +n.pos.z.toFixed(2),
      speed: +n.speedCur.toFixed(2), wave: +n.waveTimer.toFixed(2),
    }));
  }
}
