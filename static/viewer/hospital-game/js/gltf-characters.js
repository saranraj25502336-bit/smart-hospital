// GLB Character Loader & Procedural Animation System for Hospital NPCs
// Loads rigged character models from /static/models/characters/ (meshopt-compressed
// GLBs with a Bip01 skeleton but no baked animation clips) and animates them
// procedurally: idle, walk, run, sit, talk, phone, read, wave and reactions,
// plus a smooth head/neck look-at.
//
// The procedural poses are built in "character root space" (+Z forward, +Y up,
// +X = character's left). Every bone rotation is applied as a swing about a
// root-space axis converted into the bone parent's space, so it does not depend
// on the rig's arbitrary local bone axes.

import * as THREE from '../vendor/three/three.module.js';
import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from '../vendor/three/addons/utils/SkeletonUtils.js';

const CHARACTER_ROOT = '/static/models/characters/';
const CHARACTER_VERSION = '6';

// Resolves once the locally bundled meshopt decoder (WASM) is compiled and ready.
// All character GLBs require EXT_meshopt_compression; the CharacterLoader attaches
// this decoder to its GLTFLoader instance before loading anything.
const meshoptReady = MeshoptDecoder.ready.then(() => MeshoptDecoder);

export { meshoptReady };

// Character model manifest - maps role to available GLB files.
// The heavy ~1 MB adult GLBs were removed from the pool: every role now uses
// the light 0.16-0.79 MB set (about 7.5 MB less to download and parse).
// Role arrays still wrap by index, so existing variant numbers keep working.
const CHARACTER_MANIFEST = {
  // Main player character: a newly added high-detail rigged GLB. It reuses the
  // same procedural pose system as the NPCs (idle / walk / run).
  player: [
    'Medical_Male_04 (1).glb',
  ],
  doctor: [
    'Medical_Male_01.glb',
    'Medical_Male_03.glb',
    'Medical_Male_04 (1).glb',
    'Medical_Male_05.glb',
    'Medical_Female_02.glb',
    'Medical_Female_03.glb',
  ],
  nurse: [
    'Medical_Male_01.glb',
    'Medical_Male_03.glb',
    'Medical_Female_02.glb',
    'Medical_Female_03.glb',
    'Medical_Male_05.glb',
  ],
  receptionist: [
    'Business_Female_01.glb',
    'Medical_Female_02.glb',
  ],
  visitor: [
    'Female_Adult_10.glb',
    'Female_Adult_07.glb',
    'Business_Female_01.glb',
    'Medical_Female_02.glb',
    'Medical_Male_05.glb',
    'Delivery_Male_01.glb',
  ],
  patient: [
    'Female_Adult_10.glb',
    'Female_Adult_07.glb',
    'Medical_Female_02.glb',
    'Delivery_Male_01.glb',
    'Male_Child_01.glb',
    'Male_Child_02.glb',
    'Female_Child_02.glb',
  ],
  delivery: [
    'Delivery_Male_01.glb',
  ],
  chef: [
    'Chef_Female_01.glb',
  ],
  security: [
    'Medical_Male_05.glb',
    'Delivery_Male_01.glb',
    'Business_Female_01.glb',
  ],
  janitor: [
    'Delivery_Male_01.glb',
    'Medical_Male_03.glb',
  ],
  // People who sit on the lobby waiting chairs. Each chair uses a different
  // light model, so no two seated characters look the same.
  sitter: [
    'Female_Adult_07.glb',
    'Female_Adult_10.glb',
    'Medical_Female_02.glb',
    'Delivery_Male_01.glb',
    'Business_Female_01.glb',
    'Medical_Female_03.glb',
    'Medical_Male_01.glb',
    'Medical_Male_03.glb',
    'Chef_Female_01.glb',
  ],
  // People chatting in the lobby lounge chairs and cafe sofas.
  lounge: [
    'Medical_Male_04 (1).glb',
    'Medical_Male_05.glb',
    'Medical_Male_04.glb',
    'Medical_Female_03.glb',
    'Business_Female_01.glb',
    'Delivery_Male_01.glb',
    'Chef_Female_01.glb',
    'Female_Child_02.glb',
  ],
  // Two facing chair pairs in the main hall: adult, adult, child, child.
  opposite: [
    'Medical_Female_03.glb',
    'Medical_Male_01.glb',
    'Male_Child_01.glb',
    'Female_Child_02.glb',
  ],
};

// Animation names we expect/look for in GLB files
const ANIMATION_MAP = {
  idle: ['idle', 'Idle', 'IDLE', 'stand', 'Stand'],
  walk: ['walk', 'Walk', 'WALK', 'walking', 'Walking'],
  run: ['run', 'Run', 'RUN', 'runing', 'Running'],
  wave: ['wave', 'Wave', 'WAVE', 'hello', 'Hello'],
  talk: ['talk', 'Talk', 'TALK', 'speak', 'Speak', 'gesture', 'Gesture'],
  phone: ['phone', 'Phone', 'PHONE', 'call', 'Call'],
  read: ['read', 'Read', 'READ', 'book', 'Book', 'tablet', 'Tablet'],
  sit: ['sit', 'Sit', 'SIT', 'sitting', 'Sitting'],
  wave_loop: ['wave_loop', 'WaveLoop', 'wave_idle'],
  react_happy: ['happy', 'Happy', 'HAPPY', 'cheer', 'Cheer'],
  react_surprise: ['surprise', 'Surprise', 'SURPRISE', 'shock', 'Shock'],
  react_shy: ['shy', 'Shy', 'SHY', 'embarrassed', 'Embarrassed'],
};

// Animation blending configuration
const BLEND_CONFIG = {
  idle: { duration: 0.3, loop: true },
  walk: { duration: 0.2, loop: true },
  run: { duration: 0.2, loop: true },
  wave: { duration: 0.2, loop: false },
  talk: { duration: 0.25, loop: true },
  phone: { duration: 0.25, loop: true },
  read: { duration: 0.3, loop: true },
  sit: { duration: 0.4, loop: true },
  sit_phone: { duration: 0.4, loop: true },
  sit_read: { duration: 0.4, loop: true },
  sit_wait: { duration: 0.4, loop: true },
  sit_talk: { duration: 0.4, loop: true },
  react_happy: { duration: 0.2, loop: false },
  react_surprise: { duration: 0.15, loop: false },
  react_shy: { duration: 0.25, loop: false },
  // Rich role / department actions (procedural, looped)
  type: { duration: 0.3, loop: true },
  write: { duration: 0.3, loop: true },
  examine: { duration: 0.3, loop: true },
  look_around: { duration: 0.3, loop: true },
  drink: { duration: 0.3, loop: true },
  stretch: { duration: 0.3, loop: true },
  sanitize: { duration: 0.25, loop: true },
  adjust: { duration: 0.25, loop: true },
  fold_arms: { duration: 0.3, loop: true },
  radio: { duration: 0.3, loop: true },
  mop: { duration: 0.25, loop: true },
  carry: { duration: 0.3, loop: true },
  cook: { duration: 0.3, loop: true },
  taste: { duration: 0.3, loop: true },
  microscope: { duration: 0.3, loop: true },
  eye_exam: { duration: 0.3, loop: true },
  skin_exam: { duration: 0.3, loop: true },
  check_watch: { duration: 0.3, loop: true },
  cough: { duration: 0.3, loop: true },
  worry: { duration: 0.3, loop: true },
  weigh: { duration: 0.3, loop: true },
  point: { duration: 0.3, loop: true },
  dispense: { duration: 0.3, loop: true },
  lab_check: { duration: 0.3, loop: true },
  think: { duration: 0.3, loop: true },
  reflex: { duration: 0.3, loop: true },
  machine: { duration: 0.3, loop: true },
};

// Root-space axes used by the procedural pose builder
const AX_X = new THREE.Vector3(1, 0, 0);
const AX_Y = new THREE.Vector3(0, 1, 0);
const AX_Z = new THREE.Vector3(0, 0, 1);

const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = (x) => x * x * (3 - 2 * x);
const POS_DAMP = 14; // how fast bones follow the computed pose (1/s)

