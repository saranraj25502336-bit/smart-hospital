// Seated people on the lobby waiting chairs. Nine of the eleven chairs get a
// character; each character uses a different GLB model, so none is repeated.
// The other two chairs stay free.
import * as THREE from 'three';
import { createNPCCharacter } from './gltf-characters.js?v=10';

const SITTER_POSES = [
  'sit_read', 'sit_phone', 'sit_wait',
  'sit_read', 'sit_phone', 'sit_wait',
  'sit_read', 'sit_wait', 'sit_phone',
];

export class WaitingPeople {
  constructor(scene, env) {
    this.scene = scene;
    this.env = env;
    this.people = [];
    this.ready = false;
  }

  async init() {
    const seats = (this.env.extraSeats || []).slice(0, SITTER_POSES.length);
    if (!seats.length) return;
    await Promise.all(seats.map((seat, i) => this._spawn(seat, i)));
    this.ready = true;
    console.log('[WaitingPeople] Seated ' + this.people.length + ' people on waiting chairs');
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
      character.crossfadeTo(SITTER_POSES[i] || 'sit_wait', 0);
      this.scene.add(character.root);
      this.people.push({
        character,
        seat,
        model: character.modelName,
        pose: SITTER_POSES[i] || 'sit_wait',
      });
    } catch (err) {
      console.warn('[WaitingPeople] Could not load a seated character:', err);
    }
  }

  update(dt) {
    for (const p of this.people) p.character.update(dt);
  }

  getState() {
    return {
      ready: this.ready,
      count: this.people.length,
      emptyChairs: Math.max(0, (this.env.extraSeats || []).length - this.people.length),
      models: this.people.map((p) => p.model),
      uniqueModels: new Set(this.people.map((p) => p.model)).size,
      seats: this.people.map((p) => ({ x: p.seat.x, z: p.seat.z, pose: p.pose, model: p.model })),
    };
  }
}
