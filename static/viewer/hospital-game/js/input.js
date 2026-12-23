// Unified desktop + mobile input controller.
// Desktop: WASD/arrows, mouse look (pointer lock or drag), Shift, Space, E, V, wheel, ESC.
// Mobile: virtual joystick, right drag look area, sprint/interact/camera/jump buttons.
export class InputController {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.lookAccum = { dx: 0, dy: 0 };
    this.zoomAccum = 0;
    this.pressed = { interact: false, camCycle: false, jump: false, pause: false, overview: false, topView: false };
    this.active = false;
    // Desktop uses drag-to-look with a free cursor, so HUD buttons always work.
    this.pointerLockEnabled = false;
    this.mobile = false;
    this.mobileMove = { x: 0, y: 0 };
    this.mobileSprint = false;
    this.debugMove = null;
    this.debugSprint = null;
    this.pointerLocked = false;
    this.suppressUnlock = false;
    this.dragging = false;
    this.tap = null; // { x, y }: short click/tap without dragging
    this.downAt = null;
    this.joyId = null;
    this.lookId = null;
    this.lookLast = { x: 0, y: 0 };

    const params = new URLSearchParams(window.location.search);
    const forceMobile = params.get('mobile') === '1';
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.mobile = forceMobile || coarse || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
    if (this.mobile) document.body.classList.add('mobile');
    this.setupDesktop();
    if (this.mobile) this.setupMobile();
  }

  setupDesktop() {
    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
      if (e.code === 'Escape') { this.pressed.pause = true; return; }
      if (!this.active) return;
      if (e.code === 'KeyE' && !e.repeat) { this.pressed.interact = true; e.preventDefault(); }
      if (e.code === 'KeyV' && !e.repeat) { this.pressed.camCycle = true; }
      if (e.code === 'KeyO' && !e.repeat) { this.pressed.overview = true; }
      if (e.code === 'KeyT' && !e.repeat) { this.pressed.topView = true; }
      if (e.code === 'Space') { if (!e.repeat) this.pressed.jump = true; e.preventDefault(); }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); });
    window.addEventListener('blur', () => { this.keys.clear(); this.mobileSprint = false; this.dragging = false; });

    const canvas = this.canvas;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => {
      if (!this.active || this.mobile) return;
      this.dragging = true;
      this.downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
      e.preventDefault();
    });
    canvas.addEventListener('mouseup', (e) => {
      if (this.downAt && e.button === 0) {
        const dx = e.clientX - this.downAt.x, dy = e.clientY - this.downAt.y;
        if (Math.hypot(dx, dy) < 7 && performance.now() - this.downAt.t < 420) {
          this.tap = { x: e.clientX, y: e.clientY };
        }
      }
      this.downAt = null;
      this.dragging = false;
    });
    window.addEventListener('mouseup', () => { this.dragging = false; this.downAt = null; });
    document.addEventListener('mousemove', (e) => {
      if (!this.active || this.mobile) return;
      if (this.pointerLocked) {
        this.lookAccum.dx += e.movementX || 0;
        this.lookAccum.dy += e.movementY || 0;
      } else if (this.dragging) {
        this.lookAccum.dx += e.movementX || 0;
        this.lookAccum.dy += e.movementY || 0;
      }
    });
    canvas.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.zoomAccum += e.deltaY;
    }, { passive: false });
    this.hadLock = false;
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === canvas;
      if (this.pointerLocked) {
        this.hadLock = true;
      } else {
        // Only open the pause menu when an existing pointer lock is released.
        if (this.hadLock && this.active && !this.mobile && !this.suppressUnlock) {
          this.pressed.pause = true;
        }
        this.hadLock = false;
      }
    });
  }

  setupMobile() {
    const joyZone = document.getElementById('joy-zone');
    const joyBase = document.getElementById('joy-base');
    const joyKnob = document.getElementById('joy-knob');
    const lookZone = document.getElementById('look-zone');
    const btnSprint = document.getElementById('btn-sprint');
    const btnInteract = document.getElementById('btn-interact');
    const btnCamera = document.getElementById('btn-camera');
    const btnJump = document.getElementById('btn-jump');

    const setJoy = (dx, dy) => {
      const maxR = 46;
      const d = Math.hypot(dx, dy);
      const k = d > maxR ? maxR / d : 1;
      const kx = dx * k, ky = dy * k;
      joyKnob.style.transform = 'translate(' + kx.toFixed(1) + 'px,' + ky.toFixed(1) + 'px)';
      this.mobileMove.x = Math.max(-1, Math.min(1, kx / maxR));
      this.mobileMove.y = Math.max(-1, Math.min(1, -ky / maxR));
    };
    const readJoy = (e) => {
      const r = joyBase.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      setJoy(e.clientX - cx, e.clientY - cy);
    };
    if (joyZone && joyBase && joyKnob) {
      joyZone.addEventListener('pointerdown', (e) => {
        if (this.joyId !== null) return;
        this.joyId = e.pointerId;
        try { joyZone.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        readJoy(e);
        e.preventDefault();
      });
      joyZone.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.joyId) return;
        readJoy(e);
        e.preventDefault();
      });
      const endJoy = (e) => {
        if (e.pointerId !== this.joyId) return;
        this.joyId = null;
        this.mobileMove.x = 0; this.mobileMove.y = 0;
        joyKnob.style.transform = 'translate(0px,0px)';
      };
      joyZone.addEventListener('pointerup', endJoy);
      joyZone.addEventListener('pointercancel', endJoy);
    }
    if (lookZone) {
      let tapStart = null;
      let tapMoved = 0;
      lookZone.addEventListener('pointerdown', (e) => {
        if (this.lookId !== null) return;
        this.lookId = e.pointerId;
        this.lookLast.x = e.clientX; this.lookLast.y = e.clientY;
        tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
        tapMoved = 0;
        try { lookZone.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        e.preventDefault();
      });
      lookZone.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.lookId) return;
        const dx = e.clientX - this.lookLast.x;
        const dy = e.clientY - this.lookLast.y;
        this.lookLast.x = e.clientX; this.lookLast.y = e.clientY;
        tapMoved += Math.abs(dx) + Math.abs(dy);
        this.lookAccum.dx += dx * 1.15;
        this.lookAccum.dy += dy * 1.15;
        e.preventDefault();
      });
      const endLook = (e) => {
        if (e.pointerId !== this.lookId) return;
        if (tapStart && e.type === 'pointerup' && tapMoved < 8 && performance.now() - tapStart.t < 420) {
          this.tap = { x: e.clientX, y: e.clientY };
        }
        tapStart = null;
        this.lookId = null;
      };
      lookZone.addEventListener('pointerup', endLook);
      lookZone.addEventListener('pointercancel', endLook);
    }
    const bindTap = (el, fn) => {
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        fn(e);
      });
    };
    bindTap(btnInteract, () => { if (this.active) this.pressed.interact = true; });
    bindTap(btnCamera, () => { if (this.active) this.pressed.camCycle = true; });
    bindTap(btnJump, () => { if (this.active) this.pressed.jump = true; });
    if (btnSprint) {
      btnSprint.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        this.mobileSprint = true; btnSprint.classList.add('held');
      });
      const end = (e) => {
        if (e) { e.preventDefault(); e.stopPropagation(); }
        this.mobileSprint = false; btnSprint.classList.remove('held');
      };
      btnSprint.addEventListener('pointerup', end);
      btnSprint.addEventListener('pointercancel', end);
      btnSprint.addEventListener('pointerleave', end);
    }
  }

  setActive(v) { this.active = !!v; }

  // Overview mode uses drag-to-orbit with a visible cursor instead of pointer lock.
  setPointerLockEnabled(v) {
    this.pointerLockEnabled = !!v;
    if (!this.pointerLockEnabled) this.releasePointer();
  }

  requestPointer() {
    // Pointer lock is off on purpose: the cursor stays free so the Depts button,
    // top buttons and department labels stay clickable on desktop.
  }

  releasePointer() {
    if (this.mobile) return;
    this.suppressUnlock = true;
    if (document.pointerLockElement === this.canvas && document.exitPointerLock) document.exitPointerLock();
    setTimeout(() => { this.suppressUnlock = false; }, 120);
  }

  consumeLook() {
    const out = { dx: this.lookAccum.dx, dy: this.lookAccum.dy };
    this.lookAccum.dx = 0; this.lookAccum.dy = 0;
    return out;
  }

  consumeZoom() {
    const z = this.zoomAccum;
    this.zoomAccum = 0;
    return z;
  }

  consumePress(name) {
    if (!this.pressed[name]) return false;
    this.pressed[name] = false;
    return true;
  }

  consumeTap() {
    const t = this.tap;
    this.tap = null;
    return t;
  }

  getMove() {
    let forward = 0, right = 0;
    if (this.debugMove) {
      forward = this.debugMove.forward;
      right = this.debugMove.right;
    } else {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;
      forward += this.mobileMove.y;
      right += this.mobileMove.x;
    }
    forward = Math.max(-1, Math.min(1, forward));
    right = Math.max(-1, Math.min(1, right));
    const sprint = this.debugSprint !== null ? this.debugSprint
      : (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.mobileSprint);
    return { forward, right, sprint };
  }

  // Debug / automated test helpers
  debugSetMove(forward, right) {
    this.debugMove = (forward === null) ? null : { forward, right: right || 0 };
  }
  debugSetSprint(v) { this.debugSprint = v ? true : (v === false ? false : null); }
  debugLook(dx, dy) { this.lookAccum.dx += dx; this.lookAccum.dy += dy; }
  debugZoom(d) { this.zoomAccum += d; }
}