class GLTFCharacter {
  constructor(gltf, options = {}) {
    this.root = gltf.scene;
    this.mixer = new THREE.AnimationMixer(this.root);
    this.animations = {};
    this.currentAction = null;
    this.currentAnimName = null;
    this.options = {
      scale: 1,
      castShadow: true,
      receiveShadow: true,
      ...options,
    };

    this.root.scale.setScalar(this.options.scale);
    this.root.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = this.options.castShadow;
        obj.receiveShadow = this.options.receiveShadow;
        obj.frustumCulled = true;
        // Skinned meshes deform outside their bind-pose bounds; keep them visible.
        if (obj.isSkinnedMesh) obj.frustumCulled = false;
      }
    });

    // Procedural animation state
    this.proc = {
      state: 'idle',
      time: Math.random() * 10,
      cycle: Math.random() * Math.PI * 2,
      speedScale: 1,
      pelvisDrop: 0,
      pelvisBob: 0,
    };
    this._procAction = {
      _character: this,
      isRunning: () => true,
      setEffectiveTimeScale: (s) => {
        if (Number.isFinite(s) && s > 0) this.proc.speedScale = s;
      },
      setEffectiveWeight: () => {},
      stop: () => {},
      reset: () => {},
      play: () => {},
      fadeIn: () => {},
      fadeOut: () => {},
      crossFadeTo: () => {},
    };

    this._setupRig();
    // Store standing hip height so sitting drops match seat height per model
    // (adult or child). A fixed drop put child models through the chair.
    this.standingHipHeight = 0.93;
    this.seatTop = null;
    if (this.rig && this.rig.pelvis) {
      this.root.updateMatrixWorld(true);
      const hipPos = new THREE.Vector3();
      this.rig.pelvis.getWorldPosition(hipPos);
      if (Number.isFinite(hipPos.y) && hipPos.y > 0.2) this.standingHipHeight = hipPos.y;
    }
    // Measure the leg so the sit pose can place the feet on the floor for any
    // seat height instead of dropping the body through the cushion.
    this._thighLen = 0.433;
    this._calfLen = 0.407;
    // Ankle height in the standing bind pose: the sit solve targets this exact
    // height, so a seated character's shoes touch the floor just like standing.
    this._ankleStandY = 0.08;
    // Rest-pose vertical/forward offsets of the leg segments. Using the real
    // offsets (not just segment lengths) puts the ankle exactly on the floor
    // for every model, including the taller male rigs.
    this._calfDropRest = 0.40;
    if (this.rig && this.rig.lThigh && this.rig.lCalf && this.rig.lFoot) {
      this.root.updateMatrixWorld(true);
      const hipJ = new THREE.Vector3(), kneeJ = new THREE.Vector3(), ankleJ = new THREE.Vector3();
      this.rig.lThigh.getWorldPosition(hipJ);
      this.rig.lCalf.getWorldPosition(kneeJ);
      this.rig.lFoot.getWorldPosition(ankleJ);
      const tl = hipJ.distanceTo(kneeJ);
      const cl = kneeJ.distanceTo(ankleJ);
      if (tl > 0.1) this._thighLen = tl;
      if (cl > 0.1) this._calfLen = cl;
      if (Number.isFinite(ankleJ.y)) this._ankleStandY = ankleJ.y;
      if (Number.isFinite(kneeJ.y - ankleJ.y) && kneeJ.y - ankleJ.y > 0.1) {
        this._calfDropRest = kneeJ.y - ankleJ.y;
      }
    }
    // The body group inside the character root: lifting it while seated keeps
    // the buttocks on top of the cushion (the NPC root stays on the floor).
    this._body = this.root.children.find((c) => c && c.isObject3D) || null;
    this._bodyBaseY = this._body ? this._body.position.y : 0;
    this._sitLift = 0;
    this._sitLiftTarget = 0;
    this._setupLookAt();
    this._parseAnimations(gltf.animations || []);
    // Start in a settled idle pose immediately (no T/A-pose flash).
    this._targets = new Map();
    this._computeTargets(0);
    this._snapTargets();
  }

  // ---------------------------------------------------------------------------
  // Rig discovery
  // ---------------------------------------------------------------------------
  _setupRig() {
    const rig = {
      pelvis: null, spine: null, spine1: null, spine2: null, neck: null, head: null,
      lClav: null, lUpper: null, lFore: null, lHand: null,
      rClav: null, rUpper: null, rFore: null, rHand: null,
      lThigh: null, lCalf: null, lFoot: null, rThigh: null, rCalf: null, rFoot: null,
      eyes: [],
    };
    const patterns = {
      pelvis: /pelvis$/i,
      spine: /[_:]spine$/i,
      spine1: /spine1$/i,
      spine2: /spine2$/i,
      neck: /neck$/i,
      head: /[_:]head$/i,
      lClav: /l_clavicle$/i,
      lUpper: /l_upperarm$/i,
      lFore: /l_forearm$/i,
      lHand: /l_hand$/i,
      rClav: /r_clavicle$/i,
      rUpper: /r_upperarm$/i,
      rFore: /r_forearm$/i,
      rHand: /r_hand$/i,
      lThigh: /l_thigh$/i,
      lCalf: /l_calf$/i,
      lFoot: /l_foot$/i,
      rThigh: /r_thigh$/i,
      rCalf: /r_calf$/i,
      rFoot: /r_foot$/i,
    };

    const found = new Map();
    this.root.traverse((obj) => {
      if (!obj.isBone) return;
      for (const [key, re] of Object.entries(patterns)) {
        if (!found.has(key) && re.test(obj.name)) found.set(key, obj);
      }
      if (/_[lr]eye$/i.test(obj.name)) rig.eyes.push(obj);
    });
    for (const [key, bone] of found) rig[key] = bone;

    this.rig = rig;
    this._rigAvailable = !!(rig.lUpper && rig.rUpper && rig.lThigh && rig.rThigh);

    // Track every bone we touch together with its rest transform.
    this.tracked = [];
    const seen = new Set();
    const add = (bone) => {
      if (!bone || seen.has(bone)) return;
      seen.add(bone);
      this.tracked.push({
        bone,
        restQuat: bone.quaternion.clone(),
        restPos: bone.position.clone(),
      });
    };
    for (const key of Object.keys(patterns)) add(rig[key]);
    for (const eye of rig.eyes) add(eye);
  }

  _parseAnimations(clips) {
    for (const clip of clips) {
      const key = this._mapAnimationName(clip.name);
      if (key && !this.animations[key]) {
        this.animations[key] = clip;
      }
    }
    // If the GLB ships real animation clips we prefer those (via AnimationMixer),
    // otherwise the skeleton is posed procedurally every frame.
    this._useClips = Object.keys(this.animations).length > 0 && !this.options.forceProcedural;
    if (!this._useClips) this._createPoseFallbackClips();
  }

  _mapAnimationName(name) {
    const lower = name.toLowerCase();
    for (const [key, variants] of Object.entries(ANIMATION_MAP)) {
      if (variants.some(v => lower.includes(v.toLowerCase()))) {
        return key;
      }
    }
    return null;
  }

  // Keep `this.animations[name]` non-null so callers that check for a clip still
  // treat procedural states as available. These clips are never sampled.
  _createPoseFallbackClips() {
    for (const name of Object.keys(BLEND_CONFIG)) {
      if (!this.animations[name]) {
        this.animations[name] = new THREE.AnimationClip('procedural_' + name, 1, []);
      }
    }
  }

  _setupLookAt() {
    this.lookAtEnabled = true;
    this.lookTarget = new THREE.Vector3();
    this._lookActive = false;
    this._lookTimer = 0;
    this._lookYaw = 0;
    this._lookPitch = 0;
  }

  // ---------------------------------------------------------------------------
  // Playback API (mirrors AnimationMixer-based characters)
  // ---------------------------------------------------------------------------
  playAnimation(name, blendDuration = 0.3, loop = true) {
    const config = BLEND_CONFIG[name] || { duration: blendDuration, loop };
    if (!this._useClips) {
      const state = BLEND_CONFIG[name] ? name : 'idle';
      if (state !== this.proc.state) {
        // Walking/running share the stride cycle; resetting gives a clean step-off.
        if ((state === 'walk' || state === 'run') && !(this.proc.state === 'walk' || this.proc.state === 'run')) {
          this.proc.cycle = 0;
        }
        this.proc.state = state;
        this.proc.speedScale = 1;
      }
      this.currentAction = this._procAction;
      this.currentAnimName = state;
      return this._procAction;
    }

    const clip = this.animations[name];
    if (!clip) return null;
    const action = this.mixer.clipAction(clip);
    action.reset();
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = !loop;
    action.enabled = true;

    if (this.currentAction && this.currentAction !== action) {
      this.currentAction.crossFadeTo(action, config.duration, false);
      action.play();
    } else {
      action.play();
    }

    this.currentAction = action;
    this.currentAnimName = name;
    return action;
  }

  crossfadeTo(name, duration = 0.3) {
    return this.playAnimation(name, duration, BLEND_CONFIG[name]?.loop ?? true);
  }

  stopCurrent() {
    if (this._useClips) {
      if (this.currentAction) {
        this.currentAction.stop();
        this.currentAction = null;
        this.currentAnimName = null;
      }
    } else {
      this.proc.state = 'idle';
      this.currentAnimName = 'idle';
    }
  }

  setAnimationWeight(name, weight) {
    if (this._useClips) {
      const clip = this.animations[name];
      if (clip) {
        const action = this.mixer.clipAction(clip);
        action.setEffectiveWeight(weight);
      }
    }
  }

  setSeatTop(seatTop) {
    this.seatTop = Number.isFinite(seatTop) ? seatTop : null;
  }

  update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (this._useClips) {
      this.mixer.update(dt);
    } else if (this._rigAvailable) {
      this._updateProcedural(dt);
    }
    this._lastDt = dt;
    if (this._lookTimer > 0) this._lookTimer -= dt;
  }

  // ---------------------------------------------------------------------------
  // Procedural pose engine
  // ---------------------------------------------------------------------------
  _resetTargets() {
    // Reuse the per-bone target quaternions: clearing and cloning a fresh
    // Quaternion for every tracked bone every frame allocated thousands of
    // objects per second across the crowd.
    const targets = this._targets;
    for (const entry of this.tracked) {
      let tq = targets.get(entry.bone);
      if (!tq) {
        tq = entry.restQuat.clone();
        targets.set(entry.bone, tq);
      } else {
        tq.copy(entry.restQuat);
      }
    }
  }

  // Orientation of `obj`'s parent chain in character-root space using the targets.
  _targetRootQuat(obj, out = _q3) {
    const q = out.identity();
    let cur = obj;
    while (cur && cur !== this.root) {
      const tq = this._targets.get(cur);
      q.premultiply(tq || cur.quaternion);
      cur = cur.parent;
    }
    return q;
  }

  // Rotate `bone` by `angle` about a root-space axis, on top of its current target.
  _swing(bone, axis, angle) {
    if (!bone || !angle) return;
    const tq = this._targets.get(bone);
    if (!tq) return;
    _q1.copy(this._targetRootQuat(bone.parent)).invert();
    _v1.copy(axis).applyQuaternion(_q1);
    _q2.setFromAxisAngle(_v1, angle);
    tq.premultiply(_q2);
  }

  _snapTargets() {
    for (const entry of this.tracked) {
      const q = this._targets.get(entry.bone);
      if (q) entry.bone.quaternion.copy(q);
    }
    const pelvis = this.rig.pelvis;
    const entry = this.tracked.find((t) => t.bone === pelvis);
    if (entry) entry.bone.position.copy(entry.restPos);
  }

  _updateProcedural(dt) {
    // Advance animation clocks
    this.proc.time += dt;
    const state = this.proc.state;
    let targetDrop = 0;
    if (state === 'walk' || state === 'run') {
      const base = state === 'run' ? 10.8 : 6.4;
      const scale = clamp(this.proc.speedScale, 0.55, 2.6);
      this.proc.cycle += dt * base * scale;
    }
    const sitting = typeof state === 'string' && state.startsWith('sit');
    if (sitting) {
      // Put the hips just above the real seat top. Works for adults, children
      // and every bench/chair height, so nobody floats or sinks into a seat.
      const hip = Number.isFinite(this.standingHipHeight) ? this.standingHipHeight : 0.93;
      const seatTop = Number.isFinite(this.seatTop) ? this.seatTop : 0.48;
      targetDrop = clamp(hip - seatTop, 0.02, 0.62);
    }

    // Per-model leg calibration: rigs differ slightly in shin/thigh
    // proportions, so once seated we measure where the ankle actually ended up
    // and bias the solve target until the soles rest on the floor exactly as
    // they do when standing. Only the leg angle changes, so the hips stay put
    // on the seat.
    if (sitting) {
      if (this._ankleSolveOffset === undefined) this._ankleSolveOffset = 0;
      if (this._ankleWorldY !== undefined) {
        const targetAnkle = Number.isFinite(this._ankleStandY) ? this._ankleStandY : 0.08;
        const err = targetAnkle - this._ankleWorldY;
        this._ankleSolveOffset = clamp(this._ankleSolveOffset + err * Math.min(0.6, dt * 6), -0.08, 0.08);
      }
    } else if (this._ankleSolveOffset) {
      this._ankleSolveOffset = lerp(this._ankleSolveOffset, 0, 1 - Math.exp(-dt * 6));
    }

    // Raise the visible body by ~8 cm while seated so the hips sit on the
    // cushion rather than sinking through it; the sit pose steepens the thighs
    // by the same amount, keeping both feet planted on the floor.
    this._sitLiftTarget = sitting ? 0.08 : 0;
    this._sitLift = lerp(this._sitLift, this._sitLiftTarget, 1 - Math.exp(-dt * 8));
    if (this._body) this._body.position.y = this._bodyBaseY + this._sitLift;

    this._computeTargets(dt, targetDrop);

    // Exponentially damp actual bone rotations toward the computed pose
    const alpha = 1 - Math.exp(-dt * POS_DAMP);
    for (const entry of this.tracked) {
      const target = this._targets.get(entry.bone);
      if (!target) continue;
      if (alpha > 0.995) entry.bone.quaternion.copy(target);
      else entry.bone.quaternion.slerp(target, alpha);
    }

    // Pelvis vertical offset (sitting drop + walk/run bob). Bone local axes are
    // arbitrary (the hip bone's parent is tilted/scaled by the exporter), so
    // convert the desired vertical offset from world/root space into the
    // pelvis parent's local space instead of touching position.y directly.
    if (this._pelvisEntry) {
      this.proc.pelvisDrop = lerp(this.proc.pelvisDrop, targetDrop, 1 - Math.exp(-dt * 8));
      const bob = state === 'walk' || state === 'run' ? this._bobTarget : 0;
      this.proc.pelvisBob = lerp(this.proc.pelvisBob, bob, 1 - Math.exp(-dt * 16));
      const pelvis = this._pelvisEntry.bone;
      const offsetY = this.proc.pelvisBob - this.proc.pelvisDrop;
      pelvis.position.copy(this._pelvisEntry.restPos);
      if (Math.abs(offsetY) > 1e-5 && pelvis.parent) {
        pelvis.parent.updateWorldMatrix(true, false);
        pelvis.parent.getWorldQuaternion(_q1);
        _v1.set(0, offsetY, 0).applyQuaternion(_q1.invert());
        pelvis.parent.getWorldScale(_v2);
        _v1.x /= (_v2.x || 1);
        _v1.y /= (_v2.y || 1);
        _v1.z /= (_v2.z || 1);
        pelvis.position.add(_v1);
      }
    }

    // Sample the resulting ankle height for the foot calibration above. Only
    // the ankle's parent chain needs refreshing (instead of updateMatrixWorld
    // over the whole 80-bone rig every frame), and the slow calibration can
    // run every few frames without any visible difference.
    if (sitting && this.rig && this.rig.lFoot) {
      this._ankleTick = (this._ankleTick || 0) + 1;
      if ((this._ankleTick & 3) === 0) {
        this.rig.lFoot.updateWorldMatrix(true, false);
        this.rig.lFoot.getWorldPosition(_v1);
        this._ankleWorldY = _v1.y;
      }
    }
  }

  _computeTargets(dt, targetDrop = 0) {
    this._resetTargets();
    if (this._pelvisEntry === undefined) {
      this._pelvisEntry = this.tracked.find((t) => t.bone === this.rig.pelvis) || null;
    }
    this._bobTarget = 0;
    if (this._rigAvailable) {
      const state = this.proc.state;
      const speedNorm = clamp(this.proc.speedScale, 0.55, 2.6);
      switch (state) {
        case 'walk': this._poseWalk(1, speedNorm); break;
        case 'run': this._poseRun(speedNorm); break;
        case 'sit': this._poseSit(); break;
        case 'sit_phone': this._poseSit('phone'); break;
        case 'sit_read': this._poseSit('read'); break;
        case 'sit_wait': this._poseSit('wait'); break;
        case 'sit_talk': this._poseSit('talk'); break;
        case 'talk': this._poseTalk(); break;
        case 'phone': this._posePhone(); break;
        case 'read': this._poseRead(); break;
        case 'wave': this._poseWave(); break;
        case 'type': this._poseType(); break;
        case 'write': this._poseWrite(); break;
        case 'examine': this._poseExamine(); break;
        case 'look_around': this._poseLookAround(); break;
        case 'drink': this._poseDrink(); break;
        case 'stretch': this._poseStretch(); break;
        case 'sanitize': this._poseSanitize(); break;
        case 'adjust': this._poseAdjust(); break;
        case 'fold_arms': this._poseFoldArms(); break;
        case 'radio': this._poseRadio(); break;
        case 'mop': this._poseMop(); break;
        case 'carry': this._poseCarry(); break;
        case 'cook': this._poseCook(); break;
        case 'taste': this._poseTaste(); break;
        case 'microscope': this._poseMicroscope(); break;
        case 'eye_exam': this._poseEyeExam(); break;
        case 'skin_exam': this._poseSkinExam(); break;
        case 'check_watch': this._poseCheckWatch(); break;
        case 'cough': this._poseCough(); break;
        case 'worry': this._poseWorry(); break;
        case 'weigh': this._poseWeigh(); break;
        case 'point': this._posePoint(); break;
        case 'dispense': this._poseDispense(); break;
        case 'lab_check': this._poseLabCheck(); break;
        case 'think': this._poseThink(); break;
        case 'reflex': this._poseReflex(); break;
        case 'machine': this._poseMachine(); break;
        case 'react_happy': this._poseReact('happy'); break;
        case 'react_surprise': this._poseReact('surprise'); break;
        case 'react_shy': this._poseReact('shy'); break;
        default: this._poseIdle(); break;
      }
      this._applyLookAtPose(dt || 0.016);
    }
  }

  _relaxArms(amount = 1) {
    const r = this.rig;
    this._swing(r.lClav, AX_Z, -0.05 * amount);
    this._swing(r.rClav, AX_Z, 0.05 * amount);
    this._swing(r.lUpper, AX_Z, -0.46 * amount);
    this._swing(r.rUpper, AX_Z, 0.46 * amount);
  }

  // ---- Pose: idle ------------------------------------------------------------
  _poseIdle() {
    const r = this.rig;
    if (!r.lThigh) return;
    const t = this.proc.time;
    const breath = Math.sin(t * 1.7);
    const sway = Math.sin(t * 0.45);
    const sway2 = Math.sin(t * 0.33 + 0.7);

    this._relaxArms(1);
    // subtle shoulder breathing
    this._swing(r.lClav, AX_X, 0.015 * breath);
    this._swing(r.rClav, AX_X, 0.015 * breath);
    // relaxed elbows, slightly different left/right so it doesn't look robotic
    this._swing(r.lUpper, AX_X, 0.05 + 0.015 * sway);
    this._swing(r.rUpper, AX_X, 0.05 - 0.015 * sway);
    this._swing(r.lFore, AX_X, -0.30 - 0.025 * breath);
    this._swing(r.rFore, AX_X, -0.24 - 0.025 * breath);
    this._swing(r.lFore, AX_Z, 0.14);
    this._swing(r.rFore, AX_Z, -0.14);
    this._swing(r.lHand, AX_X, -0.08);
    this._swing(r.rHand, AX_X, -0.06);

    // weight shift on the hips + counter-balance in the spine
    this._swing(r.pelvis, AX_Z, 0.022 * sway);
    this._swing(r.pelvis, AX_Y, 0.03 * sway2);
    this._swing(r.spine, AX_Z, -0.03 * sway);
    this._swing(r.spine1, AX_Z, -0.012 * sway);
    this._swing(r.spine2, AX_X, 0.02 + 0.022 * breath);
    this._swing(r.neck, AX_Z, 0.012 * sway);
    this._swing(r.head, AX_Z, 0.015 * sway);
    this._swing(r.head, AX_X, -0.02 - 0.012 * breath);
    this._swing(r.head, AX_Y, 0.10 * sway2);

    // small leg stance offsets to follow the weight shift
    this._swing(r.lThigh, AX_Z, 0.02 - 0.02 * sway);
    this._swing(r.rThigh, AX_Z, -0.02 - 0.02 * sway);
    this._swing(r.lCalf, AX_X, 0.03 + 0.02 * sway);
    this._swing(r.rCalf, AX_X, 0.03 - 0.02 * sway);
  }

  // ---- Pose: walk ------------------------------------------------------------
  _poseWalk(ampScale, speedNorm) {
    const r = this.rig;
    const p = this.proc.cycle;
    const s = Math.sin(p);
    const c = Math.cos(p);
    const amp = 0.46 * ampScale;
    const armAmp = 0.42 * ampScale;

    // Legs: thighs swing about X (negative = forward)
    this._swing(r.lThigh, AX_X, -s * amp);
    this._swing(r.rThigh, AX_X, s * amp);
    // Knees flex during the swing phase (positive X = heel toward the back)
    const lKnee = 0.08 + 0.78 * Math.pow(Math.max(0, c), 1.3) + 0.10 * Math.max(0, -s);
    const rKnee = 0.08 + 0.78 * Math.pow(Math.max(0, -c), 1.3) + 0.10 * Math.max(0, s);
    this._swing(r.lCalf, AX_X, lKnee);
    this._swing(r.rCalf, AX_X, rKnee);
    // Feet: keep roughly level during stance, let toes trail in swing
    if (r.lFoot) this._swing(r.lFoot, AX_X, (s > 0 ? 0.86 : 0.42) * s * amp - (s > 0 ? 0.85 : 0.3) * lKnee);
    if (r.rFoot) this._swing(r.rFoot, AX_X, (s < 0 ? 0.86 : 0.42) * s * amp + (s < 0 ? 0.85 : 0.3) * rKnee);
    // slight hip abduction so feet track under the hips
    this._swing(r.lThigh, AX_Z, 0.015);
    this._swing(r.rThigh, AX_Z, -0.015);

    // Arms swing opposite to the legs, bent elbows
    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, s * armAmp + 0.04);
    this._swing(r.rUpper, AX_X, -s * armAmp + 0.04);
    this._swing(r.lFore, AX_X, -(0.32 + Math.max(0, -s) * 0.5 * ampScale));
    this._swing(r.rFore, AX_X, -(0.32 + Math.max(0, s) * 0.5 * ampScale));
    this._swing(r.lFore, AX_Z, 0.10);
    this._swing(r.rFore, AX_Z, -0.10);

    // Torso: counter-rotating pelvis and shoulders, slight forward lean
    this._swing(r.pelvis, AX_Y, -s * 0.075);
    this._swing(r.pelvis, AX_Z, c * 0.03);
    this._swing(r.spine, AX_X, 0.045);
    this._swing(r.spine, AX_Z, -c * 0.02);
    this._swing(r.spine1, AX_Y, s * 0.05);
    this._swing(r.spine2, AX_Y, s * 0.085);
    this._swing(r.spine2, AX_X, 0.02);
    this._swing(r.neck, AX_Y, -s * 0.05);
    this._swing(r.head, AX_Y, -s * 0.035);
    this._swing(r.head, AX_X, -0.035 - c * 0.02);
    this._swing(r.head, AX_Z, c * 0.015);

    // Vertical bob: highest at mid-stance, lowest at double support
    this._bobTarget = 0.022 * Math.cos(2 * p) * clamp(speedNorm, 0.7, 1.4);
  }

  // ---- Pose: run -------------------------------------------------------------
  _poseRun(speedNorm) {
    const r = this.rig;
    const p = this.proc.cycle;
    const s = Math.sin(p);
    const c = Math.cos(p);

    this._swing(r.lThigh, AX_X, -s * 0.85 - 0.12);
    this._swing(r.rThigh, AX_X, s * 0.85 - 0.12);
    const lKnee = 0.25 + 1.25 * Math.pow(Math.max(0, c), 1.1) + 0.25 * Math.max(0, -s);
    const rKnee = 0.25 + 1.25 * Math.pow(Math.max(0, -c), 1.1) + 0.25 * Math.max(0, s);
    this._swing(r.lCalf, AX_X, lKnee);
    this._swing(r.rCalf, AX_X, rKnee);
    if (r.lFoot) this._swing(r.lFoot, AX_X, 0.45 * s - 0.45 * lKnee);
    if (r.rFoot) this._swing(r.rFoot, AX_X, -0.45 * s - 0.45 * rKnee);

    // Arms pumped at ~90 degrees, alternating with legs
    this._relaxArms(1);
    this._swing(r.lClav, AX_X, 0.06 * s);
    this._swing(r.rClav, AX_X, -0.06 * s);
    this._swing(r.lUpper, AX_X, s * 0.72 + 0.05);
    this._swing(r.rUpper, AX_X, -s * 0.72 + 0.05);
    this._swing(r.lFore, AX_X, -1.25 - Math.max(0, -s) * 0.35);
    this._swing(r.rFore, AX_X, -1.25 - Math.max(0, s) * 0.35);
    this._swing(r.lFore, AX_Z, 0.16);
    this._swing(r.rFore, AX_Z, -0.16);

    // Forward lean and strong counter-rotation
    this._swing(r.pelvis, AX_X, 0.06);
    this._swing(r.pelvis, AX_Y, -s * 0.12);
    this._swing(r.spine, AX_X, 0.10);
    this._swing(r.spine1, AX_X, 0.05);
    this._swing(r.spine2, AX_Y, s * 0.14);
    this._swing(r.spine2, AX_X, 0.04);
    this._swing(r.neck, AX_X, -0.06);
    this._swing(r.head, AX_X, -0.14);
    this._swing(r.head, AX_Y, -s * 0.05);

    this._bobTarget = 0.04 * Math.cos(2 * p + 0.4) * clamp(speedNorm, 0.8, 1.5);
  }

  // ---- Pose: sit -------------------------------------------------------------
  _poseSit(mode = 'single') {
    const r = this.rig;
    const t = this.proc.time;
    const breath = Math.sin(t * 1.5);

    // Physical sit solve: hips rest on the seat top (plus the body lift), the
    // knees drop only as far as needed and the shins stay vertical so the feet
    // land on the floor for every seat height (chair, sofa or bench). A small
    // per-model calibration in _updateProcedural removes the last centimetres.
    const seatTop = Number.isFinite(this.seatTop) ? this.seatTop : 0.48;
    const hipY = seatTop + this._sitLift;
    const ankleY = (Number.isFinite(this._ankleStandY) ? this._ankleStandY : 0.08)
      + (this._ankleSolveOffset || 0);
    const calfDrop = Number.isFinite(this._calfDropRest) ? this._calfDropRest : 0.40;
    const kneeY = ankleY + calfDrop;
    const thighDrop = Math.max(0.02, hipY - kneeY);
    const thighLen = Number.isFinite(this._thighLen) ? this._thighLen : 0.433;
    const theta = Math.asin(clamp(thighDrop / thighLen, 0.02, 0.98));
    const legAngle = Math.PI / 2 - theta;       // rotation from the hanging rest pose

    this._swing(r.lThigh, AX_X, -legAngle);
    this._swing(r.rThigh, AX_X, -legAngle);
    this._swing(r.lThigh, AX_Z, 0.07);
    this._swing(r.rThigh, AX_Z, -0.07);
    this._swing(r.lCalf, AX_X, legAngle);
    this._swing(r.rCalf, AX_X, legAngle);
    if (r.lFoot) this._swing(r.lFoot, AX_X, 0.05);
    if (r.rFoot) this._swing(r.rFoot, AX_X, 0.05);

    // Slight recline + breathing
    this._swing(r.pelvis, AX_X, -0.08);
    this._swing(r.spine, AX_X, 0.03);
    this._swing(r.spine2, AX_X, 0.02 + 0.02 * breath);
    this._relaxArms(1);

    if (mode === 'phone') {
      // Right hand holds a phone to the ear, left hand rests on the lap
      this._swing(r.rClav, AX_Z, 0.12);
      this._swing(r.rUpper, AX_Z, 0.62);
      this._swing(r.rUpper, AX_X, -0.44 + 0.02 * breath);
      this._swing(r.rFore, AX_X, -2.22 - 0.03 * breath);
      this._swing(r.rFore, AX_Z, -0.35);
      this._swing(r.rHand, AX_X, -0.25);
      this._swing(r.lUpper, AX_X, -0.22);
      this._swing(r.lFore, AX_X, -0.95 - 0.02 * breath);
      this._swing(r.lFore, AX_Z, 0.28);
      this._swing(r.head, AX_X, 0.03);
      this._swing(r.head, AX_Y, 0.08 + 0.16 * Math.sin(t * 0.5));
    } else if (mode === 'read') {
      this._swing(r.lUpper, AX_X, -0.40);
      this._swing(r.rUpper, AX_X, -0.40);
      this._swing(r.lUpper, AX_Z, -0.05);
      this._swing(r.rUpper, AX_Z, 0.05);
      this._swing(r.lFore, AX_X, -1.35 - 0.02 * breath);
      this._swing(r.rFore, AX_X, -1.35 - 0.02 * breath);
      this._swing(r.lFore, AX_Z, 0.28);
      this._swing(r.rFore, AX_Z, -0.28);
      this._swing(r.lHand, AX_X, -0.25);
      this._swing(r.rHand, AX_X, -0.25);
      this._swing(r.neck, AX_X, 0.16);
      this._swing(r.head, AX_X, 0.24 + 0.02 * Math.sin(t * 1.1));
      this._swing(r.head, AX_Y, 0.05 * Math.sin(t * 0.45));
    } else if (mode === 'wait') {
      // Hands on the lap, one foot tapping, glancing around the room
      this._swing(r.lUpper, AX_X, -0.22);
      this._swing(r.rUpper, AX_X, -0.22);
      this._swing(r.lFore, AX_X, -0.95 - 0.02 * breath);
      this._swing(r.rFore, AX_X, -0.90 - 0.02 * breath);
      this._swing(r.lFore, AX_Z, 0.28);
      this._swing(r.rFore, AX_Z, -0.28);
      const tap = Math.max(0, Math.sin(t * 4.2));
      if (r.rFoot) this._swing(r.rFoot, AX_X, 0.08 * tap);
      this._swing(r.spine2, AX_Y, 0.06 * Math.sin(t * 0.55));
      this._swing(r.neck, AX_Y, 0.10 * Math.sin(t * 0.55));
      this._swing(r.head, AX_X, 0.03 - 0.01 * breath);
      this._swing(r.head, AX_Y, 0.26 * Math.sin(t * 0.55));
    } else if (mode === 'talk') {
      const g = Math.sin(t * 2.6);
      const g2 = Math.sin(t * 3.4 + 1.1);
      const nod = Math.sin(t * 4.2) * 0.5 + Math.sin(t * 1.7) * 0.5;
      this._swing(r.lUpper, AX_X, -0.24 + g * 0.06);
      this._swing(r.rUpper, AX_X, -0.34 + g * 0.10);
      this._swing(r.lFore, AX_X, -0.98 - Math.max(0, g2) * 0.26);
      this._swing(r.rFore, AX_X, -1.22 - Math.max(0, g) * 0.32);
      this._swing(r.lFore, AX_Z, 0.34 + g * 0.08);
      this._swing(r.rFore, AX_Z, -0.30 - g * 0.10);
      this._swing(r.lHand, AX_X, -0.15 + g2 * 0.12);
      this._swing(r.rHand, AX_X, -0.15 + g * 0.15);
      this._swing(r.spine2, AX_Y, 0.06 * g2);
      this._swing(r.neck, AX_Y, 0.07 * g);
      this._swing(r.head, AX_Y, 0.10 * g2);
      this._swing(r.head, AX_X, 0.03 + 0.05 * nod);
    } else {
      // Hands resting on the lap, elbows soft
      this._swing(r.lUpper, AX_X, -0.22);
      this._swing(r.rUpper, AX_X, -0.22);
      this._swing(r.lFore, AX_X, -0.95 - 0.02 * breath);
      this._swing(r.rFore, AX_X, -0.90 - 0.02 * breath);
      this._swing(r.lFore, AX_Z, 0.28);
      this._swing(r.rFore, AX_Z, -0.28);
      this._swing(r.head, AX_X, 0.03 - 0.01 * breath);
      this._swing(r.head, AX_Y, Math.sin(t * 0.37) * 0.12);
    }
  }

  // ---- Pose: talk ------------------------------------------------------------
  _poseTalk() {
    const r = this.rig;
    const t = this.proc.time;
    const g = Math.sin(t * 2.6);
    const g2 = Math.sin(t * 3.4 + 1.1);
    const nod = Math.sin(t * 4.2) * 0.5 + Math.sin(t * 1.7) * 0.5;

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.10 + g * 0.06);
    this._swing(r.rUpper, AX_X, -0.28 + g * 0.10);
    this._swing(r.lFore, AX_X, -0.45 - Math.max(0, g2) * 0.30);
    this._swing(r.rFore, AX_X, -0.85 - Math.max(0, g) * 0.42);
    this._swing(r.lFore, AX_Z, 0.30 + g * 0.08);
    this._swing(r.rFore, AX_Z, -0.22 - g * 0.10);
    this._swing(r.lHand, AX_X, -0.15 + g2 * 0.12);
    this._swing(r.rHand, AX_X, -0.15 + g * 0.15);

    this._swing(r.pelvis, AX_Z, 0.02 * Math.sin(t * 0.6));
    this._swing(r.spine, AX_Z, -0.02 * Math.sin(t * 0.6));
    this._swing(r.spine2, AX_X, 0.03 + 0.02 * g);
    this._swing(r.spine2, AX_Y, 0.05 * g2);
    this._swing(r.neck, AX_Y, 0.05 * g);
    this._swing(r.head, AX_Y, 0.08 * g2);
    this._swing(r.head, AX_X, 0.03 + 0.045 * nod);
  }

  // ---- Pose: phone -----------------------------------------------------------
  _posePhone() {
    const r = this.rig;
    const t = this.proc.time;
    const breath = Math.sin(t * 1.6);

    this._relaxArms(1);
    // Right hand raised to the ear
    this._swing(r.rClav, AX_Z, 0.12);
    this._swing(r.rUpper, AX_Z, 0.62);
    this._swing(r.rUpper, AX_X, -0.38 + 0.02 * breath);
    this._swing(r.rFore, AX_X, -2.42 - 0.03 * breath);
    this._swing(r.rFore, AX_Z, -0.35);
    this._swing(r.rHand, AX_X, -0.25);
    // Left arm relaxed, hand slightly in front holding a clipboard/phone
    this._swing(r.lUpper, AX_X, -0.12);
    this._swing(r.lFore, AX_X, -0.85 - 0.03 * breath);
    this._swing(r.lFore, AX_Z, 0.42);
    this._swing(r.lHand, AX_X, -0.2);

    this._swing(r.spine2, AX_X, 0.03 + 0.02 * breath);
    this._swing(r.head, AX_Y, 0.10 * Math.sin(t * 0.5) - 0.10);
    this._swing(r.head, AX_X, 0.07 + 0.02 * Math.sin(t * 0.8));
    this._swing(r.pelvis, AX_Z, 0.025 * Math.sin(t * 0.6));
    this._swing(r.spine, AX_Z, -0.025 * Math.sin(t * 0.6));
  }

  // ---- Pose: read ------------------------------------------------------------
  _poseRead() {
    const r = this.rig;
    const t = this.proc.time;
    const breath = Math.sin(t * 1.6);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.38);
    this._swing(r.rUpper, AX_X, -0.38);
    this._swing(r.lUpper, AX_Z, -0.05);
    this._swing(r.rUpper, AX_Z, 0.05);
    this._swing(r.lFore, AX_X, -1.45 - 0.02 * breath);
    this._swing(r.rFore, AX_X, -1.45 - 0.02 * breath);
    this._swing(r.lFore, AX_Z, 0.30);
    this._swing(r.rFore, AX_Z, -0.30);
    this._swing(r.lHand, AX_X, -0.25);
    this._swing(r.rHand, AX_X, -0.25);

    // slightly bent, looking down at the object being read
    this._swing(r.spine, AX_X, 0.07);
    this._swing(r.spine2, AX_X, 0.05 + 0.02 * breath);
    this._swing(r.neck, AX_X, 0.16);
    this._swing(r.head, AX_X, 0.24 + 0.02 * Math.sin(t * 1.1));
    this._swing(r.head, AX_Y, 0.05 * Math.sin(t * 0.45));
  }

  // ---- Pose: wave ------------------------------------------------------------
  _poseWave() {
    const r = this.rig;
    const t = this.proc.time;
    const w = Math.sin(t * 9.0);

    this._relaxArms(1);
    // Right arm raised, forearm waving
    this._swing(r.rClav, AX_Z, -0.15);
    this._swing(r.rUpper, AX_Z, -1.22);
    this._swing(r.rUpper, AX_X, -0.12);
    this._swing(r.rFore, AX_Z, -1.05 + w * 0.38);
    this._swing(r.rFore, AX_X, -0.10);
    this._swing(r.rHand, AX_Z, -0.1 + w * 0.2);

    // Left arm relaxed, slight friendly lean/tilt
    this._swing(r.lFore, AX_X, -0.35);
    this._swing(r.spine, AX_Z, -0.04);
    this._swing(r.spine2, AX_Z, -0.03);
    this._swing(r.spine2, AX_X, 0.03 + 0.02 * Math.sin(t * 2.2));
    this._swing(r.neck, AX_Z, 0.06);
    this._swing(r.head, AX_Z, 0.07);
    this._swing(r.head, AX_X, -0.03 + 0.02 * Math.sin(t * 2.2));
    this._swing(r.head, AX_Y, -0.06);
  }

  // ---- Pose: reactions -------------------------------------------------------
  _poseReact(kind) {
    const r = this.rig;
    const t = this.proc.time;
    this._relaxArms(1);

    if (kind === 'happy') {
      const b = Math.sin(t * 7.5);
      this._swing(r.lUpper, AX_Z, 0.5);
      this._swing(r.rUpper, AX_Z, -0.5);
      this._swing(r.lUpper, AX_X, -0.3);
      this._swing(r.rUpper, AX_X, -0.3);
      this._swing(r.lFore, AX_X, -1.2 - 0.2 * b);
      this._swing(r.rFore, AX_X, -1.2 + 0.2 * b);
      this._swing(r.spine2, AX_X, -0.03 + 0.03 * b);
      this._swing(r.head, AX_X, -0.08 + 0.04 * b);
      this._bobTarget = 0.025 * Math.abs(b);
    } else if (kind === 'surprise') {
      const k = Math.min(1, t * 5);
      this._swing(r.lUpper, AX_Z, 0.35 * k);
      this._swing(r.rUpper, AX_Z, -0.35 * k);
      this._swing(r.lUpper, AX_X, -0.25 * k);
      this._swing(r.rUpper, AX_X, -0.25 * k);
      this._swing(r.lFore, AX_X, -1.05 * k);
      this._swing(r.rFore, AX_X, -1.05 * k);
      this._swing(r.spine, AX_X, -0.07 * k);
      this._swing(r.spine2, AX_X, -0.05 * k);
      this._swing(r.head, AX_X, -0.16 * k);
    } else { // shy
      this._swing(r.lUpper, AX_X, -0.25);
      this._swing(r.rUpper, AX_X, -0.25);
      this._swing(r.lFore, AX_X, -1.55);
      this._swing(r.rFore, AX_X, -1.55);
      this._swing(r.lFore, AX_Z, 0.55);
      this._swing(r.rFore, AX_Z, -0.55);
      this._swing(r.spine, AX_X, 0.06);
      this._swing(r.spine2, AX_X, 0.08);
      this._swing(r.spine2, AX_Y, 0.16);
      this._swing(r.head, AX_Y, 0.30);
      this._swing(r.head, AX_X, 0.22);
      this._swing(r.pelvis, AX_Z, 0.04);
    }
  }

  // ---- Pose: type at a keyboard ----------------------------------------------
  _poseType() {
    const r = this.rig;
    const t = this.proc.time;
    const breath = Math.sin(t * 1.7);
    const tapA = Math.sin(t * 10.5);
    const tapB = Math.sin(t * 11.3 + 1.8);
    const tapC = Math.sin(t * 9.1 + 0.7);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.48);
    this._swing(r.rUpper, AX_X, -0.48);
    this._swing(r.lUpper, AX_Z, 0.16);
    this._swing(r.rUpper, AX_Z, -0.16);
    this._swing(r.lFore, AX_X, -1.05 + tapA * 0.035);
    this._swing(r.rFore, AX_X, -1.05 + tapB * 0.035);
    this._swing(r.lFore, AX_Z, 0.32 + tapC * 0.03);
    this._swing(r.rFore, AX_Z, -0.32 - tapA * 0.03);
    this._swing(r.lHand, AX_X, -0.18 + tapA * 0.16);
    this._swing(r.rHand, AX_X, -0.18 + tapB * 0.16);
    this._swing(r.lHand, AX_Z, tapC * 0.05);
    this._swing(r.rHand, AX_Z, -tapA * 0.05);

    this._swing(r.spine, AX_X, 0.06);
    this._swing(r.spine2, AX_X, 0.04 + 0.015 * breath);
    this._swing(r.spine2, AX_Y, 0.03 * Math.sin(t * 0.7));
    this._swing(r.neck, AX_X, 0.10);
    this._swing(r.head, AX_X, 0.16 + 0.015 * breath);
    this._swing(r.head, AX_Y, 0.06 * Math.sin(t * 0.8));
  }

  // ---- Pose: write / fill in paperwork ---------------------------------------
  _poseWrite() {
    const r = this.rig;
    const t = this.proc.time;
    const wr = Math.sin(t * 7.2);
    const wr2 = Math.sin(t * 7.2 + 1.3);
    const breath = Math.sin(t * 1.6);

    this._relaxArms(1);
    // Left hand steadies a clipboard / paper in front of the chest
    this._swing(r.lUpper, AX_X, -0.42);
    this._swing(r.lUpper, AX_Y, -0.22);
    this._swing(r.lFore, AX_X, -1.18 - 0.02 * breath);
    this._swing(r.lFore, AX_Z, 0.42);
    this._swing(r.lHand, AX_X, -0.22);
    // Right hand writes with small pen strokes
    this._swing(r.rUpper, AX_X, -0.46 + 0.015 * wr);
    this._swing(r.rUpper, AX_Y, 0.26);
    this._swing(r.rFore, AX_X, -1.28 + 0.06 * wr);
    this._swing(r.rFore, AX_Z, -0.40 + 0.05 * wr2);
    this._swing(r.rHand, AX_X, -0.28 + 0.18 * wr);
    this._swing(r.rHand, AX_Z, 0.10 * wr2);

    this._swing(r.spine, AX_X, 0.08);
    this._swing(r.spine2, AX_X, 0.05 + 0.015 * breath);
    this._swing(r.spine2, AX_Y, 0.05);
    this._swing(r.neck, AX_X, 0.12);
    this._swing(r.head, AX_X, 0.20 + 0.015 * breath);
    this._swing(r.head, AX_Y, 0.08 + 0.04 * Math.sin(t * 0.6));
    this._swing(r.pelvis, AX_Z, 0.015 * Math.sin(t * 0.5));
  }

  // ---- Pose: examine / palpate a patient -------------------------------------
  _poseExamine() {
    const r = this.rig;
    const t = this.proc.time;
    const reach = Math.sin(t * 1.6);
    const pat = Math.sin(t * 3.1);
    const breath = Math.sin(t * 1.7);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.30);
    this._swing(r.lFore, AX_X, -1.05 - 0.03 * breath);
    this._swing(r.lFore, AX_Z, 0.38);
    this._swing(r.lHand, AX_X, -0.20);
    this._swing(r.rUpper, AX_X, -0.72 - 0.10 * reach);
    this._swing(r.rUpper, AX_Y, 0.18);
    this._swing(r.rFore, AX_X, -0.92 + 0.10 * reach);
    this._swing(r.rFore, AX_Z, -0.28);
    this._swing(r.rHand, AX_X, 0.15 * pat);
    this._swing(r.spine, AX_X, 0.14);
    this._swing(r.spine2, AX_X, 0.10 + 0.02 * breath);
    this._swing(r.neck, AX_X, 0.10);
    this._swing(r.head, AX_X, 0.20 + 0.05 * pat);
    this._swing(r.head, AX_Y, 0.12 + 0.08 * Math.sin(t * 0.7));
    this._swing(r.pelvis, AX_X, 0.04);
    this._swing(r.lThigh, AX_X, -0.05);
    this._swing(r.rThigh, AX_X, 0.05);
  }

  // ---- Pose: look around / scan the room -------------------------------------
  _poseLookAround() {
    const r = this.rig;
    const t = this.proc.time;
    const scan = Math.sin(t * 0.85);
    const scan2 = Math.sin(t * 0.62 + 1.2);
    const breath = Math.sin(t * 1.7);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, 0.04 + 0.015 * breath);
    this._swing(r.rUpper, AX_X, 0.04 - 0.015 * breath);
    this._swing(r.lUpper, AX_Z, -0.12);
    this._swing(r.lFore, AX_X, -0.34);
    this._swing(r.rFore, AX_X, -0.28);
    this._swing(r.lFore, AX_Z, 0.30);
    this._swing(r.lHand, AX_X, -0.10);
    this._swing(r.rHand, AX_X, -0.08);

    this._swing(r.pelvis, AX_Z, 0.02 * Math.sin(t * 0.4));
    this._swing(r.spine, AX_Y, 0.14 * scan);
    this._swing(r.spine2, AX_Y, 0.18 * scan);
    this._swing(r.neck, AX_Y, 0.24 * scan);
    this._swing(r.head, AX_Y, 0.34 * scan);
    this._swing(r.head, AX_X, -0.03 + 0.05 * Math.abs(scan2));
    this._swing(r.head, AX_Z, 0.03 * scan2);
  }

  // ---- Pose: drink from a cup ------------------------------------------------
  _poseDrink() {
    const r = this.rig;
    const t = this.proc.time;
    const cyc = 0.5 + 0.5 * Math.sin(t * 1.5);
    const lift = smooth(clamp((cyc - 0.25) / 0.5, 0, 1));

    this._relaxArms(1);
    this._swing(r.rClav, AX_Z, 0.08 * lift);
    this._swing(r.rUpper, AX_Z, 0.30 * lift);
    this._swing(r.rUpper, AX_X, -0.25 - 0.35 * lift);
    this._swing(r.rFore, AX_X, -0.55 - 1.35 * lift);
    this._swing(r.rFore, AX_Z, -0.28 - 0.12 * lift);
    this._swing(r.rHand, AX_X, -0.2 - 0.15 * lift);
    this._swing(r.lUpper, AX_X, -0.12);
    this._swing(r.lFore, AX_X, -0.45);
    this._swing(r.lFore, AX_Z, 0.18);
    this._swing(r.spine, AX_X, 0.02 - 0.05 * lift);
    this._swing(r.spine2, AX_X, 0.02 - 0.04 * lift);
    this._swing(r.neck, AX_X, -0.06 * lift);
    this._swing(r.head, AX_X, -0.10 * lift + 0.03 * (1 - lift));
    this._swing(r.head, AX_Y, 0.05 * Math.sin(t * 0.5));
  }

  // ---- Pose: stretch / loosen up ---------------------------------------------
  _poseStretch() {
    const r = this.rig;
    const t = this.proc.time;
    const cyc = 0.5 + 0.5 * Math.sin(t * 0.8);
    const arms = 0.65 + 0.35 * cyc;
    const side = Math.sin(t * 0.55);

    this._relaxArms(1);
    this._swing(r.lClav, AX_Z, 0.22 * arms);
    this._swing(r.rClav, AX_Z, -0.22 * arms);
    this._swing(r.lUpper, AX_Z, 1.85 * arms);
    this._swing(r.rUpper, AX_Z, -1.85 * arms);
    this._swing(r.lUpper, AX_X, -0.18);
    this._swing(r.rUpper, AX_X, -0.18);
    this._swing(r.lFore, AX_X, -0.35 * arms);
    this._swing(r.rFore, AX_X, -0.35 * arms);
    this._swing(r.pelvis, AX_Z, 0.06 * side);
    this._swing(r.spine, AX_Z, -0.10 * side);
    this._swing(r.spine2, AX_Z, -0.10 * side);
    this._swing(r.spine, AX_X, -0.08 * arms);
    this._swing(r.spine2, AX_X, -0.06 * arms);
    this._swing(r.head, AX_X, -0.16 * arms);
    this._swing(r.head, AX_Z, 0.08 * side);
    this._swing(r.lThigh, AX_Z, 0.06 * side);
    this._swing(r.rThigh, AX_Z, 0.06 * side);
  }

  // ---- Pose: rub hands with sanitizer ----------------------------------------
  _poseSanitize() {
    const r = this.rig;
    const t = this.proc.time;
    const rub = Math.sin(t * 7.5);
    const rub2 = Math.sin(t * 7.5 + 1.6);
    const breath = Math.sin(t * 1.7);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.36);
    this._swing(r.rUpper, AX_X, -0.36);
    this._swing(r.lUpper, AX_Y, -0.30);
    this._swing(r.rUpper, AX_Y, 0.30);
    this._swing(r.lFore, AX_X, -1.22 + 0.07 * rub);
    this._swing(r.rFore, AX_X, -1.22 - 0.07 * rub);
    this._swing(r.lFore, AX_Z, 0.42 + 0.08 * rub2);
    this._swing(r.rFore, AX_Z, -0.42 + 0.08 * rub2);
    this._swing(r.lHand, AX_X, -0.15 + 0.18 * rub2);
    this._swing(r.rHand, AX_X, -0.15 - 0.18 * rub2);
    this._swing(r.lHand, AX_Z, 0.10 * rub);
    this._swing(r.rHand, AX_Z, -0.10 * rub);
    this._swing(r.spine, AX_X, 0.05);
    this._swing(r.spine2, AX_X, 0.03 + 0.015 * breath);
    this._swing(r.neck, AX_X, 0.10);
    this._swing(r.head, AX_X, 0.16);
    this._swing(r.spine2, AX_Y, 0.04 * Math.sin(t * 0.6));
  }

  // ---- Pose: adjust uniform / badge / belt -----------------------------------
  _poseAdjust() {
    const r = this.rig;
    const t = this.proc.time;
    const tug = Math.sin(t * 2.4);
    const look = Math.sin(t * 0.5);

    this._relaxArms(1);
    // Left hand adjusts collar / lanyard at the chest
    this._swing(r.lUpper, AX_X, -0.42);
    this._swing(r.lUpper, AX_Y, -0.38);
    this._swing(r.lFore, AX_X, -1.75 + 0.10 * tug);
    this._swing(r.lFore, AX_Z, 0.55);
    this._swing(r.lHand, AX_X, -0.25 + 0.12 * tug);
    // Right hand adjusts belt / cuff at the waist
    this._swing(r.rUpper, AX_X, -0.08);
    this._swing(r.rUpper, AX_Z, 0.14);
    this._swing(r.rFore, AX_X, -0.95 + 0.08 * tug);
    this._swing(r.rFore, AX_Z, -0.45);
    this._swing(r.rHand, AX_X, -0.2 + 0.15 * tug);
    this._swing(r.spine, AX_X, 0.04);
    this._swing(r.spine2, AX_X, 0.03);
    this._swing(r.spine2, AX_Y, 0.05 * look);
    this._swing(r.neck, AX_X, 0.12);
    this._swing(r.head, AX_X, 0.16 + 0.03 * tug);
    this._swing(r.head, AX_Y, 0.10 * look);
  }

  // ---- Pose: fold arms while waiting / observing -----------------------------
  _poseFoldArms() {
    const r = this.rig;
    const t = this.proc.time;
    const sway = Math.sin(t * 0.5);
    const breath = Math.sin(t * 1.6);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.30);
    this._swing(r.rUpper, AX_X, -0.30);
    this._swing(r.lUpper, AX_Y, -0.55);
    this._swing(r.rUpper, AX_Y, 0.55);
    this._swing(r.lFore, AX_X, -1.95);
    this._swing(r.rFore, AX_X, -1.95);
    this._swing(r.lFore, AX_Z, 0.78);
    this._swing(r.rFore, AX_Z, -0.78);
    this._swing(r.lHand, AX_X, -0.10);
    this._swing(r.rHand, AX_X, -0.10);
    this._swing(r.spine2, AX_X, 0.02 + 0.02 * breath);
    this._swing(r.pelvis, AX_Z, 0.02 * sway);
    this._swing(r.spine, AX_Z, -0.02 * sway);
    this._swing(r.neck, AX_Y, 0.14 * sway);
    this._swing(r.head, AX_Y, 0.24 * sway);
    this._swing(r.head, AX_X, 0.02);
  }

  // ---- Pose: talk on a handheld radio ----------------------------------------
  _poseRadio() {
    const r = this.rig;
    const t = this.proc.time;
    const talk = Math.sin(t * 3.0);
    const scan = Math.sin(t * 0.55);

    this._relaxArms(1);
    this._swing(r.rClav, AX_Z, 0.10);
    this._swing(r.rUpper, AX_Z, 0.42);
    this._swing(r.rUpper, AX_X, -0.42 + 0.03 * talk);
    this._swing(r.rFore, AX_X, -2.08 - 0.04 * talk);
    this._swing(r.rFore, AX_Z, -0.35);
    this._swing(r.rHand, AX_X, -0.20);
    this._swing(r.lUpper, AX_X, -0.05);
    this._swing(r.lUpper, AX_Z, 0.06);
    this._swing(r.lFore, AX_X, -0.85 - 0.04 * talk);
    this._swing(r.lFore, AX_Z, 0.42);
    this._swing(r.spine2, AX_X, 0.02 + 0.015 * Math.sin(t * 1.7));
    this._swing(r.spine2, AX_Y, 0.10 * scan);
    this._swing(r.neck, AX_Y, 0.16 * scan);
    this._swing(r.head, AX_Y, 0.22 * scan);
    this._swing(r.head, AX_X, 0.04 + 0.03 * talk);
  }

  // ---- Pose: mop / sweep the floor -------------------------------------------
  _poseMop() {
    const r = this.rig;
    const t = this.proc.time;
    const p = Math.sin(t * 2.0);
    const p2 = Math.sin(t * 2.0 + 1.1);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.52 - 0.14 * p);
    this._swing(r.rUpper, AX_X, -0.54 + 0.14 * p);
    this._swing(r.lUpper, AX_Y, -0.32);
    this._swing(r.rUpper, AX_Y, 0.32);
    this._swing(r.lFore, AX_X, -0.85 - 0.12 * p2);
    this._swing(r.rFore, AX_X, -0.88 + 0.12 * p2);
    this._swing(r.lFore, AX_Z, 0.35);
    this._swing(r.rFore, AX_Z, -0.35);
    this._swing(r.lHand, AX_X, -0.20);
    this._swing(r.rHand, AX_X, -0.20);
    this._swing(r.spine, AX_X, 0.13 + 0.03 * p);
    this._swing(r.spine1, AX_X, 0.05);
    this._swing(r.spine2, AX_X, 0.05);
    this._swing(r.spine, AX_Y, 0.16 * p);
    this._swing(r.spine2, AX_Y, 0.12 * p);
    this._swing(r.neck, AX_Y, -0.10 * p);
    this._swing(r.head, AX_X, 0.16 - 0.04 * p);
    this._swing(r.head, AX_Y, -0.08 * p);
    this._swing(r.pelvis, AX_Y, -0.10 * p);
    this._swing(r.lThigh, AX_X, -0.22 - 0.08 * p);
    this._swing(r.rThigh, AX_X, 0.12 + 0.08 * p);
    this._swing(r.lCalf, AX_X, 0.18);
    this._swing(r.rCalf, AX_X, 0.10);
    this._bobTarget = 0.012 * Math.abs(p);
  }

  // ---- Pose: carry a box / tray ----------------------------------------------
  _poseCarry() {
    const r = this.rig;
    const t = this.proc.time;
    const breathe = Math.sin(t * 1.8);
    const shift = Math.sin(t * 0.6);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.36);
    this._swing(r.rUpper, AX_X, -0.36);
    this._swing(r.lUpper, AX_Z, 0.16);
    this._swing(r.rUpper, AX_Z, -0.16);
    this._swing(r.lFore, AX_X, -1.42 + 0.025 * breathe);
    this._swing(r.rFore, AX_X, -1.42 + 0.025 * breathe);
    this._swing(r.lFore, AX_Z, 0.44);
    this._swing(r.rFore, AX_Z, -0.44);
    this._swing(r.lHand, AX_X, -0.20);
    this._swing(r.rHand, AX_X, -0.20);
    this._swing(r.spine, AX_X, -0.03);
    this._swing(r.spine2, AX_X, 0.02 + 0.015 * breathe);
    this._swing(r.pelvis, AX_Z, 0.025 * shift);
    this._swing(r.spine, AX_Z, -0.025 * shift);
    this._swing(r.head, AX_Y, 0.16 * Math.sin(t * 0.45));
    this._swing(r.head, AX_X, -0.02);
    this._swing(r.lThigh, AX_X, -0.04 + 0.03 * shift);
    this._swing(r.rThigh, AX_X, 0.04 - 0.03 * shift);
    this._bobTarget = 0.01 * Math.abs(shift);
  }

  // ---- Pose: cook / stir a pot -------------------------------------------------
  _poseCook() {
    const r = this.rig;
    const t = this.proc.time;
    const stir = t * 3.4;
    const cx = Math.cos(stir);
    const cz = Math.sin(stir);
    const breath = Math.sin(t * 1.6);

    this._relaxArms(1);
    // Left hand steadies the pan handle
    this._swing(r.lUpper, AX_X, -0.50);
    this._swing(r.lUpper, AX_Y, -0.20);
    this._swing(r.lFore, AX_X, -0.95);
    this._swing(r.lFore, AX_Z, 0.34);
    this._swing(r.lHand, AX_X, -0.15);
    // Right hand stirs in circles
    this._swing(r.rUpper, AX_X, -0.52 + 0.05 * cz);
    this._swing(r.rUpper, AX_Y, 0.22 + 0.05 * cx);
    this._swing(r.rFore, AX_X, -1.15 + 0.08 * cz);
    this._swing(r.rFore, AX_Z, -0.36 + 0.12 * cx);
    this._swing(r.rHand, AX_X, -0.2 + 0.15 * cz);
    this._swing(r.rHand, AX_Z, 0.12 * cx);
    this._swing(r.spine, AX_X, 0.10);
    this._swing(r.spine2, AX_X, 0.06 + 0.015 * breath);
    this._swing(r.spine2, AX_Y, 0.04 * cx);
    this._swing(r.neck, AX_X, 0.14);
    this._swing(r.head, AX_X, 0.18 + 0.03 * cz);
    this._swing(r.head, AX_Y, 0.08 * cx);
  }

  // ---- Pose: taste food from a spoon -----------------------------------------
  _poseTaste() {
    const r = this.rig;
    const t = this.proc.time;
    const cyc = 0.5 + 0.5 * Math.sin(t * 1.3);
    const lift = smooth(clamp((cyc - 0.2) / 0.5, 0, 1));
    const chew = Math.sin(t * 8.0) * lift;

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.32);
    this._swing(r.lFore, AX_X, -1.0);
    this._swing(r.lFore, AX_Z, 0.34);
    this._swing(r.rClav, AX_Z, 0.08 * lift);
    this._swing(r.rUpper, AX_Z, 0.28 * lift);
    this._swing(r.rUpper, AX_X, -0.25 - 0.35 * lift);
    this._swing(r.rFore, AX_X, -0.55 - 1.32 * lift);
    this._swing(r.rFore, AX_Z, -0.28 - 0.10 * lift);
    this._swing(r.rHand, AX_X, -0.2 - 0.12 * lift);
    this._swing(r.spine, AX_X, 0.04);
    this._swing(r.spine2, AX_X, 0.02);
    this._swing(r.head, AX_X, 0.04 - 0.08 * lift + 0.03 * chew);
    this._swing(r.head, AX_Z, 0.04 * Math.sin(t * 0.7));
  }

  // ---- Pose: look through a microscope ---------------------------------------
  _poseMicroscope() {
    const r = this.rig;
    const t = this.proc.time;
    const focus = Math.sin(t * 1.1);
    const knob = Math.sin(t * 2.8);
    const breath = Math.sin(t * 1.5);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.56);
    this._swing(r.rUpper, AX_X, -0.50);
    this._swing(r.lUpper, AX_Y, -0.32);
    this._swing(r.rUpper, AX_Y, 0.32);
    this._swing(r.lFore, AX_X, -1.20 + 0.04 * knob);
    this._swing(r.rFore, AX_X, -1.28 - 0.06 * knob);
    this._swing(r.lFore, AX_Z, 0.42);
    this._swing(r.rFore, AX_Z, -0.42);
    this._swing(r.lHand, AX_X, -0.20 + 0.10 * knob);
    this._swing(r.rHand, AX_X, -0.15 + 0.14 * knob);
    this._swing(r.spine, AX_X, 0.24 + 0.03 * focus);
    this._swing(r.spine1, AX_X, 0.10);
    this._swing(r.spine2, AX_X, 0.08 + 0.02 * breath);
    this._swing(r.neck, AX_X, 0.16);
    this._swing(r.head, AX_X, 0.28 + 0.03 * focus);
    this._swing(r.head, AX_Y, 0.04 * Math.sin(t * 0.6));
    this._swing(r.lThigh, AX_X, -0.05);
    this._swing(r.rThigh, AX_X, 0.05);
  }

  // ---- Pose: eye / ear examination -------------------------------------------
  _poseEyeExam() {
    const r = this.rig;
    const t = this.proc.time;
    const aim = Math.sin(t * 1.4);
    const beam = Math.sin(t * 3.2);

    this._relaxArms(1);
    // Left hand holds up a chart / clipboard
    this._swing(r.lUpper, AX_X, -0.58);
    this._swing(r.lUpper, AX_Y, -0.24);
    this._swing(r.lFore, AX_X, -1.28 - 0.03 * aim);
    this._swing(r.lFore, AX_Z, 0.36);
    this._swing(r.lHand, AX_X, -0.15);
    // Right hand aims an instrument / directs the patient
    this._swing(r.rUpper, AX_X, -0.66 - 0.08 * aim);
    this._swing(r.rUpper, AX_Y, 0.20);
    this._swing(r.rFore, AX_X, -1.02 + 0.08 * aim);
    this._swing(r.rFore, AX_Z, -0.30 + 0.05 * beam);
    this._swing(r.rHand, AX_X, 0.10 * beam);
    this._swing(r.spine, AX_X, 0.07);
    this._swing(r.spine2, AX_X, 0.04 + 0.015 * Math.sin(t * 1.7));
    this._swing(r.spine2, AX_Y, 0.05 * aim);
    this._swing(r.neck, AX_X, 0.04);
    this._swing(r.head, AX_X, 0.06);
    this._swing(r.head, AX_Y, 0.12 + 0.08 * aim);
  }

  // ---- Pose: skin examination -------------------------------------------------
  _poseSkinExam() {
    const r = this.rig;
    const t = this.proc.time;
    const trace = Math.sin(t * 2.2);
    const trace2 = Math.cos(t * 1.7);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.52);
    this._swing(r.rUpper, AX_X, -0.52);
    this._swing(r.lUpper, AX_Y, -0.26);
    this._swing(r.rUpper, AX_Y, 0.26);
    this._swing(r.lFore, AX_X, -1.06 + 0.06 * trace);
    this._swing(r.rFore, AX_X, -1.10 + 0.06 * trace2);
    this._swing(r.lFore, AX_Z, 0.40 + 0.05 * trace2);
    this._swing(r.rFore, AX_Z, -0.40 - 0.05 * trace);
    this._swing(r.lHand, AX_X, -0.15 + 0.12 * trace);
    this._swing(r.rHand, AX_X, -0.15 + 0.12 * trace2);
    this._swing(r.spine, AX_X, 0.22);
    this._swing(r.spine1, AX_X, 0.08);
    this._swing(r.spine2, AX_X, 0.08);
    this._swing(r.neck, AX_X, 0.14);
    this._swing(r.head, AX_X, 0.24);
    this._swing(r.head, AX_Y, 0.06 * trace2);
    this._swing(r.lThigh, AX_X, -0.05);
    this._swing(r.rThigh, AX_X, 0.05);
  }

  // ---- Pose: check wristwatch -------------------------------------------------
  _poseCheckWatch() {
    const r = this.rig;
    const t = this.proc.time;
    const fidget = Math.sin(t * 2.1);
    const tap = Math.max(0, Math.sin(t * 5.4));

    this._relaxArms(1);
    // Left wrist raised across the chest
    this._swing(r.lUpper, AX_X, -0.42);
    this._swing(r.lUpper, AX_Y, -0.42);
    this._swing(r.lFore, AX_X, -1.74 + 0.04 * fidget);
    this._swing(r.lFore, AX_Z, 0.55);
    this._swing(r.lHand, AX_X, -0.12);
    // Right hand points at / taps the watch
    this._swing(r.rUpper, AX_X, -0.36 - 0.03 * tap);
    this._swing(r.rUpper, AX_Y, 0.46);
    this._swing(r.rFore, AX_X, -1.44 - 0.06 * tap);
    this._swing(r.rFore, AX_Z, -0.48);
    this._swing(r.rHand, AX_X, -0.16 + 0.12 * tap);
    this._swing(r.spine, AX_X, 0.05);
    this._swing(r.spine2, AX_X, 0.03);
    this._swing(r.neck, AX_X, 0.14);
    this._swing(r.head, AX_X, 0.18);
    this._swing(r.head, AX_Y, -0.10 + 0.04 * fidget);
    if (r.rFoot) this._swing(r.rFoot, AX_X, 0.06 * tap);
  }

  // ---- Pose: cough / sneeze into a fist --------------------------------------
  _poseCough() {
    const r = this.rig;
    const t = this.proc.time;
    const cough = Math.pow(Math.max(0, Math.sin(t * 3.6)), 3);
    const breath = Math.sin(t * 1.7);

    this._relaxArms(1);
    this._swing(r.rClav, AX_Z, 0.10);
    this._swing(r.rUpper, AX_Z, 0.40);
    this._swing(r.rUpper, AX_X, -0.34 - 0.10 * cough);
    this._swing(r.rFore, AX_X, -2.05 - 0.10 * cough);
    this._swing(r.rFore, AX_Z, -0.42);
    this._swing(r.rHand, AX_X, -0.20);
    this._swing(r.lUpper, AX_X, -0.26);
    this._swing(r.lUpper, AX_Y, -0.30);
    this._swing(r.lFore, AX_X, -1.42);
    this._swing(r.lFore, AX_Z, 0.42);
    this._swing(r.lHand, AX_X, -0.20);
    this._swing(r.spine, AX_X, 0.10 + 0.16 * cough);
    this._swing(r.spine1, AX_X, 0.05 + 0.06 * cough);
    this._swing(r.spine2, AX_X, 0.04 + 0.05 * cough + 0.015 * breath);
    this._swing(r.neck, AX_X, 0.06 * cough);
    this._swing(r.head, AX_X, 0.08 + 0.16 * cough);
    this._swing(r.head, AX_Z, 0.03 * Math.sin(t * 0.6));
    this._bobTarget = -0.012 * cough;
  }

  // ---- Pose: worried / anxious fidgeting -------------------------------------
  _poseWorry() {
    const r = this.rig;
    const t = this.proc.time;
    const wr = Math.sin(t * 3.2);
    const shift = Math.sin(t * 0.9);
    const glance = Math.sin(t * 0.7);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.34);
    this._swing(r.rUpper, AX_X, -0.34);
    this._swing(r.lUpper, AX_Y, -0.32);
    this._swing(r.rUpper, AX_Y, 0.32);
    this._swing(r.lFore, AX_X, -1.42 + 0.06 * wr);
    this._swing(r.rFore, AX_X, -1.42 - 0.06 * wr);
    this._swing(r.lFore, AX_Z, 0.46 + 0.06 * wr);
    this._swing(r.rFore, AX_Z, -0.46 + 0.06 * wr);
    this._swing(r.lHand, AX_X, -0.20 + 0.12 * wr);
    this._swing(r.rHand, AX_X, -0.20 - 0.12 * wr);
    this._swing(r.lClav, AX_Z, 0.10 + 0.04 * Math.sin(t * 1.5));
    this._swing(r.rClav, AX_Z, -0.10 - 0.04 * Math.sin(t * 1.5));
    this._swing(r.pelvis, AX_Z, 0.03 * shift);
    this._swing(r.spine, AX_Z, -0.03 * shift);
    this._swing(r.spine, AX_X, 0.05);
    this._swing(r.spine2, AX_X, 0.04);
    this._swing(r.neck, AX_Y, 0.14 * glance);
    this._swing(r.head, AX_Y, 0.26 * glance);
    this._swing(r.head, AX_X, 0.10 + 0.04 * Math.sin(t * 1.3));
    this._swing(r.head, AX_Z, 0.05 * shift);
  }

  // ---- Pose: weighing a patient on a scale -----------------------------------
  _poseWeigh() {
    const r = this.rig;
    const t = this.proc.time;
    const wob = Math.sin(t * 1.6);
    const note = Math.sin(t * 2.4);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_Z, 0.16 + 0.05 * wob);
    this._swing(r.rUpper, AX_Z, -0.16 - 0.05 * wob);
    this._swing(r.lFore, AX_X, -0.55 - 0.04 * wob);
    this._swing(r.rFore, AX_X, -0.95 - 0.06 * note);
    this._swing(r.rFore, AX_Z, -0.25);
    this._swing(r.lHand, AX_X, -0.10);
    this._swing(r.rHand, AX_X, -0.20 + 0.12 * note);
    this._swing(r.pelvis, AX_Z, 0.025 * wob);
    this._swing(r.spine, AX_Z, -0.025 * wob);
    this._swing(r.spine, AX_X, 0.04);
    this._swing(r.spine2, AX_X, 0.03 + 0.015 * Math.sin(t * 1.7));
    this._swing(r.neck, AX_X, 0.14);
    this._swing(r.head, AX_X, 0.22 + 0.02 * wob);
    this._swing(r.head, AX_Y, 0.06 * Math.sin(t * 0.6));
  }

  // ---- Pose: point / give directions -----------------------------------------
  _posePoint() {
    const r = this.rig;
    const t = this.proc.time;
    const sweep = Math.sin(t * 0.8);
    const emph = Math.sin(t * 2.6);

    this._relaxArms(1);
    // Left hand rests on the hip
    this._swing(r.lUpper, AX_X, 0.02);
    this._swing(r.lUpper, AX_Z, 0.22);
    this._swing(r.lFore, AX_X, -1.05);
    this._swing(r.lFore, AX_Z, 0.55);
    this._swing(r.lHand, AX_X, -0.15);
    // Right arm points forward with gentle emphasis
    this._swing(r.rUpper, AX_X, -1.12 - 0.05 * emph);
    this._swing(r.rUpper, AX_Y, -0.14 + 0.10 * sweep);
    this._swing(r.rFore, AX_X, -0.12 - 0.06 * emph);
    this._swing(r.rFore, AX_Z, 0.08);
    this._swing(r.rHand, AX_X, -0.05 + 0.05 * emph);
    this._swing(r.spine2, AX_Y, 0.10 * sweep);
    this._swing(r.neck, AX_Y, 0.12 * sweep);
    this._swing(r.head, AX_Y, 0.18 * sweep);
    this._swing(r.head, AX_X, 0.02);
    this._swing(r.pelvis, AX_Z, 0.02 * Math.sin(t * 0.5));
  }

  // ---- Pose: dispense medicine / hand over paperwork -------------------------
  _poseDispense() {
    const r = this.rig;
    const t = this.proc.time;
    const count = Math.sin(t * 5.5);
    const count2 = Math.sin(t * 5.5 + 1.4);
    const offer = 0.5 + 0.5 * Math.sin(t * 0.8);
    const breath = Math.sin(t * 1.7);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.40);
    this._swing(r.lUpper, AX_Y, -0.26);
    this._swing(r.lFore, AX_X, -1.16 - 0.03 * offer);
    this._swing(r.lFore, AX_Z, 0.40);
    this._swing(r.lHand, AX_X, -0.18);
    this._swing(r.rUpper, AX_X, -0.42 - 0.18 * offer);
    this._swing(r.rUpper, AX_Y, 0.28);
    this._swing(r.rFore, AX_X, -1.20 - 0.10 * offer + 0.06 * count);
    this._swing(r.rFore, AX_Z, -0.42 + 0.06 * count2);
    this._swing(r.rHand, AX_X, -0.20 + 0.16 * count);
    this._swing(r.spine, AX_X, 0.09);
    this._swing(r.spine2, AX_X, 0.05 + 0.015 * breath);
    this._swing(r.spine2, AX_Y, 0.06 * offer);
    this._swing(r.neck, AX_X, 0.10);
    this._swing(r.head, AX_X, 0.14 - 0.05 * offer + 0.02 * breath);
    this._swing(r.head, AX_Y, 0.08 * Math.sin(t * 0.7));
  }

  // ---- Pose: hold a sample tube up to the light ------------------------------
  _poseLabCheck() {
    const r = this.rig;
    const t = this.proc.time;
    const swirl = Math.sin(t * 2.2);
    const tilt = Math.sin(t * 0.9);

    this._relaxArms(1);
    this._swing(r.rClav, AX_Z, 0.08);
    this._swing(r.rUpper, AX_X, -0.62 + 0.03 * tilt);
    this._swing(r.rUpper, AX_Y, 0.32 + 0.04 * swirl);
    this._swing(r.rFore, AX_X, -1.78 + 0.05 * swirl);
    this._swing(r.rFore, AX_Z, -0.34 + 0.06 * swirl);
    this._swing(r.rHand, AX_X, -0.15);
    this._swing(r.rHand, AX_Z, 0.15 * swirl);
    this._swing(r.lUpper, AX_X, -0.30);
    this._swing(r.lUpper, AX_Y, -0.24);
    this._swing(r.lFore, AX_X, -1.08);
    this._swing(r.lFore, AX_Z, 0.36);
    this._swing(r.lHand, AX_X, -0.18);
    this._swing(r.spine, AX_X, 0.06);
    this._swing(r.spine2, AX_X, 0.03 + 0.015 * Math.sin(t * 1.7));
    this._swing(r.spine2, AX_Y, 0.05 * swirl);
    this._swing(r.neck, AX_X, 0.06);
    this._swing(r.head, AX_X, 0.10 + 0.03 * swirl);
    this._swing(r.head, AX_Y, 0.10 + 0.05 * swirl);
    this._swing(r.head, AX_Z, 0.04 * tilt);
  }

  // ---- Pose: thinking, hand on chin ------------------------------------------
  _poseThink() {
    const r = this.rig;
    const t = this.proc.time;
    const tap = Math.sin(t * 3.4);
    const shift = Math.sin(t * 0.6);

    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.24);
    this._swing(r.lUpper, AX_Y, -0.42);
    this._swing(r.lFore, AX_X, -1.28);
    this._swing(r.lFore, AX_Z, 0.52);
    this._swing(r.lHand, AX_X, -0.12);
    this._swing(r.rUpper, AX_X, -0.36);
    this._swing(r.rUpper, AX_Y, 0.52);
    this._swing(r.rFore, AX_X, -1.92 - 0.04 * tap);
    this._swing(r.rFore, AX_Z, -0.50);
    this._swing(r.rHand, AX_X, -0.16 + 0.05 * tap);
    this._swing(r.spine, AX_X, 0.03);
    this._swing(r.spine2, AX_X, 0.02 + 0.015 * Math.sin(t * 1.6));
    this._swing(r.spine2, AX_Y, 0.05 * shift);
    this._swing(r.neck, AX_X, 0.04);
    this._swing(r.head, AX_X, 0.07 + 0.03 * Math.sin(t * 1.1));
    this._swing(r.head, AX_Y, 0.10 + 0.14 * shift);
    this._swing(r.head, AX_Z, 0.04 * shift);
    this._swing(r.pelvis, AX_Z, 0.02 * shift);
    this._swing(r.spine, AX_Z, -0.02 * shift);
  }

  // ---- Pose: test a reflex with a hammer -------------------------------------
  _poseReflex() {
    const r = this.rig;
    const t = this.proc.time;
    const strike = Math.pow(Math.max(0, Math.sin(t * 3.2)), 2);
    const breath = Math.sin(t * 1.7);

    this._relaxArms(1);
    // Left hand steadies the patient's knee
    this._swing(r.lUpper, AX_X, -0.48);
    this._swing(r.lUpper, AX_Y, -0.22);
    this._swing(r.lFore, AX_X, -0.92);
    this._swing(r.lFore, AX_Z, 0.34);
    this._swing(r.lHand, AX_X, -0.15);
    // Right hand taps with the reflex hammer
    this._swing(r.rUpper, AX_X, -0.66 + 0.12 * strike);
    this._swing(r.rUpper, AX_Y, 0.20);
    this._swing(r.rFore, AX_X, -1.05 - 0.16 * strike);
    this._swing(r.rFore, AX_Z, -0.30);
    this._swing(r.rHand, AX_X, -0.10 + 0.35 * strike);
    this._swing(r.spine, AX_X, 0.20);
    this._swing(r.spine1, AX_X, 0.08);
    this._swing(r.spine2, AX_X, 0.06 + 0.015 * breath);
    this._swing(r.neck, AX_X, 0.12);
    this._swing(r.head, AX_X, 0.22 + 0.04 * strike);
    this._swing(r.head, AX_Y, 0.08 + 0.04 * Math.sin(t * 0.7));
    this._swing(r.lThigh, AX_X, -0.06);
    this._swing(r.rThigh, AX_X, 0.06);
  }

  // ---- Pose: operate a medical machine (ECG, X-ray, analyser) ----------------
  _poseMachine() {
    const r = this.rig;
    const t = this.proc.time;
    const turn = Math.sin(t * 1.8);
    const press = Math.max(0, Math.sin(t * 2.6));
    const breath = Math.sin(t * 1.6);

    this._relaxArms(1);
    // Left hand steadies the panel
    this._swing(r.lUpper, AX_X, -0.46);
    this._swing(r.lUpper, AX_Y, -0.24);
    this._swing(r.lFore, AX_X, -1.05 - 0.04 * press);
    this._swing(r.lFore, AX_Z, 0.36);
    this._swing(r.lHand, AX_X, -0.12 + 0.10 * press);
    // Right hand turns a dial and presses buttons
    this._swing(r.rUpper, AX_X, -0.48 + 0.04 * turn);
    this._swing(r.rUpper, AX_Y, 0.26);
    this._swing(r.rFore, AX_X, -1.08 + 0.08 * turn);
    this._swing(r.rFore, AX_Z, -0.38 + 0.08 * turn);
    this._swing(r.rHand, AX_X, -0.15 + 0.12 * turn);
    this._swing(r.rHand, AX_Z, 0.18 * turn);
    this._swing(r.spine, AX_X, 0.08);
    this._swing(r.spine2, AX_X, 0.04 + 0.015 * breath);
    this._swing(r.spine2, AX_Y, 0.06 * Math.sin(t * 0.6));
    this._swing(r.neck, AX_Y, 0.10 * Math.sin(t * 0.5));
    this._swing(r.head, AX_X, 0.10 + 0.02 * breath);
    this._swing(r.head, AX_Y, 0.12 * Math.sin(t * 0.5));
  }

  // ---- Look-at (applied on top of the pose) ----------------------------------
  _applyLookAtPose(dt) {
    const r = this.rig;
    if (!r.head) return;

    let wantYaw = 0;
    let wantPitch = 0;
    let want = false;

    if (this.lookAtEnabled && this._lookActive && this._lookTimer > 0) {
      const headWorld = r.head.getWorldPosition(_v1);
      _v2.copy(this.lookTarget).sub(headWorld);
      const distXZ = Math.hypot(_v2.x, _v2.z);
      if (distXZ > 0.25 && _v2.length() < 16) {
        this.root.getWorldQuaternion(_q1).invert();
        _v3.copy(_v2).applyQuaternion(_q1); // direction in character-root space
        wantYaw = Math.atan2(_v3.x, _v3.z);
        wantPitch = Math.atan2(_v3.y, Math.hypot(_v3.x, _v3.z));
        want = true;
      }
    }

    const k = 1 - Math.exp(-dt * 5.5);
    const maxYaw = 1.05;
    const maxPitch = 0.45;
    const goalYaw = want ? clamp(wantYaw, -maxYaw, maxYaw) : 0;
    const goalPitch = want ? clamp(wantPitch, -maxPitch, maxPitch) : 0;
    this._lookYaw = lerp(this._lookYaw, goalYaw, k);
    this._lookPitch = lerp(this._lookPitch, goalPitch, k);

    if (Math.abs(this._lookYaw) > 0.002 || Math.abs(this._lookPitch) > 0.002) {
      // Distribute yaw/pitch over upper spine, neck and head for a natural turn
      this._swing(r.spine2, AX_Y, this._lookYaw * 0.16);
      this._swing(r.spine2, AX_X, -this._lookPitch * 0.10);
      this._swing(r.neck, AX_Y, this._lookYaw * 0.34);
      this._swing(r.neck, AX_X, -this._lookPitch * 0.32);
      this._swing(r.head, AX_Y, this._lookYaw * 0.50);
      this._swing(r.head, AX_X, -this._lookPitch * 0.58);
    }
  }

  // Legacy helpers kept for API compatibility
  _updateLookAt() { /* handled inside _applyLookAtPose */ }
  _updateFootIK() { /* ground alignment handled by the NPC system */ }

  lookAt(worldPosition, holdSeconds = 4.0) {
    if (!worldPosition) return;
    this.lookTarget.set(worldPosition.x, worldPosition.y + 1.55, worldPosition.z);
    this._lookActive = true;
    this._lookTimer = holdSeconds;
  }

  setLookAtEnabled(enabled) {
    this.lookAtEnabled = !!enabled;
  }

  getHeight() {
    const box = new THREE.Box3().setFromObject(this.root);
    return box.max.y - box.min.y;
  }

  dispose() {
    this.mixer.uncacheRoot(this.root);
    this.root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          obj.material.forEach(m => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}

// Player controller adapter for a procedural GLB character. Mirrors the
// Humanoid.update(dt, opts) interface used by Player so the player can be
// driven by the same rigged GLB pose system as the hospital staff.
class PlayerAvatar {
  constructor(character) {
    this.character = character;
    this.root = character.root;
    this.height = 1.78;
    this.kind = 'gltf';
    this._state = '';
    this._setState('idle', 0);
  }

  _setState(name, blend = 0.16) {
    if (this._state === name) return;
    this._state = name;
    this.character.playAnimation(name, blend, true);
  }

  update(dt, opts = {}) {
    const speed = opts.speed || 0;
    const runSpeed = opts.runSpeed || 4.55;
    const grounded = opts.grounded !== false;
    let next = 'idle';
    if (grounded && speed > 0.12) {
      next = speed > Math.max(2.9, runSpeed * 0.62) ? 'run' : 'walk';
    } else if (!grounded && speed > 0.35) {
      next = 'run';
    }
    this._setState(next, next === 'idle' ? 0.22 : 0.14);
    if (next === 'walk') {
      this.character.proc.speedScale = THREE.MathUtils.clamp(speed / 2.25, 0.6, 1.5);
    } else if (next === 'run') {
      this.character.proc.speedScale = THREE.MathUtils.clamp(speed / 4.5, 0.75, 1.3);
    }
    this.character.update(dt);
  }

  getState() {
    return {
      kind: 'gltf',
      anim: this.character.currentAnimName,
      state: this._state,
      rigAvailable: !!this.character._rigAvailable,
    };
  }

  dispose() {
    this.character.dispose();
  }
}

// Character cache and loader
class CharacterLoader {
  constructor() {
    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    this.gltfCache = new Map(); // Cache raw GLTF data
    this.loadingPromises = new Map();
    // Only a couple of GLBs download/parse at once: firing all ~15 at the same
    // time flooded the single server worker and delayed the first frame.
    this.maxParallel = 2;
    this._active = 0;
    this._queue = [];
  }

  _schedule(task) {
    return new Promise((resolve, reject) => {
      const run = () => {
        this._active++;
        Promise.resolve().then(task).then(
          (v) => { this._active--; this._drain(); resolve(v); },
          (e) => { this._active--; this._drain(); reject(e); }
        );
      };
      if (this._active < this.maxParallel) run();
      else this._queue.push(run);
    });
  }

  _drain() {
    while (this._active < this.maxParallel && this._queue.length) {
      const next = this._queue.shift();
      next();
    }
  }

  // Parse a GLB once and cache it by model file name so roles that share a model
  // (e.g. doctor and nurse variants) reuse the same parsed GLTF + GPU textures.
  async _loadModel(modelName) {
    const cached = this.gltfCache.get(modelName);
    if (cached) return cached;
    if (this.loadingPromises.has(modelName)) return this.loadingPromises.get(modelName);
    const promise = this._loadGLTF(CHARACTER_ROOT + encodeURIComponent(modelName) + '?v=' + CHARACTER_VERSION);
    this.loadingPromises.set(modelName, promise);
    try {
      const gltf = await promise;
      this.gltfCache.set(modelName, gltf);
      return gltf;
    } finally {
      this.loadingPromises.delete(modelName);
    }
  }

  async loadCharacter(role, variant = 0, options = {}) {
    const manifest = CHARACTER_MANIFEST[role] || CHARACTER_MANIFEST.visitor;
    const modelName = manifest[((variant % manifest.length) + manifest.length) % manifest.length];

    // Get or load GLTF data
    const gltf = await this._loadModel(modelName);

    // Create new character instance from cached GLTF.
    // Children are noticeably shorter than adults in the scene.
    const isChild = /Child/i.test(modelName);
    const opts = { targetHeight: isChild ? 1.2 : 1.75, ...options };

    const character = await this._createCharacterFromGLTF(gltf, opts);
    character.modelName = modelName;
    character.gender = /female|woman|girl/i.test(modelName) ? 'female' : 'male';
    return character;
  }

  async _loadGLTF(url) {
    await meshoptReady;
    return this._schedule(() => new Promise((resolve, reject) => {
      this.loader.load(url, resolve, undefined, reject);
    }));
  }

  _createCharacterFromGLTF(gltf, options) {
    // Skinned meshes must be cloned with SkeletonUtils so every NPC gets its own
    // independent skeleton/bones (a plain Object3D.clone shares the source skeleton).
    const model = cloneSkinned(gltf.scene);
    const animations = gltf.animations.map(clip => clip.clone());

    // Wrap the model so the character root stays at the origin/feet and can be
    // freely positioned/rotated by the NPC system without touching bind matrices.
    const root = new THREE.Group();
    root.name = 'CharacterRoot';
    root.add(model);
    root.updateMatrixWorld(true);

    // Measure bind-pose bounds
    const box = new THREE.Box3().setFromObject(model);
    const height = Math.max(0.01, box.max.y - box.min.y);

    // Apply uniform scale to standardize height (~1.75m for adults, ~1.2m for kids)
    const targetHeight = options.targetHeight || 1.75;
    const scale = THREE.MathUtils.clamp(targetHeight / height, 0.2, 5);
    model.scale.multiplyScalar(scale);
    root.updateMatrixWorld(true);

    // Center horizontally and put the feet on y = 0
    const box2 = new THREE.Box3().setFromObject(model);
    model.position.x -= (box2.min.x + box2.max.x) / 2;
    model.position.z -= (box2.min.z + box2.max.z) / 2;
    model.position.y -= box2.min.y;

    // Create a pseudo-gltf object with the processed scene
    const processedGltf = { scene: root, animations };
    return new GLTFCharacter(processedGltf, { scale: 1, ...options });
  }

  preloadAll() {
    // Kick off every distinct character model at once (used while the
    // hospital shell is still downloading) so their downloads overlap.
    const names = new Set();
    for (const role of Object.keys(CHARACTER_MANIFEST)) {
      for (const modelName of CHARACTER_MANIFEST[role]) names.add(modelName);
    }
    return Promise.all([...names].map((modelName) =>
      this._loadModel(modelName).catch(err => {
        console.warn(`Failed to preload character model ${modelName}:`, err);
        return null;
      })
    ));
  }

  preloadRole(role) {
    const manifest = CHARACTER_MANIFEST[role] || CHARACTER_MANIFEST.visitor;
    // Only parse + cache each GLB here; per-NPC skeleton clones are created on spawn.
    const promises = manifest.map((modelName) =>
      this._loadModel(modelName).catch(err => {
        console.warn(`Failed to preload ${role} model ${modelName}:`, err);
        return null; // Return null for failed loads
      })
    );
    return Promise.all(promises);
  }

  clearCache() {
    this.gltfCache.clear();
  }
}

// Singleton instance
export const characterLoader = new CharacterLoader();

// Factory function for easy NPC creation
export async function createNPCCharacter(role, options = {}) {
  const variant = options.variant ?? Math.floor(Math.random() * (CHARACTER_MANIFEST[role]?.length || 1));
  return characterLoader.loadCharacter(role, variant, options);
}

// Main player character loaded from the new GLB pool instead of the old
// procedural stylised humanoid. Falls back gracefully in main.js if it fails.
export async function createPlayerCharacter(options = {}) {
  const character = await characterLoader.loadCharacter('player', 0, {
    targetHeight: 1.78,
    forceProcedural: true,
    ...options,
  });
  return new PlayerAvatar(character);
}

export { GLTFCharacter, PlayerAvatar, CHARACTER_MANIFEST, ANIMATION_MAP, BLEND_CONFIG };
