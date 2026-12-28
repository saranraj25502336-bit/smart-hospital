// Enhanced NPC System with GLB Characters and Realistic Behaviors
// Replaces the basic NPCSystem with advanced pathfinding, social behaviors,
// role-based animations, and GLB character integration.

import * as THREE from '../vendor/three/three.module.js';
import { createNPCCharacter, characterLoader, GLTFCharacter, meshoptReady } from './gltf-characters.js?v=23';
import { damp, dampAngle } from './collision.js?v=6';
import { createHuman } from './character.js?v=6';

// ============================================================================
// BEHAVIOR TREES & STATE MACHINES
// ============================================================================

const NPC_STATES = {
  IDLE: 'idle',
  WALKING: 'walking',
  WALKING_TO_TARGET: 'walking_to_target',
  INTERACTING: 'interacting',
  SITTING: 'sitting',
  WORKING: 'working',
  REACTING: 'reacting',
  FLEEING: 'fleeing',
};

const NPC_ROLES = {
  DOCTOR: 'doctor',
  NURSE: 'nurse',
  RECEPTIONIST: 'receptionist',
  VISITOR: 'visitor',
  PATIENT: 'patient',
  DELIVERY: 'delivery',
  CHEF: 'chef',
  SECURITY: 'security',
  JANITOR: 'janitor',
};

const BEHAVIOR_PROFILES = {
  [NPC_ROLES.DOCTOR]: {
    walkSpeed: 1.4,
    runSpeed: 3.5,
    idleBehaviors: ['check_clipboard', 'check_watch', 'look_around', 'stethoscope_check'],
    interactBehaviors: ['talk', 'examine', 'write_notes'],
    reactionChance: 0.3,
    personalSpace: 1.2,
    preferredPaths: ['corridor', 'department'],
    workStations: ['doctor_desk', 'exam_bed', 'monitor'],
  },
  [NPC_ROLES.NURSE]: {
    walkSpeed: 1.5,
    runSpeed: 4.0,
    idleBehaviors: ['check_clipboard', 'adjust_uniform', 'look_around', 'sanitize_hands'],
    interactBehaviors: ['talk', 'assist', 'push_cart'],
    reactionChance: 0.4,
    personalSpace: 1.0,
    preferredPaths: ['corridor', 'nurse_station', 'patient_room'],
    workStations: ['nurse_station', 'med_cart', 'patient_bed'],
  },
  [NPC_ROLES.RECEPTIONIST]: {
    walkSpeed: 0.8,
    runSpeed: 2.0,
    idleBehaviors: ['type', 'phone', 'look_at_visitor', 'organize_papers'],
    interactBehaviors: ['greet', 'check_in', 'phone'],
    reactionChance: 0.6,
    personalSpace: 1.5,
    preferredPaths: ['reception_desk'],
    workStations: ['reception_desk', 'computer'],
    stationary: true,
    stationPosition: null, // Set at spawn
  },
  [NPC_ROLES.VISITOR]: {
    walkSpeed: 1.2,
    runSpeed: 2.5,
    idleBehaviors: ['phone', 'look_around', 'wait_check_watch', 'sit_phone'],
    interactBehaviors: ['wave', 'talk', 'ask_directions'],
    reactionChance: 0.5,
    personalSpace: 1.3,
    preferredPaths: ['lobby', 'waiting_area', 'corridor'],
    workStations: ['chair', 'waiting_chair', 'vending_machine'],
  },
  [NPC_ROLES.PATIENT]: {
    walkSpeed: 0.9,
    runSpeed: 1.8,
    idleBehaviors: ['sit_hold_arm', 'cough', 'check_phone', 'look_worried'],
    interactBehaviors: ['talk', 'follow_doctor', 'sit'],
    reactionChance: 0.2,
    personalSpace: 1.0,
    preferredPaths: ['waiting_area', 'exam_room', 'corridor'],
    workStations: ['waiting_chair', 'exam_bed', 'wheelchair'],
    needsAssistance: true,
  },
  [NPC_ROLES.DELIVERY]: {
    walkSpeed: 1.6,
    runSpeed: 3.0,
    idleBehaviors: ['check_clipboard', 'check_phone', 'adjust_box'],
    interactBehaviors: ['deliver', 'get_signature'],
    reactionChance: 0.3,
    personalSpace: 1.2,
    preferredPaths: ['loading_dock', 'corridor', 'storage'],
    workStations: ['loading_dock', 'supply_room'],
    carriesProp: 'box',
  },
  [NPC_ROLES.CHEF]: {
    walkSpeed: 1.1,
    runSpeed: 2.2,
    idleBehaviors: ['taste_spoon', 'wipe_hands', 'check_recipe'],
    interactBehaviors: ['cook', 'plate_food'],
    reactionChance: 0.2,
    personalSpace: 1.0,
    preferredPaths: ['kitchen', 'cafeteria'],
    workStations: ['stove', 'prep_table', 'pass_through'],
  },
  [NPC_ROLES.SECURITY]: {
    walkSpeed: 1.3,
    runSpeed: 4.5,
    idleBehaviors: ['cross_arms', 'scan_area', 'adjust_belt', 'radio_check'],
    interactBehaviors: ['direct', 'check_badge', 'escort'],
    reactionChance: 0.3,
    personalSpace: 1.5,
    preferredPaths: ['entrance', 'corridor', 'parking'],
    workStations: ['security_desk', 'monitor_bank'],
  },
  [NPC_ROLES.JANITOR]: {
    walkSpeed: 1.0,
    runSpeed: 2.0,
    idleBehaviors: ['lean_mop', 'check_watch', 'wipe_brow'],
    interactBehaviors: ['clean', 'empty_trash', 'mop'],
    reactionChance: 0.2,
    personalSpace: 1.0,
    preferredPaths: ['corridor', 'restroom', 'utility'],
    workStations: ['janitor_cart', 'utility_closet'],
    carriesProp: 'mop',
  },
};

// ============================================================================
// PATHFINDING GRAPH
// ============================================================================

class NavGraph {
  constructor(env, data) {
    this.nodes = [];
    this.edges = [];
    this.nodeMap = new Map(); // grid key -> node index
    this.cellSize = 1.0;
    this.env = env;
    this.data = data;
    this.res = 0.2; // occupancy raster resolution (m)
    this.blockedGrid = null;
    this.bounds = this._calculateBounds();
    this._rasterizeObstacles();
    this.buildGraph();
  }

  // Rasterize walls + furniture into a fine occupancy grid and flood-fill the
  // interior from the main entrance lobby so NPCs only use reachable floor.
  _rasterizeObstacles() {
    const b = this.bounds;
    const res = this.res;
    this.gw = Math.ceil((b.maxX - b.minX) / res);
    this.gh = Math.ceil((b.maxZ - b.minZ) / res);
    const total = this.gw * this.gh;
    const blocked = new Uint8Array(total);

    for (const box of this.env.boxes || []) {
      if (!box || box.type === 'door') continue;
      // Wall segments flanking a doorway use a slimmer pad so the 1 m nav grid
      // still has walkable nodes in the 1.4 m door opening (rooms stay connected).
      const padWall = /door/i.test(box.name || '') ? 0.1 : 0.28;
      const pad = box.type === 'furniture' ? 0.18 : padWall;
      const x0 = Math.max(0, Math.floor((Math.min(box.minX, box.maxX) - pad - b.minX) / res));
      const x1 = Math.min(this.gw - 1, Math.floor((Math.max(box.minX, box.maxX) + pad - b.minX) / res));
      const z0 = Math.max(0, Math.floor((Math.min(box.minZ, box.maxZ) - pad - b.minZ) / res));
      const z1 = Math.min(this.gh - 1, Math.floor((Math.max(box.minZ, box.maxZ) + pad - b.minZ) / res));
      for (let gz = z0; gz <= z1; gz++) {
        const row = gz * this.gw;
        for (let gx = x0; gx <= x1; gx++) blocked[row + gx] = 1;
      }
    }

    // Flood fill from the player's spawn point in the entrance lobby (0, 16).
    const reachable = new Uint8Array(total);
    const sx = Math.floor((0 - b.minX) / res);
    const sz = Math.floor((16 - b.minZ) / res);
    const start = sz * this.gw + sx;
    if (start >= 0 && start < total && !blocked[start]) {
      const queue = new Int32Array(total);
      let head = 0, tail = 0;
      queue[tail++] = start;
      reachable[start] = 1;
      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % this.gw;
        const cz = (cur - cx) / this.gw;
        if (cx > 0) { const n = cur - 1; if (!blocked[n] && !reachable[n]) { reachable[n] = 1; queue[tail++] = n; } }
        if (cx < this.gw - 1) { const n = cur + 1; if (!blocked[n] && !reachable[n]) { reachable[n] = 1; queue[tail++] = n; } }
        if (cz > 0) { const n = cur - this.gw; if (!blocked[n] && !reachable[n]) { reachable[n] = 1; queue[tail++] = n; } }
        if (cz < this.gh - 1) { const n = cur + this.gw; if (!blocked[n] && !reachable[n]) { reachable[n] = 1; queue[tail++] = n; } }
      }
    } else {
      reachable.fill(1);
    }

