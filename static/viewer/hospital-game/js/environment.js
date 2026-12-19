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
    const doorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.14, envMapIntensity: 1.05 });
    doorMat.name = 'door_leaf_vertexcolor';
    const frameAlumMat = new THREE.MeshStandardMaterial({ color: 0xb7c4c2, roughness: 0.28, metalness: 0.72, envMapIntensity: 1.2 });
    const thresholdMat = new THREE.MeshStandardMaterial({ color: 0x8d9b99, roughness: 0.32, metalness: 0.65 });
    const frameGroup = new THREE.Group();
    frameGroup.name = 'DOOR_FRAMES_GROUP';
    const jambGeo = new THREE.BoxGeometry(0.11, 2.26, 0.26);
    const lintelGeo = new THREE.BoxGeometry(1.62, 0.12, 0.28);
    const threshGeo = new THREE.BoxGeometry(1.44, 0.018, 0.26);
    const allDoorCodes = new Set([...Object.keys(doorParts), ...depts.map((d) => d.code)]);
    for (const code of allDoorCodes) {
      const d = deptByCode[code];
      if (!d) continue;
      const zDoor = d.doorZ;
      const hingeX = d.cx - 0.67;

      // Brushed-aluminum doorway casing + stainless threshold (non-colliding, lightweight)
      const jL = new THREE.Mesh(jambGeo, frameAlumMat);
      jL.position.set(d.cx - 0.73, 1.13, zDoor);
      const jR = new THREE.Mesh(jambGeo, frameAlumMat);
      jR.position.set(d.cx + 0.73, 1.13, zDoor);
      const lintel = new THREE.Mesh(lintelGeo, frameAlumMat);
      lintel.position.set(d.cx, 2.28, zDoor);
      const thresh = new THREE.Mesh(threshGeo, thresholdMat);
      thresh.position.set(d.cx, 0.009, zDoor);
      frameGroup.add(jL, jR, lintel, thresh);

      const group = new THREE.Group();
      group.name = 'DOOR_' + code;
      group.position.set(hingeX, 0, zDoor);
      const parts = doorParts[code] || [];
      if (parts.length) {
        const geos = [];
        for (const p of parts) {
          const col = p.mat && p.mat.color ? p.mat.color.clone() : new THREE.Color(0x9a7550);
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
          mesh.castShadow = false;
          mesh.receiveShadow = true;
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
    this.root.add(frameGroup);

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

    // --- colorful realistic wall signage ("WAY TO → Dept Name") ------------
    this.buildWallSignage(depts);

    // --- sleek ceiling LED linear light strips (open-top friendly) ---------
    this.buildCeilingLighting();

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
      m.transparent = true;
      if (n === 'architectural_glass') {
        m.opacity = 0.26;
        m.depthWrite = false;
        m.roughness = 0.04;
        m.metalness = 0.08;
        m.envMapIntensity = 1.85;
      } else if (n === 'display_glass') {
        m.transparent = false;
        m.roughness = 0.08;
        m.metalness = 0.1;
        m.emissiveIntensity = Math.max(m.emissiveIntensity || 0.6, 1.05);
        m.envMapIntensity = 1.4;
      } else {
        m.envMapIntensity = 1.25;
      }
    } else if (n === 'light_panel') {
      m.emissiveIntensity = 1.38;
      m.envMapIntensity = 0.5;
      m.roughness = 0.35;
    } else if (n === 'stainless_steel') {
      m.metalness = 0.88;
      m.roughness = 0.22;
      m.envMapIntensity = 1.65;
    } else if (n === 'brushed_aluminium') {
      m.metalness = 0.78;
      m.roughness = 0.32;
      m.envMapIntensity = 1.4;
    } else if (n === 'ceramic_tile') {
      m.roughness = 0.16;
      m.metalness = 0.04;
      m.envMapIntensity = 1.25;
    } else if (n === 'lobby_floor') {
      m.roughness = 0.18;
      m.metalness = 0.05;
      m.envMapIntensity = 1.32;
    } else if (n === 'polished_concrete') {
      m.roughness = 0.32;
      m.metalness = 0.06;
      m.envMapIntensity = 1.0;
    } else if (n === 'wood_laminate') {
      m.roughness = 0.42;
      m.metalness = 0.02;
      m.envMapIntensity = 0.85;
    } else if (n === 'medical_plastic') {
      m.roughness = 0.34;
      m.metalness = 0.02;
      m.envMapIntensity = 0.95;
    } else if (n === 'medical_upholstery') {
      m.roughness = 0.52;
      m.metalness = 0.0;
      m.envMapIntensity = 0.7;
    } else if (n === 'painted_plaster') {
      // Balanced neutral off-white wall tone
      m.color.offsetHSL(0.01, 0.02, 0.01);
      m.roughness = 0.82;
      m.metalness = 0.0;
      m.envMapIntensity = 0.55;
    } else if (n === 'wall_accent_public') {
      m.color.set('#55ab9e');
      m.roughness = 0.66;
      m.metalness = 0.02;
      m.envMapIntensity = 0.72;
    } else if (n === 'accent_public') {
      m.color.set('#1f857b');
      m.roughness = 0.58;
      m.metalness = 0.03;
      m.envMapIntensity = 0.78;
    } else if (n.startsWith('wall_accent_')) {
      // Mid-level saturation for clean, natural department walls
      m.color.offsetHSL(0, 0.06, 0.0);
      m.roughness = 0.66;
      m.metalness = 0.01;
      m.envMapIntensity = 0.68;
    } else if (n.startsWith('accent_')) {
      m.color.offsetHSL(0, 0.06, 0.0);
      m.roughness = 0.58;
      m.metalness = 0.03;
      m.envMapIntensity = 0.75;
    } else if (n === 'navy_sign') {
      m.roughness = 0.45;
      m.metalness = 0.12;
      m.envMapIntensity = 0.9;
    } else if (n === 'fabric') {
      m.roughness = 0.94;
      m.metalness = 0.0;
      m.envMapIntensity = 0.32;
    } else if (n === 'rubber') {
      m.roughness = 0.95;
      m.metalness = 0.0;
      m.envMapIntensity = 0.25;
    } else if ('envMapIntensity' in m) {
      m.envMapIntensity = 0.82;
    }
    m.needsUpdate = true;
  }

  _makeSignTexture(title, subtitle, accentHex, opts = {}) {
    const w = opts.width || 512;
    const h = opts.height || 160;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    // Crisp architectural white plaque with deep teal frame
    ctx.fillStyle = '#0f2f29';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#f8faf9';
    ctx.fillRect(6, 6, w - 12, h - 12);

    // Vibrant department color bar on the left
    const barW = 24;
    ctx.fillStyle = accentHex || '#0f766e';
    ctx.fillRect(6, 6, barW, h - 12);

    // Subtle top accent stripe
    ctx.fillStyle = accentHex || '#0f766e';
    ctx.globalAlpha = 0.16;
    ctx.fillRect(6 + barW, 6, w - 12 - barW, 42);
    ctx.globalAlpha = 1.0;

    // Subtitle / "WAY TO →"
    ctx.fillStyle = '#0f766e';
    ctx.font = 'bold ' + (opts.subSize || 24) + 'px "Segoe UI", Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(subtitle || 'WAY TO', 44, 30);

    // Main department name
    ctx.fillStyle = '#0c231f';
    let titleSize = opts.titleSize || 44;
    ctx.font = 'bold ' + titleSize + 'px "Segoe UI", Arial, sans-serif';
    const maxTextW = w - 66 - (opts.arrow ? 62 : 0);
    while (ctx.measureText(title).width > maxTextW && titleSize > 22) {
      titleSize -= 2;
      ctx.font = 'bold ' + titleSize + 'px "Segoe UI", Arial, sans-serif';
    }
    ctx.fillText(title, 44, h * 0.62);

    // Optional directional arrow badge on the right
    if (opts.arrow) {
      const cx = w - 44;
      const cy = h * 0.56;
      ctx.fillStyle = accentHex || '#0f766e';
      ctx.beginPath();
      ctx.arc(cx, cy, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 30px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(opts.arrow, cx, cy + 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  buildWallSignage(depts) {
    if (!depts || !depts.length) return;
    const group = new THREE.Group();
    group.name = 'WALL_SIGNAGE_GROUP';

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x163832,
      roughness: 0.38,
      metalness: 0.45,
    });
    const addSign = (x, y, z, rotY, width, height, title, subtitle, accent, arrow) => {
      const tex = this._makeSignTexture(title, subtitle, accent, { arrow });
      // MeshBasicMaterial is unlit: crisp readability in corridors and zero PBR shader cost on integrated GPUs.
      const mat = new THREE.MeshBasicMaterial({ map: tex });
      const sign = new THREE.Group();
      sign.position.set(x, y, z);
      sign.rotation.y = rotY;
      const backing = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, height + 0.08, 0.035), frameMat);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
      face.position.z = 0.022;
      sign.add(backing, face);
      group.add(sign);
    };

    for (const d of depts) {
      const doorOnSouth = d.door === 'south';
      const side = doorOnSouth ? 1 : -1;
      const zWall = d.doorZ + side * 0.14;
      const rotY = doorOnSouth ? 0 : Math.PI;
      const accent = d.accent || '#0f766e';

      // 1. Entrance header plaque above the department door
      addSign(d.cx, 2.74, zWall, rotY, 2.05, 0.62, d.name, d.code + ' · SM SMART HOSPITAL', accent, '↓');

      // 2. Flanking corridor "WAY TO →" wall signs on both sides of the door
      const offX = 3.1;
      const leftArrow = doorOnSouth ? '→' : '←';
      const rightArrow = doorOnSouth ? '←' : '→';
      addSign(d.cx - offX, 1.88, zWall, rotY, 1.75, 0.54, d.name, 'WAY TO', accent, leftArrow);
      addSign(d.cx + offX, 1.88, zWall, rotY, 1.75, 0.54, d.name, 'WAY TO', accent, rightArrow);
    }

    // 3. Corridor junction directional boards (West & East wings) facing the main lobby approach
    addSign(-5.6, 2.25, -1.14, Math.PI, 2.35, 0.72, 'Pharmacy & Lab', 'WAY TO · WEST WING', '#258419', '→');
    addSign(5.6, 2.25, -1.14, Math.PI, 2.35, 0.72, 'Billing & Imaging', 'WAY TO · EAST WING', '#5335ba', '←');

    // Also on the lobby-facing south side of Row 3 so visitors walking up from entrance see them immediately
    addSign(-10.75, 2.22, 9.16, 0, 2.45, 0.74, 'West Wing Depts', 'WAY TO · GM / CARD / ORTH', '#2A9D8F', '↑');
    addSign(10.75, 2.22, 9.16, 0, 2.45, 0.74, 'East Wing Depts', 'WAY TO · DERM / OPHT / ENT', '#5DA9E9', '↑');

    this.root.add(group);
  }

  buildCeilingLighting() {
    const group = new THREE.Group();
    group.name = 'CEILING_LED_STRIPS';
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xfff8ea });
    const housingMat = new THREE.MeshStandardMaterial({ color: 0xdbe6e3, roughness: 0.45, metalness: 0.3 });
    const addStrip = (x, z, w, d) => {
      const hMesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), housingMat);
      hMesh.position.set(x, 3.68, z);
      const lMesh = new THREE.Mesh(new THREE.BoxGeometry(w - 0.08, 0.025, d - 0.08), stripMat);
      lMesh.position.set(x, 3.65, z);
      group.add(hMesh, lMesh);
    };
    // Warm recessed LED linear bars along Corridor A, Corridor B & central spine
    for (const z of [-15.5, -2.5]) {
      for (const x of [-26, -15, 0, 15, 26]) addStrip(x, z, 4.2, 0.24);
    }
    // Reception & main lobby accent light bars
    for (const x of [-12, 0, 12]) addStrip(x, 12.2, 4.6, 0.26);
    for (const x of [-10, 10]) addStrip(x, 16.8, 3.8, 0.24);
    this.root.add(group);
  }

  getBoxes() {
    // Reuse a single pre-allocated array to avoid per-frame GC spikes.
    if (this._allBoxes === undefined) this._allBoxes = [];
    const out = this._allBoxes;
    out.length = 0;
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) out.push(boxes[i]);
    const doors = this.doors;
    for (let i = 0; i < doors.length; i++) {
      if (doors[i].progress < 0.45) out.push(doors[i].box);
    }
    return out;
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
