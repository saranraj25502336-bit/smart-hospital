// SM Smart Hospital - Third-person hospital exploration game bootstrap.
import * as THREE from '../vendor/three/three.module.js';
import { Environment, meshoptReady } from './environment.js?v=21';
import { createHuman } from './character.js?v=6';
import { Player } from './player.js?v=7';
import { ThirdPersonCamera, CinematicOverviewCamera, CAMERA_MODES } from './camera.js?v=24';
import { WheelchairPair } from './wheelchair.js?v=16';
import { WaitingPeople } from './waiting-people.js?v=12';
import { HospitalDecor } from './decor.js?v=12';
import { InteractionSystem } from './interactions.js?v=13';
import { EnhancedNPCSystem } from './npcs-enhanced.js?v=21';
import { createPlayerCharacter, characterLoader } from './gltf-characters.js?v=23';
import { AmbientAudio } from './audio.js?v=7';
import { InputController } from './input.js?v=8';
import { HospitalProps } from './props.js?v=25';

const MODEL_URL = '/hospital-model';
const DATA_URL = '/static/models/sculta/hospital/game_data.json';

const params = new URLSearchParams(window.location.search);
const debugMode = params.get('debug') === '1';
const autoStart = params.get('autostart') === '1' || debugMode;
if (params.get('ui') === '0') document.body.classList.add('no-ui');

const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const loadingEl = $('loading');
const loadingText = $('loading-text');

// --- renderer / scene ---------------------------------------------------------
// MSAA is the biggest single GPU cost on weak integrated graphics: skip it on
// low-core machines, where the frame-rate win outweighs the edge smoothing.
const lowEndCpu = (navigator.hardwareConcurrency || 8) <= 4;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !lowEndCpu, powerPreference: 'high-performance' });
renderer.setClearColor(0xcfe7f4, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
// PCFSoft is a 9-tap blur per shadowed fragment; standard PCF is much cheaper
// on integrated GPUs and still looks soft at the small shadow maps.
renderer.shadowMap.type = lowEndCpu ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcfe7f4);
const camera = new THREE.PerspectiveCamera(55, 1, 0.08, 260);

// Bright, clean daylight balance with a cool sky ambient, warm sun key and a
// soft blue fill so every department reads vividly instead of looking grey.
const hemi = new THREE.HemisphereLight(0xf2fbff, 0x8fa7a0, 0.86);
scene.add(hemi);
const keyLight = new THREE.DirectionalLight(0xfff1d8, 1.86);
keyLight.position.set(24, 36, 18);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(lowEndCpu ? 512 : 2048, lowEndCpu ? 512 : 2048);
keyLight.shadow.camera.left = -40;
keyLight.shadow.camera.right = 40;
keyLight.shadow.camera.top = 38;
keyLight.shadow.camera.bottom = -38;
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 140;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.03;
keyLight.shadow.radius = 3;
scene.add(keyLight);
scene.add(keyLight.target);
keyLight.target.position.set(0, 0, -3);
const fillLight = new THREE.DirectionalLight(0xbfd9ff, 0.56);
fillLight.position.set(-26, 22, -22);
scene.add(fillLight);
// Warm bounce from the entrance plaza lifts the corridor and lobby shadows.
const bounceLight = new THREE.DirectionalLight(0xffdfb8, 0.28);
bounceLight.position.set(6, 10, 38);
scene.add(bounceLight);

// Soft procedural environment map for PBR materials and glass.
function buildEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = new THREE.Scene();
  const disposables = [];
  const addBox = (w, h, d, rgb, pos) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]), side: THREE.BackSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    env.add(m);
    disposables.push(geo, mat);
  };
  addBox(120, 80, 120, [0.50, 0.56, 0.62], [0, 0, 0]);
  const addPanel = (w, h, rgb, pos, rot) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]), side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.set(rot[0], rot[1], rot[2]);
    env.add(m);
    disposables.push(geo, mat);
  };
  // Overhead hospital LED daylight banks
  addPanel(54, 48, [6.6, 6.5, 6.2], [0, 30, 0], [Math.PI / 2, 0, 0]);
  addPanel(20, 12, [4.8, 5.2, 5.6], [-22, 26, -12], [Math.PI / 2, 0, 0]);
  addPanel(20, 12, [4.8, 5.2, 5.6], [22, 26, 8], [Math.PI / 2, 0, 0]);
  // Cool sky fill windows
  addPanel(44, 26, [2.6, 3.6, 4.3], [-56, 10, 0], [0, Math.PI / 2, 0]);
  addPanel(44, 26, [2.6, 3.6, 4.3], [56, 10, 0], [0, -Math.PI / 2, 0]);
  // Warm entrance daylight bounce
  addPanel(40, 24, [3.4, 2.9, 2.2], [0, 9, 58], [0, Math.PI, 0]);
  // Colour bounce cards: lively teal, amber and violet reflections in glass
  // and polished steel without tinting the whole scene.
  addPanel(20, 14, [1.1, 2.9, 2.7], [-46, 12, 24], [0, Math.PI / 3, 0]);
  addPanel(18, 12, [3.1, 2.2, 1.0], [46, 10, -26], [0, -Math.PI * 0.65, 0]);
  addPanel(16, 12, [2.3, 1.3, 2.7], [28, 16, 40], [0, Math.PI, 0]);
  addPanel(100, 100, [0.46, 0.50, 0.48], [0, -32, 0], [-Math.PI / 2, 0, 0]);
  const rt = pmrem.fromScene(env, 0.04);
  pmrem.dispose();
  disposables.forEach((d) => d.dispose());
  return rt.texture;
}

// --- state --------------------------------------------------------------------
const state = {
  ready: false,
  started: false,
  paused: false,
  infoOpen: false,
  quality: 'auto',
  goto: null,
  idleTime: 0,
  location: { name: 'Main Lobby', color: '#8FD3C1' },
};
let env = null;
let data = null;
let player = null;
let tpc = null;
let overview = null;
let npcs = null;
let enhancedNpcs = null;
let interactions = null;
let audio = null;
let input = null;
let hospitalProps = null;
let hospitalDecor = null;
let wheelchair = null;
let waitingPeople = null;
let tpcClock = null;
let fpsSmooth = 60;
let toastTimer = 0;
let fpsTimer = 0;
let lastPromptText = '';
let lastLocName = '';
let drawCalls = 0;
let renderedTris = 0;
let frameCount = 0;
let npcCaption = null;
// Verified mapping between 3D game_data.json codes and 2D hospital_map.py department IDs.
// Used ONLY to enrich room/wing/doctor metadata from /api/map/<id> — coordinates are never mixed.
const DEPT_BACKEND_ID = {
  GM: 1,
  CARD: 2,
  ORTH: 3,
  PAED: 4,
  NEURO: 5,
  DERM: 6,
  ENT: 7,
  OPHT: 8,
};
const nav = {
  dept: null,
  lastDeptCode: null,
  goal: null,
  path: [],
  pathIndex: 0,
  arrow: null,
  line: null,
  routeGroup: null,
  routeChevrons: [],
  destMarker: null,
  deptLabels: [],
  els: {},
  metaCache: {},
  recalcTimer: 0,
  lastInstruction: '',
};
const _navProj = new THREE.Vector3();
const _navCamDir = new THREE.Vector3();

// --- UI helpers ---------------------------------------------------------------
function setPrompt(text, show) {
  const el = $('prompt');
  if (!el) return;
  if (!show || !text) {
    el.classList.add('hidden');
    lastPromptText = '';
    return;
  }
  if (text !== lastPromptText) {
    $('prompt-text').textContent = text;
    $('prompt-key').textContent = 'E';
    lastPromptText = text;
  }
  el.classList.remove('hidden');
}

function toast(text, ms = 2100) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function showInfo(payload) {
  state.infoOpen = true;
  setPrompt('', false);
  $('info-title').textContent = payload.title || 'Information';
  $('info-text').textContent = payload.text || '';
  const badge = $('info-badge');
  const kinds = { reception: 'Reception', equipment: 'Medical equipment', deptinfo: 'Department information', info: 'Hospital information' };
  badge.textContent = kinds[payload.kind] || 'Hospital information';
  badge.style.background = payload.color || '#0f766e';
  const ul = $('info-services');
  ul.innerHTML = '';
  if (payload.services && payload.services.length) {
    for (const s of payload.services) {
      const li = document.createElement('li');
      li.textContent = s;
      ul.appendChild(li);
    }
  }
  $('info-panel').classList.remove('hidden');
}

function closeInfo() {
  if (!state.infoOpen) return;
  state.infoOpen = false;
  $('info-panel').classList.add('hidden');
  if (audio) audio.ui();
}

function updateCamBadge() {
  if (!tpc) return;
  const ovActive = !!(overview && overview.active);
  const mode = tpc.mode;
  const el = $('cam-mode-name');
  if (el) {
    if (ovActive) el.textContent = overview.presetName === 'top' ? 'Top view'
      : overview.presetName === 'cinematic' ? 'Cinematic tour' : '3D full view';
    else el.textContent = mode.label.replace(' third-person', '').replace(' camera', '');
  }
  const sel = $('set-cam-mode');
  if (sel) {
    sel.value = ovActive
      ? (overview.presetName === 'top' ? 'top' : overview.presetName === 'cinematic' ? 'cinematic' : 'overview')
      : String(tpc.modeIndex);
  }
}

// ---- Cinematic overview / top view -----------------------------------------
function updateOverviewUI() {
  const active = !!(overview && overview.active);
  const btn = $('btn-overview');
  if (btn) {
    btn.textContent = active ? 'Exit overview' : 'Overview';
    btn.classList.toggle('on', active);
  }
  const bar = $('overview-bar');
  if (bar) bar.classList.toggle('hidden', !active);
  document.body.classList.toggle('overview-active', active);
  if (overview) {
    const fBtn = $('ov-full');
    const cBtn = $('ov-cinematic');
    const tBtn = $('ov-top');
    const aBtn = $('ov-auto');
    if (fBtn) fBtn.classList.toggle('active', active && overview.presetName === 'full');
    if (cBtn) cBtn.classList.toggle('active', active && overview.presetName === 'cinematic');
    if (tBtn) tBtn.classList.toggle('active', active && overview.presetName === 'top');
    if (aBtn) {
      const topMode = active && overview.presetName === 'top';
      const cineMode = active && overview.presetName === 'cinematic';
      if (cineMode) {
        aBtn.classList.toggle('active', !overview.tourPaused);
        aBtn.textContent = overview.tourPaused ? 'Tour: paused' : 'Tour: playing';
        aBtn.disabled = false;
        aBtn.title = 'Pause / resume the cinematic tour (or press Space)';
      } else {
        aBtn.classList.toggle('active', !!overview.autoOrbit && !topMode);
        aBtn.textContent = overview.autoOrbit ? 'Auto orbit: on' : 'Auto orbit: off';
        aBtn.disabled = topMode;
        aBtn.title = topMode ? 'Auto orbit applies to the 3D full view' : '';
      }
    }
    const hint = $('overview-hint');
    if (hint && active) {
      hint.textContent = overview.presetName === 'cinematic'
        ? 'Cinematic tour: lobby, lounge orbits and all 12 departments · drag to look around · W/S tour speed · A/D scrub the timeline · Space pause/resume · Shift fast-forward · scroll lens zoom · 3D view or Top view to take control'
        : overview.presetName === 'top'
          ? 'Drag to rotate map · WASD / joystick to pan · +/− to zoom · T top view · 3D view or Cinematic below'
          : 'Drag to rotate all sides (left/right + up/down) · WASD / joystick to pan · Wheel or +/− to zoom · Cinematic for the guided close-up tour';
    }
  }
  updateCamBadge();
}