    // A cell is walkable only if it is free AND connected to the lobby.
    for (let i = 0; i < total; i++) {
      blocked[i] = reachable[i] ? 0 : 1;
    }
    this.blockedGrid = blocked;
  }

  _cellBlocked(x, z) {
    const gx = Math.floor((x - this.bounds.minX) / this.res);
    const gz = Math.floor((z - this.bounds.minZ) / this.res);
    if (gx < 0 || gz < 0 || gx >= this.gw || gz >= this.gh) return true;
    return this.blockedGrid[gz * this.gw + gx] === 1;
  }

  buildGraph() {
    // Create grid-based navigation graph
    const bounds = this.bounds;
    const gridX = Math.ceil((bounds.maxX - bounds.minX) / this.cellSize);
    const gridZ = Math.ceil((bounds.maxZ - bounds.minZ) / this.cellSize);

    // Create nodes
    for (let gx = 0; gx < gridX; gx++) {
      for (let gz = 0; gz < gridZ; gz++) {
        const x = bounds.minX + gx * this.cellSize + this.cellSize * 0.5;
        const z = bounds.minZ + gz * this.cellSize + this.cellSize * 0.5;

        if (this._isWalkable(x, z)) {
          const node = {
            x, z,
            gx, gz,
            index: this.nodes.length,
            connections: [],
            cost: 1,
            area: this._getAreaType(x, z),
          };
          const key = `${gx},${gz}`;
          this.nodeMap.set(key, node.index);
          this.nodes.push(node);
        }
      }
    }

    // Create edges (8-directional)
    const dirs = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];

    for (const node of this.nodes) {
      for (const [dx, dz] of dirs) {
        const key = `${node.gx + dx},${node.gz + dz}`;
        const neighborIdx = this.nodeMap.get(key);
        if (neighborIdx !== undefined) {
          // Never cut diagonally across blocked corners
          if (dx !== 0 && dz !== 0) {
            const sideA = this.nodeMap.get(`${node.gx + dx},${node.gz}`);
            const sideB = this.nodeMap.get(`${node.gx},${node.gz + dz}`);
            if (sideA === undefined || sideB === undefined) continue;
          }
          const neighbor = this.nodes[neighborIdx];
          const dist = Math.hypot(dx, dz) * this.cellSize;
          // Check if path between nodes is clear
          if (this._isPathClear(node, neighbor)) {
            node.connections.push({ node: neighborIdx, cost: dist * neighbor.cost });
          }
        }
      }
    }

    // Label connected components so wander destinations are always reachable
    // from the NPC's current position (narrow doorways may split the 1 m grid).
    this.components = new Int32Array(this.nodes.length).fill(-1);
    let comp = 0;
    for (let i = 0; i < this.nodes.length; i++) {
      if (this.components[i] !== -1) continue;
      const stack = [i];
      this.components[i] = comp;
      while (stack.length > 0) {
        const cur = stack.pop();
        for (const conn of this.nodes[cur].connections) {
          if (this.components[conn.node] === -1) {
            this.components[conn.node] = comp;
            stack.push(conn.node);
          }
        }
      }
      comp++;
    }
    this.componentCount = comp;

    console.log(`NavGraph built: ${this.nodes.length} nodes, ${this.nodes.reduce((sum, n) => sum + n.connections.length, 0)} edges, ${comp} components`);

    // Public benches double as seats for resting NPCs.
    this.seats = this._findSeats();
  }

  _findSeats() {
    const seats = [];
    const pushSeat = (x, z, yaw, seatTop = 0.53, label = 'seat') => {
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      // Place the character slightly forward of the seat centre so the back
      // rests against (not inside) the backrest, feet towards the front edge.
      const sx = x + fx * 0.08;
      const sz = z + fz * 0.08;
      const approach = this.findNearestNode(x + fx * 0.95, z + fz * 0.95);
      if (!approach) return;
      seats.push({
        x: sx, z: sz, yaw,
        seatY: seatTop,
        label,
        area: this._getAreaType(x, z),
        approach: { x: approach.x, z: approach.z },
        taken: null,
      });
    };

    // Preferred: bench metadata extracted from the real hospital meshes.
    for (const b of this.env.benches || []) {
      const perpX = b.alongX ? 1 : 0;
      const perpZ = b.alongX ? 0 : 1;
      const offsets = b.length > 1.15 ? [-b.length * 0.225, b.length * 0.225] : [0];
      for (const off of offsets) {
        pushSeat(b.x + perpX * off, b.z + perpZ * off, b.yaw, b.seatTop, b.name);
      }
    }
    // Extra waiting chairs added by the props system (procedural rows).
    for (const s of (this.env.extraSeats || [])) {
      pushSeat(s.x, s.z, s.yaw || 0, s.seatTop || 0.48, s.label || 'waiting_chair');
    }
    if (seats.length) return seats;

    // Fallback for older environments: derive from the public bench proxies.
    for (const box of this.env.boxes || []) {
      if (box.type !== 'furniture' || !/^PUB_Bench_(Lobby|Corridor|Imaging)/i.test(box.name || '')) continue;
      const cx = (box.minX + box.maxX) / 2;
      const cz = (box.minZ + box.maxZ) / 2;
      const alongX = (box.maxX - box.minX) >= (box.maxZ - box.minZ);
      const half = (alongX ? (box.maxX - box.minX) : (box.maxZ - box.minZ)) / 2;
      const offsets = half > 0.9 ? [-half * 0.45, half * 0.45] : [0];
      const yaw = 0; // all public benches back onto the -Z side, facing +Z
      for (const off of offsets) {
        pushSeat(alongX ? cx + off : cx, alongX ? cz : cz + off, yaw, 0.53, box.name);
      }
    }
    return seats;
  }

  _calculateBounds() {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const box of this.env.boxes) {
      minX = Math.min(minX, box.minX);
      maxX = Math.max(maxX, box.maxX);
      minZ = Math.min(minZ, box.minZ);
      maxZ = Math.max(maxZ, box.maxZ);
    }
    // Add padding
    return { minX: minX - 2, maxX: maxX + 2, minZ: minZ - 2, maxZ: maxZ + 2 };
  }

  _isWalkable(x, z) {
    return !this._cellBlocked(x, z);
  }

  _isPathClear(nodeA, nodeB) {
    // Sample points along the line
    const steps = 5;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = nodeA.x + (nodeB.x - nodeA.x) * t;
      const z = nodeA.z + (nodeB.z - nodeA.z) * t;
      if (!this._isWalkable(x, z)) return false;
    }
    return true;
  }

  _getAreaType(x, z) {
    // Department rooms take priority so every room has its own zone id
    // ("dept_GM", "dept_CARD", ...) and can be populated independently.
    if (this.data && this.data.departments) {
      for (const d of this.data.departments) {
        if (Math.abs(x - d.cx) <= 7.7 && Math.abs(z - d.cz) <= 4.9) {
          return 'dept_' + d.code;
        }
      }
    }
    // Public zones: entrance, lobby benches, reception counters, central
    // spine and the two cross corridors between department rows.
    const onCentral = Math.abs(x) < 3.2;
    if (z > -17.1 && z <= -13.9) return 'corridorA';
    if (z > -4.1 && z <= -0.9) return 'corridorB';
    if (z >= 19.0) return onCentral ? 'entrance' : 'lobby';
    if (z >= 13.8) return onCentral ? 'spine' : 'lobby';
    if (z >= 9.2) return onCentral ? 'spine' : 'reception';
    return onCentral ? 'spine' : 'lobby';
  }

  findNearestNode(x, z, areaFilter = null) {
    let best = null;
    let bestDist = Infinity;
    for (const node of this.nodes) {
      if (areaFilter && node.area !== areaFilter) continue;
      const dist = Math.hypot(node.x - x, node.z - z);
      if (dist < bestDist) {
        bestDist = dist;
        best = node;
      }
    }
    return best;
  }

  findPath(startX, startZ, goalX, goalZ, areaPreference = null) {
    // Search the full reachable graph for start/goal (area preferences only
    // describe where a role likes to hang out, they must never block routing).
    const startNode = this.findNearestNode(startX, startZ);
    const goalNode = this.findNearestNode(goalX, goalZ);

    if (!startNode || !goalNode) return null;
    if (startNode.index === goalNode.index) return [{ x: goalNode.x, z: goalNode.z }];

    // A* with a binary min-heap + decrease-key (typed arrays, bounded work)
    const nodes = this.nodes;
    const n = nodes.length;
    const gScore = new Float32Array(n).fill(Infinity);
    const cameFrom = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const pos = new Int32Array(n).fill(-1); // -1 = not in heap, -2 = closed
    const heap = new Int32Array(n);
    let heapSize = 0;

    const fOf = (idx) => gScore[idx] + this._heuristic(nodes[idx], goalNode);
    const siftUp = (i) => {
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (fOf(heap[p]) <= fOf(heap[i])) break;
        const tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
        pos[heap[p]] = p; pos[heap[i]] = i;
        i = p;
      }
    };
    const pushOrDecrease = (idx) => {
      let i = pos[idx];
      if (i === -1) { i = heapSize++; heap[i] = idx; pos[idx] = i; }
      siftUp(i);
    };
    const popMin = () => {
      const top = heap[0];
      heapSize--;
      if (heapSize > 0) {
        heap[0] = heap[heapSize];
        pos[heap[0]] = 0;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < heapSize && fOf(heap[l]) < fOf(heap[m])) m = l;
          if (r < heapSize && fOf(heap[r]) < fOf(heap[m])) m = r;
          if (m === i) break;
          const tmp = heap[m]; heap[m] = heap[i]; heap[i] = tmp;
          pos[heap[m]] = m; pos[heap[i]] = i;
          i = m;
        }
      }
      pos[top] = -2;
      return top;
    };

    gScore[startNode.index] = 0;
    pushOrDecrease(startNode.index);
    let expanded = 0;

    while (heapSize > 0 && expanded < n * 2) {
      const currentIdx = popMin();
      if (currentIdx === goalNode.index) {
        const path = [];
        let curr = currentIdx;
        while (curr !== -1) {
          const nd = nodes[curr];
          path.push({ x: nd.x, z: nd.z });
          curr = cameFrom[curr];
        }
        path.reverse();
        return path;
      }
      if (closed[currentIdx]) continue;
      closed[currentIdx] = 1;
      expanded++;

      const current = nodes[currentIdx];
      for (const conn of current.connections) {
        if (closed[conn.node]) continue;
        const tentativeG = gScore[currentIdx] + conn.cost;
        if (tentativeG < gScore[conn.node]) {
          gScore[conn.node] = tentativeG;
          cameFrom[conn.node] = currentIdx;
          pushOrDecrease(conn.node);
        }
      }
    }

    return null; // No path found
  }

  _heuristic(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  getRandomNodeInArea(area, component = -1) {
    const areas = Array.isArray(area) ? area : [area];
    let areaNodes = this.nodes.filter(n => areas.includes(n.area));
    if (component >= 0 && this.components) {
      const inComp = areaNodes.filter(n => this.components[n.index] === component);
      if (inComp.length > 0) areaNodes = inComp;
      else return null; // role's preferred area not reachable from here
    }
    if (areaNodes.length === 0) return null;
    return areaNodes[Math.floor(Math.random() * areaNodes.length)];
  }

  getNodesInArea(area) {
    const areas = Array.isArray(area) ? area : [area];
    return this.nodes.filter(n => areas.includes(n.area));
  }
}

// ============================================================================
// ENHANCED NPC CLASS
// ============================================================================

class EnhancedNPC {
  constructor(config, character, navGraph, env) {
    this.config = config;
    // Defensive: ensure character is valid
    if (!character || !character.root) {
      console.error('EnhancedNPC: Invalid character provided, creating emergency fallback', config);
      // Create emergency procedural character (synchronous fallback)
      // We'll create a minimal valid character object
      const emergencyGroup = new THREE.Group();
      character = {
        root: emergencyGroup,
        mixer: { update: () => {} },
        animations: {},
        currentAction: null,
        currentAnimName: 'idle',
        playAnimation: () => {},
        crossfadeTo: () => {},
        stopCurrent: () => {},
        update: () => {},
        lookAt: () => {},
        setLookAtEnabled: () => {},
        dispose: () => {},
      };
    }
    this.character = character;
    this.navGraph = navGraph;
    this.env = env;

    // Identity
    this.id = config.id || THREE.MathUtils.generateUUID();
    this.name = config.name || 'NPC';
    this.role = config.role || NPC_ROLES.VISITOR;
    this.gender = config.gender || character.gender || 'male';
    this.deptLabel = config.deptLabel || '';
    this.profile = BEHAVIOR_PROFILES[this.role] || BEHAVIOR_PROFILES[NPC_ROLES.VISITOR];
    this.isStationary = !!(this.profile.stationary || config.stationary);
    this.homeArea = config.area || 'lobby';
    this.department = config.department || null;
    this.workArea = config.workArea || (this.department ? 'dept_' + this.department : null);
    this.stationPosition = this.isStationary ? new THREE.Vector3(config.x || 0, 0, config.z || 0) : null;

    // Per-NPC behaviour sequence: each member cycles through its own ordered
    // pool so no two people repeat the same action at the same time.
    this.behaviorPool = (Array.isArray(config.behaviors) && config.behaviors.length)
      ? config.behaviors.slice()
      : (this.profile.idleBehaviors || ['look_around']);
    this.sitBehaviorPool = (Array.isArray(config.sitBehaviors) && config.sitBehaviors.length)
      ? config.sitBehaviors.slice()
      : ['sit_wait', 'sit_phone', 'sit_read'];
    this.behaviorIndex = config.behaviorOffset || 0;
    this.behaviorMin = config.behaviorMin || 3.8;
    this.behaviorMax = config.behaviorMax || 6.8;

    // Personal mind: a fixed character seed gives every NPC different needs,
    // patience, focus and speaking style. No two people think the same way.
    const seed = String(this.id) + '|' + this.name + '|' + this.role;
    const rand01 = (salt) => {
      let h = 2166136261;
      const s = seed + '|' + salt;
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
      return ((h >>> 0) % 10000) / 10000;
    };
    this.mind = {
      energy: 0.3 + rand01('energy') * 0.7,
      patience: 0.2 + rand01('patience') * 0.8,
      friendliness: 0.2 + rand01('friend') * 0.8,
      curiosity: 0.2 + rand01('curious') * 0.8,
      focus: 0.25 + rand01('focus') * 0.75,
      stress: 0.1 + rand01('stress') * 0.65,
    };
    const styles = ['warm', 'formal', 'cheerful', 'calm', 'shy', 'busy'];
    this.persona = styles[Math.floor(rand01('style') * styles.length) % styles.length];
    const tempo = (this.persona === 'busy' || this.persona === 'cheerful') ? 0.82
      : (this.persona === 'calm' || this.persona === 'shy') ? 1.16 : 1;
    this.behaviorMin *= tempo;
    this.behaviorMax *= tempo;
    this.thought = '';
    this.thoughtTimer = null;
    this._think();

    // State
    this.state = NPC_STATES.IDLE;
    this.previousState = null;
    this.stateTimer = 0;
    this.stateData = {};
    // Dwell timers: how long to stay idle before wandering off, how long to rest
    this.wanderCooldown = config.initialDwell != null ? config.initialDwell : 2 + Math.random() * 6;
    this.lookChance = 0;

    // Position & Movement
    this.position = new THREE.Vector3(config.x || 0, 0, config.z || 0);
    this.targetPosition = null;
    this.path = null;
    this.pathIndex = 0;
    this.velocity = new THREE.Vector3();
    this.yaw = config.yaw || 0;
    this.targetYaw = this.yaw;
    this.speed = 0;
    this.desiredSpeed = 0;

    // Animation
    this.currentAnim = 'idle';
    this.animBlendTime = 0.3;

    // Behavior
    this.behaviorTimer = 0;
    this.currentBehavior = null;
    this.interactionTarget = null;
    this.interactionTimer = 0;
    this.reactionQueue = [];

    // Social
    this.knownNPCs = new Set();
    this.familiarity = new Map(); // npcId -> 0..1
    this.mood = 0.5 + Math.random() * 0.5; // 0.5 - 1.0
    this.stress = 0;
    this.energy = 0.7 + Math.random() * 0.3;

    // Props
    this.carriedProp = null;
    this.propOffset = new THREE.Vector3();

    // Perception
    this.perceptionRadius = 8;
    this.lastPlayerInteraction = 0;
    this.nearbyNPCs = [];
    this._nearbyPool = [];
    this._perceptionTimer = Math.random() * 0.35;
    this._perceptionSkew = Math.random() * 0.18;
    this.distanceToPlayer = 0;

    // Initial seated state for NPCs that spawn on a bench
    if (config.seat) {
      this.targetSeat = config.seat;
      this._applySeatHeight(config.seat);
      this.sitting = true;
      this.position.set(config.seat.x, 0, config.seat.z);
      this.yaw = config.seat.yaw;
      this.targetYaw = config.seat.yaw;
      this.state = NPC_STATES.SITTING;
      this.sitDuration = 25 + Math.random() * 30;
      this.behaviorTimer = 0;
      this.wanderCooldown = Infinity;
    } else if (this.isStationary) {
      // Stationary NPCs (receptionists, entrance guard)
      this.state = NPC_STATES.WORKING;
      this.wanderCooldown = Infinity;
      this.behaviorTimer = 0;
    }

    // Initialize character
    this.character.root.position.copy(this.position);
    this.character.root.rotation.y = this.yaw;
    this.characterRootOffset = 0.05;
  }

