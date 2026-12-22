// Seated people in the lobby.
// - Nine of the eleven waiting chairs get a character, each with a different
//   GLB model; the other two waiting chairs stay free.
// - The west lounge (round table, armchair, sofa) and the east cafe chairs
//   around the futuristic table get seated people talking to each other.
// - Lounge models are different from the waiting-chair models, so nobody in
//   the lobby is repeated.
import * as THREE from 'three';
import { createNPCCharacter } from './gltf-characters.js?v=13';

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

export class WaitingPeople {
  constructor(scene, env) {
    this.scene = scene;
    this.env = env;
    this.people = [];
    this.loungePeople = [];
    this.ready = false;
  }

  async init() {
    const seats = (this.env.extraSeats || []).slice(0, SITTER_POSES.length);
    await Promise.all([
      ...seats.map((seat, i) => this._spawn(seat, i)),
      ...LOUNGE_SEATS.map((seat, i) => this._spawnLounge(seat, i)),
    ]);
    this.ready = true;
    console.log('[WaitingPeople] Seated ' + this.people.length + ' people on waiting chairs and '
      + this.loungePeople.length + ' people in the lounge');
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

  update(dt) {
    for (const p of this.people) p.character.update(dt);
    for (const p of this.loungePeople) p.character.update(dt);
  }

  getState() {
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
    };
  }
}
