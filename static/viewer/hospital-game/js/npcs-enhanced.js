// Enhanced NPC System with GLB Characters and Realistic Behaviors
// Replaces the basic NPCSystem with advanced pathfinding, social behaviors,
// role-based animations, and GLB character integration.

import * as THREE from 'three';
import { createNPCCharacter, characterLoader, GLTFCharacter, meshoptReady } from './gltf-characters.js?v=2';
import { damp, dampAngle } from './collision.js?v=2';
import { createHuman } from './character.js?v=2';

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
    for (const box of this.env.boxes || []) {
      if (box.type !== 'furniture' || !/^PUB_Bench_(Lobby|Corridor|Imaging)/i.test(box.name || '')) continue;
      const cx = (box.minX + box.maxX) / 2;
      const cz = (box.minZ + box.maxZ) / 2;
      const alongX = (box.maxX - box.minX) >= (box.maxZ - box.minZ);
      const half = (alongX ? (box.maxX - box.minX) : (box.maxZ - box.minZ)) / 2;
      const offsets = half > 0.9 ? [-half * 0.45, half * 0.45] : [0];
      // Lobby benches face the reception (-Z); corridor / imaging benches back
      // onto the department wall and face the corridor (+Z).
      const yaw = /Lobby/i.test(box.name) ? Math.PI : 0;
      for (const off of offsets) {
        const x = alongX ? cx + off : cx;
        const z = alongX ? cz : cz + off;
        const sx = x + Math.sin(yaw) * 0.08;
        const sz = z + Math.cos(yaw) * 0.08;
        const approach = this.findNearestNode(x + Math.sin(yaw) * 0.9, z + Math.cos(yaw) * 0.9);
        if (!approach) continue;
        seats.push({ x: sx, z: sz, yaw, approach: { x: approach.x, z: approach.z }, taken: null });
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
    // Determine area type for role preferences (z bands of the hospital)
    if (z > 14) return 'lobby';
    if (z > 4) return 'waiting';
    if (z > -8) return 'reception';
    if (z > -18) return 'corridor';
    return 'department';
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
    let areaNodes = this.nodes.filter(n => n.area === area);
    if (component >= 0 && this.components) {
      const inComp = areaNodes.filter(n => this.components[n.index] === component);
      if (inComp.length > 0) areaNodes = inComp;
      else return null; // role's preferred area not reachable from here
    }
    if (areaNodes.length === 0) return null;
    return areaNodes[Math.floor(Math.random() * areaNodes.length)];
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
    this.profile = BEHAVIOR_PROFILES[this.role] || BEHAVIOR_PROFILES[NPC_ROLES.VISITOR];
    this.isStationary = !!(this.profile.stationary || config.stationary);
    this.homeArea = config.area || 'lobby';
    this.stationPosition = this.isStationary ? new THREE.Vector3(config.x || 0, 0, config.z || 0) : null;

    // State
    this.state = NPC_STATES.IDLE;
    this.previousState = null;
    this.stateTimer = 0;
    this.stateData = {};
    // Dwell timers: how long to stay idle before wandering off, how long to rest
    this.wanderCooldown = 2 + Math.random() * 6;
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

    // Initialize character
    this.character.root.position.copy(this.position);
    this.character.root.rotation.y = this.yaw;
    this.characterRootOffset = 0.05;

    // Stationary NPCs (receptionists, etc.)
    if (this.isStationary) {
      this.state = NPC_STATES.WORKING;
      this.wanderCooldown = Infinity;
    }
  }

  update(dt, playerPos, allNPCs) {
    this.stateTimer += dt;

    // Update perception
    this._updatePerception(playerPos, allNPCs);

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

    // Character update (procedural pose + look-at)
    this.character.update(dt);
  }

  _updatePerception(playerPos, allNPCs) {
    this.playerPosRef = playerPos;
    // Player distance
    this.distanceToPlayer = Math.hypot(this.position.x - playerPos.x, this.position.z - playerPos.z);

    // Nearby NPCs
    this.nearbyNPCs = [];
    for (const other of allNPCs) {
      if (other === this) continue;
      const dist = Math.hypot(other.position.x - this.position.x, other.position.z - this.position.z);
      if (dist < this.perceptionRadius) {
        this.nearbyNPCs.push({ npc: other, distance: dist });
        this.knownNPCs.add(other.id);
        const fam = this.familiarity.get(other.id) || 0;
        this.familiarity.set(other.id, Math.min(1, fam + 0.001));
      }
    }

    // Sort by distance
    this.nearbyNPCs.sort((a, b) => a.distance - b.distance);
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
      this.behaviorTimer = 2.5 + Math.random() * 5;
      // Walking/standing NPCs use their generic idle behaviours; drop sit_* here
      const all = this.profile.idleBehaviors || ['look_around'];
      const standBehaviors = all.filter(b => !b.startsWith('sit_'));
      const behaviors = standBehaviors.length ? standBehaviors : all;
      this.currentBehavior = behaviors[Math.floor(Math.random() * behaviors.length)];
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
    // Seated people watch the room, glance at neighbours or look at the player
    if (this.distanceToPlayer < 5) {
      this.character.lookAt(this.playerPosRef, 0.4);
    } else if (this.behaviorTimer <= 0) {
      this.behaviorTimer = 4 + Math.random() * 6;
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
    // Role-specific work behaviours
    if (this.behaviorTimer <= 0) {
      const workBehaviors = this.profile.idleBehaviors || ['look_around'];
      this.currentBehavior = workBehaviors[Math.floor(Math.random() * workBehaviors.length)];
      this.behaviorTimer = 3.5 + Math.random() * 5;
      this._playBehaviorAnimation(this.currentBehavior);
    }

    // Receptionists acknowledge the player when they approach the desk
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
    const ROLE_AREAS = {
      [NPC_ROLES.DOCTOR]: ['corridor', 'reception', 'department', 'waiting'],
      [NPC_ROLES.NURSE]: ['corridor', 'reception', 'department', 'waiting'],
      [NPC_ROLES.VISITOR]: ['lobby', 'waiting', 'reception'],
      [NPC_ROLES.PATIENT]: ['waiting', 'lobby', 'corridor', 'reception'],
      [NPC_ROLES.DELIVERY]: ['corridor', 'reception', 'lobby'],
      [NPC_ROLES.CHEF]: ['corridor', 'lobby', 'reception'],
      [NPC_ROLES.SECURITY]: ['lobby', 'reception', 'corridor'],
      [NPC_ROLES.JANITOR]: ['corridor', 'lobby', 'waiting', 'reception'],
    };
    const areas = ROLE_AREAS[this.role] || [this.homeArea, 'lobby', 'corridor'];
    const here = this.navGraph.findNearestNode(this.position.x, this.position.z);
    const comp = here && this.navGraph.components ? this.navGraph.components[here.index] : -1;
    let node = null;
    for (let attempt = 0; attempt < 16 && !node; attempt++) {
      // Bias towards the role's favourite area first, occasionally roam further
      const area = attempt < 10 || Math.random() < 0.7 ? areas[0] : areas[1 + Math.floor(Math.random() * (areas.length - 1))];
      const candidate = this.navGraph.getRandomNodeInArea(area, comp);
      if (!candidate) continue;
      const d = Math.hypot(candidate.x - this.position.x, candidate.z - this.position.z);
      if (d > 2.5 && d < 28) node = candidate;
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
      targetAnim = 'sit';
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
      'check_clipboard': 'phone',
      'check_watch': 'phone',
      'look_around': 'idle',
      'stethoscope_check': 'idle',
      'adjust_uniform': 'idle',
      'sanitize_hands': 'idle',
      'type': 'phone',
      'phone': 'phone',
      'look_at_visitor': 'idle',
      'organize_papers': 'phone',
      'wait_check_watch': 'phone',
      'sit_phone': 'phone',
      'sit_read': 'read',
      'sit_wait': 'idle',
      'sit_talk': 'talk',
      'sit_hold_arm': 'idle',
      'cough': 'idle',
      'check_phone': 'phone',
      'look_worried': 'idle',
      'taste_spoon': 'idle',
      'wipe_hands': 'idle',
      'check_recipe': 'read',
      'cross_arms': 'idle',
      'scan_area': 'idle',
      'adjust_belt': 'idle',
      'radio_check': 'phone',
      'lean_mop': 'idle',
      'wipe_brow': 'idle',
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
      state: this.state,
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
  constructor(scene, env, data) {
    this.scene = scene;
    this.env = env;
    this.data = data;
    this.npcs = [];
    this.navGraph = null;
    this.group = new THREE.Group();
    this.group.name = 'ENHANCED_NPCS';
    scene.add(this.group);

    this.playerPos = new THREE.Vector3();
    this.initialized = false;
    this.spawnConfig = this._createSpawnConfig();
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
    // Define spawn points for different NPC types
    // Based on the hospital layout from environment.js
    return [
      // Receptionists (stationary at reception desk)
      { role: NPC_ROLES.RECEPTIONIST, count: 2, area: 'reception', stationary: true,
        positions: [
          { x: -2.5, z: 10.5, yaw: 0.2 },
          { x: 2.5, z: 10.5, yaw: -0.2 },
        ]
      },
      // Doctors (patrolling corridors and departments)
      { role: NPC_ROLES.DOCTOR, count: 5, area: 'corridor', patrol: true },
      // Nurses (nurse stations and corridors)
      { role: NPC_ROLES.NURSE, count: 5, area: 'corridor', patrol: true },
      // Visitors (lobby and waiting areas)
      { role: NPC_ROLES.VISITOR, count: 8, area: 'lobby', patrol: false },
      // Patients (waiting areas and corridors), including children
      { role: NPC_ROLES.PATIENT, count: 6, area: 'waiting', patrol: false },
      // Delivery (corridors and reception)
      { role: NPC_ROLES.DELIVERY, count: 2, area: 'corridor', patrol: true },
      // Security (entrance and lobby)
      { role: NPC_ROLES.SECURITY, count: 2, area: 'lobby', patrol: true },
      // Janitor (corridors and lobby)
      { role: NPC_ROLES.JANITOR, count: 2, area: 'corridor', patrol: true },
      // Chef (cafeteria / lobby)
      { role: NPC_ROLES.CHEF, count: 1, area: 'lobby', patrol: false },
    ];
  }

  async _spawnNPCs() {
    let npcIndex = 0;
    let successCount = 0;
    let fallbackCount = 0;

    for (const config of this.spawnConfig) {
      console.log(`EnhancedNPCSystem: Spawning ${config.count} ${config.role}(s)...`);

      for (let i = 0; i < config.count; i++) {
        let position, yaw;

        if (config.positions && config.positions[i]) {
          position = new THREE.Vector3(config.positions[i].x, 0, config.positions[i].z);
          yaw = config.positions[i].yaw;
        } else {
          // Random free spot in the role's preferred area, avoiding other NPCs
          let node = null;
          for (let attempt = 0; attempt < 12; attempt++) {
            const candidate = this.navGraph.getRandomNodeInArea(config.area);
            if (!candidate) break;
            const crowded = this.npcs.some(n => Math.hypot(n.position.x - candidate.x, n.position.z - candidate.z) < 1.3);
            const clearOfPlayer = Math.hypot(candidate.x - 0, candidate.z - 16) > 2.0;
            node = candidate;
            if (!crowded && clearOfPlayer) break;
          }
          if (!node) {
            console.warn(`EnhancedNPCSystem: No valid node found for ${config.role} in area ${config.area}, skipping`);
            continue;
          }
          position = new THREE.Vector3(node.x, 0, node.z);
          yaw = Math.random() * Math.PI * 2;
        }

        // Cycle through the role's model variants so every character model appears
        const variant = successCount + fallbackCount;
        let character;
        try {
          character = await createNPCCharacter(config.role, { variant });
          successCount++;
        } catch (err) {
          console.warn(`Failed to load GLB character for ${config.role} (variant ${variant}), using procedural fallback:`, err);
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
            const preset = presetMap[config.role] || 'visitorCoral';
            const human = createHuman({ preset });
            // Wrap procedural human in a compatible interface
            character = this._wrapProceduralHuman(human, config.role);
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

        const npcConfig = {
          id: `npc_${npcIndex++}`,
          name: this._generateName(config.role),
          role: config.role,
          area: config.area,
          stationary: !!config.stationary,
          patrol: !!config.patrol,
          x: position.x,
          z: position.z,
          yaw,
        };

        // Final validation before creating NPC
        if (!character || !character.root) {
          console.error('EnhancedNPCSystem: character is invalid, skipping NPC', config);
          continue;
        }

        const npc = new EnhancedNPC(npcConfig, character, this.navGraph, this.env);
        this.npcs.push(npc);
        this.group.add(character.root);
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
      root: human.group,
      mixer: { update: () => {} }, // No-op mixer
      animations,
      currentAction: null,
      currentAnimName: 'idle',
      playAnimation: (name) => { /* procedural handled by pose functions */ },
      crossfadeTo: (name) => { /* procedural handled by pose functions */ },
      stopCurrent: () => {},
      update: (dt) => { /* procedural update handled by NPC system */ },
      lookAt: (pos) => { /* procedural look-at */ },
      setLookAtEnabled: () => {},
      dispose: () => { human.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); },
    };
  }

  _generateName(role) {
    const firstNames = {
      [NPC_ROLES.DOCTOR]: ['Dr. Chen', 'Dr. Patel', 'Dr. Williams', 'Dr. Kim', 'Dr. Rodriguez', 'Dr. Okafor', 'Dr. Singh', 'Dr. Mueller'],
      [NPC_ROLES.NURSE]: ['Nurse Li', 'Nurse Garcia', 'Nurse Thompson', 'Nurse Nakamura', 'Nurse Kowalski', 'Nurse Silva', 'Nurse Andersen', 'Nurse Okafor'],
      [NPC_ROLES.RECEPTIONIST]: ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley'],
      [NPC_ROLES.VISITOR]: ['Maria', 'James', 'Priya', 'Ahmed', 'Sofia', 'David', 'Yuki', 'Carlos'],
      [NPC_ROLES.PATIENT]: ['Mr. Johnson', 'Mrs. Lee', 'Ms. Brown', 'Mr. Davis', 'Mrs. Wilson', 'Mr. Martinez'],
      [NPC_ROLES.DELIVERY]: ['Mike', 'Sarah', 'Tony'],
      [NPC_ROLES.CHEF]: ['Chef Marco', 'Chef Ana'],
      [NPC_ROLES.SECURITY]: ['Officer Davis', 'Officer Kim'],
      [NPC_ROLES.JANITOR]: ['Carlos', 'Maria'],
    };

    const names = firstNames[role] || firstNames[NPC_ROLES.VISITOR];
    return names[Math.floor(Math.random() * names.length)];
  }

  update(dt, playerPos) {
    if (!this.initialized) return;

    this.playerPos.copy(playerPos);

    // Update all NPCs
    for (const npc of this.npcs) {
      npc.update(dt, playerPos, this.npcs);
    }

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
    return this.npcs.map(npc => ({
      x: npc.position.x,
      z: npc.position.z,
      radius: 0.5,
    }));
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