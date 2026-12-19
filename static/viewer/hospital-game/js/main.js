// MediCare AI - Third-person hospital exploration game bootstrap.
import * as THREE from 'three';
import { Environment, meshoptReady } from './environment.js?v=9';
import { createHuman } from './character.js?v=5';
import { Player } from './player.js?v=5';
import { ThirdPersonCamera, CinematicOverviewCamera, CAMERA_MODES } from './camera.js?v=15';
import { WheelchairPair } from './wheelchair.js?v=5';
import { WaitingPeople } from './waiting-people.js?v=4';
import { InteractionSystem } from './interactions.js?v=7';
import { EnhancedNPCSystem } from './npcs-enhanced.js?v=11';
import { createPlayerCharacter, characterLoader } from './gltf-characters.js?v=11';
import { AmbientAudio } from './audio.js?v=5';
import { InputController } from './input.js?v=6';
import { HospitalProps } from './props.js?v=7';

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
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setClearColor(0xdfeaee, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdce8ec);
const camera = new THREE.PerspectiveCamera(55, 1, 0.08, 240);

const hemi = new THREE.HemisphereLight(0xf6faff, 0xa7a28f, 0.82);
scene.add(hemi);
const keyLight = new THREE.DirectionalLight(0xfff2dd, 1.85);
keyLight.position.set(24, 36, 18);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -40;
keyLight.shadow.camera.right = 40;
keyLight.shadow.camera.top = 38;
keyLight.shadow.camera.bottom = -38;
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 140;
keyLight.shadow.bias = -0.0005;
keyLight.shadow.normalBias = 0.035;
keyLight.shadow.radius = 2.5;
scene.add(keyLight);
scene.add(keyLight.target);
keyLight.target.position.set(0, 0, -3);
const fillLight = new THREE.DirectionalLight(0xd7e6ff, 0.48);
fillLight.position.set(-26, 22, -22);
scene.add(fillLight);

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
  addBox(120, 80, 120, [0.42, 0.45, 0.48], [0, 0, 0]);
  const addPanel = (w, h, rgb, pos, rot) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]), side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.set(rot[0], rot[1], rot[2]);
    env.add(m);
    disposables.push(geo, mat);
  };
  addPanel(46, 46, [6.0, 5.9, 5.5], [0, 30, 0], [Math.PI / 2, 0, 0]);
  addPanel(40, 24, [2.4, 3.4, 4.0], [-56, 10, 0], [0, Math.PI / 2, 0]);
  addPanel(40, 24, [2.4, 3.4, 4.0], [56, 10, 0], [0, -Math.PI / 2, 0]);
  addPanel(36, 22, [2.8, 2.4, 1.9], [0, 9, 58], [0, Math.PI, 0]);
  addPanel(100, 100, [0.36, 0.37, 0.35], [0, -32, 0], [-Math.PI / 2, 0, 0]);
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
const nav = { dept: null, goal: null, path: [], pathIndex: 0, arrow: null, line: null, deptLabels: [], els: {} };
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
      aBtn.classList.toggle('active', cineMode ? true : (!!overview.autoOrbit && !topMode));
      aBtn.textContent = cineMode ? 'Tour: playing' : (overview.autoOrbit ? 'Auto orbit: on' : 'Auto orbit: off');
      aBtn.disabled = topMode || cineMode;
      aBtn.title = topMode ? 'Auto orbit applies to the 3D full view'
        : cineMode ? 'The cinematic tour plays automatically' : '';
    }
    const hint = $('overview-hint');
    if (hint && active) {
      hint.textContent = overview.presetName === 'cinematic'
        ? 'Cinematic tour: lobby materials first, then all 12 department interiors with the camera sweeping around the equipment in each room · smooth slow/fast camera · drag to look around · scroll or +/- to zoom · pick 3D view, Top view or Walk View to take control'
        : overview.presetName === 'top'
          ? 'Drag to rotate map · WASD / joystick to pan · +/− to zoom · T top view · 3D view or Cinematic below'
          : 'Drag to rotate all sides (left/right + up/down) · WASD / joystick to pan · Wheel or +/− to zoom · Cinematic for close-up tour · Walk View to walk';
    }
  }
  updateCamBadge();
}