  _pickThought() {
    const m = this.mind;
    const place = this.deptLabel ? ' in ' + this.deptLabel : '';
    const dept = this.deptLabel || 'this department';
    const pools = {
      doctor: [
        ['I need to check the reports from ' + dept + '.', 0.4 + m.focus],
        ['My next patient is waiting for me.', 0.3 + m.energy],
        ['I want to explain the treatment in simple words.', 0.3 + m.friendliness],
        ['Let me think carefully about this diagnosis.', 0.2 + m.focus + m.patience],
      ],
      nurse: [
        ['I should check on the patients' + place + '.', 0.4 + m.friendliness],
        ['The doctor needs these notes soon.', 0.3 + m.focus],
        ['Let me make sure everything is clean and ready.', 0.3 + m.focus],
        ['I hope everyone here is comfortable.', 0.3 + m.friendliness],
      ],
      receptionist: [
        ['More people are arriving. I should keep the queue calm.', 0.4 + m.patience],
        ['I need to check the appointment list.', 0.4 + m.focus],
        ['I should help the next visitor find the right department.', 0.4 + m.friendliness],
      ],
      security: [
        ['I must keep the entrance safe and calm.', 0.5 + m.focus],
        ['Let me watch the lobby in case someone looks lost.', 0.3 + m.curiosity],
      ],
      delivery: [
        ['I need to reach the pharmacy with this box.', 0.5 + m.energy],
        ['I should not keep the staff waiting.', 0.4 + m.patience],
      ],
      chef: [
        ['Lunch should be warm and healthy.', 0.5 + m.friendliness],
        ['Let me check if more food is needed.', 0.4 + m.focus],
      ],
      janitor: [
        ['This floor needs a quick clean.', 0.5 + m.energy],
        ['I should empty the bins near the lobby.', 0.4 + m.focus],
      ],
      patient: [
        ['How long is my turn? I hope it is soon.', 0.3 + (1 - m.patience) * 2],
        ['I am a bit nervous about the results.', 0.3 + m.stress],
        ['I can wait a little more, it is okay.', 0.3 + m.patience],
        ['I should ask the nurse about my medicine.', 0.3 + m.friendliness],
      ],
      visitor: [
        ['I hope my family member is doing better.', 0.4 + m.friendliness],
        ['I should find the ward soon.', 0.3 + m.energy],
        ['This hospital looks busy today.', 0.3 + m.curiosity],
        ['I should switch my phone to silent.', 0.3 + m.focus],
      ],
    };
    const options = pools[this.role] || pools.visitor;
    let total = 0;
    for (const o of options) total += Math.max(0.05, o[1]);
    let r = Math.random() * total;
    for (const o of options) {
      r -= Math.max(0.05, o[1]);
      if (r <= 0) return o[0];
    }
    return options[0][0];
  }

  _think() {
    this.thought = this._pickThought();
    this.thoughtTimer = 7 + Math.random() * 10;
  }

  _nextBehavior(pool) {
    if (!pool || !pool.length) return 'look_around';
    const m = this.mind || {};
    const persona = this.persona || 'warm';
    const weights = [];
    let total = 0;
    for (const b of pool) {
      if (b === this.currentBehavior && pool.length > 1) { weights.push(0); continue; }
      let w = 0.7;
      if (b === 'check_watch' || b === 'look_worried' || b === 'wait_check_watch') w += (1 - (m.patience ?? 0.5)) * 2.2 + (m.stress ?? 0.25);
      if (b === 'stretch' || b === 'look_around' || b === 'look_at_visitor') w += (m.energy ?? 0.5) * 1.1 + (m.curiosity ?? 0.5) * 0.8;
      if (b === 'read' || b === 'write' || b === 'write_notes' || b === 'type' || b === 'check_clipboard' || b === 'lab_check' || b === 'microscope' || b === 'organize_papers' || b === 'machine') w += (m.focus ?? 0.5) * 1.6;
      if (b === 'greet' || b === 'talk' || b === 'point' || b === 'assist' || b === 'look_at_visitor') w += (m.friendliness ?? 0.5) * 1.3;
      if (b === 'phone' || b === 'check_phone' || b === 'cheer_up' || b === 'think') w += 0.4 + (persona === 'shy' ? 0.6 : 0);
      if (b === 'cough' || b === 'look_worried') w += (m.stress ?? 0.25) * 0.9;
      if (b.startsWith('sit_')) w += 0.2;
      w = Math.max(0.05, w);
      weights.push(w);
      total += w;
    }
    this.behaviorIndex = (this.behaviorIndex + 1) % pool.length;
    if (total <= 0) return pool[this.behaviorIndex];
    let r = Math.random() * total;
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        if (!this.thought || !this.thoughtTimer || this.thoughtTimer <= 0) this._think();
        return pool[i];
      }
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  update(dt, playerPos, allNPCs) {
    this.stateTimer += dt;

    // Personal thought: new ideas appear as people change activity, then fade.
    if (this.thoughtTimer != null) {
      this.thoughtTimer -= dt;
      if (this.thoughtTimer <= 0) {
        this.thought = '';
        this.thoughtTimer = null;
      }
    }

    // Update perception (nearby-NPC scan is throttled to ~3 Hz per NPC)
    this._updatePerception(dt, playerPos, allNPCs);

    // State machine
    this._updateStateMachine(dt, playerPos, allNPCs);

    // Movement
    this._updateMovement(dt, allNPCs);

    // Sync character root BEFORE posing so look-at uses the current transform
    const k = 1 - Math.exp(-dt * 14);
    this.character.root.position.lerp(this.position, k);
    this.character.root.rotation.y = this.yaw;

    // Animation
    this._updateAnimation(dt);

    // Character update (procedural pose + look-at). Character animation is the
    // most expensive CPU work on the page: skip it for culled characters and
    // run mid-distance people at half rate (with matching dt). Nobody sees the
    // hidden ones, so a quarter-rate update keeps their phase alive cheaply.
    this._animTick = (this._animTick || 0) + 1;
    const hidden = this.character.root.visible === false;
    if (hidden) {
      if ((this._animTick & 15) === 0) this.character.update(dt * 16);
    } else if (this.distanceToPlayer < 16) {
      this.character.update(dt);
    } else if ((this._animTick & 1) === 0) {
      this.character.update(dt * 2);
    }
  }

  _updatePerception(dt, playerPos, allNPCs) {
    this.playerPosRef = playerPos;
    // Player distance is needed by state/animation logic every frame (cheap).
    this.distanceToPlayer = Math.hypot(this.position.x - playerPos.x, this.position.z - playerPos.z);

    this._perceptionTimer -= dt;
    if (this._perceptionTimer > 0) return;
    this._perceptionTimer = 0.32 + (this._perceptionSkew || 0);

    // Nearby NPCs (reuse the array + entries so no garbage is produced)
    const nearby = this.nearbyNPCs;
    nearby.length = 0;
    let used = 0;
    for (const other of allNPCs) {
      if (other === this) continue;
      const dist = Math.hypot(other.position.x - this.position.x, other.position.z - this.position.z);
      if (dist < this.perceptionRadius) {
        let entry = this._nearbyPool[used];
        if (!entry) {
          entry = { npc: other, distance: dist };
          this._nearbyPool[used] = entry;
        } else {
          entry.npc = other;
          entry.distance = dist;
        }
        used++;
        nearby.push(entry);
        this.knownNPCs.add(other.id);
        const fam = this.familiarity.get(other.id) || 0;
        if (fam < 1) this.familiarity.set(other.id, Math.min(1, fam + 0.016));
      }
    }

    // Sort by distance
    nearby.sort((a, b) => a.distance - b.distance);
  }

  _updateStateMachine(dt, playerPos, allNPCs) {
    this.behaviorTimer -= dt;

    // Stationary staff (receptionists) never wander: if they somehow end up
    // idle / sitting / chatting they return to their post and resume working.
    if (this.isStationary && this.stationPosition && this.state !== NPC_STATES.REACTING) {
      if (this.state === NPC_STATES.IDLE || this.state === NPC_STATES.INTERACTING || this.state === NPC_STATES.SITTING) {
        if (this.state === NPC_STATES.INTERACTING) this._endInteraction();
        if (this.state === NPC_STATES.SITTING) this._leaveSeat();
        const dist = this.position.distanceTo(this.stationPosition);
        if (dist > 0.45) {
          this.targetPosition = this.stationPosition.clone();
          this._requestPath();
          if (this.state !== NPC_STATES.WALKING_TO_TARGET && dist < 1.0) {
            // Same nav cell as the post: just step back onto it
            this.position.copy(this.stationPosition);
            this._setState(NPC_STATES.WORKING);
          }
        } else {
          this._setState(NPC_STATES.WORKING);
        }
      }
    }

    switch (this.state) {
      case NPC_STATES.IDLE:
        this._updateIdle(dt, playerPos);
        break;
      case NPC_STATES.WALKING:
      case NPC_STATES.WALKING_TO_TARGET:
        this._updateWalking(dt);
        break;
      case NPC_STATES.INTERACTING:
        this._updateInteracting(dt);
        break;
      case NPC_STATES.SITTING:
        this._updateSitting(dt);
        break;
      case NPC_STATES.WORKING:
        this._updateWorking(dt);
        break;
      case NPC_STATES.REACTING:
        this._updateReacting(dt);
        break;
      case NPC_STATES.FLEEING:
        this._updateFleeing(dt, playerPos);
        break;
    }

    // Check for state transitions
    this._checkTransitions(dt, playerPos, allNPCs);
  }

  _updateIdle(dt, playerPos) {
    this.desiredSpeed = 0;

    // Pick a new idle behaviour every few seconds (look around, check phone, ...)
    if (this.behaviorTimer <= 0) {
      this.behaviorTimer = this.behaviorMin + Math.random() * (this.behaviorMax - this.behaviorMin);
      // Walking/standing NPCs use their ordered idle pool; drop sit_* here
      const all = (this.behaviorPool && this.behaviorPool.length) ? this.behaviorPool : (this.profile.idleBehaviors || ['look_around']);
      const standBehaviors = all.filter(b => !b.startsWith('sit_'));
      const behaviors = standBehaviors.length ? standBehaviors : all;
      this.currentBehavior = this._nextBehavior(behaviors);
      this._playBehaviorAnimation(this.currentBehavior);
    }

    // People notice and glance at the player when they come close
    if (this.distanceToPlayer < 4.5) {
      this.character.lookAt(playerPos, 0.4);
    } else if (this.distanceToPlayer < 9 && Math.random() < 0.02) {
      this.character.lookAt(playerPos, 2.5);
    }

    // Glance at nearby colleagues / visitors
    if (this.nearbyNPCs.length > 0 && Math.random() < 0.01) {
      const other = this.nearbyNPCs[0].npc;
      this.character.lookAt(other.position, 2.0);
    }

    // After dwelling for a bit, choose a new place to go and walk there
    this.wanderCooldown -= dt;
    if (this.wanderCooldown <= 0) {
      // Patients and visitors often rest on a lobby bench for a while
      if ((this.role === NPC_ROLES.PATIENT || this.role === NPC_ROLES.VISITOR) && Math.random() < 0.45) {
        if (this._goSitOnBench()) return;
      }
      if (this._pickWanderDestination()) {
        // Path found -> _requestPath switched us to WALKING_TO_TARGET
        return;
      }
      this.wanderCooldown = 1.5 + Math.random() * 2.5;
    }
  }

