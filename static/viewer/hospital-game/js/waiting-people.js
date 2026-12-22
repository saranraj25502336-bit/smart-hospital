// Seated people in the lobby.
// - Nine of the eleven waiting chairs get a character, each with a different
//   GLB model; the other two waiting chairs stay free.
// - The west lounge (round table, armchair, sofa) and the east cafe chairs
//   around the futuristic table get seated people talking to each other.
// - Two pairs of cushioned armchairs in the main hall face each other at a
//   comfortable talking distance, with a small coffee table beside each pair and
//   a seated person in every chair (two adults and two children, unique models).
import * as THREE from 'three';
import { createNPCCharacter } from './gltf-characters.js?v=19';

const SITTER_POSES = [
  'sit_read', 'sit_phone', 'sit_wait',
  'sit_read', 'sit_phone', 'sit_wait',
  'sit_read', 'sit_wait', 'sit_phone',
];

// Seats around the two lobby conversation tables, facing the table so the
// occupants look like they are discussing with each other.
const LOUNGE_SEATS = [
  // West lounge: round table at (-24.2, 15.2)
  { x: -25.65, z: 15.2, yaw: Math.PI / 2, seatTop: 0.44 },   // armchair facing +x
  { x: -22.78, z: 14.78, yaw: -Math.PI / 2, seatTop: 0.44 }, // long sofa, seat 1
  { x: -22.78, z: 15.62, yaw: -Math.PI / 2, seatTop: 0.44 }, // long sofa, seat 2
  { x: -24.3, z: 16.88, yaw: Math.PI, seatTop: 0.44 },       // pillow armchair facing -z
  // East cafe: futuristic table at (23.9, 15.25)
  { x: 22.9, z: 13.88, yaw: 0, seatTop: 0.46 },
  { x: 24.9, z: 13.88, yaw: 0, seatTop: 0.46 },
  { x: 22.9, z: 16.62, yaw: Math.PI, seatTop: 0.46 },
  { x: 24.9, z: 16.62, yaw: Math.PI, seatTop: 0.46 },
];

// Two opposite-facing pairs in the main hall. Variant picks the manifest model:
// 0 Medical_Female_03, 1 Medical_Male_01, 2 Male_Child_01, 3 Female_Child_02.
const OPPOSITE_SEATS = [
  { x: -8.35, z: 14.9, yaw: Math.PI / 2, variant: 0, pose: 'sit_talk', height: 1.75 }, // faces east
  { x: -5.95, z: 14.9, yaw: -Math.PI / 2, variant: 2, pose: 'sit_phone', height: 1.2 }, // child faces west
  { x: 5.95, z: 14.9, yaw: Math.PI / 2, variant: 3, pose: 'sit_read', height: 1.2 },   // child faces east
  { x: 8.35, z: 14.9, yaw: -Math.PI / 2, variant: 1, pose: 'sit_talk', height: 1.75 }, // faces west
];

// Small coffee tables beside each pair (on the aisle side, between the chairs).
const OPPOSITE_SIDE_TABLES = [
  { x: -7.15, z: 15.52, top: 0.56 },
  { x: 7.15, z: 15.52, top: 0.56 },
];