function enterOverview(preset = 'full') {
  if (!overview || !player || !state.started) return;
  state.goto = null;
  if (state.infoOpen) closeInfo();
  if (state.paused) {
    state.paused = false;
    $('pause-menu').classList.add('hidden');
    document.body.classList.add('playing');
    input.setActive(true);
    audio.start();
  }
  setPrompt('', false);
  input.setPointerLockEnabled(false);
  const fromTarget = new THREE.Vector3(player.pos.x, 1.4, player.pos.z);
  overview.enter(preset || 'full', camera.position.clone(), fromTarget);
  updateOverviewUI();
  audio.ui();
}

function exitOverview(opts = {}) {
  if (!overview || !overview.active) return;
  $('dept-panel')?.classList.add('hidden');
  overview.exit();
  input.setPointerLockEnabled(true);
  if (tpc) tpc.initialized = false;
  updateOverviewUI();
  if (opts.requestPointer !== false && state.started && !state.paused) input.requestPointer();
  if (opts.silent !== true) audio.ui();
}

function toggleOverview(preset) {
  if (overview && overview.active) {
    if (preset) setOverviewPreset(preset);
    else exitOverview();
  } else {
    enterOverview(preset || 'full');
  }
}

function setOverviewPreset(name) {
  if (!overview) return;
  if (!overview.active) { enterOverview(name); return; }
  overview.setPreset(name || 'full');
  updateOverviewUI();
  audio.ui();
}

function applyRenderSettings(pr, sm) {
  renderer.setPixelRatio(pr);
  if (keyLight.shadow.map) { keyLight.shadow.map.dispose(); keyLight.shadow.map = null; }
  keyLight.shadow.mapSize.set(sm, sm);
  resize();
}

function applyQuality(q) {
  state.quality = q;
  // Auto keeps the frame rate fast on laptops and phones while still giving
  // capable machines a crisp 1.5x pixel ratio and 2K soft shadows. High is the
  // showroom preset: full 2x supersampling and a 4K shadow map. Balanced and
  // low-core machines stay light (1.0x, 512-1K shadows).
  let pr = Math.min(window.devicePixelRatio || 1, lowEndCpu ? 1.0 : 1.5);
  let sm = lowEndCpu ? 512 : 2048;
  let radius = 3.0;
  if (q === 'balanced') { pr = Math.min(window.devicePixelRatio || 1, 1.0); sm = 1024; radius = 2.0; }
  else if (q === 'high') { pr = Math.min(window.devicePixelRatio || 1, 2.0); sm = 4096; radius = 4.0; }
  else if (input && input.mobile) { pr = Math.min(window.devicePixelRatio || 1, 1.0); sm = 1024; radius = 2.0; }
  keyLight.shadow.radius = radius;
  applyRenderSettings(pr, sm);
}

// --- adaptive performance guard -----------------------------------------------
// On slow machines the "auto" setting steps itself down so the simulation stays
// fluid without the user hunting through settings: first pixel ratio + shadow
// map (balanced), then shadows altogether if the frame rate is still low.
let perfStage = 0;
let perfClock = 0;
// dt arrives as wall-clock time (not the frame-clamped sim step) so slow
// machines still reach each checkpoint on time.
// Keep the auto mode's internal step-down independent from the user-facing
// quality select: changing the renderer settings here must not flip
// state.quality away from 'auto' or the later stages would never run.
function autoPerfGuard(dt) {
  if (document.hidden || state.paused || state.quality !== 'auto') return;
  if (!Number.isFinite(fpsSmooth) || fpsSmooth <= 0) return;
  perfClock += dt;
  // Ignore frames that were throttled while the tab was occluded/hidden.
  if (dt > 0.4) return;
  if (perfStage === 0 && perfClock > 2.5) {
    perfStage = 1;
    if (fpsSmooth < 34) {
      applyRenderSettings(Math.min(window.devicePixelRatio || 1, 1.0), 1024);
      keyLight.shadow.radius = 2.0;
      const q = $('set-quality');
      if (q) q.value = 'balanced';
    }
  } else if (perfStage === 1 && perfClock > 5.5) {
    perfStage = 2;
    if (fpsSmooth < 28 && renderer.shadowMap.enabled) {
      // Switching the light's castShadow off changes the shadow count in the
      // lights state, which makes Three.js recompile affected materials on
      // demand. The old full-scene material.needsUpdate storm froze for many
      // frames at once, so it is intentionally gone.
      renderer.shadowMap.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      keyLight.castShadow = false;
    }
  } else if (perfStage === 2 && perfClock > 10) {
    perfStage = 3;
    // Last resort for very weak GPUs: render below native resolution.
    if (fpsSmooth < 22) renderer.setPixelRatio(0.75);
  }
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

function updateLocation() {
  if (!player || !data) return;
  const px = player.pos.x, pz = player.pos.z;
  let loc = { name: 'Hospital', color: '#8FD3C1' };
  for (const d of data.departments) {
    if (Math.abs(px - d.cx) <= 7.62 && Math.abs(pz - d.cz) <= 4.88) {
      loc = { name: d.name, color: d.accent, code: d.code };
      break;
    }
  }
  if (loc.name === 'Hospital') {
    if (pz > 21.05) {
      loc.name = pz > 24.4 ? 'Front Driveway & Parking' : 'Entrance Plaza';
    } else if (pz > 9) {
      if (pz > 19.2 && Math.abs(px) < 3.4) loc.name = 'Main Entrance';
      else if (Math.abs(px) < 3.2 && pz < 19.2) loc.name = 'Central Spine';
      else if (pz > 13.8 && pz <= 18) loc.name = 'Waiting Area';
      else if (px > -18 && px < 18 && Math.abs(pz - 11.5) < 2.6) loc.name = 'Reception';
      else loc.name = 'Main Lobby';
    } else if (pz >= -17 && pz <= -14) loc.name = 'Corridor A (Row 1 & 2)';
    else if (pz >= -4 && pz <= -1) loc.name = 'Corridor B (Row 2 & 3)';
    else if (Math.abs(px) <= 3) loc.name = 'Central Spine';
  }
  state.location = loc;
  if (loc.name !== lastLocName) {
    lastLocName = loc.name;
    $('loc-name').textContent = loc.name;
    const fromEl = $('dept-from-name');
    if (fromEl) fromEl.textContent = loc.name;
    $('loc-dot').style.background = loc.color;
    $('loc-dot').style.boxShadow = '0 0 0 3px ' + loc.color + '33';
  }
}

// --- department navigation, labels and NPC speech ---------------------------
function buildNpcLine(npc) {
  const dept = data && data.departments ? data.departments.find(d => d.code === npc.department) : null;
  const deptName = dept ? dept.name : '';
  const shortName = String(npc.name || 'Staff').replace(/^(Dr\.?|Doctor)\s+/i, '');
  const place = deptName ? ' in ' + deptName : '';
  const linesByRole = {
    doctor: [
      'Hello! I am {name}. Welcome to {dept}. How can I help you today?',
      'I am {name}. Please tell me your symptoms and I will guide you.',
      'Welcome to {dept}. Please take a seat. I will see you soon.',
    ],
    nurse: [
      'Hello, I am {name}. I am here to help you{place}.',
      'Please wait here. I will call you when the doctor is ready.',
      'Do you need help finding a department? Open Depts and follow the arrow.',
    ],
    receptionist: [
      'Hello! Welcome to the reception. I am {name}. How can I help you?',
      'Please tell me your name and I will check your appointment.',
      'Tap Depts to find any room in the hospital. The arrow will guide you.',
    ],
    security: [
      'Welcome to the hospital. I am {name}. Please go to reception for help.',
      'Good day! I am {name}. Follow the signs to find your department.',
    ],
    delivery: [
      'Hello, I am {name}. I am delivering medical supplies.',
      'Excuse me, I need to reach the pharmacy with this box.',
    ],
    chef: [
      'Hello! I am {name}. I am preparing healthy food for the patients.',
      'Welcome! Fresh food is ready in the cafeteria.',
    ],
    janitor: [
      'Hello, I am {name}. I am keeping this area clean for everyone.',
      'Hi! Please use the bins and help keep the hospital clean.',
    ],
    patient: [
      'Hello. I am {name}. I am waiting for my turn.',
      'I am a little nervous, but I am okay. Thank you for asking.',
    ],
    visitor: [
      'Hi! I am {name}. I am here to visit my family.',
      'Hello! This hospital is easy to find your way around.',
    ],
  };
  const list = linesByRole[npc.role] || linesByRole.visitor;
  const tpl = list[Math.floor(Math.random() * list.length)];
  let base = tpl
    .replace(/\{name\}/g, npc.name || 'Staff')
    .replace(/\{short\}/g, shortName)
    .replace(/\{dept\}/g, deptName || 'the hospital')
    .replace(/\{place\}/g, place);

  // Every person has their own speaking style (persona), picked from their
  // character seed. The same role speaks differently from person to person.
  const persona = npc.persona || 'warm';
  const openers = {
    warm: ['', 'Hello! ', 'Hi, '],
    formal: ['Good day. ', 'Excuse me. ', 'Pardon me. '],
    cheerful: ['Oh, hello! ', 'Hi there! ', 'Hey! '],
    calm: ['Hello. ', 'Take your time. ', 'No hurry. '],
    shy: ['Um, hello. ', 'Excuse me... ', 'Hi... '],
    busy: ['Sorry, I am in a hurry. ', 'Quickly: ', 'Listen, '],
  };
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const body = base.replace(/^(hello|hi|good day)[!,.]?\s*/i, '');
  let line = pick(openers[persona] || openers.warm) + body;
  line = line.charAt(0).toUpperCase() + line.slice(1);

  // Add this person's current private thought, so each talk feels personal.
  if (npc.thought) line += ' ' + npc.thought;

  const closes = {
    warm: ['', ' Take care.'],
    formal: [' Thank you.'],
    cheerful: [' Have a nice day!'],
    calm: [' No rush.'],
    shy: [' Sorry, I talk a bit much.'],
    busy: [' I must go now.'],
  };
  if (Math.random() < 0.65) line += pick(closes[persona] || closes.warm);
  return line;
}

const FEMALE_VOICE_RE = /female|woman|zira|aria|jenny|heera|samantha|victoria|sonia|libby|susan|hazel|karen|moira|tessa|veena|swara|kalpana/i;
const MALE_VOICE_RE = /(^|[\s_-])(male|man|david|mark|ryan|george|ravi|prabhat|guy|daniel|alex|fred|james|sean|hemant|madhur)\b/i;
let cachedVoices = [];
function loadVoices() {
  if (!('speechSynthesis' in window)) return cachedVoices;
  const list = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
  if (list && list.length) cachedVoices = list;
  return cachedVoices;
}
function speakNpcLine(text, gender) {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const isFemale = gender === 'female';
    utter.lang = 'en-IN';
    utter.rate = 0.96;
    utter.pitch = isFemale ? 1.16 : 0.82;
    const voices = loadVoices();
    const en = voices.filter(v => /^en(-|_)?/i.test(v.lang || ''));
    const pool = en.length ? en : voices;
    const pick = (gender === 'female'
      ? pool.find(v => FEMALE_VOICE_RE.test(v.name) && !/male/i.test(v.name.replace(/female/ig, '')))
      : pool.find(v => !FEMALE_VOICE_RE.test(v.name) && MALE_VOICE_RE.test(v.name)))
      || pool.find(v => /en(-|_)?IN/i.test(v.lang || ''))
      || pool.find(v => /^en/i.test(v.lang || ''))
      || pool[0];
    if (pick) { utter.voice = pick; utter.lang = pick.lang || utter.lang; }
    window.speechSynthesis.speak(utter);
  } catch (err) { /* speech is optional */ }
}

