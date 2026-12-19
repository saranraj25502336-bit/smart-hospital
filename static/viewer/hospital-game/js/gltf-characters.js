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

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const CHARACTER_ROOT = '/static/models/characters/';
const CHARACTER_VERSION = '2';

// Resolves once the locally bundled meshopt decoder (WASM) is compiled and ready.
// All character GLBs require EXT_meshopt_compression; the CharacterLoader attaches
// this decoder to its GLTFLoader instance before loading anything.
const meshoptReady = MeshoptDecoder.ready.then(() => MeshoptDecoder);

export { meshoptReady };

// Character model manifest - maps role to available GLB files
const CHARACTER_MANIFEST = {
  doctor: [
    'Medical_Male_01.glb',
    'Medical_Male_03.glb',
    'Medical_Male_04.glb',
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
    'Female_Adult_07.glb',
    'Business_Female_01.glb',
    'Medical_Male_01.glb',
    'Medical_Male_03.glb',
    'Medical_Male_05.glb',
  ],
  patient: [
    'Medical_Male_01.glb',
    'Medical_Male_03.glb',
    'Female_Adult_07.glb',
    'Business_Female_01.glb',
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
  react_happy: { duration: 0.2, loop: false },
  react_surprise: { duration: 0.15, loop: false },
  react_shy: { duration: 0.25, loop: false },
};

// Root-space axes used by the procedural pose builder
const AX_X = new THREE.Vector3(1, 0, 0);
const AX_Y = new THREE.Vector3(0, 1, 0);
const AX_Z = new THREE.Vector3(0, 0, 1);

const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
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
    const targets = this._targets;
    targets.clear();
    for (const entry of this.tracked) targets.set(entry.bone, entry.restQuat.clone());
  }

  // Orientation of `obj`'s parent chain in character-root space using the targets.
  _targetRootQuat(obj) {
    const q = new THREE.Quaternion();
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
    if (state === 'sit') targetDrop = 0.42;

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
        case 'talk': this._poseTalk(); break;
        case 'phone': this._posePhone(); break;
        case 'read': this._poseRead(); break;
        case 'wave': this._poseWave(); break;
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
  _poseSit() {
    const r = this.rig;
    const t = this.proc.time;
    const breath = Math.sin(t * 1.5);

    // Thighs raised to horizontal, knees bent, feet under knees
    this._swing(r.lThigh, AX_X, -1.42);
    this._swing(r.rThigh, AX_X, -1.42);
    this._swing(r.lThigh, AX_Z, 0.07);
    this._swing(r.rThigh, AX_Z, -0.07);
    this._swing(r.lCalf, AX_X, 1.38);
    this._swing(r.rCalf, AX_X, 1.38);
    if (r.lFoot) this._swing(r.lFoot, AX_X, 0.05);
    if (r.rFoot) this._swing(r.rFoot, AX_X, 0.05);

    // Hands resting on the lap, elbows soft
    this._relaxArms(1);
    this._swing(r.lUpper, AX_X, -0.22);
    this._swing(r.rUpper, AX_X, -0.22);
    this._swing(r.lFore, AX_X, -0.95 - 0.02 * breath);
    this._swing(r.rFore, AX_X, -0.90 - 0.02 * breath);
    this._swing(r.lFore, AX_Z, 0.28);
    this._swing(r.rFore, AX_Z, -0.28);

    // Slight recline + breathing
    this._swing(r.pelvis, AX_X, -0.08);
    this._swing(r.spine, AX_X, 0.03);
    this._swing(r.spine2, AX_X, 0.02 + 0.02 * breath);
    this._swing(r.head, AX_X, 0.03 - 0.01 * breath);
    this._swing(r.head, AX_Y, Math.sin(t * 0.37) * 0.12);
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

  // ---- Look-at (applied on top of the pose) ----------------------------------
  _applyLookAtPose(dt) {
    const r = this.rig;
    if (!r.head) return;

    let wantYaw = 0;
    let wantPitch = 0;
    let want = false;

    if (this.lookAtEnabled && this._lookActive && this._lookTimer > 0) {
      this.root.updateWorldMatrix(true, false);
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

// Character cache and loader
class CharacterLoader {
  constructor() {
    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    this.gltfCache = new Map(); // Cache raw GLTF data
    this.loadingPromises = new Map();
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

    return this._createCharacterFromGLTF(gltf, opts);
  }

  async _loadGLTF(url) {
    await meshoptReady;
    return new Promise((resolve, reject) => {
      this.loader.load(url, resolve, undefined, reject);
    });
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

export { GLTFCharacter, CHARACTER_MANIFEST, ANIMATION_MAP, BLEND_CONFIG };