function enterOverview(preset = 'full') {
  if (!overview || !player || !state.started) return;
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

function applyQuality(q) {
  state.quality = q;
  // Auto keeps the frame rate fast on laptops and phones: lower pixel ratio
  // and a smaller shadow map. High restores full sharpness.
  let pr = Math.min(window.devicePixelRatio || 1, 1.25);
  let sm = 1024;
  if (q === 'balanced') { pr = Math.min(window.devicePixelRatio || 1, 0.9); sm = 512; }
  else if (q === 'high') { pr = Math.min(window.devicePixelRatio || 1, 2.0); sm = 2048; }
  else if (input && input.mobile) { pr = Math.min(window.devicePixelRatio || 1, 1.0); sm = 512; }
  renderer.setPixelRatio(pr);
  if (keyLight.shadow.map) { keyLight.shadow.map.dispose(); keyLight.shadow.map = null; }
  keyLight.shadow.mapSize.set(sm, sm);
  resize();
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
    if (pz > 9) {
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
function updateAutoGreet() {
  if (!state.started || state.paused || state.infoOpen || (overview && overview.active) || !enhancedNpcs || !player) return;
  const now = performance.now();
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

function updateNpcOverlay() {
  if (!npcCaption) return;
  if (performance.now() > npcCaption.until) {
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

function setupDepartments() {
  if (!data || !data.departments) return;
  const list = $('dept-list');
  const labelsEl = $('dept-labels');
  if (!list || !labelsEl) return;
  list.innerHTML = '';
  labelsEl.innerHTML = '';
  nav.deptLabels = [];
  nav.els.items = {};
  data.departments.forEach((d) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dept-item';
    btn.setAttribute('data-dept', d.code);
    const dot = document.createElement('span');
    dot.className = 'dept-dot';
    dot.style.background = d.accent || '#0f766e';
    const nm = document.createElement('span');
    nm.textContent = d.name;
    btn.appendChild(dot);
    btn.appendChild(nm);
    btn.addEventListener('click', () => {
      setNavTarget(d.code);
      $('dept-panel')?.classList.add('hidden');
    });
    li.appendChild(btn);
    list.appendChild(li);
    nav.els.items[d.code] = btn;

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
  $('btn-depts')?.addEventListener('click', () => $('dept-panel')?.classList.toggle('hidden'));
  $('dept-close')?.addEventListener('click', () => $('dept-panel')?.classList.add('hidden'));
  $('nav-clear')?.addEventListener('click', clearNavigation);
}

function updateDeptLabels() {
  if (!nav.deptLabels || !nav.deptLabels.length || !player) return;
  camera.getWorldDirection(_navCamDir);
  const w = window.innerWidth, h = window.innerHeight;
  for (const item of nav.deptLabels) {
    _navProj.set(item.x, item.y, item.z);
    const dx = _navProj.x - camera.position.x;
    const dy = _navProj.y - camera.position.y;
    const dz = _navProj.z - camera.position.z;
    const dist = Math.hypot(dx, dy, dz);
    const facing = (dx * _navCamDir.x + dy * _navCamDir.y + dz * _navCamDir.z) > 0.35;
    const ovActive = !!(overview && overview.active);
    const maxDist = ovActive ? 170 : 52;
    _navProj.project(camera);
    if (!facing || _navProj.z > 1 || dist > maxDist) { item.el.style.display = 'none'; continue; }
    const x = (_navProj.x * 0.5 + 0.5) * w;
    const y = (-_navProj.y * 0.5 + 0.5) * h;
    item.el.style.display = 'block';
    item.el.style.left = x.toFixed(1) + 'px';
    item.el.style.top = y.toFixed(1) + 'px';
    item.el.style.opacity = (ovActive ? 0.95 : Math.max(0.35, Math.min(1, 1 - (dist - 18) / 40))).toFixed(2);
    item.el.classList.toggle('is-target', !!(nav.dept && nav.dept.code === item.dept.code));
  }
}

function ensureNavArrow() {
  if (nav.arrow) return nav.arrow;
  const group = new THREE.Group();
  group.name = 'NAV_ARROW';
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95, depthTest: false });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.55, 12), mat);
  cone.rotation.x = Math.PI / 2;
  cone.position.z = 0.32;
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.55), mat);
  tail.position.z = -0.08;
  group.add(cone, tail);
  group.traverse((o) => { if (o.isMesh) { o.renderOrder = 22; o.frustumCulled = false; } });
  group.visible = false;
  scene.add(group);
  nav.arrow = group;
  return group;
}

function setNavTarget(code, silent) {
  if (!data || !player) return null;
  const dept = (data.departments || []).find(d => d.code === code);
  if (!dept) return null;
  if (overview && overview.active) exitOverview({ requestPointer: false, silent: true });
  nav.dept = dept;
  const side = dept.doorZ >= dept.cz ? 1 : -1;
  nav.goal = { x: dept.cx, z: dept.doorZ + side * 1.05 };
  let path = null;
  if (enhancedNpcs && enhancedNpcs.navGraph) {
    try { path = enhancedNpcs.navGraph.findPath(player.pos.x, player.pos.z, nav.goal.x, nav.goal.z); } catch (err) { path = null; }
  }
  if (!path || !path.length) path = [{ x: nav.goal.x, z: nav.goal.z }];
  nav.path = path;
  nav.pathIndex = 0;
  if (nav.line) {
    scene.remove(nav.line);
    nav.line.geometry.dispose();
    nav.line.material.dispose();
    nav.line = null;
  }
  const pts = path.map(p => new THREE.Vector3(p.x, 0.08, p.z));
  pts.push(new THREE.Vector3(nav.goal.x, 0.08, nav.goal.z));
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
    color: new THREE.Color(dept.accent || '#ffd166'), transparent: true, opacity: 0.95, depthTest: false,
  }));
  line.renderOrder = 18;
  line.frustumCulled = false;
  scene.add(line);
  nav.line = line;
  ensureNavArrow().visible = true;
  $('nav-hud')?.classList.remove('hidden');
  const nameEl = $('nav-name');
  if (nameEl) nameEl.textContent = dept.name;
  const distEl = $('nav-dist');
  if (distEl) distEl.textContent = Math.round(Math.hypot(dept.cx - player.pos.x, nav.goal.z - player.pos.z)) + ' m · follow arrow';
  Object.entries(nav.els.items || {}).forEach(([k, el]) => el.classList.toggle('is-target', k === code));
  if (!silent) toast('Follow the arrow to ' + dept.name);
  return dept.code;
}