function talkToNpc(npc) {
  if (!npc) return;
  const text = buildNpcLine(npc);
  const nameEl = $('npc-caption-name');
  const textEl = $('npc-caption-text');
  if (nameEl) nameEl.textContent = npc.name || 'Staff';
  if (textEl) textEl.textContent = text;
  const cap = $('npc-caption');
  if (cap) cap.classList.remove('hidden');
  const bubble = $('npc-bubble');
  if (bubble) { bubble.textContent = text; bubble.classList.remove('hidden'); }
  npcCaption = { npc, until: performance.now() + Math.min(9000, Math.max(4200, text.length * 65)) };
  autoGreetAt.set(npc.id || npc.name, performance.now());
  autoGreetBlockUntil = performance.now() + 3800;
  if (npc.react) npc.react('greet');
  speakNpcLine(text, npc.gender);
}

// Auto-speak only for doctors and some staff (not patients, visitors and other
// characters). Everyone can still be talked to with E / Talk.
const AUTO_GREET_ROLES = new Set(['doctor', 'nurse', 'receptionist', 'security']);
const autoGreetAt = new Map();
let autoGreetBlockUntil = 0;
let _autoGreetScanAt = 0;
function updateAutoGreet() {
  if (!state.started || state.paused || state.infoOpen || (overview && overview.active) || !enhancedNpcs || !player) return;
  const now = performance.now();
  // Scanning the whole crowd for the nearest greeter doesn't need 60 Hz.
  if (now - _autoGreetScanAt < 250) return;
  _autoGreetScanAt = now;
  if (now < autoGreetBlockUntil) return;
  if (npcCaption && npcCaption.until > now) return;
  let near = null;
  let best = 2.45;
  for (const npc of enhancedNpcs.npcs) {
    if (!AUTO_GREET_ROLES.has(npc.role) || !npc.position) continue;
    const d = Math.hypot(npc.position.x - player.pos.x, npc.position.z - player.pos.z);
    if (d <= best) { best = d; near = npc; }
  }
  if (!near) return;
  const key = near.id || near.name;
  if (now - (autoGreetAt.get(key) || 0) < 25000) return;
  talkToNpc(near);
}

let _npcOverlayAt = 0;
function updateNpcOverlay() {
  if (!npcCaption) return;
  const now = performance.now();
  if (now - _npcOverlayAt < 33) return;
  _npcOverlayAt = now;
  if (now > npcCaption.until) {
    npcCaption = null;
    $('npc-caption')?.classList.add('hidden');
    $('npc-bubble')?.classList.add('hidden');
    if ('speechSynthesis' in window) { try { window.speechSynthesis.cancel(); } catch (err) { /* ignore */ } }
    return;
  }
  const npc = npcCaption.npc;
  if (!npc || !npc.position) return;
  _navProj.set(npc.position.x, 2.02, npc.position.z);
  camera.getWorldDirection(_navCamDir);
  const tx = _navProj.x - camera.position.x;
  const ty = _navProj.y - camera.position.y;
  const tz = _navProj.z - camera.position.z;
  const facing = (tx * _navCamDir.x + ty * _navCamDir.y + tz * _navCamDir.z) > 0.4;
  const bubble = $('npc-bubble');
  if (!bubble) return;
  if (!facing || Math.hypot(tx, ty, tz) > 28) { bubble.classList.add('hidden'); return; }
  _navProj.project(camera);
  if (_navProj.z > 1) { bubble.classList.add('hidden'); return; }
  bubble.classList.remove('hidden');
  bubble.style.left = ((_navProj.x * 0.5 + 0.5) * window.innerWidth).toFixed(1) + 'px';
  bubble.style.top = ((-_navProj.y * 0.5 + 0.5) * window.innerHeight - 8).toFixed(1) + 'px';
}

function getDeptWingHint(d) {
  const rowMap = { 1: 'North wing', 2: 'Mid wing', 3: 'South wing' };
  const side = d.cx < 0 ? 'West' : 'East';
  return side + ' · ' + (rowMap[d.row] || 'Ground floor');
}

function fetchDeptMetadata(code) {
  const backendId = DEPT_BACKEND_ID[code];
  if (!backendId) return Promise.resolve(null);
  if (nav.metaCache[code]) return Promise.resolve(nav.metaCache[code]);
  return fetch('/api/map/' + backendId + '?from=entrance')
    .then((r) => (r.ok ? r.json() : null))
    .then((json) => {
      if (json && json.success && json.destination) {
        nav.metaCache[code] = {
          room: json.destination.room || '',
          wing: json.destination.wing || '',
          doctor: json.destination.doctor || '',
        };
        return nav.metaCache[code];
      }
      return null;
    })
    .catch(() => null);
}

function setupDepartments() {
  if (!data || !data.departments) return;
  const list = $('dept-list');
  const labelsEl = $('dept-labels');
  const searchEl = $('dept-search');
  const emptyEl = $('dept-empty');
  if (!list || !labelsEl) return;
  list.innerHTML = '';
  labelsEl.innerHTML = '';
  nav.deptLabels = [];
  nav.els.items = {};
  nav.els.rows = [];

  data.departments.forEach((d) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dept-item';
    btn.setAttribute('data-dept', d.code);
    const dot = document.createElement('span');
    dot.className = 'dept-dot';
    dot.style.background = d.accent || '#0f766e';
    const textWrap = document.createElement('span');
    textWrap.className = 'dept-item-copy';
    const nm = document.createElement('span');
    nm.className = 'dept-item-name';
    nm.textContent = d.name;
    const sub = document.createElement('small');
    sub.className = 'dept-item-sub';
    sub.textContent = d.code + ' · ' + getDeptWingHint(d);
    textWrap.appendChild(nm);
    textWrap.appendChild(sub);
    btn.appendChild(dot);
    btn.appendChild(textWrap);
let previewDeptCode = null;
function renderCorridorPreview(dept) {
  const wrap = $('corridor-preview');
  const canvasEl = $('corridor-preview-canvas');
  const titleEl = $('corridor-preview-title');
  const metaEl = $('corridor-preview-meta');
  if (!wrap || !canvasEl || !dept || !player) return;
  previewDeptCode = dept.code;
  wrap.classList.remove('hidden');
  if (titleEl) titleEl.textContent = dept.name;

  const side = dept.doorZ >= dept.cz ? 1 : -1;
  const goal = { x: dept.cx, z: dept.doorZ + side * 1.05 };
  let path = null;
  if (enhancedNpcs && enhancedNpcs.navGraph) {
    try { path = enhancedNpcs.navGraph.findPath(player.pos.x, player.pos.z, goal.x, goal.z); } catch (e) { path = null; }
  }
  const simple = path && path.length ? simplifyNavPath(path) : null;
  let distM = 0;
  if (simple) {
    let lx = player.pos.x, lz = player.pos.z;
    for (const pt of simple) { distM += Math.hypot(pt.x - lx, pt.z - lz); lx = pt.x; lz = pt.z; }
    distM += Math.hypot(goal.x - lx, goal.z - lz);
  }
  if (metaEl) {
    metaEl.textContent = simple
      ? Math.max(1, Math.round(distM)) + ' m · ' + getDeptWingHint(dept)
      : 'Route unavailable from current spot';
  }

  const ctx = canvasEl.getContext('2d');
  if (!ctx) return;
  const w = canvasEl.width, h = canvasEl.height;
  const minX = -34.2, maxX = 34.2, minZ = -27.2, maxZ = 21.2;
  const pad = 6;
  const sx = (w - pad * 2) / (maxX - minX);
  const sy = (h - pad * 2) / (maxZ - minZ);
  const tx = (wx) => pad + (wx - minX) * sx;
  const ty = (wz) => pad + (wz - minZ) * sy;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0c2b26';
  ctx.fillRect(0, 0, w, h);

  // Subtle floorplan room boxes
  for (const d of (data.departments || [])) {
    const isSel = d.code === dept.code;
    ctx.fillStyle = isSel ? (d.accent || '#14b8a6') : 'rgba(255,255,255,0.08)';
    ctx.globalAlpha = isSel ? 0.78 : 1;
    ctx.fillRect(tx(d.cx - 7.6), ty(d.cz - 4.9), 15.2 * sx, 9.8 * sy);
    ctx.globalAlpha = 1;
    if (isSel) {
      ctx.strokeStyle = '#99f6e4';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tx(d.cx - 7.6), ty(d.cz - 4.9), 15.2 * sx, 9.8 * sy);
    }
  }

  // Corridor path line (no straight-line fallback through walls)
  if (simple && simple.length) {
    ctx.beginPath();
    ctx.moveTo(tx(player.pos.x), ty(player.pos.z));
    for (const pt of simple) ctx.lineTo(tx(pt.x), ty(pt.z));
    ctx.lineTo(tx(goal.x), ty(goal.z));
    ctx.strokeStyle = '#2dd4bf';
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // Start dot (player) & destination dot
  ctx.beginPath();
  ctx.arc(tx(player.pos.x), ty(player.pos.z), 3.6, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(tx(goal.x), ty(goal.z), 4.0, 0, Math.PI * 2);
  ctx.fillStyle = '#2dd4bf';
  ctx.fill();
}

    btn.addEventListener('mouseenter', () => renderCorridorPreview(d));
    btn.addEventListener('focus', () => renderCorridorPreview(d));
    btn.addEventListener('click', () => {
      renderCorridorPreview(d);
      setNavTarget(d.code);
      $('dept-panel')?.classList.add('hidden');
    });
    li.appendChild(btn);
    list.appendChild(li);
    nav.els.items[d.code] = btn;
    nav.els.rows.push({
      li,
      dept: d,
      searchText: (d.name + ' ' + d.code + ' ' + getDeptWingHint(d) + ' ' + (d.services || []).join(' ')).toLowerCase(),
    });

    const lbl = document.createElement('button');
    lbl.type = 'button';
    lbl.className = 'dept-label';
    lbl.setAttribute('data-dept', d.code);
    lbl.textContent = d.name;
    lbl.style.setProperty('--dept-color', d.accent || '#0f766e');
    lbl.addEventListener('click', (e) => { e.stopPropagation(); setNavTarget(d.code); });
    labelsEl.appendChild(lbl);
    const side = d.doorZ >= d.cz ? 1 : -1;
    nav.deptLabels.push({ dept: d, el: lbl, x: d.cx, y: 3.05, z: d.doorZ + side * 0.45 });
  });

  if (searchEl) {
    searchEl.addEventListener('input', () => {
      const q = searchEl.value.trim().toLowerCase();
      let visible = 0;
      for (const row of nav.els.rows) {
        const match = !q || row.searchText.includes(q);
        row.li.classList.toggle('hidden', !match);
        if (match) visible++;
      }
      if (emptyEl) emptyEl.classList.toggle('hidden', visible > 0);
    });
  }

  $('btn-depts')?.addEventListener('click', () => {
    const panel = $('dept-panel');
    if (!panel) return;
    const willOpen = panel.classList.contains('hidden');
    panel.classList.toggle('hidden');
    if (willOpen) {
      const targetDept = (nav.dept || (data.departments && data.departments[0]));
      if (targetDept) renderCorridorPreview(targetDept);
      if (searchEl) setTimeout(() => searchEl.focus(), 60);
    }
  });
  $('corridor-preview-go')?.addEventListener('click', () => {
    if (previewDeptCode) {
      setNavTarget(previewDeptCode);
      $('dept-panel')?.classList.add('hidden');
    }
  });
  $('dept-close')?.addEventListener('click', () => $('dept-panel')?.classList.add('hidden'));
  $('nav-clear')?.addEventListener('click', clearNavigation);
  $('nav-restart')?.addEventListener('click', () => {
    if (nav.dept) setNavTarget(nav.dept.code, false);
    else if (nav.lastDeptCode) setNavTarget(nav.lastDeptCode, false);
  });
  $('arrival-close')?.addEventListener('click', () => $('arrival-banner')?.classList.add('hidden'));
  $('arrival-restart')?.addEventListener('click', () => {
    $('arrival-banner')?.classList.add('hidden');
    if (nav.lastDeptCode) setNavTarget(nav.lastDeptCode, false);
  });
}

