// Loads the hospital GLB, merges static meshes by material, extracts doors,
// entrance glass doors, furniture collision proxies and the analytic room walls.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// Resolves once the locally bundled meshopt decoder (WASM) is compiled and ready.
// GLTFLoader.setMeshoptDecoder() is an *instance* method, so each loader created
// below must be configured before loading compressed files.
const meshoptReady = MeshoptDecoder.ready.then(() => MeshoptDecoder);

export { meshoptReady };

const DOOR_RE = /^([A-Z]+)_Room_Door_(Leaf|VisionFrame|VisionGlass|KickPlate|Lever_.*)$/;
const ENTRANCE_RE = /^PUB_Door_Entrance_Leaf_(L|R)$/;

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function normalizeGeo(g) {
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'color') g.deleteAttribute(key);
  }
  g.morphAttributes = {};
  return g;
}

function coloredGeo(srcGeo, color, matrix) {
  let g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  g = normalizeGeo(g);
  if (matrix) g.applyMatrix4(matrix);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

export class Environment {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.root = new THREE.Group();
    this.root.name = 'HOSPITAL_ENVIRONMENT';
    scene.add(this.root);
    this.staticMeshes = [];
    this.boxes = [];          // static collision proxies
    this.benches = [];        // public bench metadata (seat centre, facing, top)
    this.doors = [];          // room doors (movable)
    this.doorsByCode = {};
    this.entranceLeaves = [];
    this.stats = null;
    this.ready = false;
  }

  load(url, data, onProgress) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    return new Promise((resolve, reject) => {
      loader.load(url, (gltf) => {
        try {
          this.process(gltf, data);
          resolve(this);
        } catch (err) {
          reject(err);
        }
      }, (evt) => {
        if (onProgress) {
          const pct = evt && evt.total ? Math.min(1, evt.loaded / evt.total) : 0.5;
          onProgress(pct);
        }
      }, (err) => reject(err));
    });
  }

  process(gltf, data) {
    const model = gltf.scene;
    model.updateMatrixWorld(true);
    const depts = data.departments;
    const deptByCode = {};
    depts.forEach((d) => { deptByCode[d.code] = d; });

    const meshes = [];
    model.traverse((o) => { if (o.isMesh) meshes.push(o); });

    const resolveName = (mesh) => {
      let cur = mesh;
      while (cur && cur !== model) {
        const nm = cur.name || '';
        if (nm && !nm.startsWith('DEPT_') && nm !== 'PUB_ROOT' && !/^[A-Z]+_Room$/.test(nm)) return nm;
        cur = cur.parent;
      }
      return mesh.name || '';
    };

    const nodeBoxes = new Map();
    const staticByMat = new Map();
    const doorParts = {};
    const entranceParts = {};
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x9fd6e0, transparent: true, opacity: 0.32, roughness: 0.08, metalness: 0.0, depthWrite: false });
    glassMat.name = 'entrance_glass';
    let triangles = 0;
    const materialNames = new Set();

    for (const obj of meshes) {
      const name = resolveName(obj);
      const geo = obj.geometry;
      triangles += geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;

      // Hidden in game: roof and ceilings (interior view, saves draw calls).
      if (name === 'PUB_Roof' || /_Room_Ceiling$/.test(name) || /^PUB_Ceiling_/.test(name)) continue;

      // Moving room door parts.
      const dm = DOOR_RE.exec(name);
      if (dm) {
        const code = dm[1];
        if (!doorParts[code]) doorParts[code] = [];
        doorParts[code].push({ geo, matrix: obj.matrixWorld.clone(), mat: obj.material });
        continue;
      }
      // Moving entrance glass leaves.
      const em = ENTRANCE_RE.exec(name);
      if (em) {
        entranceParts[em[1]] = { geo, matrix: obj.matrixWorld.clone() };
        continue;
      }

      // Collect world AABB for furniture collision proxies.
      if (geo.boundingBox === null) geo.computeBoundingBox();
      const wb = geo.boundingBox.clone().applyMatrix4(obj.matrixWorld);
      const prev = nodeBoxes.get(name);
      if (prev) prev.union(wb); else nodeBoxes.set(name, wb);

      // Static geometry, merged by material.
      const mat = obj.material;
      if (!mat) continue;
      materialNames.add(mat.name || '');
      const g = geo.clone();
      g.applyMatrix4(obj.matrixWorld);
      if (!staticByMat.has(mat.uuid)) staticByMat.set(mat.uuid, { mat, geos: [] });
      staticByMat.get(mat.uuid).geos.push(g);
    }

    // --- furniture collision boxes --------------------------------------
    const skipCollision = (nm) =>
      /_Room_/.test(nm) ||
      /^PUB_(Floor|Ceiling|Wall|Roof|Light|Door_Entrance|Entrance|Panel|Sign_|Mat|Handrail|Art)/.test(nm);
    for (const [nm, b] of nodeBoxes.entries()) {
      if (skipCollision(nm)) continue;
      const w = b.max.x - b.min.x;
      const d = b.max.z - b.min.z;
      const h = b.max.y - b.min.y;
      if (b.min.y < 0.42 && h > 0.22 && w * d > 0.07) {
        this.boxes.push({ minX: b.min.x, maxX: b.max.x, minZ: b.min.z, maxZ: b.max.z, minY: b.min.y, maxY: b.max.y, type: 'furniture', name: nm });
      }
    }

    // --- public bench metadata (accurate seat centre + facing) -----------
    // Each bench is composed of *_Seats, *_Backs and *_Steel meshes. The seat
    // faces away from the backrest; deriving that direction from the real mesh
    // bounds keeps seated NPCs from facing (and clipping into) the backrest.
    const benchParts = new Map();
    for (const [nm, b] of nodeBoxes.entries()) {
      const bm = /^(PUB_Bench_.+)_(Steel|Seats|Backs)$/.exec(nm);
      if (!bm) continue;
      if (!benchParts.has(bm[1])) benchParts.set(bm[1], {});
      benchParts.get(bm[1])[bm[2]] = b.clone();
    }
    this.benches = [];
    for (const [name, parts] of benchParts.entries()) {
      const seat = parts.Seats || parts.Steel;
      if (!seat) continue;
      const sc = seat.getCenter(new THREE.Vector3());
      let fx = 0, fz = 1;
      if (parts.Backs) {
        const bc = parts.Backs.getCenter(new THREE.Vector3());
        const dx = sc.x - bc.x, dz = sc.z - bc.z;
        if (Math.abs(dx) > Math.abs(dz)) { fx = Math.sign(dx) || 1; fz = 0; }
        else { fz = Math.sign(dz) || 1; fx = 0; }
      }
      const seatW = seat.max.x - seat.min.x;
      const seatD = seat.max.z - seat.min.z;
      const alongX = seatW >= seatD;
      this.benches.push({
        name,
        x: sc.x, z: sc.z,
        fx, fz,
        yaw: Math.atan2(fx, fz),
        alongX,
        length: alongX ? seatW : seatD,
        depth: alongX ? seatD : seatW,
        seatTop: seat.max.y,
      });
    }

    // --- analytic room walls + outer envelope ----------------------------
    const addWall = (minX, maxX, minZ, maxZ, name) => {
      this.boxes.push({ minX, maxX, minZ, maxZ, minY: 0, maxY: 3.6, type: 'wall', name });
    };
    const T = 0.1; // half wall thickness
    for (const d of depts) {
      const cx = d.cx, cz = d.cz;
      const xL = cx - 7.75, xR = cx + 7.75, zN = cz - 5, zS = cz + 5;
      addWall(xL - T, xL + T, cz - 5.1, cz + 5.1, d.code + '_wall_W');
      addWall(xR - T, xR + T, cz - 5.1, cz + 5.1, d.code + '_wall_E');
      const doorOnSouth = d.door === 'south';
      // full wall on the non-door side
      if (doorOnSouth) addWall(cx - 7.85, cx + 7.85, zN - T, zN + T, d.code + '_wall_N');
      else addWall(cx - 7.85, cx + 7.85, zS - T, zS + T, d.code + '_wall_S');
      // door wall with a 1.4 m opening
      const zDoor = doorOnSouth ? zS : zN;
      addWall(cx - 7.85, cx - 0.7, zDoor - T, zDoor + T, d.code + '_wall_door_L');
      addWall(cx + 0.7, cx + 7.85, zDoor - T, zDoor + T, d.code + '_wall_door_R');
    }
    // outer envelope (interior face)
    addWall(-34.1, -33.7, -27.1, 21.1, 'outer_W');
    addWall(33.7, 34.1, -27.1, 21.1, 'outer_E');
    addWall(-34.1, 34.1, -27.1, -26.7, 'outer_N');
    addWall(-34.1, -1.25, 20.7, 21.1, 'outer_S_L');
    addWall(1.25, 34.1, 20.7, 21.1, 'outer_S_R');
    addWall(-1.25, 1.25, 20.85, 21.05, 'outer_entrance');

    // --- build room doors ------------------------------------------------
    const doorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05 });
    doorMat.name = 'door_leaf_vertexcolor';
    const allDoorCodes = new Set([...Object.keys(doorParts), ...depts.map((d) => d.code)]);
    for (const code of allDoorCodes) {
      const d = deptByCode[code];
      if (!d) continue;
      const zDoor = d.doorZ;
      const hingeX = d.cx - 0.67;
      const group = new THREE.Group();
      group.name = 'DOOR_' + code;
      group.position.set(hingeX, 0, zDoor);
      const parts = doorParts[code] || [];
      if (parts.length) {
        const geos = [];
        for (const p of parts) {
          const col = p.mat && p.mat.color ? p.mat.color.clone() : new THREE.Color(0xb88a5a);
          const g = coloredGeo(p.geo, col, p.matrix);
          g.deleteAttribute('color');
          // re-add color as linear values from the material colour
          const n = g.attributes.position.count;
          const arr = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
          g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
          geos.push(g);
        }
        const merged = mergeGeometries(geos, false);
        if (merged) {
          merged.translate(-hingeX, 0, -zDoor);
          const mesh = new THREE.Mesh(merged, doorMat);
          mesh.name = 'DOOR_' + code + '_leaf';
          mesh.castShadow = true;
          group.add(mesh);
        }
      }
      this.root.add(group);
      const maxAngle = d.door === 'south' ? 1.42 : -1.42;
      const door = {
        code, name: d.name, x: d.cx, z: zDoor, group,
        side: d.door === 'south' ? -1 : 1,
        open: false, progress: 0, angle: 0, maxAngle,
        box: { minX: d.cx - 0.7, maxX: d.cx + 0.7, minZ: zDoor - 0.12, maxZ: zDoor + 0.12, minY: 0, maxY: 2.2, type: 'door', name: 'door_' + code }
      };
      this.doors.push(door);
      this.doorsByCode[code] = door;
    }

    // --- entrance sliding glass leaves -----------------------------------
    for (const side of ['L', 'R']) {
      const part = entranceParts[side];
      if (!part) continue;
      let g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
      g.applyMatrix4(part.matrix);
      const mesh = new THREE.Mesh(g, glassMat);
      mesh.name = 'ENTRANCE_LEAF_' + side;
      this.root.add(mesh);
      this.entranceLeaves.push({ mesh, dir: side === 'L' ? -1 : 1 });
    }

    // --- merge static meshes by material ---------------------------------
    staticByMat.forEach((entry, uid) => {
      const mat = entry.mat;
      this.tuneMaterial(mat);
      const merged = entry.geos.length === 1 ? entry.geos[0] : mergeGeometries(entry.geos, false);
      if (!merged) return;
      if (entry.geos.length > 1) entry.geos.forEach((g) => g.dispose());
      if (merged !== entry.geos[0]) entry.geos[0].dispose && entry.geos[0].dispose();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = 'STATIC_' + (mat.name || uid);
      const glass = (mat.name || '').includes('glass');
      mesh.castShadow = !glass;
      mesh.receiveShadow = !glass;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.staticMeshes.push(mesh);
    });

    // hide the source model (geometries are now cloned/merged)
    model.visible = false;

    const totalNodes = (gltf.parser && gltf.parser.json && gltf.parser.json.nodes) ? gltf.parser.json.nodes.length : 0;
    this.stats = {
      triangles: Math.round(triangles),
      nodes: totalNodes,
      materials: materialNames.size,
      staticMeshes: this.staticMeshes.length,
      doors: this.doors.length,
      furnitureBoxes: this.boxes.filter((b) => b.type === 'furniture').length,
      walls: this.boxes.filter((b) => b.type === 'wall').length,
    };
    this.ready = true;
  }

  tuneMaterial(m) {
    if (!m) return;
    const n = (m.name || '').toLowerCase();
    if (n.includes('glass')) {
      m.envMapIntensity = 1.1;
      m.transparent = true;
      if (n === 'architectural_glass') {
        m.opacity = 0.3;
        m.depthWrite = false;
        m.roughness = 0.06;
        m.metalness = 0.0;
      }
      if (n === 'display_glass') m.emissiveIntensity = Math.max(m.emissiveIntensity || 0.6, 0.8);
    } else if (n === 'light_panel') {
      m.emissiveIntensity = 1.2;
      m.envMapIntensity = 0.6;
    } else if ('envMapIntensity' in m) {
      m.envMapIntensity = 0.8;
    }
    m.needsUpdate = true;
  }

  getBoxes() {
    // static boxes plus closed door panels
    const boxes = this.boxes;
    if (this._doorBoxes === undefined) this._doorBoxes = [];
    this._doorBoxes.length = 0;
    for (const d of this.doors) {
      if (d.progress < 0.45) this._doorBoxes.push(d.box);
    }
    return boxes.concat(this._doorBoxes);
  }

  update(dt, playerPos) {
    for (const d of this.doors) {
      const target = d.open ? 1 : 0;
      if (d.progress !== target) {
        const step = dt * 3.0;
        if (d.progress < target) d.progress = Math.min(target, d.progress + step);
        else d.progress = Math.max(target, d.progress - step);
        d.angle = easeInOut(d.progress) * d.maxAngle;
        d.group.rotation.y = d.angle;
      }
    }
    // Room doors open automatically when the cinematic camera approaches a
    // department, stay open while the camera sweeps around the room, then
    // swing shut again once the camera has moved on.
    const cine = this.cinematicFocus;
    for (const d of this.doors) {
      const side = d.side || 1;
      const dz = ((cine ? cine.z : 0) - d.z) * side;
      const near = !!(cine
        && Math.abs(cine.x - d.x) < 2.9
        && dz > -1.25
        && dz < 4.9);
      if (near) {
        d.cineHold = 0.9;
        if (!d.open) {
          this.toggleDoor(d);
          d.cineOpened = true;
        }
      } else if (d.cineHold > 0) {
        d.cineHold -= dt;
        if (d.cineHold <= 0 && d.open && d.cineOpened) {
          if (this.closeDoor(d, playerPos)) d.cineOpened = false;
          else d.cineHold = 0.35; // never shut a door on the player
        }
      } else if (!d.open) {
        d.cineOpened = false;
      }
    }
    // automatic sliding entrance doors (also open for the cinematic camera)
    const dist = Math.hypot(playerPos.x, playerPos.z - 20.9);
    const focus = this.entranceFocus;
    const focusDist = focus ? Math.hypot(focus.x, focus.z - 20.9) : Infinity;
    const wantOpen = dist < 4.4 || focusDist < 4.4;
    for (const leaf of this.entranceLeaves) {
      leaf.progress = leaf.progress === undefined ? 0 : leaf.progress;
      const target = wantOpen ? 1 : 0;
      if (leaf.progress !== target) {
        const step = dt * 2.2;
        leaf.progress = leaf.progress < target ? Math.min(target, leaf.progress + step) : Math.max(target, leaf.progress - step);
      }
      leaf.mesh.position.x = leaf.dir * 0.62 * easeInOut(leaf.progress);
    }
  }

  toggleDoor(door) {
    if (door.open) {
      // do not close a door while the player stands in the doorway
      return false;
    }
    door.open = true;
    door.progress = Math.max(door.progress, 0.001);
    return true;
  }

  closeDoor(door, playerPos) {
    if (!door.open) return true;
    const inDoorway = Math.abs(playerPos.x - door.x) < 0.95 && Math.abs(playerPos.z - door.z) < 0.85;
    if (inDoorway) return false;
    door.open = false;
    return true;
  }
}