function clearNavigation() {
  nav.dept = null;
  nav.goal = null;
  nav.path = [];
  nav.pathIndex = 0;
  if (nav.arrow) nav.arrow.visible = false;
  if (nav.line) {
    scene.remove(nav.line);
    nav.line.geometry.dispose();
    nav.line.material.dispose();
    nav.line = null;
  }
  $('nav-hud')?.classList.add('hidden');
  if (nav.els.items) Object.values(nav.els.items).forEach(el => el.classList.remove('is-target'));
  if (nav.deptLabels) nav.deptLabels.forEach(i => i.el.classList.remove('is-target'));
}

function updateNavigation() {
  if (!nav.dept || !nav.goal || !player || !tpc) return;
  const p = player.pos;
  let wp = { x: nav.goal.x, z: nav.goal.z };
  if (nav.path && nav.path.length) {
    while (nav.pathIndex < nav.path.length - 1 && Math.hypot(p.x - nav.path[nav.pathIndex].x, p.z - nav.path[nav.pathIndex].z) < 0.85) nav.pathIndex++;
    const node = nav.path[Math.min(nav.pathIndex, nav.path.length - 1)];
    if (node) wp = node;
  }
  const dx = wp.x - p.x, dz = wp.z - p.z;
  const dWp = Math.hypot(dx, dz);
  const arrow = nav.arrow;
  if (arrow) {
    arrow.position.set(p.x, 0.16 + Math.sin(performance.now() * 0.004) * 0.03, p.z);
    if (dWp > 0.05) arrow.rotation.y = Math.atan2(dx, dz);
    arrow.scale.setScalar(1 + Math.sin(performance.now() * 0.006) * 0.08);
  }
  const dirX = dx / (dWp || 1), dirZ = dz / (dWp || 1);
  const fx = -Math.sin(tpc.yaw), fz = -Math.cos(tpc.yaw);
  const rx = Math.cos(tpc.yaw), rz = -Math.sin(tpc.yaw);
  const rel = Math.atan2(dirX * rx + dirZ * rz, dirX * fx + dirZ * fz);
  const arrowEl = $('nav-arrow');
  if (arrowEl) arrowEl.style.transform = 'rotate(' + (rel * 180 / Math.PI - 90).toFixed(1) + 'deg)';
  const goalDx = nav.goal.x - p.x, goalDz = nav.goal.z - p.z;
  const goalDist = Math.hypot(goalDx, goalDz);
  const distEl = $('nav-dist');
  if (distEl) distEl.textContent = Math.round(goalDist) + ' m · follow arrow';
  if (goalDist < 1.35) {
    toast('You reached ' + nav.dept.name + '. Press E / Talk at the door.');
    clearNavigation();
  }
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
  // First show the whole hospital from above. The Walk View button (or O / T)
  // switches to walking on foot. Add ?walk=1 to skip the overview.
  if (params.get('walk') === '1') input.requestPointer();
  else enterOverview('full');
}