  // Walk to a free public bench and sit down when we get there
  _goSitOnBench() {
    const seats = this.navGraph.seats || [];
    const free = seats.filter(s => !s.taken);
    if (free.length === 0) return false;
    // Prefer a bench reasonably close, with some randomness
    free.sort((a, b) => Math.hypot(a.x - this.position.x, a.z - this.position.z) - Math.hypot(b.x - this.position.x, b.z - this.position.z));
    const pool = free.slice(0, Math.min(4, free.length));
    const seat = pool[Math.floor(Math.random() * pool.length)];
    const dist = Math.hypot(seat.approach.x - this.position.x, seat.approach.z - this.position.z);
    if (dist < 0.4 || dist > 34) return false;

    const path = this.navGraph.findPath(this.position.x, this.position.z, seat.approach.x, seat.approach.z);
    if (!path || path.length < 1) return false;
    // Reserve the bench while we walk over
    seat.taken = this;
    this.targetSeat = seat;
    this.targetPosition = new THREE.Vector3(seat.approach.x, 0, seat.approach.z);
    this.path = path;
    this.pathIndex = path.length > 1 ? 1 : 0;
    this._setState(NPC_STATES.WALKING_TO_TARGET);
    return true;
  }

  _leaveSeat() {
    if (this.targetSeat) {
      if (this.targetSeat.taken === this) this.targetSeat.taken = null;
      // Step off the bench onto the approach spot so we never stand in furniture
      if (this.sitting) {
        this.position.x = this.targetSeat.approach.x;
        this.position.z = this.targetSeat.approach.z;
      }
      this.targetSeat = null;
    }
    this.sitting = false;
    if (this.character && this.character.setSeatTop) this.character.setSeatTop(null);
  }

  _applySeatHeight(seat) {
    if (this.character && this.character.setSeatTop) {
      this.character.setSeatTop(seat && Number.isFinite(seat.seatY) ? seat.seatY : 0.48);
    }
  }

  _updateWalking(dt) {
    if (!this.path || this.pathIndex >= this.path.length) {
      this._arriveAtDestination();
      return;
    }

    // Face the player if they are right in front of us while passing by
    if (this.distanceToPlayer < 3.5) this.character.lookAt(this.playerPosRef, 0.3);

    // Peek at the next path node to cut corners smoothly
    let target = this.path[this.pathIndex];
    let dx = target.x - this.position.x;
    let dz = target.z - this.position.z;
    let dist = Math.hypot(dx, dz);

    // Advance through reached nodes (allows multi-node skipping on straight runs)
    let guard = 0;
    while (dist < 0.55 && guard++ < 4) {
      this.pathIndex++;
      if (this.pathIndex >= this.path.length) {
        this._arriveAtDestination();
        return;
      }
      target = this.path[this.pathIndex];
      dx = target.x - this.position.x;
      dz = target.z - this.position.z;
      dist = Math.hypot(dx, dz);
    }

    this.targetYaw = Math.atan2(dx, dz);
    this.yaw = dampAngle(this.yaw, this.targetYaw, 7, dt);
    // Slow down a little on the last step so arrival looks natural
    const remaining = this.path.length - 1 - this.pathIndex;
    const slow = remaining === 0 && dist < 1.1 ? 0.55 + 0.45 * (dist / 1.1) : 1;
    this.desiredSpeed = (this.profile.walkSpeed || 1.2) * slow;
  }

  _updateInteracting(dt) {
    this.desiredSpeed = 0;
    this.interactionTimer -= dt;

    // Face interaction target and make eye contact
    if (this.interactionTarget) {
      const targetPos = this.interactionTarget.position || this.interactionTarget;
      const dx = targetPos.x - this.position.x;
      const dz = targetPos.z - this.position.z;
      if (Math.hypot(dx, dz) > 0.05) {
        this.targetYaw = Math.atan2(dx, dz);
        this.yaw = dampAngle(this.yaw, this.targetYaw, 8, dt);
      }
      this.character.lookAt(targetPos, 0.5);

      // If the partner walked away or ended the chat, stop interacting
      if (this.interactionTarget._setState && this.interactionTarget.state !== NPC_STATES.INTERACTING) {
        this._endInteraction();
        return;
      }
    }

    if (this.interactionTimer <= 0) {
      this._endInteraction();
    }
  }

  _updateSitting(dt) {
    this.desiredSpeed = 0;
    // Seated people vary their activity: reading, phone, watching the room...
    if (this.behaviorTimer <= 0) {
      this.behaviorTimer = this.behaviorMin + 0.5 + Math.random() * (this.behaviorMax - this.behaviorMin);
      const pool = (this.sitBehaviorPool && this.sitBehaviorPool.length) ? this.sitBehaviorPool : ['sit_wait', 'sit_phone', 'sit_read'];
      this.currentBehavior = this._nextBehavior(pool);
      this._playBehaviorAnimation(this.currentBehavior);
    }
    // Seated people watch the room, glance at neighbours or look at the player
    if (this.distanceToPlayer < 5) {
      this.character.lookAt(this.playerPosRef, 0.4);
    } else if (Math.random() < 0.008) {
      if (this.nearbyNPCs.length > 0 && Math.random() < 0.5) {
        this.character.lookAt(this.nearbyNPCs[0].npc.position, 2.5);
      }
    }
    // Stand up and get on with the day after resting a while
    if (this.stateTimer > (this.sitDuration || 20)) {
      this.standUp();
    }
  }

  _updateWorking(dt) {
    this.desiredSpeed = 0;
    // Role-specific work behaviours, cycled in each member's own order
    if (this.behaviorTimer <= 0) {
      const workBehaviors = (this.behaviorPool && this.behaviorPool.length) ? this.behaviorPool : (this.profile.idleBehaviors || ['look_around']);
      this.currentBehavior = this._nextBehavior(workBehaviors);
      this.behaviorTimer = this.behaviorMin + Math.random() * (this.behaviorMax - this.behaviorMin);
      this._playBehaviorAnimation(this.currentBehavior);
    }

    // Staff acknowledge the player when they approach the desk / post
    if (this.distanceToPlayer < 6) {
      this.character.lookAt(this.playerPosRef, 0.5);
    } else if (this.nearbyNPCs.length > 0 && Math.random() < 0.01) {
      this.character.lookAt(this.nearbyNPCs[0].npc.position, 2.0);
    }

    // Stationary NPCs stay at their station (only relevant if displaced by API)
    if (this.stationPosition) {
      const dist = this.position.distanceTo(this.stationPosition);
      if (dist > 0.6) {
        this.targetPosition = this.stationPosition.clone();
        this._requestPath();
      }
    }
  }

  _updateReacting(dt) {
    this.desiredSpeed = 0;
    if (this.reactionQueue.length === 0) {
      this._setState(NPC_STATES.IDLE);
      return;
    }

    if (this.distanceToPlayer < 6) this.character.lookAt(this.playerPosRef, 0.4);

    const reaction = this.reactionQueue[0];
    reaction.timer -= dt;

    if (reaction.timer <= 0) {
      this.reactionQueue.shift();
      if (this.reactionQueue.length === 0) {
        this.behaviorTimer = 0;
        this.wanderCooldown = 1.5 + Math.random() * 3;
        this._setState(NPC_STATES.IDLE);
      }
    }
  }

  _updateFleeing(dt, playerPos) {
    // Run away from player
    const dx = this.position.x - playerPos.x;
    const dz = this.position.z - playerPos.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 15) {
      this._setState(NPC_STATES.IDLE);
      return;
    }