let _deptLabelsAt = 0;
function updateDeptLabels() {
  if (!nav.deptLabels || !nav.deptLabels.length || !player) return;
  const now = performance.now();
  // HTML label projection only needs ~30 Hz; the camera still moves at 60 FPS.
  if (now - _deptLabelsAt < 33) return;
  _deptLabelsAt = now;
  camera.getWorldDirection(_navCamDir);
  const w = window.innerWidth, h = window.innerHeight;
  const ovActive = !!(overview && overview.active);
  const maxDist = ovActive ? 170 : 52;
  for (const item of nav.deptLabels) {
    const isTgt = !!(nav.dept && nav.dept.code === item.dept.code);
    _navProj.set(item.x, item.y, item.z);
    const dx = _navProj.x - camera.position.x;
    const dy = _navProj.y - camera.position.y;
    const dz = _navProj.z - camera.position.z;
    const dist = Math.hypot(dx, dy, dz);
    const facing = (dx * _navCamDir.x + dy * _navCamDir.y + dz * _navCamDir.z) > 0.35;
    _navProj.project(camera);
    // Inside the hospital the walls already carry real 3D signage, so the
    // floating HTML pills are hidden on foot (only the active navigation
    // target stays visible) — they looked like stickers stuck on the walls.
    const showHere = ovActive || isTgt;
    if (!facing || _navProj.z > 1 || dist > maxDist || !showHere) {
      if (item._vis !== false) { item.el.style.display = 'none'; item._vis = false; }
      continue;
    }
    const x = (_navProj.x * 0.5 + 0.5) * w;
    const y = (-_navProj.y * 0.5 + 0.5) * h;
    const op = ovActive ? 0.95 : Math.max(0.35, Math.min(1, 1 - (dist - 18) / 40));
    if (item._vis !== true) { item.el.style.display = 'block'; item._vis = true; }
    if (item._lx === undefined || Math.abs(x - item._lx) > 0.6) { item.el.style.left = x.toFixed(1) + 'px'; item._lx = x; }
    if (item._ly === undefined || Math.abs(y - item._ly) > 0.6) { item.el.style.top = y.toFixed(1) + 'px'; item._ly = y; }
    if (item._lo === undefined || Math.abs(op - item._lo) > 0.025) { item.el.style.opacity = op.toFixed(2); item._lo = op; }
    if (item._tgt !== isTgt) { item.el.classList.toggle('is-target', isTgt); item._tgt = isTgt; }
  }
}

function ensureNavArrow() {
  if (nav.arrow) return nav.arrow;
  const group = new THREE.Group();
  group.name = 'NAV_ARROW';
  const mat = new THREE.MeshBasicMaterial({ color: 0x0d9488, transparent: true, opacity: 0.95, depthTest: false });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.55, 12), mat);
  cone.rotation.x = Math.PI / 2;
  cone.position.z = 0.32;
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.50), mat);
  tail.position.z = -0.06;
  group.add(cone, tail);
  group.traverse((o) => { if (o.isMesh) { o.renderOrder = 22; o.frustumCulled = false; } });
  group.visible = false;
  scene.add(group);
  nav.arrow = group;
  return group;
}

function disposeNavRoute() {
  if (nav.line) {
    scene.remove(nav.line);
    nav.line.geometry.dispose();
    nav.line.material.dispose();
    nav.line = null;
  }
  if (nav.routeGroup) {
    nav.routeGroup.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      }
    });
    scene.remove(nav.routeGroup);
    nav.routeGroup = null;
  }
  nav.routeChevrons = [];
  if (nav.destMarker) {
    nav.destMarker.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      }
    });
    scene.remove(nav.destMarker);
    nav.destMarker = null;
  }
}

function simplifyNavPath(rawPts) {
  if (!rawPts || rawPts.length <= 2) return rawPts ? rawPts.slice() : [];
  const out = [rawPts[0]];
  for (let i = 1; i < rawPts.length - 1; i++) {
    const a = out[out.length - 1];
    const b = rawPts[i];
    const c = rawPts[i + 1];
    const v1x = b.x - a.x, v1z = b.z - a.z;
    const v2x = c.x - b.x, v2z = c.z - b.z;
    const l1 = Math.hypot(v1x, v1z), l2 = Math.hypot(v2x, v2z);
    if (l1 < 0.05) continue;
    const dot = (v1x * v2x + v1z * v2z) / ((l1 * l2) || 1);
    if (dot < 0.992 || Math.hypot(b.x - a.x, b.z - a.z) > 6.5) out.push(b);
  }
  out.push(rawPts[rawPts.length - 1]);
  return out;
}