function openPause() {
  if (!state.started || state.paused) return;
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

// --- per-frame update ---------------------------------------------------------
function simulate(dt, overrideMove) {
  if (!env || !player || !tpc) return;
  if (state.infoOpen) {
    env.update(dt, player.pos);
    if (enhancedNpcs) enhancedNpcs.update(dt, player.pos);
    tpc.update(dt, player.pos, env.getBoxes());
    return;
  }
  const move = overrideMove || input.getMove();
  const jump = overrideMove ? !!overrideMove.jump : input.consumePress('jump');
  if (!overrideMove) move.jump = jump;
  if (jump && player.grounded) audio.jump();
  const boxes = env.getBoxes();
  const npcCircles = enhancedNpcs ? enhancedNpcs.getCircles() : [];
  const stepped = player.update(dt, move, tpc.yaw, boxes, npcCircles);
  if (stepped) audio.footstep(player.sprinting);
  env.update(dt, player.pos);
  tpc.update(dt, player.pos, env.getBoxes());
  if (enhancedNpcs) enhancedNpcs.update(dt, player.pos);
  interactions.update(dt, player.pos, tpc);
  if (!overrideMove && input.consumePress('interact')) {
    interactions.interact(player.pos);
  }
  updateLocation();
}

function frame() {
  frameCount++;
  const dtRaw = tpcClock.getDelta();
  const dt = Math.min(dtRaw, 0.05);
  if (hospitalProps) hospitalProps.update(dt);
  // Let the entrance and room doors open automatically for the cinematic camera.
  if (env) {
    const cineFocus = (overview && overview.active && overview.presetName === 'cinematic')
      ? overview.pos : null;
    env.entranceFocus = cineFocus;
    env.cinematicFocus = cineFocus;
  }
  const instFps = 1 / Math.max(dtRaw, 0.0001);
  fpsSmooth = fpsSmooth * 0.92 + Math.min(instFps, 240) * 0.08;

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
        overview.pan(move.forward, move.right, dt);
        input.consumePress('interact');
        input.consumePress('jump');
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
    if (state.started && !state.paused) updateAutoGreet();
    if (state.started && !state.paused) updateNavigation();
    if (wheelchair) {
      wheelchair.overviewActive = !!(overview && overview.active);
      if (!state.paused) wheelchair.update(dt, state.started ? player.pos : null);
    }
    if (waitingPeople && !state.paused) waitingPeople.update(dt);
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
    const v = overview.toggleAutoOrbit();
    updateOverviewUI();
    return v;
  },
  resetOverview() {
    if (!overview || !overview.active) return;
    overview.reset();
    updateOverviewUI();
  },
  snapOverview() { if (overview && overview.active) overview.snap(); },
  overviewOrbit(dx, dy) { if (overview && overview.active) overview.orbit(dx, dy); },
  overviewPan(forward, right, dt = 0.2) { if (overview && overview.active) overview.pan(forward, right, dt); },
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

    // Load the new décor props concurrently with the hospital shell; collision
    // proxies are appended to env.boxes before the NPC NavGraph is built.
    hospitalProps = new HospitalProps(scene, env);
    window.__game.props = hospitalProps;
    const propsPromise = hospitalProps.load().catch((err) => {
      console.warn('Main: Hospital props unavailable:', err);
    });

    loadingText.textContent = 'Loading hospital model…';
    // Warm the character cache in parallel with the hospital shell download.
    characterLoader.preloadAll().catch(() => {});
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

    await propsPromise;

    audio = new AmbientAudio();
    window.__game.audio = audio;

    enhancedNpcs = new EnhancedNPCSystem(scene, env, data);
    window.__game.npcsSystem = enhancedNpcs;
    loadingText.textContent = 'Loading character models…';
    console.log('Main: Starting EnhancedNPCSystem initialization...');
    await enhancedNpcs.initialize();
    console.log('Main: EnhancedNPCSystem initialized successfully');

    // Patient in a wheelchair, pushed by a helper around the lobby.
    loadingText.textContent = 'Setting up the lobby…';
    wheelchair = new WheelchairPair(scene);
    await wheelchair.init();
    window.__game.wheelchair = wheelchair;

    // Fill most lobby waiting chairs with seated people (no repeated models).
    loadingText.textContent = 'Filling the waiting chairs…';
    waitingPeople = new WaitingPeople(scene, env);
    await waitingPeople.init();
    window.__game.waitingPeople = waitingPeople;
    // Reserve those chairs so roaming NPCs leave the seated people in peace
    // and only consider the remaining empty chairs.
    const navSeats = enhancedNpcs && enhancedNpcs.navGraph ? enhancedNpcs.navGraph.seats : null;
    if (navSeats) {
      for (const person of waitingPeople.people) {
        const seat = navSeats.find((s) => !s.taken
          && Math.abs(s.x - person.seat.x) < 0.35
          && Math.abs(s.z - person.seat.z) < 0.35);
        if (seat) seat.taken = waitingPeople;
      }
    }

    const ui = {
      setPrompt,
      toast,
      showInfo,
      talkToNpc,
    };
    setupDepartments();
    interactions = new InteractionSystem(scene, data, env, ui, audio, tpc, enhancedNpcs);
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
    $('ov-walk')?.addEventListener('click', () => exitOverview());
    $('ov-full').addEventListener('click', () => setOverviewPreset('full'));
    $('ov-cinematic').addEventListener('click', () => setOverviewPreset('cinematic'));
    $('ov-top').addEventListener('click', () => setOverviewPreset('top'));
    $('ov-auto').addEventListener('click', () => {
      if (overview) overview.toggleAutoOrbit();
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
    if (autoStart) startGame();
  } catch (err) {
    console.error('Game failed to start', err);
    window.__game.error = String(err && err.message ? err.message : err);
    loadingText.textContent = 'Could not start the simulation: ' + window.__game.error;
    loadingEl.classList.add('error');
  }
}

boot();
