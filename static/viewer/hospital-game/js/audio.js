// Procedural ambient hospital audio, footsteps and interaction sounds (Web Audio).
export class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.55;
    this.muted = false;
    this.started = false;
    this.footTimer = 0;
  }

  start() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);

      // 1) Soft room-tone noise (filtered)
      const len = this.ctx.sampleRate * 2.0;
      const noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const nd = noiseBuf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        nd[i] = last * 3.0;
      }
      this.noiseBuf = noiseBuf;
      const noise = this.ctx.createBufferSource();
      noise.buffer = noiseBuf;
      noise.loop = true;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      const ng = this.ctx.createGain();
      ng.gain.value = 0.14;
      noise.connect(lp).connect(ng).connect(this.master);
      noise.start();

      // 2) HVAC hum: two quiet low sine oscillators
      for (const [freq, gain] of [[50, 0.022], [100, 0.010], [150, 0.004]]) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const g = this.ctx.createGain();
        g.gain.value = gain;
        osc.connect(g).connect(this.master);
        osc.start();
      }
      // 3) Gentle air hiss (ventilation)
      const air = this.ctx.createBufferSource();
      air.buffer = noiseBuf;
      air.loop = true;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 900;
      hp.Q.value = 0.6;
      const ag = this.ctx.createGain();
      ag.gain.value = 0.018;
      air.connect(hp).connect(ag).connect(this.master);
      air.start();
      this.started = true;
    } catch (err) {
      this.ctx = null;
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
    return this.muted;
  }

  blip(freq, dur, gainVal = 0.08, type = 'sine', slideTo = null) {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gainVal, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch (e) { /* ignore */ }
  }

  noiseBurst(dur, freq, gainVal, type = 'lowpass') {
    if (!this.ctx || !this.noiseBuf) return;
    try {
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(gainVal, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f).connect(g).connect(this.master);
      src.start(t);
      src.stop(t + dur + 0.02);
    } catch (e) { /* ignore */ }
  }

  footstep(running) {
    this.noiseBurst(running ? 0.085 : 0.10, running ? 260 : 190, running ? 0.10 : 0.065, 'lowpass');
    this.blip(running ? 95 : 80, 0.06, running ? 0.035 : 0.022, 'sine');
  }
  jump() { this.blip(240, 0.12, 0.04, 'sine', 380); }
  ui() { this.blip(720, 0.06, 0.035, 'triangle'); }
  chime() {
    this.blip(659, 0.18, 0.055, 'sine');
    setTimeout(() => this.blip(880, 0.22, 0.045, 'sine'), 110);
  }
  door(opening) {
    if (opening) {
      this.noiseBurst(0.22, 700, 0.045, 'bandpass');
      this.blip(180, 0.14, 0.035, 'sine', 260);
    } else {
      this.blip(160, 0.10, 0.04, 'sine', 90);
      this.noiseBurst(0.10, 300, 0.05, 'lowpass');
    }
  }
  toast() { this.blip(420, 0.09, 0.035, 'triangle'); }

  honk() {
    this.blip(392, 0.28, 0.11, 'square');
    this.blip(523, 0.28, 0.07, 'square');
  }

  meow() {
    this.blip(520, 0.32, 0.07, 'triangle', 880);
    setTimeout(() => this.blip(760, 0.22, 0.045, 'triangle', 520), 180);
  }

  // Looping two-tone ambulance siren; call with false to stop it.
  setSiren(on) {
    if (!this.ctx) return;
    try {
      if (on) {
        if (this._siren) return;
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(640, t);
        const lfo = this.ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 0.9;
        const lfoGain = this.ctx.createGain();
        lfoGain.gain.value = 170;
        lfo.connect(lfoGain).connect(osc.frequency);
        const filt = this.ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.value = 760;
        filt.Q.value = 1.1;
        const g = this.ctx.createGain();
        g.gain.value = 0.055;
        osc.connect(filt).connect(g).connect(this.master);
        osc.start(t);
        lfo.start(t);
        this._siren = { osc, lfo };
      } else if (this._siren) {
        const s = this._siren;
        this._siren = null;
        try { s.osc.stop(); s.lfo.stop(); } catch (e) { /* ignore */ }
      }
    } catch (e) { this._siren = null; }
  }
}