    this.targetYaw = Math.atan2(dx, dz);
    this.yaw = dampAngle(this.yaw, this.targetYaw, 10, dt);
    this.desiredSpeed = this.profile.runSpeed;
  }

  _checkTransitions(dt, playerPos, allNPCs) {
    // Player interaction: greet when the player walks up close
    if (this.distanceToPlayer < 2.6 && this.state === NPC_STATES.IDLE && this.reactionQueue.length === 0 && Math.random() < 0.006) {
      this._reactToPlayer('greet');
    }

    // NPC-NPC interaction: two idle people strike up a short conversation
    if (this.nearbyNPCs.length > 0 && this.state === NPC_STATES.IDLE && Math.random() < 0.0015) {
      for (const { npc: other, distance } of this.nearbyNPCs) {
        if (distance > 3.2) break;
        if ((other.state === NPC_STATES.IDLE || other.state === NPC_STATES.WORKING) && !other.interactionTarget && !other.isStationary && !other.targetSeat) {
          this._startInteraction(other);
          break;
        }
      }
    }

    // Reaction to events
    if (this.reactionQueue.length > 0 && this.state !== NPC_STATES.REACTING && this.state !== NPC_STATES.INTERACTING) {
      this._setState(NPC_STATES.REACTING);
    }

    // Energy management: walking is tiring, standing around recovers energy
    this.stress = Math.max(0, this.stress - dt * 0.05);
    if (this.speed > 0.25) {
      this.energy = Math.max(0.2, this.energy - dt * 0.0015);
    } else {
      this.energy = Math.min(1, this.energy + dt * 0.004);
    }
  }

  // Choose a plausible place to wander to based on role and current location
  _pickWanderDestination() {
    const here = this.navGraph.findNearestNode(this.position.x, this.position.z);
    const comp = here && this.navGraph.components ? this.navGraph.components[here.index] : -1;

    // Department staff stay inside their own room, moving between the desk,
    // beds, equipment and sinks instead of leaving the department empty.
    if (this.workArea) {
      for (let attempt = 0; attempt < 18; attempt++) {
        const candidate = this.navGraph.getRandomNodeInArea(this.workArea, comp);
        if (!candidate) continue;
        const d = Math.hypot(candidate.x - this.position.x, candidate.z - this.position.z);
        if (d > 1.6 && d < 11) {
          this.targetPosition = new THREE.Vector3(candidate.x, 0, candidate.z);
          this._requestPath();
          return this.state === NPC_STATES.WALKING_TO_TARGET;
        }
      }
      return false;
    }

    const ROLE_AREAS = {
      [NPC_ROLES.DOCTOR]: ['corridorA', 'corridorB', 'spine', 'reception', 'lobby'],
      [NPC_ROLES.NURSE]: ['corridorA', 'corridorB', 'spine', 'reception'],
      [NPC_ROLES.VISITOR]: ['lobby', 'reception', 'spine', 'entrance'],
      [NPC_ROLES.PATIENT]: ['lobby', 'reception', 'corridorA', 'corridorB', 'spine'],
      [NPC_ROLES.DELIVERY]: ['entrance', 'corridorA', 'corridorB', 'spine', 'reception'],
      [NPC_ROLES.CHEF]: ['lobby', 'spine', 'reception'],
      [NPC_ROLES.SECURITY]: ['entrance', 'lobby', 'reception', 'spine', 'corridorA', 'corridorB'],
      [NPC_ROLES.JANITOR]: ['corridorA', 'corridorB', 'lobby', 'spine', 'reception'],
    };
    const preferred = ROLE_AREAS[this.role] || ['lobby', 'spine'];
    const areas = [this.homeArea, ...preferred.filter(a => a !== this.homeArea)];
    let node = null;
    for (let attempt = 0; attempt < 18 && !node; attempt++) {
      // Spend most of the time around the assigned home area, sometimes roam
      const area = (Math.random() < 0.6 || areas.length === 1)
        ? areas[0]
        : areas[1 + Math.floor(Math.random() * (areas.length - 1))];
      const candidate = this.navGraph.getRandomNodeInArea(area, comp);
      if (!candidate) continue;
      const d = Math.hypot(candidate.x - this.position.x, candidate.z - this.position.z);
      if (d > 2.2 && d < 26) node = candidate;
    }
    if (!node) return false;

    this.targetPosition = new THREE.Vector3(node.x, 0, node.z);
    this._requestPath();
    return this.state === NPC_STATES.WALKING_TO_TARGET;
  }

  _updateMovement(dt, allNPCs) {
    const walking = this.state === NPC_STATES.WALKING || this.state === NPC_STATES.WALKING_TO_TARGET || this.state === NPC_STATES.FLEEING;
    if (!walking) this.desiredSpeed = 0;

    // Speed smoothing
    this.speed = damp(this.speed, this.desiredSpeed, 5, dt);

    // Move
    if (this.speed > 0.05) {
      const moveX = Math.sin(this.yaw) * this.speed * dt;
      const moveZ = Math.cos(this.yaw) * this.speed * dt;

      // Collision avoidance with other NPCs
      let avoidX = 0, avoidZ = 0;
      for (const other of allNPCs) {
        if (other === this) continue;
        const d = this.position.distanceTo(other.position);
        if (d < 1.2 && d > 0.01) {
          const fx = (this.position.x - other.position.x) / d;
          const fz = (this.position.z - other.position.z) / d;
          avoidX += fx * (1.2 - d) * 2;
          avoidZ += fz * (1.2 - d) * 2;
        }
      }

      // Collision with environment
      const nextX = this.position.x + moveX + avoidX * dt;
      const nextZ = this.position.z + moveZ + avoidZ * dt;

      if (this._canMoveTo(nextX, nextZ)) {
        this.position.x = nextX;
        this.position.z = nextZ;
      } else {
        // Try sliding along each axis
        if (this._canMoveTo(this.position.x + moveX, this.position.z)) {
          this.position.x += moveX;
        } else if (this._canMoveTo(this.position.x, this.position.z + moveZ)) {
          this.position.z += moveZ;
        }
      }

      // Progress watchdog: if we are "walking" but not actually getting anywhere
      // (blocked by furniture/another NPC), re-path at most twice, then give up
      // and dwell for a moment instead of jogging on the spot forever.
      if (!this._progressPos) this._progressPos = this.position.clone();
      this._progressTimer = (this._progressTimer || 0) + dt;
      if (this._progressTimer >= 1.2) {
        const moved = Math.hypot(this.position.x - this._progressPos.x, this.position.z - this._progressPos.z);
        this._progressPos.copy(this.position);
        this._progressTimer = 0;
        if (moved < 0.2) {
          this._strikes = (this._strikes || 0) + 1;
          if (this._strikes >= 2) {
            this._strikes = 0;
            this.path = null;
            this.targetPosition = null;
            this.desiredSpeed = 0;
            this.speed = 0;
            this.behaviorTimer = 0;
            this.wanderCooldown = 1.5 + Math.random() * 3;
            // Give up any bench we were walking to
            if (this.targetSeat && !this.sitting) {
              if (this.targetSeat.taken === this) this.targetSeat.taken = null;
              this.targetSeat = null;
            }
            if (this.state === NPC_STATES.WALKING || this.state === NPC_STATES.WALKING_TO_TARGET) {
              this._setState(NPC_STATES.IDLE);
            }
            return;
          }
          this._requestPath();
        } else {
          this._strikes = 0;
        }
      }
    } else {
      this.desiredSpeed = 0;
      this._progressTimer = 0;
      this._strikes = 0;
    }
  }

  _canMoveTo(x, z) {
    // Use the exact same occupancy grid as the pathfinder so paths and runtime
    // collision never disagree (which would make NPCs walk on the spot).
    if (this.navGraph && this.navGraph.blockedGrid) {
      return !this.navGraph._cellBlocked(x, z);
    }
    for (const box of this.env.boxes) {
      if (box.type === 'wall' || box.type === 'furniture') {
        if (x > box.minX - 0.25 && x < box.maxX + 0.25 &&
            z > box.minZ - 0.25 && z < box.maxZ + 0.25) {
          return false;
        }
      }
    }
    return true;
  }

  _updateAnimation(dt) {
    // Determine animation based on state and speed
    let targetAnim = 'idle';

    if (this.state === NPC_STATES.WALKING || this.state === NPC_STATES.WALKING_TO_TARGET || this.state === NPC_STATES.FLEEING) {
      const fast = this.state === NPC_STATES.FLEEING || this.speed > this.profile.walkSpeed * 1.45;
      targetAnim = fast ? 'run' : 'walk';
    } else if (this.state === NPC_STATES.REACTING && this.reactionQueue.length > 0) {
      targetAnim = this.reactionQueue[0].anim || 'idle';
    } else if (this.state === NPC_STATES.INTERACTING) {
      targetAnim = 'talk';
    } else if (this.state === NPC_STATES.SITTING) {
      targetAnim = this.currentBehavior ? this._behaviorToAnimation(this.currentBehavior) : 'sit_wait';
    } else if (this.currentBehavior) {
      targetAnim = this._behaviorToAnimation(this.currentBehavior);
    }

    if (targetAnim !== this.currentAnim) {
      this.character.crossfadeTo(targetAnim, this.animBlendTime);
      this.currentAnim = targetAnim;
    }

    // Keep stride cadence in sync with actual ground speed
    if (this.currentAnim === 'walk' || this.currentAnim === 'run' || this.currentAnim === 'idle') {
      const action = this.character.currentAction;
      if (action && action.setEffectiveTimeScale) {
        if (this.currentAnim === 'walk') {
          action.setEffectiveTimeScale(THREE.MathUtils.clamp(this.speed / (this.profile.walkSpeed || 1.2), 0.5, 2.0));
        } else if (this.currentAnim === 'run') {
          action.setEffectiveTimeScale(THREE.MathUtils.clamp(this.speed / (this.profile.runSpeed || 3), 0.7, 1.8));
        } else {
          action.setEffectiveTimeScale(1);
        }
      }
    }
  }

  _behaviorToAnimation(behavior) {
    const map = {
      // Reception / paperwork
      'type': 'type',
      'phone': 'phone',
      'look_at_visitor': 'look_around',
      'organize_papers': 'write',
      'greet': 'wave',
      'check_in': 'type',
      // Clinical / general staff
      'check_clipboard': 'read',
      'check_watch': 'check_watch',
      'look_around': 'look_around',
      'stethoscope_check': 'examine',
      'adjust_uniform': 'adjust',
      'sanitize_hands': 'sanitize',
      'examine': 'examine',
      'write_notes': 'write',
      'write': 'write',
      'assist': 'examine',
      'push_cart': 'carry',
      'talk': 'talk',
      'machine': 'machine',
      'eye_exam': 'eye_exam',
      'skin_exam': 'skin_exam',
      'reflex': 'reflex',
      'microscope': 'microscope',
      'lab_check': 'lab_check',
      'dispense': 'dispense',
      'weigh': 'weigh',
      'think': 'think',
      'point': 'point',
      'drink': 'drink',
      'stretch': 'stretch',
      // Patients / visitors
      'wait_check_watch': 'check_watch',
      'check_phone': 'phone',
      'read': 'read',
      'cough': 'cough',
      'look_worried': 'worry',
      'sit_hold_arm': 'sit_wait',
      'sit_phone': 'sit_phone',
      'sit_read': 'sit_read',
      'sit_wait': 'sit_wait',
      'sit_talk': 'sit_talk',
      // Delivery / chef / security / janitor
      'carry_box': 'carry',
      'deliver': 'dispense',
      'get_signature': 'write',
      'adjust_box': 'carry',
      'taste_spoon': 'taste',
      'wipe_hands': 'sanitize',
      'check_recipe': 'read',
      'cook': 'cook',
      'plate_food': 'dispense',
      'cross_arms': 'fold_arms',
      'scan_area': 'look_around',
      'adjust_belt': 'adjust',
      'radio_check': 'radio',
      'direct': 'point',
      'check_badge': 'look_around',
      'escort': 'point',
      'lean_mop': 'mop',
      'wipe_brow': 'think',
      'clean': 'mop',
      'empty_trash': 'carry',
      'mop': 'mop',
    };
    return map[behavior] || 'idle';
  }

  _playBehaviorAnimation(behavior) {
    const anim = this._behaviorToAnimation(behavior);
    this.character.crossfadeTo(anim, 0.3);
  }

  _setState(newState, data = {}) {
    if (this.state === newState) return;
    this.previousState = this.state;
    this.state = newState;
    this.stateTimer = 0;
    this.stateData = data;
    if (newState !== NPC_STATES.WALKING && newState !== NPC_STATES.WALKING_TO_TARGET && newState !== NPC_STATES.FLEEING) {
      this.desiredSpeed = 0;
    }
    if (newState !== NPC_STATES.WALKING_TO_TARGET) {
      this.path = null;
      this.pathIndex = 0;
    }
  }

  _requestPath() {
    if (!this.targetPosition) return;
    const path = this.navGraph.findPath(
      this.position.x, this.position.z,
      this.targetPosition.x, this.targetPosition.z
    );
    if (path && path.length > 1) {
      this.path = path;
      this.pathIndex = 1; // node 0 is where we already are
      this._setState(NPC_STATES.WALKING_TO_TARGET);
    } else {
      // No route: stay put and try again later
      this.path = null;
      this.targetPosition = null;
      if (this.state === NPC_STATES.IDLE) this.wanderCooldown = 2 + Math.random() * 3;
    }
  }

  _arriveAtDestination() {
    this.path = null;
    this.pathIndex = 0;
    this.desiredSpeed = 0;
    this.speed = 0;
    this.targetPosition = null;

    if (this.state !== NPC_STATES.WALKING_TO_TARGET && this.state !== NPC_STATES.WALKING) return;

    if (this.targetSeat) {
      // Sit down on the reserved bench
      const seat = this.targetSeat;
      this.sitting = true;
      this.position.x = seat.x;
      this.position.z = seat.z;
      this.yaw = seat.yaw;
      this.targetYaw = seat.yaw;
      this.character.root.position.copy(this.position);
      this.character.root.rotation.y = this.yaw;
      this._setState(NPC_STATES.SITTING);
      this.stateTimer = 0;
      this.sitDuration = 14 + Math.random() * 14;
      this._applySeatHeight(seat);
      this.character.crossfadeTo('sit', 0.4);
      this.currentAnim = 'sit';
      this.behaviorTimer = 0;
      return;
    }

    if (this.isStationary) {
      this._setState(NPC_STATES.WORKING);
      this.behaviorTimer = 0;
      return;
    }

    this._setState(NPC_STATES.IDLE);
    // Dwell for a while before wandering off again (patients/visitors linger longer)
    const longDwell = this.role === NPC_ROLES.PATIENT || this.role === NPC_ROLES.VISITOR;
    this.wanderCooldown = longDwell ? 4 + Math.random() * 8 : 1.5 + Math.random() * 5;
    this.behaviorTimer = 0;
  }

  _startInteraction(otherNPC) {
    if (otherNPC === this || otherNPC.state === NPC_STATES.REACTING) return;
    this.interactionTarget = otherNPC;
    this.interactionTimer = 3 + Math.random() * 4;
    this._setState(NPC_STATES.INTERACTING);

    // Mutual interaction
    otherNPC.interactionTarget = this;
    otherNPC.interactionTimer = this.interactionTimer;
    otherNPC._setState(NPC_STATES.INTERACTING);

    // Play talk animation
    this.character.crossfadeTo('talk', 0.3);
    otherNPC.character.crossfadeTo('talk', 0.3);

    // Increase familiarity
    const fam = this.familiarity.get(otherNPC.id) || 0;
    this.familiarity.set(otherNPC.id, Math.min(1, fam + 0.1));
  }

  _endInteraction() {
    this.interactionTarget = null;
    this.interactionTimer = 0;
    if (this.state === NPC_STATES.INTERACTING) {
      this._setState(NPC_STATES.IDLE);
      this.wanderCooldown = 2 + Math.random() * 5;
      this.behaviorTimer = 0;
    }
  }

  _reactToPlayer(type) {
    const reactions = {
      greet: { anim: 'wave', duration: 2.2 },
      happy: { anim: 'react_happy', duration: 3 },
      surprise: { anim: 'react_surprise', duration: 2 },
      shy: { anim: 'react_shy', duration: 2.5 },
    };

    const reaction = reactions[type] || reactions.greet;
    if (this.reactionQueue.length === 0) {
      this.reactionQueue.push({
        type,
        anim: reaction.anim,
        timer: reaction.duration,
      });
    }
    this._setState(NPC_STATES.REACTING);
    this.lastPlayerInteraction = Date.now();
  }

  _findPlaceToSit() {
    return this._goSitOnBench();
  }

  // Public API
  walkTo(x, z) {
    this.targetPosition = new THREE.Vector3(x, 0, z);
    this._requestPath();
  }

  sitDown() {
    this._leaveSeat();
    this._applySeatHeight({ seatY: 0.48 });
    this._setState(NPC_STATES.SITTING);
    this.character.crossfadeTo('sit', 0.4);
  }

  standUp() {
    this._leaveSeat();
    this._setState(this.isStationary ? NPC_STATES.WORKING : NPC_STATES.IDLE);
    this.wanderCooldown = 1.5 + Math.random() * 3;
    this.behaviorTimer = 0;
    this.character.crossfadeTo('idle', 0.4);
  }

  react(type) {
    this._reactToPlayer(type);
  }

  getPosition() {
    return this.position.clone();
  }

  getState() {
    return {
      id: this.id,
      name: this.name,
      role: this.role,
      gender: this.gender,
      persona: this.persona,
      thought: this.thought,
      mind: { energy: +this.mind.energy.toFixed(2), patience: +this.mind.patience.toFixed(2), friendliness: +this.mind.friendliness.toFixed(2), focus: +this.mind.focus.toFixed(2), stress: +this.mind.stress.toFixed(2) },
      state: this.state,
      area: this.homeArea,
      department: this.department,
      workArea: this.workArea,
      behavior: this.currentBehavior,
      position: this.position.clone(),
      yaw: this.yaw,
      speed: this.speed,
      currentAnim: this.currentAnim,
      mood: this.mood,
      stress: this.stress,
      energy: this.energy,
    };
  }

  dispose() {
    this.character.dispose();
  }
}

