// Proximity interaction system: doors, reception, department info and equipment.
import * as THREE from '../vendor/three/three.module.js';

export class InteractionSystem {
  constructor(scene, data, env, ui, audio, camera, npcs, decor = null, props = null) {
    this.scene = scene;
    this.env = env;
    this.ui = ui;
    this.audio = audio;
    this.camera = camera;
    this.npcs = npcs;
    this.decor = decor;
    this.props = props;
    this.items = [];
    this.baseItems = [];
    this.current = null;
    this.time = 0;

    // Doors
    for (const d of env.doors) {
      this.baseItems.push({
        id: 'door_' + d.code, type: 'door', dept: d.code, name: d.name,
        x: d.x, z: d.z, y: 1.55, radius: 2.05, color: '#0f766e', door: d,
      });
    }
    // Equipment, info points and counters from game_data.json
    for (const it of data.interactables) {
      this.baseItems.push(Object.assign({}, it));
    }
    this.refreshDynamicItems();

    // Shared floating interaction marker (billboard ring)
    const ringGeo = new THREE.TorusGeometry(0.23, 0.024, 6, 24);
    this.markerMat = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95, depthTest: false });
    this.marker = new THREE.Mesh(ringGeo, this.markerMat);
    this.marker.renderOrder = 20;
    this.marker.visible = false;
    this.marker.frustumCulled = false;
    scene.add(this.marker);
  }

  // Props and decor are streamed in after the first frame; rebuild the extra
  // interaction points (ambulance/cat/cars/TVs) when they finish loading.
  refreshDynamicItems() {
    const items = this.baseItems.map((it) => Object.assign({}, it));
    // Interactive campus props (ambulance siren, parked car horn, lobby cat).
    if (this.props && this.props.interactables) {
      for (const extra of this.props.interactables) {
        items.push(Object.assign({}, extra));
      }
    }
    // Lobby TVs can be switched on / off and change channel with E.
    if (this.decor && this.decor.tvSpots) {
      this.decor.tvSpots.forEach((spot, i) => {
        items.push({
          id: 'tv_lobby_' + i, type: 'tv', name: 'Lobby TV', prompt: 'Switch lobby TV channel',
          x: spot.x, z: spot.z, y: spot.y || 2.05, radius: 2.8, color: '#6366f1',
        });
      });
    }
    this.items = items;
    this.current = null;
  }

  update(dt, playerPos, camObj) {
    this.time += dt;
    let best = null;
    let bestScore = Infinity;
    const px = playerPos.x, pz = playerPos.z;
    for (const it of this.items) {
      const dx = px - it.x, dz = pz - it.z;
      const d2 = dx * dx + dz * dz;
      const r = it.radius;
      if (d2 > r * r) continue;
      // Prefer doors slightly when standing right at a door, otherwise nearest.
      const dist = Math.sqrt(d2);
      const score = dist / r - (it.type === 'door' ? 0.12 : 0);
      if (score < bestScore) { bestScore = score; best = it; }
    }
    // Talk to a nearby staff member or visitor. The nearest person wins when
    // no door, counter or piece of equipment is closer.
    if (this.npcs && typeof this.npcs.getNearestNPC === 'function') {
      const npc = this.npcs.getNearestNPC(playerPos, 2.7);
      if (npc) {
        const d = Math.hypot(px - npc.position.x, pz - npc.position.z);
        const score = d / 2.8 - 0.16;
        if (score < bestScore) {
          bestScore = score;
          best = {
            id: 'npc_' + npc.id, type: 'npc', npc,
            name: npc.name, x: npc.position.x, z: npc.position.z,
            y: 1.78, radius: 2.8, color: '#e07a5f',
            prompt: 'Talk to ' + npc.name,
          };
        }
      }
    }
    this.current = best;
    if (best) {
      let text;
      if (best.type === 'door') text = (best.door.open ? 'Close ' : 'Open ') + best.name + ' door';
      else text = best.prompt;
      this.ui.setPrompt(text, true, best.type === 'door' ? (best.door.open ? 'Close' : 'Open') : 'Interact');
      this.marker.visible = true;
      this.marker.position.set(best.x, best.y + Math.sin(this.time * 3) * 0.04, best.z);
      this.marker.quaternion.copy(camObj.camera.quaternion);
      const s = 1 + Math.sin(this.time * 4.5) * 0.08;
      this.marker.scale.setScalar(s);
      this.markerMat.color.set(best.color || '#ffd166');
    } else {
      this.marker.visible = false;
      this.ui.setPrompt('', false);
    }
  }

  interact(playerPos) {
    const it = this.current;
    if (!it) return null;
    return this.activate(it, playerPos);
  }

  // Run the action of one interaction point. Used by the E key and by click/tap
  // on an on-screen object so both paths share the same behaviour.
  activate(it, playerPos) {
    if (!it) return null;
    if (it.type === 'door') {
      const door = it.door;
      if (door.open) {
        const ok = this.env.closeDoor(door, playerPos);
        if (!ok) {
          this.ui.toast('Step clear of the doorway before you close the door.');
          this.audio.ui();
          return 'blocked';
        }
        this.audio.door(false);
        return 'door_closed';
      }
      this.env.toggleDoor(door);
      this.audio.door(true);
      return 'door_opened';
    }
    if (it.type === 'tv') {
      const channel = this.decor && this.decor.cycleTv ? this.decor.cycleTv() : 'TV';
      this.audio.ui();
      this.ui.toast('Lobby TV: ' + channel);
      return 'tv_channel';
    }
    if (it.type === 'siren') {
      const on = this.props && this.props.setSiren ? this.props.setSiren(!this.props.sirenOn) : false;
      if (this.audio && this.audio.setSiren) this.audio.setSiren(on);
      this.ui.toast(on ? 'Ambulance siren on' : 'Ambulance siren off');
      return on ? 'siren_on' : 'siren_off';
    }
    if (it.type === 'car') {
      if (this.audio && this.audio.honk) this.audio.honk();
      this.ui.toast('Beep beep! Please drive slowly on the campus.');
      return 'car_honk';
    }
    if (it.type === 'pet') {
      if (this.props && this.props.petCat) this.props.petCat();
      if (this.audio && this.audio.meow) this.audio.meow();
      this.ui.toast('The clinic cat purrs happily.');
      return 'pet_cat';
    }
    if (it.type === 'npc') {
      this.audio.ui();
      if (this.ui && typeof this.ui.talkToNpc === 'function') this.ui.talkToNpc(it.npc);
      else if (it.npc && it.npc.react) it.npc.react('greet');
      return 'npc_talk';
    }
    this.audio.chime();
    if (it.type === 'reception') {
      if (this.npcs && this.npcs.triggerReceptionWave) {
        this.npcs.triggerReceptionWave();
      } else if (this.npcs && this.npcs.npcs) {
        // Enhanced NPC system - trigger wave on receptionists
        for (const npc of this.npcs.npcs) {
          if (npc.role === 'receptionist') {
            npc.react('greet');
          }
        }
      }
    }
    this.ui.showInfo({
      title: it.name,
      text: it.info,
      services: it.services || null,
      color: it.color || '#0f766e',
      kind: it.type,
    });
    return 'info';
  }
}