function makeChairWeave() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 4) {
    ctx.fillStyle = (y / 4) % 2 ? 'rgba(160,160,160,0.45)' : 'rgba(255,255,255,0.55)';
    ctx.fillRect(0, y, 128, 1.3);
  }
  for (let x = 0; x < 128; x += 4) {
    ctx.fillStyle = (x / 4) % 2 ? 'rgba(150,150,150,0.40)' : 'rgba(255,255,255,0.45)';
    ctx.fillRect(x, 0, 1.3, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class WaitingPeople {
  constructor(scene, env) {
    this.scene = scene;
    this.env = env;
    this.people = [];
    this.loungePeople = [];
    this.oppositePeople = [];
    this.sideTables = [];
    this.oppositeGroup = new THREE.Group();
    this.oppositeGroup.name = 'PROP_opposite_chairs';
    this.scene.add(this.oppositeGroup);
    this.ready = false;
  }

  async init() {
    const seats = (this.env.extraSeats || []).slice(0, SITTER_POSES.length);
    this._buildOppositeChairs();
    await Promise.all([
      ...seats.map((seat, i) => this._spawn(seat, i)),
      ...LOUNGE_SEATS.map((seat, i) => this._spawnLounge(seat, i)),
      ...OPPOSITE_SEATS.map((seat, i) => this._spawnOpposite(seat, i)),
    ]);
    this.ready = true;
    console.log('[WaitingPeople] Seated ' + this.people.length + ' people on waiting chairs, '
      + this.loungePeople.length + ' in the lounge and ' + this.oppositePeople.length
      + ' on opposite chairs');
  }

  // Padded armchairs for the two facing pairs in the main hall, plus a small
  // round coffee table beside each pair so the seated people have room to talk
  // and rest their drinks comfortably.
  _buildOppositeChairs() {
    const weave = makeChairWeave();
    const fabric = new THREE.MeshStandardMaterial({ color: 0x2f7f8f, map: weave, roughness: 0.82, metalness: 0.04 });
    const fabric2 = new THREE.MeshStandardMaterial({ color: 0x3b6ea5, map: weave, roughness: 0.82, metalness: 0.04 });
    const armPad = new THREE.MeshStandardMaterial({ color: 0x25606b, map: weave, roughness: 0.8, metalness: 0.04 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xc7ced3, roughness: 0.32, metalness: 0.78 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x3a444b, roughness: 0.42, metalness: 0.65 });
    const wood = new THREE.MeshStandardMaterial({ color: 0xa97950, roughness: 0.55, metalness: 0.05 });
    const addBox = (parent, w, h, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    OPPOSITE_SEATS.forEach((s, i) => {
      const chair = new THREE.Group();
      chair.name = 'PROP_OppositeChair';
      chair.position.set(s.x, 0, s.z);
      chair.rotation.y = s.yaw;
      const mat = i % 2 ? fabric2 : fabric;
      // Deep padded seat cushion with a soft rounded front edge.
      addBox(chair, 0.62, 0.07, 0.54, 0, 0.40, 0, darkSteel);
      addBox(chair, 0.64, 0.10, 0.56, 0, 0.455, 0.01, mat);
      addBox(chair, 0.60, 0.035, 0.12, 0, 0.515, 0.235, mat);
      // Reclined padded back cushion on a slim steel frame.
      const back = new THREE.Group();
      back.position.set(0, 0.53, -0.265);
      back.rotation.x = -0.13;
      addBox(back, 0.62, 0.56, 0.10, 0, 0.27, 0, mat);
      addBox(back, 0.66, 0.60, 0.035, 0, 0.27, -0.065, darkSteel);
      addBox(back, 0.50, 0.05, 0.11, 0, 0.38, 0, armPad);
      chair.add(back);
      // Padded armrests with steel posts and four tapered legs.
      for (const side of [-1, 1]) {
        addBox(chair, 0.08, 0.055, 0.48, side * 0.355, 0.66, 0.01, armPad);
        addBox(chair, 0.045, 0.22, 0.045, side * 0.355, 0.54, -0.18, steel);
        addBox(chair, 0.04, 0.23, 0.04, side * 0.355, 0.535, 0.17, steel);
        addBox(chair, 0.055, 0.35, 0.055, side * 0.27, 0.175, -0.2, steel);
        addBox(chair, 0.055, 0.35, 0.055, side * 0.27, 0.175, 0.2, steel);
      }
      this.oppositeGroup.add(chair);
      if (this.env && this.env.boxes) {
        this.env.boxes.push({
          minX: s.x - 0.37, maxX: s.x + 0.37, minZ: s.z - 0.36, maxZ: s.z + 0.36,
          minY: 0, maxY: 1.08, type: 'furniture', name: 'PROP_OppositeChair',
        });
      }
    });

    // Round walnut side tables between the pairs (with cups added by decor.js).
    for (const t of OPPOSITE_SIDE_TABLES) {
      const table = new THREE.Group();
      table.name = 'PROP_OppositeSideTable';
      table.position.set(t.x, 0, t.z);
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.035, 20), wood);
      top.position.y = t.top - 0.0175;
      top.castShadow = true; top.receiveShadow = true; table.add(top);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.258, 0.014, 8, 24), darkSteel);
      rim.rotation.x = Math.PI / 2; rim.position.y = t.top - 0.018; table.add(rim);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, t.top - 0.08, 12), steel);
      stem.position.y = (t.top - 0.035) / 2; stem.castShadow = true; table.add(stem);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.035, 20), darkSteel);
      base.position.y = 0.0175; base.receiveShadow = true; table.add(base);
      this.oppositeGroup.add(table);
      this.sideTables.push(t);
      if (this.env && this.env.boxes) {
        this.env.boxes.push({
          minX: t.x - 0.28, maxX: t.x + 0.28, minZ: t.z - 0.28, maxZ: t.z + 0.28,
          minY: 0, maxY: t.top + 0.02, type: 'furniture', name: 'PROP_OppositeSideTable',
        });
      }
    }
  }

  async _spawn(seat, i) {
    try {
      const character = await createNPCCharacter('sitter', {
        variant: i,
        targetHeight: 1.75,
        castShadow: false,
      });
      character.setSeatTop(seat.seatTop || 0.48);
      character.root.position.set(seat.x, 0, seat.z);
      character.root.rotation.y = seat.yaw || 0;
      const pose = SITTER_POSES[i] || 'sit_wait';
      character.crossfadeTo(pose, 0);
      this.scene.add(character.root);
      this.people.push({
        character,
        seat,
        model: character.modelName,
        pose,
      });
    } catch (err) {
      console.warn('[WaitingPeople] Could not load a seated character:', err);
    }
  }

  async _spawnLounge(seat, i) {
    try {
      const character = await createNPCCharacter('lounge', {
        variant: i,
        targetHeight: 1.75,
        castShadow: false,
      });
      character.setSeatTop(seat.seatTop || 0.45);
      character.root.position.set(seat.x, 0, seat.z);
      character.root.rotation.y = seat.yaw || 0;
      character.crossfadeTo('sit_talk', 0);
      this.scene.add(character.root);
      this.loungePeople.push({
        character,
        seat,
        model: character.modelName,
        pose: 'sit_talk',
      });
    } catch (err) {
      console.warn('[WaitingPeople] Could not load a lounge character:', err);
    }
  }

  async _spawnOpposite(seat, i) {
    try {
      const character = await createNPCCharacter('opposite', {
        variant: seat.variant,
        targetHeight: seat.height || 1.75,
        castShadow: false,
      });
      character.setSeatTop(0.50);
      character.root.position.set(seat.x, 0, seat.z);
      character.root.rotation.y = seat.yaw || 0;
      character.crossfadeTo(seat.pose || 'sit_wait', 0);
      this.scene.add(character.root);
      this.oppositePeople.push({
        character,
        seat,
        model: character.modelName,
        pose: seat.pose || 'sit_wait',
      });
    } catch (err) {
      console.warn('[WaitingPeople] Could not load an opposite-chair character:', err);
    }
  }

  update(dt) {
    for (const p of this.people) p.character.update(dt);
    for (const p of this.loungePeople) p.character.update(dt);
    for (const p of this.oppositePeople) p.character.update(dt);
  }

  getState() {
    const allLobbyModels = [
      ...this.people.map((p) => p.model),
      ...this.loungePeople.map((p) => p.model),
      ...this.oppositePeople.map((p) => p.model),
    ];
    return {
      ready: this.ready,
      count: this.people.length,
      emptyChairs: Math.max(0, (this.env.extraSeats || []).length - this.people.length),
      models: this.people.map((p) => p.model),
      uniqueModels: new Set(this.people.map((p) => p.model)).size,
      seats: this.people.map((p) => ({ x: p.seat.x, z: p.seat.z, pose: p.pose, model: p.model })),
      loungeCount: this.loungePeople.length,
      loungeModels: this.loungePeople.map((p) => p.model),
      loungeUniqueModels: new Set(this.loungePeople.map((p) => p.model)).size,
      loungeSeats: this.loungePeople.map((p) => ({
        x: p.seat.x, z: p.seat.z, yaw: +p.seat.yaw.toFixed(2), pose: p.pose, model: p.model,
      })),
      oppositeCount: this.oppositePeople.length,
      oppositeSideTables: this.sideTables.length,
      oppositeModels: this.oppositePeople.map((p) => p.model),
      oppositeSeats: this.oppositePeople.map((p) => ({
        x: p.seat.x, z: p.seat.z, yaw: +p.seat.yaw.toFixed(2), pose: p.pose, model: p.model,
      })),
      lobbyUniqueModels: new Set(allLobbyModels).size,
      lobbyCharacterCount: allLobbyModels.length,
    };
  }
}