function buildRouteVisuals(pathPts, accentHex) {
  disposeNavRoute();
  if (!pathPts || pathPts.length < 2) return;
  const routeColor = new THREE.Color('#14b8a6');
  const group = new THREE.Group();
  group.name = 'NAV_ROUTE_GROUP';

  // Continuous visible floor ribbon (triangle strip) — crisp on integrated GPUs
  const halfW = 0.24;
  const positions = [];
  const indices = [];
  const yFloor = 0.065;
  for (let i = 0; i < pathPts.length; i++) {
    const cur = pathPts[i];
    const prev = pathPts[Math.max(0, i - 1)];
    const next = pathPts[Math.min(pathPts.length - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const nx = -tz;
    const nz = tx;
    positions.push(cur.x + nx * halfW, yFloor, cur.z + nz * halfW);
    positions.push(cur.x - nx * halfW, yFloor, cur.z - nz * halfW);
    if (i < pathPts.length - 1) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  const ribbonGeo = new THREE.BufferGeometry();
  ribbonGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  ribbonGeo.setIndex(indices);
  ribbonGeo.computeVertexNormals();
  const ribbonMat = new THREE.MeshBasicMaterial({
    color: routeColor,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ribbon = new THREE.Mesh(ribbonGeo, ribbonMat);
  ribbon.renderOrder = 16;
  ribbon.frustumCulled = false;
  group.add(ribbon);

  // Subtle bright center guide line
  const linePts = pathPts.map((p) => new THREE.Vector3(p.x, 0.085, p.z));
  const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
  const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
  const line = new THREE.Line(lineGeo, lineMat);
  line.renderOrder = 17;
  line.frustumCulled = false;
  scene.add(line);
  nav.line = line;

  // Directional chevrons spaced along the floor route
  const chevShape = new THREE.Shape();
  chevShape.moveTo(0, 0.24);
  chevShape.lineTo(0.24, -0.10);
  chevShape.lineTo(0.14, -0.18);
  chevShape.lineTo(0, 0.04);
  chevShape.lineTo(-0.14, -0.18);
  chevShape.lineTo(-0.24, -0.10);
  chevShape.closePath();
  const chevGeo = new THREE.ShapeGeometry(chevShape);
  chevGeo.rotateX(-Math.PI / 2);

  const chevrons = [];
  let accum = 0.8;
  for (let i = 0; i < pathPts.length - 1; i++) {
    const a = pathPts[i];
    const b = pathPts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 0.05) continue;
    const yaw = Math.atan2(dx, dz);
    let dist = accum;
    while (dist <= segLen - 0.6) {
      const t = dist / segLen;
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const m = new THREE.Mesh(chevGeo, mat);
      m.position.set(a.x + dx * t, 0.09, a.z + dz * t);
      m.rotation.y = yaw;
      m.renderOrder = 18;
      m.frustumCulled = false;
      group.add(m);
      chevrons.push({ mesh: m, phase: chevrons.length * 0.45 });
      dist += 2.1;
    }
    accum = Math.max(0.6, dist - segLen);
  }
  scene.add(group);
  nav.routeGroup = group;
  nav.routeChevrons = chevrons;

  // Floating destination marker at target entrance
  const end = pathPts[pathPts.length - 1];
  const dest = new THREE.Group();
  dest.name = 'NAV_DEST_MARKER';
  dest.position.set(end.x, 0, end.z);
  const ringMat = new THREE.MeshBasicMaterial({
    color: routeColor,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.62, 28), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.09;
  ring.renderOrder = 19;
  const pinMat = new THREE.MeshBasicMaterial({ color: routeColor, transparent: true, opacity: 0.95 });
  const pin = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), pinMat);
  pin.position.y = 1.65;
  pin.renderOrder = 21;
  dest.add(ring, pin);
  dest.userData = { ring, pin };
  scene.add(dest);
  nav.destMarker = dest;
}

function setNavTarget(code, silent) {
  if (!data || !player) return null;
  const dept = (data.departments || []).find(d => d.code === code);
  if (!dept) return null;
  state.goto = null;
  $('arrival-banner')?.classList.add('hidden');
  if (overview && overview.active) exitOverview({ requestPointer: false, silent: true });

  const side = dept.doorZ >= dept.cz ? 1 : -1;
  const goal = { x: dept.cx, z: dept.doorZ + side * 1.05 };

  // Strictly use the 3D navigation graph — NO straight-line fallback through walls.
  let rawPath = null;
  if (enhancedNpcs && enhancedNpcs.navGraph) {
    try {
      rawPath = enhancedNpcs.navGraph.findPath(player.pos.x, player.pos.z, goal.x, goal.z);
    } catch (err) {
      rawPath = null;
    }
  }
  if (!rawPath || !rawPath.length) {
    clearNavigation();
    if (!silent) toast('Route unavailable from your current position to ' + dept.name + '.');
    return null;
  }

  const path = simplifyNavPath(rawPath);
  nav.dept = dept;
  nav.lastDeptCode = dept.code;
  nav.goal = goal;
  nav.path = path;
  nav.pathIndex = 0;
  nav.recalcTimer = 0;
  nav.lastInstruction = '';

  const visualPts = [{ x: player.pos.x, z: player.pos.z }, ...path];
  const lastPt = visualPts[visualPts.length - 1];
  if (Math.hypot(lastPt.x - goal.x, lastPt.z - goal.z) > 0.35) {
    visualPts.push(goal);
  }
  buildRouteVisuals(visualPts, dept.accent || '#0f766e');
  ensureNavArrow().visible = true;

  $('nav-hud')?.classList.remove('hidden');
  const nameEl = $('nav-name');
  if (nameEl) nameEl.textContent = dept.name;
  const subEl = $('nav-subtitle');
  if (subEl) subEl.textContent = getDeptWingHint(dept);
  const instEl = $('nav-instruction');
  if (instEl) instEl.textContent = 'Follow the floor route ahead';

  // Enrich subtitle with verified room/wing metadata from /api/map/<id> (no coord mixing)
  fetchDeptMetadata(dept.code).then((meta) => {
    if (!meta || !nav.dept || nav.dept.code !== dept.code) return;
    const sEl = $('nav-subtitle');
    if (sEl) {
      const parts = [];
      if (meta.room) parts.push('Room ' + meta.room);
      if (meta.wing) parts.push(meta.wing);
      if (parts.length) sEl.textContent = parts.join(' · ');
    }
  });

  Object.entries(nav.els.items || {}).forEach(([k, el]) => el.classList.toggle('is-target', k === code));
  if (!silent) toast('Navigating to ' + dept.name + ' — follow the floor arrows.');
  updateNavigation();
  return dept.code;
}

function clearNavigation() {
  state.goto = null;
  nav.dept = null;
  nav.goal = null;
  nav.path = [];
  nav.pathIndex = 0;
  nav.lastInstruction = '';
  nav.recalcTimer = 0;
  if (nav.arrow) nav.arrow.visible = false;
  disposeNavRoute();
  $('nav-hud')?.classList.add('hidden');
  if (nav.els.items) Object.values(nav.els.items).forEach(el => el.classList.remove('is-target'));
  if (nav.deptLabels) nav.deptLabels.forEach(i => i.el.classList.remove('is-target'));
}

function computeRemainingDistance(px, pz) {
  if (!nav.path || !nav.path.length) return nav.goal ? Math.hypot(nav.goal.x - px, nav.goal.z - pz) : 0;
  let dist = 0;
  let lx = px, lz = pz;
  for (let i = nav.pathIndex; i < nav.path.length; i++) {
    const pt = nav.path[i];
    dist += Math.hypot(pt.x - lx, pt.z - lz);
    lx = pt.x;
    lz = pt.z;
  }
  if (nav.goal) dist += Math.hypot(nav.goal.x - lx, nav.goal.z - lz);
  return dist;
}

function computeTurnInstruction(px, pz) {
  if (!nav.path || nav.path.length < 2) return 'Proceed straight to the entrance';
  const curWp = nav.path[Math.min(nav.pathIndex, nav.path.length - 1)];
  const nextWp = nav.path[Math.min(nav.pathIndex + 1, nav.path.length - 1)];
  const distToWp = Math.hypot(curWp.x - px, curWp.z - pz);
  if (nav.pathIndex >= nav.path.length - 1) {
    return distToWp < 3.0 ? 'Arriving at ' + nav.dept.name + ' entrance' : 'Continue straight to ' + nav.dept.name;
  }
  const v1x = curWp.x - px, v1z = curWp.z - pz;
  const v2x = nextWp.x - curWp.x, v2z = nextWp.z - curWp.z;
  const l1 = Math.hypot(v1x, v1z) || 1;
  const l2 = Math.hypot(v2x, v2z) || 1;
  const cross = (v1x * v2z - v1z * v2x) / (l1 * l2); // >0 right turn in XZ? wait: let's verify sign
  const dot = (v1x * v2x + v1z * v2z) / (l1 * l2);
  const angleDeg = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
  const distStr = Math.max(1, Math.round(distToWp)) + ' m';
  if (angleDeg < 28) return 'Go straight for ' + distStr;
  if (angleDeg > 135) return 'Turn around ahead (' + distStr + ')';
  // In Three.js (+X east, +Z south, Y up):
  // Forward = (v1x, v1z), Right = (-v1z, v1x) => dot(Right, v2) = -v1z*v2x + v1x*v2z = cross
  const turnDir = cross > 0 ? 'right' : 'left';
  if (distToWp <= 3.5) return 'Turn ' + turnDir + ' now';
  return 'In ' + distStr + ', turn ' + turnDir;
}

function updateNavigation() {
  if (!nav.dept || !nav.goal || !player || !tpc) return;
  const p = player.pos;
  const now = performance.now();

  let wp = { x: nav.goal.x, z: nav.goal.z };
  if (nav.path && nav.path.length) {
    while (nav.pathIndex < nav.path.length - 1 && Math.hypot(p.x - nav.path[nav.pathIndex].x, p.z - nav.path[nav.pathIndex].z) < 1.05) {
      nav.pathIndex++;
    }
    const node = nav.path[Math.min(nav.pathIndex, nav.path.length - 1)];
    if (node) wp = node;
  }

  // Auto-recalculate if player strays > 2.6 m off current waypoint segment (throttled)
  const distToCurWp = Math.hypot(wp.x - p.x, wp.z - p.z);
  nav.recalcTimer += 0.016;
  if (nav.recalcTimer > 1.2 && distToCurWp > 3.2 && enhancedNpcs && enhancedNpcs.navGraph) {
    nav.recalcTimer = 0;
    const prevCode = nav.dept.code;
    const newRaw = enhancedNpcs.navGraph.findPath(p.x, p.z, nav.goal.x, nav.goal.z);
    if (newRaw && newRaw.length) {
      nav.path = simplifyNavPath(newRaw);
      nav.pathIndex = 0;
      buildRouteVisuals([{ x: p.x, z: p.z }, ...nav.path, nav.goal], nav.dept.accent || '#0f766e');
    } else {
      clearNavigation();
      toast('Route unavailable from your current position to ' + prevCode + '.');
      return;
    }
  }

  const dx = wp.x - p.x, dz = wp.z - p.z;
  const dWp = Math.hypot(dx, dz);
  const arrow = nav.arrow;
  if (arrow) {
    arrow.position.set(p.x, 0.16 + Math.sin(now * 0.004) * 0.03, p.z);
    if (dWp > 0.05) arrow.rotation.y = Math.atan2(dx, dz);
    arrow.scale.setScalar(1 + Math.sin(now * 0.006) * 0.08);
  }

  // Animate floor chevrons subtly toward destination
  if (nav.routeChevrons && nav.routeChevrons.length) {
    const t = now * 0.0045;
    for (const c of nav.routeChevrons) {
      c.mesh.material.opacity = 0.35 + 0.6 * (0.5 + 0.5 * Math.sin(t - c.phase));
    }
  }
  // Pulse floating destination marker
  if (nav.destMarker && nav.destMarker.userData) {
    const { ring, pin } = nav.destMarker.userData;
    const pulse = 1 + Math.sin(now * 0.005) * 0.14;
    ring.scale.setScalar(pulse);
    pin.position.y = 1.65 + Math.sin(now * 0.004) * 0.18;
    pin.rotation.y = now * 0.0018;
  }

  const dirX = dx / (dWp || 1), dirZ = dz / (dWp || 1);
  const goalDist = Math.hypot(nav.goal.x - p.x, nav.goal.z - p.z);
  // DOM text/rotation updates are throttled to ~12 Hz and skip redundant writes.
  if (now - (nav._domAt || 0) > 80) {
    nav._domAt = now;
    const fx = -Math.sin(tpc.yaw), fz = -Math.cos(tpc.yaw);
    const rx = Math.cos(tpc.yaw), rz = -Math.sin(tpc.yaw);
    const rel = Math.atan2(dirX * rx + dirZ * rz, dirX * fx + dirZ * fz);
    const arrowEl = $('nav-arrow');
    if (arrowEl) {
      const tf = 'rotate(' + (rel * 180 / Math.PI - 90).toFixed(1) + 'deg)';
      if (tf !== nav._arrowTf) { arrowEl.style.transform = tf; nav._arrowTf = tf; }
    }

    const remDist = computeRemainingDistance(p.x, p.z);
    const distTxt = Math.max(1, Math.round(remDist)) + ' m';
    if (distTxt !== nav._distTxt) {
      nav._distTxt = distTxt;
      const distEl = $('nav-dist');
      if (distEl) distEl.textContent = distTxt;
    }

    const inst = computeTurnInstruction(p.x, p.z);
    if (inst !== nav.lastInstruction) {
      nav.lastInstruction = inst;
      const instEl = $('nav-instruction');
      if (instEl) instEl.textContent = inst;
    }
  }

  if (goalDist < 1.55) {
    const arrivedDept = nav.dept;
    clearNavigation();
    if (audio && audio.chime) audio.chime();
    const banner = $('arrival-banner');
    const aName = $('arrival-name');
    const aDetail = $('arrival-detail');
    if (aName) aName.textContent = arrivedDept.name;
    if (aDetail) aDetail.textContent = 'You are at the ' + arrivedDept.name + ' entrance. Press E / Talk for details.';
    if (banner) banner.classList.remove('hidden');
    toast('Arrived at ' + arrivedDept.name + '. Press E / Talk at the door.');
  }
}

// --- bottom-left interactive minimap -----------------------------------------
const minimap = {
  canvas: null,
  ctx: null,
  panel: null,
  collapsed: false,
  bounds: { minX: -34.2, maxX: 34.2, minZ: -27.2, maxZ: 21.2 },
};

function minimapWorldToCanvas(wx, wz, w, h) {
  const b = minimap.bounds;
  const pad = 8;
  const sx = (w - pad * 2) / (b.maxX - b.minX);
  const sy = (h - pad * 2) / (b.maxZ - b.minZ);
  return {
    x: pad + (wx - b.minX) * sx,
    y: pad + (wz - b.minZ) * sy,
    sx,
    sy,
  };
}

function setupMinimap() {
  const canvasEl = $('minimap-canvas');
  const panelEl = $('minimap-panel');
  const toggleEl = $('minimap-toggle');
  if (!canvasEl || !panelEl) return;
  minimap.canvas = canvasEl;
  minimap.ctx = canvasEl.getContext('2d');
  minimap.panel = panelEl;

  if (toggleEl) {
    toggleEl.addEventListener('click', (e) => {
      e.stopPropagation();
      minimap.collapsed = !minimap.collapsed;
      panelEl.classList.toggle('collapsed', minimap.collapsed);
      toggleEl.textContent = minimap.collapsed ? '+' : '−';
    });
  }

  // Click any department room on the minimap to navigate straight to it
  canvasEl.addEventListener('click', (e) => {
    if (!data || !data.departments) return;
    const rect = canvasEl.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * canvasEl.width;
    const cy = ((e.clientY - rect.top) / rect.height) * canvasEl.height;
    const b = minimap.bounds;
    const pad = 8;
    const wx = b.minX + ((cx - pad) / (canvasEl.width - pad * 2)) * (b.maxX - b.minX);
    const wz = b.minZ + ((cy - pad) / (canvasEl.height - pad * 2)) * (b.maxZ - b.minZ);
    for (const d of data.departments) {
      if (Math.abs(wx - d.cx) <= 7.75 && Math.abs(wz - d.cz) <= 5.0) {
        if (!state.started && state.ready) startGame();
        setNavTarget(d.code);
        return;
      }
    }
  });
}

let _lastMinimapDraw = 0;
function updateMinimap() {
  const ctx = minimap.ctx;
  const canvasEl = minimap.canvas;
  if (!ctx || !canvasEl || !data || !player || minimap.collapsed) return;
  const nowMs = performance.now();
  if (nowMs - _lastMinimapDraw < 95) return; // ~10 Hz keeps 2D canvas redraw off the hot 60 Hz loop
  _lastMinimapDraw = nowMs;
  const w = canvasEl.width;
  const h = canvasEl.height;

  // Background corridor floor
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#e7f2ef';
  ctx.fillRect(0, 0, w, h);

  // Outer building footprint
  const tl = minimapWorldToCanvas(-33.7, -26.7, w, h);
  const br = minimapWorldToCanvas(33.7, 20.7, w, h);
  ctx.fillStyle = '#f8fbfa';
  ctx.strokeStyle = '#0f766e';
  ctx.lineWidth = 2;
  ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

  // Reception desk strip & main entrance marker
  const recL = minimapWorldToCanvas(-11, 10.6, w, h);
  const recR = minimapWorldToCanvas(11, 12.2, w, h);
  ctx.fillStyle = 'rgba(15, 118, 110, 0.22)';
  ctx.fillRect(recL.x, recL.y, recR.x - recL.x, recR.y - recL.y);
  ctx.fillStyle = '#0b5a54';
  ctx.font = 'bold 7px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('RECEPTION', (recL.x + recR.x) * 0.5, (recL.y + recR.y) * 0.5);

  const ent = minimapWorldToCanvas(0, 20.7, w, h);
  ctx.fillStyle = '#15803d';
  ctx.fillRect(ent.x - 10, ent.y - 2, 20, 4);

  // Draw all 12 departments with colorful fills and short codes
  for (const d of data.departments) {
    const r0 = minimapWorldToCanvas(d.cx - 7.75, d.cz - 5.0, w, h);
    const r1 = minimapWorldToCanvas(d.cx + 7.75, d.cz + 5.0, w, h);
    const rw = r1.x - r0.x;
    const rh = r1.y - r0.y;
    const isTarget = !!(nav.dept && nav.dept.code === d.code);

    ctx.fillStyle = d.accent || '#0f766e';
    ctx.globalAlpha = isTarget ? 0.82 : 0.28;
    ctx.fillRect(r0.x, r0.y, rw, rh);
    ctx.globalAlpha = 1;

    ctx.strokeStyle = isTarget ? '#0f2a24' : (d.accent || '#0f766e');
    ctx.lineWidth = isTarget ? 2 : 1;
    ctx.strokeRect(r0.x, r0.y, rw, rh);

    // Door notch
    const dp = minimapWorldToCanvas(d.cx, d.doorZ, w, h);
    ctx.fillStyle = '#f8fbfa';
    ctx.fillRect(dp.x - 4, dp.y - 2, 8, 4);

    // Department code label
    ctx.fillStyle = isTarget ? '#ffffff' : '#0f2a24';
    ctx.font = 'bold 8.5px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.code, (r0.x + r1.x) * 0.5, (r0.y + r1.y) * 0.5);
  }

  // Draw active navigation path polyline + pulsing destination marker
  if (nav.dept && nav.goal && nav.path && nav.path.length) {
    ctx.save();
    ctx.beginPath();
    const pStart = minimapWorldToCanvas(player.pos.x, player.pos.z, w, h);
    ctx.moveTo(pStart.x, pStart.y);
    for (let i = nav.pathIndex; i < nav.path.length; i++) {
      const pt = minimapWorldToCanvas(nav.path[i].x, nav.path[i].z, w, h);
      ctx.lineTo(pt.x, pt.y);
    }
    const gPt = minimapWorldToCanvas(nav.goal.x, nav.goal.z, w, h);
    ctx.lineTo(gPt.x, gPt.y);
    ctx.strokeStyle = nav.dept.accent || '#0f766e';
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // Pulsing destination dot
    const pulse = 4 + Math.sin(performance.now() * 0.008) * 1.5;
    ctx.beginPath();
    ctx.arc(gPt.x, gPt.y, pulse, 0, Math.PI * 2);
    ctx.fillStyle = nav.dept.accent || '#0f766e';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // Draw player position + camera facing cone
  const pp = minimapWorldToCanvas(player.pos.x, player.pos.z, w, h);
  const yaw = tpc ? tpc.yaw : player.yaw;
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const angle = Math.atan2(fz, fx);

  ctx.save();
  ctx.translate(pp.x, pp.y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 14, -0.45, 0.45);
  ctx.closePath();
  ctx.fillStyle = 'rgba(15, 118, 110, 0.28)';
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(pp.x, pp.y, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = '#0f766e';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.8;
  ctx.stroke();
}

// --- start / pause ------------------------------------------------------------
function startGame() {
  if (state.started || !state.ready) return;
  state.started = true;
  $('start-screen').classList.add('hidden');
  document.body.classList.add('playing');
  input.setActive(true);
  audio.start();
  loadVoices();
  // First show the whole hospital from above. The Back button (or O / T)
  // switches to walking on foot. Add ?walk=1 to skip the overview.
  if (params.get('walk') === '1') input.requestPointer();
  else enterOverview('full');
}

function openPause() {
  if (!state.started || state.paused) return;
  state.goto = null;
  if (state.infoOpen) closeInfo();
  if (overview && overview.active) exitOverview({ requestPointer: false, silent: true });
  state.paused = true;
  input.setActive(false);
  input.releasePointer();
  const sel = $('set-cam-mode');
  if (sel && tpc) sel.value = String(tpc.modeIndex);
  const sens = $('set-sens');
  if (sens && tpc) { sens.value = String(tpc.sensitivity); $('set-sens-val').textContent = tpc.sensitivity.toFixed(1); }
  const vol = $('set-vol');
  if (vol && audio) { vol.value = String(audio.volume); $('set-vol-val').textContent = Math.round(audio.volume * 100) + '%'; }
  const q = $('set-quality');
  if (q) q.value = state.quality;
  $('pause-menu').classList.remove('hidden');
}

function closePause() {
  // Desktop never locks the pointer, so buttons stay usable after closing menus.
  if (!state.paused) return;
  state.paused = false;
  $('pause-menu').classList.add('hidden');
  document.body.classList.add('playing');
  input.setActive(true);
  audio.start();
  input.requestPointer();
}

function respawn() {
  if (!player || !tpc) return;
  if (overview && overview.active) exitOverview({ requestPointer: false, silent: true });
  player.teleport(0, 16.0, Math.PI);
  tpc.yaw = 0;
  tpc.controlYaw = 0;
  tpc.pitch = 0.22;
  tpc.resetZoom();
  tpc.initialized = false;
  state.paused = false;
  $('pause-menu').classList.add('hidden');
  document.body.classList.add('playing');
  input.setActive(true);
  input.requestPointer();
  updateLocation();
}

// --- click / tap interaction --------------------------------------------------
// One click or tap on the 3D view can: talk to a person, use a door or object,
// pick a department (shows the route) or walk to a spot on the floor. It uses
// the same navigation graph and interaction system as the keyboard, so it adds
// no extra models or downloads.
const _tapRay = new THREE.Raycaster();
const _tapNDC = new THREE.Vector2();
const _tapPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _tapHit = new THREE.Vector3();
const _tapProj = new THREE.Vector3();

function projectToScreen(x, y, z) {
  _tapProj.set(x, y, z);
  const dist = _tapProj.distanceTo(camera.position);
  _tapProj.project(camera);
  if (_tapProj.z > 1 || _tapProj.z < -1) return null;
  return {
    x: (_tapProj.x * 0.5 + 0.5) * window.innerWidth,
    y: (-_tapProj.y * 0.5 + 0.5) * window.innerHeight,
    dist,
  };
}

function buildWalkPath(tx, tz) {
  if (!enhancedNpcs || !enhancedNpcs.navGraph || !player) return null;
  let raw = null;
  try { raw = enhancedNpcs.navGraph.findPath(player.pos.x, player.pos.z, tx, tz); } catch (err) { raw = null; }
  if (!raw || !raw.length) return null;
  const path = simplifyNavPath(raw).filter((p) => Math.hypot(p.x - tx, p.z - tz) > 0.35);
  path.push({ x: tx, z: tz });
  return path;
}

function startGoto(tx, tz, onArrive) {
  const path = buildWalkPath(tx, tz);
  if (!path) {
    toast('No walking route to that spot from here.');
    return false;
  }
  state.goto = { path, onArrive: onArrive || null };
  return true;
}

// Returns a camera-relative move vector (or null when the walk has ended).
function stepGoto() {
  const g = state.goto;
  if (!g || !player || !tpc) return null;
  const p = player.pos;
  while (g.path.length > 1 && Math.hypot(g.path[0].x - p.x, g.path[0].z - p.z) < 0.55) g.path.shift();
  const wp = g.path[0];
  const dx = wp.x - p.x, dz = wp.z - p.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.42) {
    state.goto = null;
    if (g.onArrive) g.onArrive();
    return null;
  }
  const dirX = dx / dist, dirZ = dz / dist;
  const yaw = tpc.controlYaw;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const forward = dirX * fx + dirZ * fz;
  const right = dirX * rx + dirZ * rz;
  // Slow down near the end point so the player stops cleanly on the spot.
  const scale = dist < 1.2 ? Math.max(0.35, dist / 1.2) : 1;
  return { forward: forward * scale, right: right * scale, sprint: false, jump: false };
}

function toggleDoorFromTap(door) {
  if (!door || !env) return;
  if (door.open) {
    if (!env.closeDoor(door, player.pos)) { toast('Step clear of the doorway before you close the door.'); audio.ui(); return; }
    audio.door(false);
  } else {
    env.toggleDoor(door);
    audio.door(true);
  }
}

function handleSceneTap(clientX, clientY) {
  if (!state.started || state.paused || state.infoOpen || !player || !tpc) return;
  if (overview && overview.active) return;
  const mobile = !!(input && input.mobile);
  let best = null;
  const consider = (kind, ref, sx, sy, z, hitDist, limit) => {
    if (!sx) return;
    const screenD = Math.hypot(sx - clientX, sy - clientY);
    if (screenD > limit) return;
    if (!best || screenD < best.screenD) best = { kind, ref, dist: hitDist, screenD };
  };

  if (enhancedNpcs && enhancedNpcs.npcs) {
    for (const npc of enhancedNpcs.npcs) {
      const root = npc.character && npc.character.root;
      if (!root || root.visible === false || !npc.position) continue;
      const pr = projectToScreen(npc.position.x, 1.05, npc.position.z);
      if (!pr) continue;
      consider('npc', npc, pr.x, pr.y, pr.z, pr.dist, mobile ? 46 : 36);
    }
  }
  if (env && env.doors) {
    for (const door of env.doors) {
      const pr = projectToScreen(door.x, 1.35, door.z);
      if (!pr) continue;
      consider('door', door, pr.x, pr.y, pr.z, pr.dist, mobile ? 44 : 34);
    }
  }
  if (interactions && interactions.items) {
    for (const it of interactions.items) {
      const pr = projectToScreen(it.x, it.y || 1.3, it.z);
      if (!pr) continue;
      consider('item', it, pr.x, pr.y, pr.z, pr.dist, mobile ? 40 : 30);
    }
  }

  if (best) {
    if (best.kind === 'npc') {
      const npc = best.ref;
      if (best.dist <= 3.2) talkToNpc(npc);
      else startGoto(npc.position.x, npc.position.z, () => {
        if (npc.position && player && Math.hypot(npc.position.x - player.pos.x, npc.position.z - player.pos.z) < 4.2) talkToNpc(npc);
      });
      return;
    }
    if (best.kind === 'door') {
      const door = best.ref;
      if (best.dist <= 2.7) toggleDoorFromTap(door);
      else {
        const side = door.side || 1;
        startGoto(door.x, door.z - side * 1.15, () => toggleDoorFromTap(door));
      }
      return;
    }
    if (best.kind === 'item') {
      const it = best.ref;
      const radius = it.radius || 2.4;
      if (best.dist <= radius) {
        interactions.activate(it, player.pos);
        interactions.update(0, player.pos, tpc);
      } else {
        const d = Math.max(0.01, Math.hypot(it.x - player.pos.x, it.z - player.pos.z));
        const stop = Math.max(0.2, d - (radius - 0.6)) / d;
        const tx = player.pos.x + (it.x - player.pos.x) * stop;
        const tz = player.pos.z + (it.z - player.pos.z) * stop;
        startGoto(tx, tz, () => interactions.activate(it, player.pos));
      }
      return;
    }
  }

  // Ground hit: department room -> show route and walk to the door;
  // anywhere else -> walk to that floor spot with the nav graph.
  const rect = canvas.getBoundingClientRect();
  _tapNDC.set(
    ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
    -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
  );
  _tapRay.setFromCamera(_tapNDC, camera);
  if (!_tapRay.ray.intersectPlane(_tapPlane, _tapHit)) return;
  const wx = _tapHit.x, wz = _tapHit.z;
  if (Math.abs(wx) > 34.2 || wz < -27.2 || wz > 21.2) return;

  const dept = (data && data.departments ? data.departments : []).find(
    (d) => Math.abs(wx - d.cx) <= 7.62 && Math.abs(wz - d.cz) <= 4.88
  );
  if (dept) {
    const code = setNavTarget(dept.code);
    if (code && nav.goal && nav.path && nav.path.length) {
      const path = nav.path.map((p) => ({ x: p.x, z: p.z }));
      path.push({ x: nav.goal.x, z: nav.goal.z });
      state.goto = { path, onArrive: null };
    }
    return;
  }

  if (!enhancedNpcs || !enhancedNpcs.navGraph) {
    toast('Navigation is still loading — try again in a moment.');
    return;
  }
  startGoto(wx, wz, null);
}

// --- per-frame update ---------------------------------------------------------
function simulate(dt, overrideMove) {
  if (!env || !player || !tpc) return;
  if (state.infoOpen) {
    env.update(dt, player.pos);
    if (enhancedNpcs) enhancedNpcs.update(dt, player.pos);
    tpc.update(dt, player.pos, env.getBoxes());
    return;
  }
  let move = overrideMove || input.getMove();
  if (!overrideMove && state.goto) {
    // Any manual movement key / joystick takes control back from click-to-walk.
    const manual = Math.abs(move.forward) > 0.05 || Math.abs(move.right) > 0.05;
    if (manual) {
      state.goto = null;
    } else {
      const auto = stepGoto();
      if (auto) move = auto;
    }
  }
  const jump = overrideMove ? !!overrideMove.jump : input.consumePress('jump');
  if (!overrideMove) move.jump = jump;
  if (jump && player.grounded) audio.jump();
  const boxes = env.getBoxes();
  const npcCircles = enhancedNpcs ? enhancedNpcs.getCircles() : [];
  // Walk relative to the look-control yaw (mouse look only). The camera itself
  // can swing behind the walk direction without bending the path.
  const stepped = player.update(dt, move, tpc.controlYaw, boxes, npcCircles);
  if (stepped) audio.footstep(player.sprinting);
  env.update(dt, player.pos);
  const drive = {
    forward: move.forward || 0, right: move.right || 0,
    moving: !!player.moving, sprinting: !!player.sprinting,
    dirX: player.vel.x, dirZ: player.vel.y,
  };
  tpc.update(dt, player.pos, env.getBoxes(), false, drive);
  if (enhancedNpcs) enhancedNpcs.update(dt, player.pos);
  interactions.update(dt, player.pos, tpc);
  if (!overrideMove && input.consumePress('interact')) {
    interactions.interact(player.pos);
  }
  updateLocation();
}

function frame() {
  const dtRaw = tpcClock.getDelta();
  // rAF is throttled to ~1 Hz in hidden/occluded tabs; skip updates entirely
  // and don't let that fake "low FPS" fool the quality guard.
  if (document.hidden || dtRaw > 0.5) return;
  frameCount++;
  const dt = Math.min(dtRaw, 0.05);
  if (hospitalProps) hospitalProps.update(dt);
  if (hospitalDecor) hospitalDecor.update(dt);
  // Let the entrance and room doors open automatically for the cinematic camera.
  if (env) {
    const cineFocus = (overview && overview.active && overview.presetName === 'cinematic')
      ? overview.pos : null;
    env.entranceFocus = cineFocus;
    env.cinematicFocus = cineFocus;
  }
  const instFps = 1 / Math.max(dtRaw, 0.0001);
  fpsSmooth = fpsSmooth * 0.92 + Math.min(instFps, 240) * 0.08;
  autoPerfGuard(Math.min(dtRaw, 0.5));

  if (env && player && tpc) {
    if (input.consumePress('pause')) {
      if (overview && overview.active) exitOverview();
      else if (state.infoOpen) closeInfo();
      else if (state.paused) closePause();
      else if (state.started) openPause();
    }
    if (state.started && !state.paused) {
      if (!state.infoOpen) {
        if (input.consumePress('overview')) toggleOverview();
        if (input.consumePress('topView')) {
          if (overview && overview.active) {
            setOverviewPreset(overview.presetName === 'top' ? 'full' : 'top');
          } else {
            enterOverview('top');
          }
        }
      } else {
        input.consumePress('overview');
        input.consumePress('topView');
      }
      if (overview && overview.active) {
        // Cinematic overview: orbit/zoom the detached camera and pan with WASD
        // (or the mobile joystick) while the hospital keeps running around the player.
        const look = input.consumeLook();
        if (look.dx || look.dy) overview.orbit(look.dx, look.dy);
        const zoom = input.consumeZoom();
        if (zoom) overview.zoom(zoom);
        if (input.consumePress('camCycle')) {
          setOverviewPreset(overview.presetName === 'top' ? 'full' : 'top');
        }
        const move = input.getMove();
        overview.pan(move.forward, move.right, dt, move.sprint);
        input.consumePress('interact');
        input.consumeTap();
        // Space pauses / resumes the cinematic tour (glide to a stop, not a cut).
        if (input.consumePress('jump') && overview.presetName === 'cinematic') {
          overview.toggleTourPause();
          updateOverviewUI();
        }
        player.idle(dt);
        env.update(dt, player.pos);
        if (enhancedNpcs) enhancedNpcs.update(dt, player.pos);
        overview.update(dt);
        setPrompt('', false);
      } else {
        if (!state.infoOpen) {
          const look = input.consumeLook();
          if (look.dx || look.dy) tpc.rotate(look.dx, look.dy);
          const zoom = input.consumeZoom();
          if (zoom) tpc.zoom(zoom);
          if (input.consumePress('camCycle')) {
            tpc.cycleMode();
            updateCamBadge();
            audio.ui();
          }
        } else {
          // consume and drop camera input while an information panel is open
          input.consumeLook();
          input.consumeZoom();
          input.consumePress('camCycle');
          if (input.consumePress('interact')) closeInfo();
        }
        if (!state.infoOpen) {
          const tap = input.consumeTap();
          if (tap) handleSceneTap(tap.x, tap.y);
        } else {
          input.consumeTap();
        }
        simulate(dt);
      }
    } else if (state.started && state.paused) {
      input.consumeLook();
      input.consumeZoom();
      env.update(dt, player.pos);
      tpc.update(dt, player.pos, env.getBoxes());
    } else {
      // Start screen: slow cinematic sway in the lobby.
      state.idleTime += dt;
      tpc.yaw = Math.sin(state.idleTime * 0.16) * 0.42;
      tpc.pitch = 0.22;
      env.update(dt, player.pos);
      tpc.update(dt, player.pos, env.getBoxes(), true);
      if (enhancedNpcs) enhancedNpcs.update(dt, player.pos);
    }
  updateDeptLabels();
  updateNpcOverlay();
  updateMinimap();
  if (state.started && !state.paused) updateAutoGreet();
    if (state.started && !state.paused) updateNavigation();
    if (wheelchair) {
      wheelchair.overviewActive = !!(overview && overview.active);
      if (!state.paused) wheelchair.update(dt, state.started ? player.pos : null);
    }
    if (waitingPeople && !state.paused) {
      waitingPeople.update(dt, (overview && overview.active) ? null : (state.started ? player.pos : null));
    }
    renderer.render(scene, camera);
    drawCalls = renderer.info.render.calls;
    renderedTris = renderer.info.render.triangles;
    fpsTimer += dtRaw;
    if (fpsTimer > 0.4) {
      fpsTimer = 0;
      const fpsEl = $('fps');
      if (fpsEl && debugMode) {
        fpsEl.classList.remove('hidden');
        fpsEl.textContent = Math.round(fpsSmooth) + ' fps · ' + drawCalls + ' draw calls · ' + Math.round(renderedTris).toLocaleString('en-US') + ' tris drawn';
      }
    }
  } else {
    renderer.render(scene, camera);
  }
}

// --- debug/test API -----------------------------------------------------------
function teleport(x, z, yaw) {
  if (!player) return;
  state.goto = null;
  if (overview && overview.active) exitOverview({ requestPointer: false, silent: true });
  player.teleport(x, z, yaw === undefined ? player.yaw : yaw);
  if (tpc) {
    tpc.initialized = false;
    tpc.update(0, player.pos, env.getBoxes(), true);
  }
  env.update(0, player.pos);
  interactions.update(0, player.pos, tpc);
  updateLocation();
  renderer.render(scene, camera);
  drawCalls = renderer.info.render.calls;
}

window.__game = {
  ready: false,
  dressingReady: false,
  error: null,
  get started() { return state.started; },
  get paused() { return state.paused; },
  get infoOpen() { return state.infoOpen; },
  get overviewActive() { return !!(overview && overview.active); },
  get state() {
    return {
      started: state.started, paused: state.paused, infoOpen: state.infoOpen,
      overviewActive: !!(overview && overview.active),
      location: state.location,
      player: player ? player.getState() : null,
      camera: (overview && overview.active) ? overview.getState() : (tpc ? tpc.getState() : null),
      prompt: interactions && interactions.current ? {
        id: interactions.current.id, type: interactions.current.type,
        name: interactions.current.name, x: interactions.current.x, z: interactions.current.z,
      } : null,
      doorsOpen: env ? env.doors.filter((d) => d.open).map((d) => d.code) : [],
      mobile: input ? input.mobile : false,
      quality: state.quality,
    };
  },
  get stats() {
    return {
      environment: env ? env.stats : null,
      drawCalls, renderedTriangles: renderedTris,
      fps: Math.round(fpsSmooth),
      npcs: enhancedNpcs ? enhancedNpcs.npcs.length : 0,
      pathIssues: [],
      doorsOpen: env ? env.doors.filter((d) => d.open).length : 0,
      collisionBoxes: env ? env.boxes.length : 0,
      cameraCollided: tpc ? tpc.collided : false,
      frames: frameCount,
    };
  },
  get perfGuard() {
    return {
      stage: perfStage, clock: +perfClock.toFixed(1), fps: +fpsSmooth.toFixed(1),
      quality: state.quality, started: state.started, paused: state.paused,
      pixelRatio: renderer.getPixelRatio(), shadows: renderer.shadowMap.enabled,
    };
  },
  get npcs() { return enhancedNpcs ? enhancedNpcs.getState() : []; },
  get doors() { return env ? env.doors.map((d) => ({ code: d.code, open: d.open, progress: +d.progress.toFixed(2), angle: +d.angle.toFixed(3) })) : []; },
  start: startGame,
  pause: openPause,
  resume: closePause,
  closeInfo,
  interact() {
    if (!interactions) return null;
    if (state.infoOpen) { closeInfo(); return 'closed_info'; }
    return interactions.interact(player.pos);
  },
  setPlayer: teleport,
  rotateCamera(dx, dy) {
    if (overview && overview.active) overview.orbit(dx, dy);
    else if (tpc) tpc.rotate(dx, dy);
  },
  zoomCamera(delta) {
    if (overview && overview.active) overview.zoom(delta);
    else if (tpc) tpc.zoom(delta);
  },
  enterOverview,
  exitOverview,
  toggleOverview,
  setOverviewPreset,
  toggleOverviewAutoOrbit() {
    if (!overview || !overview.active) return false;
    const v = overview.presetName === 'cinematic'
      ? overview.toggleTourPause()
      : overview.toggleAutoOrbit();
    updateOverviewUI();
    return v;
  },
  resetOverview() {
    if (!overview || !overview.active) return;
    overview.reset();
    updateOverviewUI();
  },
  snapOverview() { if (overview && overview.active) overview.snap(); },
  renderOnce() { renderer.render(scene, camera); },
  overviewOrbit(dx, dy) { if (overview && overview.active) overview.orbit(dx, dy); },
  overviewPan(forward, right, dt = 0.2, sprint = false) { if (overview && overview.active) overview.pan(forward, right, dt, sprint); },
  overviewZoom(factor) { if (overview && overview.active) overview.zoomStep(factor); },
  setCameraMode(i) { if (tpc) { tpc.setMode(i); updateCamBadge(); } },
  cycleCamera() { if (tpc) { tpc.cycleMode(); updateCamBadge(); } return tpc ? tpc.mode.id : null; },
  setSensitivity(v) { if (tpc) tpc.sensitivity = Math.max(0.1, +v); },
  setVolume(v) { if (audio) audio.setVolume(+v); },
  setQuality: applyQuality,
  debugAdvance(dt, move) {
    simulate(dt || 0.016, move || { forward: 0, right: 0, sprint: false, jump: false });
  },
  debugTick(dt) {
    // One simulation step using the live keyboard/mobile input state.
    simulate(dt || 1 / 60);
  },
  // Enhanced NPC controls
  triggerNPCReaction(npcId, type) { if (enhancedNpcs) enhancedNpcs.triggerReaction(npcId, type); },
  navigateTo(code) { return setNavTarget(code); },
  clearNavigation,
  get navTarget() { return nav.dept ? nav.dept.code : null; },
  getNearestNPC(position, maxDist) { return enhancedNpcs ? enhancedNpcs.getNearestNPC(position, maxDist) : null; },
  getNPCsInRadius(position, radius) { return enhancedNpcs ? enhancedNpcs.getNPCsInRadius(position, radius) : []; },
  input: null,
  player: null,
  camera: null,
  overviewCamera: null,
  env: null,
  props: null,
  decor: null,
  npcsSystem: null,
  interactions: null,
  audio: null,
  data: null,
  THREE,
};

// --- boot ---------------------------------------------------------------------
async function boot() {
  try {
    input = new InputController(canvas);
    window.__game.input = input;
    const resp = await fetch(DATA_URL);
    if (!resp.ok) throw new Error('Could not load ' + DATA_URL + ' (' + resp.status + ')');
    data = await resp.json();
    window.__game.data = data;

    // Wait for meshopt decoder to be ready before loading compressed GLB files
    loadingText.textContent = 'Initializing meshopt decoder…';
    await meshoptReady;
    
    scene.environment = buildEnvironment();
    env = new Environment(scene, renderer);
    window.__game.env = env;

    // Build the prop/decor managers now (cheap) but defer their downloads until
    // the first playable frame. That keeps several MB of furniture/posters off
    // the critical path to the hospital opening.
    hospitalProps = new HospitalProps(scene, env);
    window.__game.props = hospitalProps;
    hospitalDecor = new HospitalDecor(scene, env, renderer);
    window.__game.decor = hospitalDecor;

    loadingText.textContent = 'Loading hospital model…';
    // Only the player model is needed at start. Loading all ~30 character GLBs
    // here flooded the single worker and delayed the first screen (502 on slow
    // links), so the rest are warmed in the background after the game opens.
    characterLoader.preloadRole('player').catch(() => {});
    await env.load(MODEL_URL, data, (p) => {
      loadingText.textContent = 'Loading hospital model… ' + Math.round(p * 100) + '%';
    });
    loadingText.textContent = 'Preparing décor, doors and staff…';

    // Player character - newly added rigged GLB instead of the old procedural
    // humanoid, with a graceful procedural fallback if loading fails.
    loadingText.textContent = 'Preparing player character…';
    let playerHuman;
    try {
      playerHuman = await createPlayerCharacter({ targetHeight: 1.78 });
      console.log('Main: Loaded GLB player character');
    } catch (err) {
      console.warn('Main: GLB player character unavailable, using fallback:', err);
      playerHuman = createHuman({ preset: 'player' });
    }
    scene.add(playerHuman.root);
    player = new Player(playerHuman, { x: 0, z: 16.0, yaw: Math.PI });
    window.__game.player = player;

    tpc = new ThirdPersonCamera(camera, canvas);
    tpc.yaw = 0;
    tpc.pitch = 0.22;
    window.__game.camera = tpc;
    overview = new CinematicOverviewCamera(camera);
    window.__game.overviewCamera = overview;

    // The shell model is loaded now, so clear the centre-walkway benches from
    // both the scene and the collision boxes before the first frame and before
    // the deferred props/decor (and NPC nav grid) are built.
    hospitalDecor.removeWalkwayFurniture();

    audio = new AmbientAudio();
    window.__game.audio = audio;

    // The heavy cast (roaming staff/patients, wheelchair pair, seated lobby
    // crowd) is built after the first playable frame, not during it. Starting
    // these downloads a little later keeps the page responsive on slow links
    // and low-end machines. Every consumer guards on the ready flags, so
    // update() calls are safe before each init() resolves.
    enhancedNpcs = new EnhancedNPCSystem(scene, env, data, lowEndCpu ? 0.5 : 1);
    window.__game.npcsSystem = enhancedNpcs;
    wheelchair = new WheelchairPair(scene);
    window.__game.wheelchair = wheelchair;
    waitingPeople = new WaitingPeople(scene, env);
    window.__game.waitingPeople = waitingPeople;
    const startBackgroundCast = () => {
      Promise.allSettled([
        enhancedNpcs.initialize(),
        wheelchair.init(),
        waitingPeople.init(),
      ]).then((results) => {
        results.forEach((r) => {
          if (r.status === 'rejected') console.warn('Background cast step failed:', r.reason);
        });
        // Reserve the seated people's chairs so roaming NPCs leave them alone.
        const navSeats = enhancedNpcs && enhancedNpcs.navGraph ? enhancedNpcs.navGraph.seats : null;
        if (navSeats) {
          for (const person of waitingPeople.people) {
            const seat = navSeats.find((s) => !s.taken
              && Math.abs(s.x - person.seat.x) < 0.35
              && Math.abs(s.z - person.seat.z) < 0.35);
            if (seat) seat.taken = waitingPeople;
          }
        }
        console.log('Main: Background lobby cast ready');
      });
    };

    const ui = {
      setPrompt,
      toast,
      showInfo,
      talkToNpc,
    };
    setupDepartments();
    setupMinimap();
    interactions = new InteractionSystem(scene, data, env, ui, audio, tpc, enhancedNpcs, hospitalDecor, hospitalProps);
    window.__game.interactions = interactions;
    window.__game.npcsSystem = enhancedNpcs;

    // UI wiring
    $('btn-enter').addEventListener('click', startGame);
    $('btn-pause').addEventListener('click', openPause);
    $('btn-resume').addEventListener('click', closePause);
    $('btn-restart').addEventListener('click', respawn);
    $('btn-info-close').addEventListener('click', closeInfo);
    $('btn-sound').addEventListener('click', () => {
      audio.start();
      const muted = audio.toggleMute();
      $('btn-sound').textContent = muted ? 'Sound off' : 'Sound on';
      $('btn-sound').classList.toggle('on', muted);
    });
    $('btn-overview').addEventListener('click', () => toggleOverview());
    $('ov-full').addEventListener('click', () => setOverviewPreset('full'));
    $('ov-cinematic').addEventListener('click', () => setOverviewPreset('cinematic'));
    $('ov-top').addEventListener('click', () => setOverviewPreset('top'));
    $('ov-auto').addEventListener('click', () => {
      if (overview && overview.active) {
        if (overview.presetName === 'cinematic') overview.toggleTourPause();
        else overview.toggleAutoOrbit();
      }
      updateOverviewUI();
      audio.ui();
    });
    $('ov-reset').addEventListener('click', () => {
      if (overview) overview.reset();
      updateOverviewUI();
      audio.ui();
    });
    $('ov-zoom-in').addEventListener('click', () => {
      if (overview && overview.active) overview.zoomStep(0.84);
    });
    $('ov-zoom-out').addEventListener('click', () => {
      if (overview && overview.active) overview.zoomStep(1.18);
    });
    $('ov-exit').addEventListener('click', () => exitOverview());
    $('set-cam-mode').addEventListener('change', (e) => {
      const value = e.target.value;
      if (value === 'overview' || value === 'top' || value === 'cinematic') {
        enterOverview(value === 'overview' ? 'full' : value);
        return;
      }
      if (overview && overview.active) exitOverview({ requestPointer: false, silent: true });
      if (tpc) { tpc.setMode(parseInt(value, 10) || 0); updateCamBadge(); }
    });
    $('set-sens').addEventListener('input', (e) => {
      const v = parseFloat(e.target.value) || 1;
      if (tpc) tpc.sensitivity = v;
      $('set-sens-val').textContent = v.toFixed(1);
    });
    $('set-vol').addEventListener('input', (e) => {
      const v = parseFloat(e.target.value) || 0;
      if (audio) audio.setVolume(v);
      $('set-vol-val').textContent = Math.round(v * 100) + '%';
    });
    $('set-quality').addEventListener('change', (e) => applyQuality(e.target.value));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' && !state.started && state.ready) { startGame(); }
    });

    applyQuality('auto');
    // Initial camera pose
    tpc.update(0, player.pos, env.getBoxes(), true);
    updateOverviewUI();
    updateLocation();
    interactions.update(0, player.pos, tpc);
    resize();
    renderer.render(scene, camera);
    drawCalls = renderer.info.render.calls;
    renderedTris = renderer.info.render.triangles;

    tpcClock = new THREE.Clock();
    renderer.setAnimationLoop(frame);
    loadingEl.classList.add('hidden');
    state.ready = true;
    window.__game.ready = true;

    // Stream furniture, wall art, ceiling details and exterior props after the
    // hospital is already open. Their collision boxes/TVs are merged into the
    // live interaction system before the background cast builds its nav grid.
    const dressingPromise = Promise.all([
      hospitalProps.load().catch((err) => {
        console.warn('Main: Hospital props unavailable:', err);
      }),
      hospitalDecor.init().catch((err) => {
        console.warn('Main: Hospital decor unavailable:', err);
      }),
    ]).then(() => {
      hospitalDecor.removeWalkwayFurniture();
      if (interactions) interactions.refreshDynamicItems();
      window.__game.dressingReady = true;
    });
    const castDelay = lowEndCpu ? 2600 : 1400;
    setTimeout(() => {
      dressingPromise.then(startBackgroundCast);
    }, castDelay);

    if (autoStart) startGame();
    // Quietly warm any remaining character models only after the game settles.
    setTimeout(() => { characterLoader.preloadAll().catch(() => {}); }, lowEndCpu ? 14000 : 9000);
  } catch (err) {
    console.error('Game failed to start', err);
    window.__game.error = String(err && err.message ? err.message : err);
    loadingText.textContent = 'Could not start the simulation: ' + window.__game.error;
    loadingEl.classList.add('error');
  }
}

boot();