// ============================================================================
// ENHANCED NPC SYSTEM
// ============================================================================

export class EnhancedNPCSystem {
  constructor(scene, env, data, countBudget = 1) {
    this.scene = scene;
    this.env = env;
    this.data = data;
    // Population scale for weaker machines (1 = full cast).
    this.countBudget = countBudget;
    this.npcs = [];
    this.navGraph = null;
    this.group = new THREE.Group();
    this.group.name = 'ENHANCED_NPCS';
    scene.add(this.group);

    this.playerPos = new THREE.Vector3();
    this.initialized = false;
    this.spawnConfig = this._createSpawnConfig();

    // Soft blob contact shadows keep characters visually planted on the tiled
    // floor even when the shadow map is disabled on low-end machines.
    this._shadowMesh = null;
    this._shadowDummy = new THREE.Object3D();
  }

  _initContactShadows() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(10,20,22,0.95)');
    grad.addColorStop(0.55, 'rgba(10,20,22,0.5)');
    grad.addColorStop(1, 'rgba(10,20,22,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const geo = new THREE.PlaneGeometry(1.2, 1.2);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0.52, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const inst = new THREE.InstancedMesh(geo, mat, 128);
    inst.name = 'NPC_CONTACT_SHADOWS';
    inst.renderOrder = 1;
    inst.frustumCulled = false;
    inst.count = 0;
    this.scene.add(inst);
    this._shadowMesh = inst;
  }

  _updateContactShadows(playerPos) {
    if (!this._shadowMesh) this._initContactShadows();
    const inst = this._shadowMesh;
    const d = this._shadowDummy;
    let idx = 0;
    const cap = inst.instanceMatrix.count;
    const put = (x, z, s) => {
      if (idx >= cap) return;
      d.position.set(x, 0.012, z);
      d.scale.set(s, 1, s);
      d.updateMatrix();
      inst.setMatrixAt(idx++, d.matrix);
    };
    if (playerPos) put(playerPos.x, playerPos.z, 0.82);
    for (const npc of this.npcs) {
      const root = npc.character && npc.character.root;
      if (!root || !root.visible) continue;
      const p = root.position;
      const isChild = /child/i.test(npc.role || '') || (npc.character && npc.character.modelName && /Child/i.test(npc.character.modelName));
      const s = npc.state === 'sitting' ? 0.66 : (isChild ? 0.5 : 0.74);
      put(p.x, p.z, s);
    }
    inst.count = idx;
    inst.instanceMatrix.needsUpdate = true;
  }

  async initialize() {
    console.log('EnhancedNPCSystem: Starting initialization...');
    
    // Wait for meshopt decoder to be ready
    console.log('EnhancedNPCSystem: Waiting for meshopt decoder...');
    await meshoptReady;
    console.log('EnhancedNPCSystem: Meshopt decoder ready');
    
    // Build navigation graph
    console.log('EnhancedNPCSystem: Building navigation graph...');
    this.navGraph = new NavGraph(this.env, this.data);
    console.log(`EnhancedNPCSystem: NavGraph built with ${this.navGraph.nodes.length} nodes`);

    // Preload character models
    console.log('EnhancedNPCSystem: Preloading character models...');
    await this._preloadCharacters();
    console.log('EnhancedNPCSystem: Character models preloaded');

    // Spawn NPCs
    console.log('EnhancedNPCSystem: Spawning NPCs...');
    await this._spawnNPCs();
    console.log(`EnhancedNPCSystem: Spawned ${this.npcs.length} NPCs`);

    this.initialized = true;
    console.log(`EnhancedNPCSystem initialized with ${this.npcs.length} NPCs`);
  }

  async _preloadCharacters() {
    const roles = Object.keys(NPC_ROLES).map(k => NPC_ROLES[k]);
    console.log('EnhancedNPCSystem: Preloading roles:', roles);
    await Promise.all(roles.map(role => characterLoader.preloadRole(role)));
    console.log('EnhancedNPCSystem: All roles preloaded');
  }

