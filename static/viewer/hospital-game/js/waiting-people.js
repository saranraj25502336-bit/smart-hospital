// Seated people in the lobby.
// - Nine of the eleven waiting chairs get a character, each with a different
//   GLB model; the other two waiting chairs stay free.
// - The west lounge (round table, armchair, sofa) and the east cafe chairs
//   around the futuristic table get seated people talking to each other.
// - Two pairs of chairs in the main hall face each other, with a seated person
//   in every chair (two adults and two children, all unique models).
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
  { x: -9.1, z: 14.9, yaw: Math.PI / 2, variant: 0, pose: 'sit_talk', height: 1.75 }, // faces east
  { x: -5.1, z: 14.9, yaw: -Math.PI / 2, variant: 2, pose: 'sit_phone', height: 1.2 }, // child faces west
  { x: 5.1, z: 14.9, yaw: Math.PI / 2, variant: 3, pose: 'sit_read', height: 1.2 },   // child faces east
  { x: 9.1, z: 14.9, yaw: -Math.PI / 2, variant: 1, pose: 'sit_talk', height: 1.75 }, // faces west
];

export class WaitingPeople {
  constructor(scene, env) {
    this.scene = scene;
    this.env = env;
    this.people = [];
    this.loungePeople = [];
    this.oppositePeople = [];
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

  // Procedural waiting chairs for the two facing pairs in the main hall.
  _buildOppositeChairs() {
    const fabric = new THREE.MeshStandardMaterial({ color: 0x2f7f8f, roughness: 0.75, metalness: 0.05 });
    const fabric2 = new THREE.MeshStandardMaterial({ color: 0x3b6ea5, roughness: 0.75, metalness: 0.05 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xc7ced3, roughness: 0.35, metalness: 0.75 });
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
      addBox(chair, 0.52, 0.08, 0.5, 0, 0.45, 0, mat);
      addBox(chair, 0.52, 0.5, 0.07, 0, 0.72, -0.215, mat);
      addBox(chair, 0.06, 0.45, 0.42, -0.26, 0.22, 0.01, steel);
      addBox(chair, 0.06, 0.45, 0.42, 0.26, 0.22, 0.01, steel);
      this.oppositeGroup.add(chair);
      if (this.env && this.env.boxes) {
        this.env.boxes.push({
          minX: s.x - 0.3, maxX: s.x + 0.3, minZ: s.z - 0.3, maxZ: s.z + 0.3,
          minY: 0, maxY: 0.95, type: 'furniture', name: 'PROP_OppositeChair',
        });
      }
    });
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
      character.setSeatTop(0.48);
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
      oppositeModels: this.oppositePeople.map((p) => p.model),
      oppositeSeats: this.oppositePeople.map((p) => ({
        x: p.seat.x, z: p.seat.z, yaw: +p.seat.yaw.toFixed(2), pose: p.pose, model: p.model,
      })),
      lobbyUniqueModels: new Set(allLobbyModels).size,
      lobbyCharacterCount: allLobbyModels.length,
    };
  }
}