  _createSpawnConfig() {
    // Every public zone (entrance, lobby, reception, spine, corridor A/B) gets
    // residents, and all 12 departments get their own doctor + clinical staff.
    // Each entry/member has a distinct ordered behavior pool so the whole
    // hospital feels alive and nobody repeats the same action at once.
    const configs = [];

    // ---- Receptionists behind the real west/east counters -----------------
    configs.push({
      role: NPC_ROLES.RECEPTIONIST, count: 2, area: 'reception',
      stationary: true, behaviorMin: 2.6, behaviorMax: 4.2,
      positions: [
        {
          x: -7.0, z: 10.4, yaw: 0,
          name: 'Alex',
          behaviorOffset: 0,
          behaviors: ['type', 'phone', 'organize_papers', 'look_at_visitor', 'check_in', 'greet'],
          sitBehaviors: ['sit_phone', 'sit_wait', 'sit_read', 'sit_talk'],
        },
        {
          x: 7.0, z: 10.4, yaw: 0,
          name: 'Jordan',
          behaviorOffset: 1,
          behaviors: ['phone', 'organize_papers', 'check_in', 'type', 'look_at_visitor', 'greet'],
          sitBehaviors: ['sit_read', 'sit_talk', 'sit_phone', 'sit_wait'],
        },
      ],
    });

    // ---- One doctor for every department ----------------------------------
    const doctors = [
      { code: 'GM',    label: 'General Medicine',        near: [-26.25, -22.0], variant: 0,
        behaviors: ['examine', 'stethoscope_check', 'write_notes', 'check_clipboard', 'sanitize_hands', 'look_around'] },
      { code: 'CARD',  label: 'Cardiology',              near: [-8.35, -23.0],  variant: 1,
        behaviors: ['machine', 'examine', 'stethoscope_check', 'read', 'write_notes', 'sanitize_hands'] },
      { code: 'DERM',  label: 'Dermatology',             near: [13.15, -23.0],  variant: 2,
        behaviors: ['skin_exam', 'examine', 'read', 'write_notes', 'look_around', 'sanitize_hands'] },
      { code: 'OPHT',  label: 'Ophthalmology',           near: [28.65, -23.0],  variant: 3,
        behaviors: ['eye_exam', 'examine', 'read', 'dispense', 'write_notes', 'sanitize_hands'] },
      { code: 'ORTH',  label: 'Orthopaedics',            near: [-28.65, -8.0],  variant: 4,
        behaviors: ['reflex', 'examine', 'read', 'point', 'write_notes', 'sanitize_hands'] },
      { code: 'PAED',  label: 'Paediatrics',             near: [-13.15, -8.0],  variant: 5,
        behaviors: ['weigh', 'examine', 'check_clipboard', 'look_around', 'write_notes', 'sanitize_hands'] },
      { code: 'NEURO', label: 'Neurology',               near: [8.35, -8.0],    variant: 0,
        behaviors: ['reflex', 'machine', 'examine', 'think', 'write_notes', 'sanitize_hands'] },
      { code: 'ENT',   label: 'ENT',                     near: [23.85, -8.0],   variant: 1,
        behaviors: ['microscope', 'eye_exam', 'examine', 'read', 'write_notes', 'sanitize_hands'] },
      { code: 'PHAR',  label: 'Pharmacy',                near: [-27.5, 5.0],    variant: 2,
        behaviors: ['dispense', 'read', 'check_clipboard', 'type', 'look_around', 'sanitize_hands'] },
      { code: 'PATH',  label: 'Pathology Laboratory',    near: [-9.35, 5.5],    variant: 3,
        behaviors: ['microscope', 'lab_check', 'machine', 'write_notes', 'sanitize_hands', 'check_watch'] },
      { code: 'BILL',  label: 'Billing',                 near: [14.75, 5.0],    variant: 4,
        behaviors: ['type', 'phone', 'write', 'organize_papers', 'look_at_visitor', 'look_around'] },
      { code: 'IMAG',  label: 'Imaging',                 near: [20.35, 4.5],    variant: 5,
        behaviors: ['machine', 'examine', 'point', 'write_notes', 'look_around', 'think'] },
    ];
    for (const d of doctors) {
      configs.push({
        role: NPC_ROLES.DOCTOR, count: 1, area: 'dept_' + d.code,
        department: d.code, deptLabel: d.label, near: d.near, variant: d.variant,
        behaviorMin: 3.2, behaviorMax: 5.2,
        behaviors: d.behaviors,
        sitBehaviors: ['sit_wait', 'sit_read', 'sit_phone', 'sit_talk'],
      });
    }

    // ---- Waiting queue patients outside every department ------------------
    const deptInfo = {};
    (this.data && this.data.departments || []).forEach((x) => { deptInfo[x.code] = x; });
    const queueAreaFor = (z) => (z <= -13.9 ? 'corridorA' : (z <= -0.9 ? 'corridorB' : 'lobby'));
    for (const d of doctors) {
      const info = deptInfo[d.code];
      if (!info) continue;
      const side = info.doorZ >= info.cz ? 1 : -1;
      const queueZ = info.doorZ + side * 1.65;
      const offset = (d.variant % 2 === 0) ? -1.45 : 1.45;
      configs.push({
        role: NPC_ROLES.PATIENT, count: 1, area: queueAreaFor(queueZ),
        near: [info.cx + offset, queueZ],
        yaw: info.cz > queueZ ? Math.PI : 0,
        variant: d.variant, behaviorOffset: d.variant % 4, behaviorMin: 3.4, behaviorMax: 5.6,
        behaviors: ['look_worried', 'check_phone', 'cough', 'look_around', 'read', 'check_watch'],
        sitBehaviors: ['sit_wait', 'sit_phone', 'sit_read', 'sit_talk'],
      });
    }

    // ---- Extra clinical staff inside departments --------------------------
    configs.push(
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'dept_GM', department: 'GM',
        near: [-21.0, -21.5], variant: 1, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['assist', 'check_clipboard', 'sanitize_hands', 'look_around', 'examine'],
      },
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'dept_NEURO', department: 'NEURO',
        near: [14.0, -7.5], variant: 3, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['assist', 'machine', 'check_clipboard', 'reflex', 'sanitize_hands'],
      },
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'dept_PHAR', department: 'PHAR',
        near: [-22.0, 4.0], variant: 0, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['dispense', 'read', 'check_clipboard', 'sanitize_hands', 'look_around'],
      },
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'dept_PATH', department: 'PATH',
        near: [-5.5, 4.5], variant: 2, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['lab_check', 'microscope', 'check_clipboard', 'sanitize_hands'],
      },
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'dept_CARD', department: 'CARD',
        near: [-15.0, -24.2], variant: 2, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['assist', 'machine', 'sanitize_hands', 'check_clipboard', 'adjust_uniform', 'look_around'],
      },
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'dept_ORTH', department: 'ORTH',
        near: [-20.5, -7.2], variant: 3, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['assist', 'examine', 'point', 'check_clipboard', 'stretch', 'sanitize_hands'],
      },
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'dept_PAED', department: 'PAED',
        near: [-6.5, -5.5], variant: 4, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['weigh', 'assist', 'look_around', 'check_clipboard', 'sanitize_hands', 'adjust_uniform'],
      },
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'dept_IMAG', department: 'IMAG',
        near: [28.85, 4.2], variant: 0, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['assist', 'machine', 'point', 'check_clipboard', 'sanitize_hands', 'adjust_uniform'],
      },
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'dept_PHAR', department: 'PHAR',
        near: [-20.6, 3.0], variant: 0, behaviorMin: 3.4, behaviorMax: 5.4,
        behaviors: ['check_phone', 'look_around', 'check_watch', 'cough', 'look_worried', 'read'],
        sitBehaviors: ['sit_wait', 'sit_phone', 'sit_read', 'sit_talk'],
      },
    );

    // ---- Reception queue / directory --------------------------------------
    configs.push(
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'reception', near: [-7.0, 13.3], yaw: Math.PI,
        variant: 0, behaviorOffset: 0, behaviorMin: 3.4, behaviorMax: 5.6,
        behaviors: ['check_phone', 'look_around', 'wait_check_watch', 'phone', 'read'],
        sitBehaviors: ['sit_phone', 'sit_wait', 'sit_read', 'sit_talk'],
      },
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'reception', near: [7.0, 13.3], yaw: Math.PI,
        variant: 1, behaviorOffset: 2, behaviorMin: 3.2, behaviorMax: 5.2,
        behaviors: ['read', 'check_watch', 'phone', 'look_around', 'stretch'],
        sitBehaviors: ['sit_read', 'sit_phone', 'sit_wait', 'sit_talk'],
      },
    );

    // ---- Central spine -----------------------------------------------------
    configs.push(
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'spine', near: [0.0, 9.5],
        variant: 1, behaviorOffset: 2, behaviorMin: 2.8, behaviorMax: 4.6,
        behaviors: ['push_cart', 'check_clipboard', 'sanitize_hands', 'adjust_uniform', 'look_around', 'talk'],
      },
      {
        role: NPC_ROLES.DELIVERY, count: 1, area: 'spine', near: [0.0, 5.5],
        variant: 0, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['carry_box', 'deliver', 'get_signature', 'check_clipboard', 'phone', 'adjust_box'],
      },
    );

    // ---- Entrance ----------------------------------------------------------
    configs.push(
      {
        role: NPC_ROLES.SECURITY, count: 1, area: 'entrance', stationary: true,
        near: [1.4, 19.4], yaw: 0, variant: 0, behaviorMin: 2.8, behaviorMax: 4.6,
        behaviors: ['cross_arms', 'scan_area', 'radio_check', 'adjust_belt', 'direct', 'check_badge'],
        sitBehaviors: ['sit_wait', 'sit_talk', 'sit_phone', 'sit_read'],
      },
      {
        role: NPC_ROLES.SECURITY, count: 1, area: 'entrance', near: [-2.0, 19.2],
        variant: 1, behaviorOffset: 2, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['scan_area', 'adjust_belt', 'radio_check', 'cross_arms', 'point', 'look_around'],
        sitBehaviors: ['sit_talk', 'sit_wait', 'sit_phone', 'sit_read'],
      },
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'entrance', near: [2.6, 19.4],
        variant: 2, behaviorMin: 3.2, behaviorMax: 5.3,
        behaviors: ['look_around', 'phone', 'adjust_uniform', 'check_watch', 'stretch'],
        sitBehaviors: ['sit_wait', 'sit_phone', 'sit_read', 'sit_talk'],
      },
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'entrance', near: [-3.4, 19.6],
        variant: 3, behaviorOffset: 3, behaviorMin: 3.4, behaviorMax: 5.5,
        behaviors: ['read', 'phone', 'stretch', 'look_around', 'check_watch'],
        sitBehaviors: ['sit_read', 'sit_talk', 'sit_wait', 'sit_phone'],
      },
    );

    // ---- Lobby: seated patients, visitors, chef and janitor ---------------
    configs.push(
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'lobby', seat: true, seatArea: ['lobby'],
        variant: 0, behaviorOffset: 0, behaviorMin: 3.4, behaviorMax: 5.6,
        behaviors: ['check_phone', 'look_worried', 'cough', 'look_around', 'read'],
        sitBehaviors: ['sit_wait', 'sit_phone', 'sit_read', 'sit_talk'],
      },
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'lobby', seat: true, seatArea: ['lobby'],
        variant: 1, behaviorOffset: 2, behaviorMin: 3.4, behaviorMax: 5.6,
        behaviors: ['check_watch', 'look_around', 'cough', 'phone', 'read'],
        sitBehaviors: ['sit_read', 'sit_wait', 'sit_talk', 'sit_phone'],
      },
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'lobby', seat: true, seatArea: ['lobby'],
        variant: 0, behaviorOffset: 1, behaviorMin: 3.4, behaviorMax: 5.4,
        behaviors: ['phone', 'look_around', 'check_watch', 'read', 'stretch'],
        sitBehaviors: ['sit_phone', 'sit_wait', 'sit_read', 'sit_talk'],
      },
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'lobby', near: [-14.0, 15.2], yaw: 0,
        variant: 1, behaviorOffset: 3, behaviorMin: 3.2, behaviorMax: 5.2,
        behaviors: ['phone', 'look_around', 'wait_check_watch', 'stretch', 'read'],
        sitBehaviors: ['sit_wait', 'sit_phone', 'sit_read', 'sit_talk'],
      },
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'lobby', near: [4.0, 15.2],
        variant: 4, behaviorOffset: 1, behaviorMin: 3.2, behaviorMax: 5.0,
        behaviors: ['look_worried', 'cough', 'check_phone', 'look_around', 'read'],
        sitBehaviors: ['sit_talk', 'sit_wait', 'sit_phone', 'sit_read'],
      },
      {
        role: NPC_ROLES.CHEF, count: 1, area: 'lobby', near: [14.5, 14.6],
        variant: 0, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['taste_spoon', 'wipe_hands', 'check_recipe', 'cook', 'plate_food', 'look_around'],
        sitBehaviors: ['sit_wait', 'sit_talk', 'sit_phone', 'sit_read'],
      },
      {
        role: NPC_ROLES.JANITOR, count: 1, area: 'lobby', near: [-14.8, 14.6],
        variant: 0, behaviorMin: 3.2, behaviorMax: 5.0,
        behaviors: ['lean_mop', 'wipe_brow', 'scan_area', 'check_watch', 'stretch', 'drink'],
        sitBehaviors: ['sit_wait', 'sit_read', 'sit_phone', 'sit_talk'],
      },
    );

    // ---- Extra seated patients and visitors waiting in the lobby ----------
    configs.push(
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'lobby', seat: true, seatArea: ['lobby'],
        variant: 5, behaviorOffset: 1, behaviorMin: 3.4, behaviorMax: 5.6,
        behaviors: ['check_phone', 'cough', 'look_around', 'read'],
        sitBehaviors: ['sit_wait', 'sit_phone', 'sit_read', 'sit_talk'],
      },
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'lobby', seat: true, seatArea: ['lobby'],
        variant: 3, behaviorOffset: 2, behaviorMin: 3.6, behaviorMax: 5.6,
        behaviors: ['check_phone', 'look_around', 'read', 'stretch'],
        sitBehaviors: ['sit_read', 'sit_wait', 'sit_phone', 'sit_talk'],
      },
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'lobby', seat: true, seatArea: ['lobby'],
        variant: 2, behaviorOffset: 3, behaviorMin: 3.4, behaviorMax: 5.4,
        behaviors: ['look_worried', 'check_watch', 'cough', 'look_around'],
        sitBehaviors: ['sit_talk', 'sit_wait', 'sit_phone', 'sit_read'],
      },
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'lobby', seat: true, seatArea: ['lobby'],
        variant: 5, behaviorOffset: 0, behaviorMin: 3.4, behaviorMax: 5.5,
        behaviors: ['phone', 'read', 'look_around', 'check_watch'],
        sitBehaviors: ['sit_phone', 'sit_read', 'sit_wait', 'sit_talk'],
      },
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'corridorA', seat: true, seatArea: ['corridorA'],
        variant: 6, behaviorOffset: 2, behaviorMin: 3.4, behaviorMax: 5.4,
        behaviors: ['cough', 'check_phone', 'look_worried', 'look_around'],
        sitBehaviors: ['sit_read', 'sit_wait', 'sit_phone', 'sit_talk'],
      },
    );

    // ---- Corridor A (between south department row & corridor) -------------
    configs.push(
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'corridorA', near: [-10.0, -15.5],
        variant: 1, behaviorOffset: 1, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['push_cart', 'assist', 'sanitize_hands', 'adjust_uniform', 'look_around', 'check_clipboard'],
      },
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'corridorA', seat: true, seatArea: ['corridorA'],
        variant: 2, behaviorOffset: 1, behaviorMin: 3.4, behaviorMax: 5.5,
        behaviors: ['look_worried', 'check_phone', 'cough', 'read', 'look_around'],
        sitBehaviors: ['sit_wait', 'sit_read', 'sit_phone', 'sit_talk'],
      },
    );

    // ---- Corridor B (between north department row & lobby) ----------------
    configs.push(
      {
        role: NPC_ROLES.NURSE, count: 1, area: 'corridorB', near: [10.0, -2.5],
        variant: 4, behaviorOffset: 2, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['push_cart', 'machine', 'check_clipboard', 'sanitize_hands', 'look_around', 'adjust_uniform'],
      },
      {
        role: NPC_ROLES.DELIVERY, count: 1, area: 'corridorB', near: [-10.0, -2.5],
        variant: 0, behaviorOffset: 2, behaviorMin: 3.0, behaviorMax: 4.8,
        behaviors: ['carry_box', 'deliver', 'get_signature', 'check_phone', 'adjust_box', 'look_around'],
      },
      {
        role: NPC_ROLES.VISITOR, count: 1, area: 'corridorB', seat: true, seatArea: ['corridorB'],
        variant: 4, behaviorOffset: 2, behaviorMin: 3.4, behaviorMax: 5.5,
        behaviors: ['phone', 'look_around', 'check_watch', 'read', 'talk'],
        sitBehaviors: ['sit_talk', 'sit_phone', 'sit_wait', 'sit_read'],
      },
      {
        role: NPC_ROLES.PATIENT, count: 1, area: 'corridorB', seat: true, seatArea: ['corridorB'],
        variant: 3, behaviorOffset: 1, behaviorMin: 3.4, behaviorMax: 5.5,
        behaviors: ['check_watch', 'look_worried', 'cough', 'phone', 'look_around'],
        sitBehaviors: ['sit_read', 'sit_wait', 'sit_phone', 'sit_talk'],
      },
    );

    // Weaker machines get a lighter crowd: fewer roaming staff/patients means
    // fewer skinned meshes and less AI per frame, at almost no visual cost.
    // Core characters (stationary reception/security, per-department doctors,
    // nurses and patients, chef, janitor) stay; anonymous wanderers are sampled
    // down (~1 in 4 on a 4-core laptop) so the crowd really shrinks from ~61 to
    // ~34 instead of every single-count config being kept at Math.max(1, ...).
    if (this.countBudget < 1) {
      const keepEvery = Math.max(2, Math.round(1 / Math.max(0.12, this.countBudget * 0.45)));
      let anonymousIndex = 0;
      const kept = [];
      for (const c of configs) {
        const core = !!(c.stationary || c.department || c.positions
          || c.role === NPC_ROLES.CHEF || c.role === NPC_ROLES.JANITOR
          || c.role === NPC_ROLES.RECEPTIONIST);
        if (core) {
          const n = c.count || 1;
          c.count = Math.max(1, Math.round(n * Math.min(1, this.countBudget + 0.5)));
          kept.push(c);
        } else if ((anonymousIndex++ % keepEvery) === 0) {
          c.count = Math.max(1, Math.floor((c.count || 1) * this.countBudget));
          kept.push(c);
        }
      }
      configs.length = 0;
      configs.push(...kept);
    }
    return configs;
  }

  async _spawnNPCs() {
    let npcIndex = 0;
    let successCount = 0;
    let fallbackCount = 0;
    const placed = [];
    const roleCounts = {};

    const isClear = (x, z, minDist = 1.2) => {
      // Keep a small gap from already placed NPCs and the player's spawn (0, 16)
      if (Math.hypot(x - 0, z - 16) < 2.0) return false;
      for (const p of placed) {
        if (Math.hypot(p.x - x, p.z - z) < minDist) return false;
      }
      return true;
    };

    const pickNode = (area, near, minDist = 1.2) => {
      const nodes = this.navGraph.getNodesInArea(area);
      if (!nodes.length) return null;
      if (near) {
        const sorted = nodes
          .map(n => ({ n, d: Math.hypot(n.x - near[0], n.z - near[1]) }))
          .sort((a, b) => a.d - b.d)
          .slice(0, Math.min(14, nodes.length));
        for (const { n } of sorted) {
          if (isClear(n.x, n.z, minDist)) return n;
        }
      }
      for (let attempt = 0; attempt < 40; attempt++) {
        const n = nodes[Math.floor(Math.random() * nodes.length)];
        if (isClear(n.x, n.z, minDist)) return n;
      }
      return nodes[Math.floor(Math.random() * nodes.length)];
    };

    const takeSeat = (areas) => {
      const areaList = Array.isArray(areas) ? areas : [areas];
      const free = (this.navGraph.seats || []).filter(s => !s.taken && areaList.includes(s.area));
      if (!free.length) return null;
      return free[Math.floor(Math.random() * free.length)];
    };

    for (const config of this.spawnConfig) {
      const role = config.role;
      const count = config.count || 1;
      const configArea = config.area || (config.department ? 'dept_' + config.department : 'lobby');
      console.log(`EnhancedNPCSystem: Spawning ${count} ${role}(s) in ${configArea}...`);

      for (let i = 0; i < count; i++) {
        const spec = config.positions && config.positions[i] ? config.positions[i] : null;
        let x, z, yaw = 0, seat = null;

        if (spec) {
          x = spec.x;
          z = spec.z;
          yaw = spec.yaw || 0;
          if (!this.navGraph._isWalkable(x, z)) {
            const snapped = pickNode(configArea, [x, z], 0.8);
            if (snapped) {
              x = snapped.x;
              z = snapped.z;
            }
          }
        } else if (config.seat) {
          seat = takeSeat(config.seatArea || configArea);
          if (seat) {
            x = seat.x;
            z = seat.z;
            yaw = seat.yaw;
          } else {
            // No free seat left: stand nearby instead of skipping the member
            const n = pickNode(configArea, config.near);
            if (!n) continue;
            x = n.x;
            z = n.z;
            yaw = Math.random() * Math.PI * 2;
          }
        } else {
          const n = pickNode(configArea, config.near);
          if (!n) {
            console.warn(`EnhancedNPCSystem: No valid node found for ${role} in area ${configArea}, skipping`);
            continue;
          }
          x = n.x;
          z = n.z;
          yaw = config.yaw != null ? config.yaw : Math.random() * Math.PI * 2;
        }

        // Cycle through the role's model variants so every character model appears;
        // spec/config can pin a particular variant for a specific member.
        const explicitVariant = spec && spec.variant != null ? spec.variant : config.variant;
        let variant;
        if (explicitVariant != null) {
          variant = explicitVariant + (spec ? 0 : i);
        } else {
          variant = roleCounts[role] || 0;
          roleCounts[role] = variant + 1;
        }

        let character;
        try {
          character = await createNPCCharacter(role, { variant, castShadow: false });
          successCount++;
        } catch (err) {
          console.warn(`Failed to load GLB character for ${role} (variant ${variant}), using procedural fallback:`, err);
          fallbackCount++;
          // Fallback to procedural character
          try {
            const presetMap = {
              [NPC_ROLES.DOCTOR]: 'doctor',
              [NPC_ROLES.NURSE]: 'nurse',
              [NPC_ROLES.RECEPTIONIST]: 'receptionist',
              [NPC_ROLES.VISITOR]: 'visitorCoral',
              [NPC_ROLES.PATIENT]: 'visitorBlue',
              [NPC_ROLES.DELIVERY]: 'visitorAmber',
              [NPC_ROLES.CHEF]: 'visitorAmber',
              [NPC_ROLES.SECURITY]: 'visitorBlue',
              [NPC_ROLES.JANITOR]: 'visitorAmber',
            };
            const preset = presetMap[role] || 'visitorCoral';
            const human = createHuman({ preset });
            // Wrap procedural human in a compatible interface
            character = this._wrapProceduralHuman(human, role);
          } catch (fallbackErr) {
            console.error('Failed to create procedural fallback:', fallbackErr);
            // Last resort: create minimal character
            const emergencyGroup = new THREE.Group();
            character = {
              root: emergencyGroup,
              mixer: { update: () => {} },
              animations: {},
              currentAction: null,
              currentAnimName: 'idle',
              playAnimation: () => {},
              crossfadeTo: () => {},
              stopCurrent: () => {},
              update: () => {},
              lookAt: () => {},
              setLookAtEnabled: () => {},
              dispose: () => {},
            };
          }
        }

        const behaviors = (spec && spec.behaviors) || config.behaviors || undefined;
        const sitBehaviors = (spec && spec.sitBehaviors) || config.sitBehaviors || undefined;
        const behaviorOffset = spec && spec.behaviorOffset != null
          ? spec.behaviorOffset
          : (config.behaviorOffset || 0);
        const behaviorMin = spec && spec.behaviorMin != null
          ? spec.behaviorMin
          : config.behaviorMin;
        const behaviorMax = spec && spec.behaviorMax != null
          ? spec.behaviorMax
          : config.behaviorMax;

        const gender = (spec && spec.gender) || config.gender || character.gender || (Math.random() < 0.5 ? 'female' : 'male');
        const deptObj = config.department && this.data && this.data.departments
          ? this.data.departments.find((d) => d.code === config.department) : null;
        const deptLabel = (spec && spec.deptLabel) || config.deptLabel || (deptObj ? deptObj.name : '');

        const npcConfig = {
          id: `npc_${npcIndex++}`,
          name: (spec && spec.name) || config.name || this._generateName(role, gender),
          role,
          gender,
          deptLabel,
          area: configArea,
          department: config.department || null,
          workArea: config.workArea || (config.department ? 'dept_' + config.department : null),
          stationary: spec && spec.stationary != null ? !!spec.stationary : !!config.stationary,
          behaviors,
          sitBehaviors,
          behaviorOffset,
          behaviorMin,
          behaviorMax,
          initialDwell: config.initialDwell,
          seat,
          x,
          z,
          yaw,
        };

        // Final validation before creating NPC
        if (!character || !character.root) {
          console.error('EnhancedNPCSystem: character is invalid, skipping NPC', config);
          continue;
        }

        const npc = new EnhancedNPC(npcConfig, character, this.navGraph, this.env);
        if (seat) seat.taken = npc;
        placed.push({ x: npc.position.x, z: npc.position.z });
        this.npcs.push(npc);
        this.group.add(character.root);
        // Yield a macrotask after each spawn. Cached character creation resolves
        // in microtasks, so without this every NPC skeleton clone runs in one
        // long task and freezes a frame for hundreds of milliseconds.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    console.log(`EnhancedNPCSystem: Spawn complete - ${successCount} GLB, ${fallbackCount} procedural fallbacks`);
  }

  _wrapProceduralHuman(human, role) {
    // Create a wrapper that mimics GLTFCharacter interface for procedural humans
    const animations = {
      idle: null, walk: null, run: null, wave: null, talk: null,
      phone: null, read: null, sit: null,
      react_happy: null, react_surprise: null, react_shy: null,
    };

    return {
      root: human.root,
      mixer: { update: () => {} }, // No-op mixer
      animations,
      currentAction: null,
      currentAnimName: 'idle',
      _anim: 'idle',
      playAnimation: function (name) { this._anim = name; this.currentAnimName = name; },
      crossfadeTo: function (name) { this._anim = name; this.currentAnimName = name; },
      stopCurrent: function () { this._anim = 'idle'; },
      update: function (dt) {
        const speed = (this._anim === 'run') ? 3.4 : (this._anim === 'walk' ? 1.3 : 0);
        const wave = this._anim === 'wave' ? 1 : 0;
        human.update(dt, { speed, grounded: true, wave });
      },
      lookAt: (pos) => { /* procedural look-at */ },
      setLookAtEnabled: () => {},
      dispose: () => { human.root.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); },
    };
  }

  _generateName(role, gender = 'male') {
    // Names are chosen by the model gender so the name always fits the person.
    const g = gender === 'female' ? 'female' : 'male';
    const namesByGender = {
      [NPC_ROLES.DOCTOR]: {
        male: ['Dr. Chen', 'Dr. Patel', 'Dr. Williams', 'Dr. Kim', 'Dr. Rodriguez', 'Dr. Okafor', 'Dr. Singh', 'Dr. Mueller', 'Dr. Novak', 'Dr. Rossi', 'Dr. Hassan', 'Dr. Tan'],
        female: ['Dr. Meera Nair', 'Dr. Sofia Lopez', 'Dr. Aisha Khan', 'Dr. Emily Carter', 'Dr. Priya Sharma', 'Dr. Grace Chen', 'Dr. Hannah Weber', 'Dr. Laura Rossi', 'Dr. Fatima Noor', 'Dr. Yuki Tanaka'],
      },
      [NPC_ROLES.NURSE]: {
        male: ['Nurse Thomas', 'Nurse Daniel', 'Nurse Arjun', 'Nurse Marco', 'Nurse Samuel', 'Nurse Ravi'],
        female: ['Nurse Li', 'Nurse Garcia', 'Nurse Thompson', 'Nurse Nakamura', 'Nurse Kowalski', 'Nurse Silva', 'Nurse Andersen', 'Nurse Okafor', 'Nurse Priya', 'Nurse Aisha'],
      },
      [NPC_ROLES.RECEPTIONIST]: {
        male: ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley'],
        female: ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley'],
      },
      [NPC_ROLES.VISITOR]: {
        male: ['James', 'Ahmed', 'David', 'Carlos', 'Daniel', 'Rahul'],
        female: ['Maria', 'Priya', 'Sofia', 'Yuki', 'Aisha', 'Elena'],
      },
      [NPC_ROLES.PATIENT]: {
        male: ['Mr. Johnson', 'Mr. Davis', 'Mr. Martinez', 'Mr. Okafor', 'Mr. Thomas', 'Mr. Rao'],
        female: ['Mrs. Lee', 'Ms. Brown', 'Mrs. Wilson', 'Mrs. Patel', 'Ms. Garcia', 'Mrs. Khan', 'Ms. Fernandes'],
      },
      [NPC_ROLES.DELIVERY]: {
        male: ['Mike', 'Tony', 'Ravi'],
        female: ['Sarah', 'Nisha', 'Elena'],
      },
      [NPC_ROLES.CHEF]: {
        male: ['Chef Marco', 'Chef Arjun'],
        female: ['Chef Ana', 'Chef Meera'],
      },
      [NPC_ROLES.SECURITY]: {
        male: ['Officer Davis', 'Officer Reyes', 'Officer Khan'],
        female: ['Officer Kim', 'Officer Meera', 'Officer Grace'],
      },
      [NPC_ROLES.JANITOR]: {
        male: ['Carlos', 'Ravi Kumar'],
        female: ['Maria', 'Lakshmi'],
      },
    };
    const perRole = namesByGender[role] || namesByGender[NPC_ROLES.VISITOR];
    const names = perRole[g] || perRole.male;
    if (!this._nameCounters) this._nameCounters = {};
    const key = role + ':' + g;
    const idx = this._nameCounters[key] || 0;
    this._nameCounters[key] = idx + 1;
    return names[idx % names.length];
  }

  update(dt, playerPos) {
    if (!this.initialized) return;

    this.playerPos.copy(playerPos);

    // View culling: in walk view, people further than 26 m are hidden to keep
    // phone frame rates high. In full-hospital overview and on the start
    // screen everybody stays visible.
    const g = window.__game;
    const started = !!(g && ((g.state && g.state.started) || g.started === true));
    const showAll = !started || !!(g && g.overviewActive);
    const maxDist2 = (g && g.state && g.state.mobile) ? 20 * 20 : 26 * 26;
    for (const npc of this.npcs) {
      const root = npc.character && npc.character.root;
      if (root) {
        const dx = npc.position.x - playerPos.x;
        const dz = npc.position.z - playerPos.z;
        root.visible = showAll || (dx * dx + dz * dz) < maxDist2;
      }
      npc.update(dt, playerPos, this.npcs);
    }

    // Grounding shadows under the player + every visible character.
    this._updateContactShadows(playerPos);

    // NPCs open room doors as they walk through them and let them swing shut
    this._updateDoors(dt, playerPos);
  }

  _updateDoors(dt, playerPos) {
    const doors = this.env && this.env.doors;
    if (!doors || !doors.length) return;
    for (const door of doors) {
      let near = false;
      for (const npc of this.npcs) {
        const dx = npc.position.x - door.x;
        const dz = npc.position.z - door.z;
        if (Math.abs(dx) < 1.4 && Math.abs(dz) < 1.5) { near = true; break; }
      }
      if (near) {
        door.npcHold = 1.0;
        if (!door.open) {
          this.env.toggleDoor(door);
          door.npcOpened = true;
        }
      } else if (door.npcHold > 0) {
        door.npcHold -= dt;
        if (door.npcHold <= 0 && door.open && door.npcOpened) {
          // Don't shut the door on the player
          if (this.env.closeDoor(door, playerPos)) door.npcOpened = false;
          else door.npcHold = 0.35;
        }
      } else if (!door.open) {
        door.npcOpened = false;
      }
    }
  }

  // Player interaction API
  triggerReaction(npcId, type) {
    const npc = this.npcs.find(n => n.id === npcId);
    if (npc) npc.react(type);
  }

  triggerReceptionWave() {
    // Make all receptionists wave
    for (const npc of this.npcs) {
      if (npc.role === NPC_ROLES.RECEPTIONIST) {
        npc.react('greet');
      }
    }
  }

  getNearestNPC(position, maxDist = 5) {
    let nearest = null;
    let nearestDist = maxDist;

    for (const npc of this.npcs) {
      const dist = npc.position.distanceTo(position);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = npc;
      }
    }

    return nearest;
  }

  getNPCsInRadius(position, radius) {
    return this.npcs.filter(npc => npc.position.distanceTo(position) < radius);
  }

  // For debugging/UI
  getState() {
    return this.npcs.map(npc => npc.getState());
  }

  getCircles() {
    // Reused array/objects: this runs every simulation step for player collision.
    if (!this._circles) this._circles = [];
    const arr = this._circles;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      let c = arr[i];
      if (!c) { c = arr[i] = { x: 0, z: 0, radius: 0.5 }; }
      c.x = npc.position.x; c.z = npc.position.z; c.radius = 0.5;
    }
    arr.length = this.npcs.length;
    return arr;
  }

  // Cleanup
  dispose() {
    for (const npc of this.npcs) {
      npc.dispose();
    }
    this.npcs = [];
    this.group.clear();
    characterLoader.clearCache();
  }
}

export { EnhancedNPC, NPC_STATES, NPC_ROLES, BEHAVIOR_PROFILES, NavGraph };