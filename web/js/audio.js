// Every sound is made here from oscillators and noise. No audio files.
// Music box tune: "God Rest Ye Merry, Gentlemen" (traditional, public domain), played slow and a little wrong.

const TUNE = [64, 64, 71, 71, 69, 67, 66, 64, 62, 64, 66, 67, 69, 71, null, null,
              64, 64, 71, 71, 69, 67, 66, 64, 62, 64, 66, 67, 69, 71, null, null,
              71, 72, 69, 71, 72, 74, 76, 71, 69, 67, 64, 66, 67, 69, null, null];
const hz = (note) => 440 * Math.pow(2, (note - 69) / 12);

export class Sound {
  constructor() { this.ctx = null; this.on = true; this.step = 0; }

  start() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
    this.echo = this.ctx.createDelay(1);
    this.echo.delayTime.value = 0.31;
    const feedback = this.ctx.createGain();
    feedback.gain.value = 0.38;
    const damp = this.ctx.createBiquadFilter();
    damp.type = 'lowpass'; damp.frequency.value = 1800;
    this.echo.connect(damp); damp.connect(feedback); feedback.connect(this.echo); damp.connect(this.master);
    this.noise = this._noiseBuffer();
    this._wind();
    this._drone();
    this._fire();
    this.boxTimer = setInterval(() => this._box(), 620);
  }

  toggle() {
    this.on = !this.on;
    if (this.master) this.master.gain.setTargetAtTime(this.on ? 0.8 : 0, this.ctx.currentTime, 0.05);
    return this.on;
  }

  _noiseBuffer() {
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  _wind() {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise; source.loop = true;
    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass'; band.frequency.value = 420; band.Q.value = 1.4;
    const gain = this.ctx.createGain(); gain.gain.value = 0.05;
    const lfo = this.ctx.createOscillator(); lfo.frequency.value = 0.07;
    const depth = this.ctx.createGain(); depth.gain.value = 260;
    lfo.connect(depth); depth.connect(band.frequency);
    const swell = this.ctx.createOscillator(); swell.frequency.value = 0.11;
    const swellDepth = this.ctx.createGain(); swellDepth.gain.value = 0.03;
    swell.connect(swellDepth); swellDepth.connect(gain.gain);
    source.connect(band); band.connect(gain); gain.connect(this.master);
    source.start(); lfo.start(); swell.start();
  }

  _drone() {
    const gain = this.ctx.createGain(); gain.gain.value = 0.035;
    const low = this.ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 160;
    for (const freq of [41.2, 41.6, 61.7]) {
      const osc = this.ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = freq;
      osc.connect(low); osc.start();
    }
    low.connect(gain); gain.connect(this.master);
    this.droneGain = gain;
  }

  _fire() {
    const crackle = () => {
      if (this.ctx.state === 'running') this._burst(0.02 + Math.random() * 0.03, 1800 + Math.random() * 2500, 0.02 + Math.random() * 0.03);
      setTimeout(crackle, 120 + Math.random() * 900);
    };
    crackle();
  }

  _burst(seconds, freq, level, type = 'bandpass') {
    if (!this.ctx) return;
    const source = this.ctx.createBufferSource(); source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = freq;
    const gain = this.ctx.createGain(); const now = this.ctx.currentTime;
    gain.gain.setValueAtTime(level, now); gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    source.connect(filter); filter.connect(gain); gain.connect(this.master);
    source.start(now, Math.random()); source.stop(now + seconds + 0.02);
  }

  _tone(freq, seconds, level, type = 'sine', wet = false, when = 0) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator(); osc.type = type; osc.frequency.value = freq;
    const gain = this.ctx.createGain(); const now = this.ctx.currentTime + when;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(level, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    osc.connect(gain); gain.connect(this.master);
    if (wet) gain.connect(this.echo);
    osc.start(now); osc.stop(now + seconds + 0.05);
  }

  _box() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const note = TUNE[this.step % TUNE.length];
    this.step += 1;
    if (note === null || Math.random() < 0.07) return;
    const detune = 1 + (Math.random() - 0.5) * 0.012;
    this._tone(hz(note + 12) * detune, 1.4, 0.035, 'sine', true);
    this._tone(hz(note + 24) * detune, 0.5, 0.012, 'triangle', true);
  }

  card() { this._burst(0.07, 3200, 0.16, 'highpass'); }
  coin(count = 1) {
    for (let i = 0; i < Math.min(4, count); i++) {
      this._tone(2300 + Math.random() * 900, 0.12, 0.05, 'triangle', false, i * 0.05);
      this._tone(3900 + Math.random() * 900, 0.08, 0.03, 'sine', false, i * 0.05 + 0.01);
    }
  }
  fold() { this._burst(0.12, 500, 0.12, 'lowpass'); }
  knock() { this._tone(110, 0.09, 0.25, 'sine'); this._burst(0.05, 300, 0.2, 'lowpass'); }
  allIn() {
    for (let i = 0; i < 4; i++) { this._tone(52, 0.22, 0.5, 'sine', false, i * 0.42); this._tone(48, 0.16, 0.35, 'sine', false, i * 0.42 + 0.13); }
    this._tone(98, 1.8, 0.07, 'sawtooth', true);
  }
  win() { [0, 4, 7, 12].forEach((step, i) => this._tone(hz(64 + step), 0.7, 0.07, 'triangle', true, i * 0.09)); }
  lose() { [0, -1, -5].forEach((step, i) => this._tone(hz(52 + step), 0.9, 0.09, 'sawtooth', true, i * 0.16)); }
  key() { [76, 83, 88, 95, 100].forEach((note, i) => { this._tone(hz(note), 1.6, 0.06, 'sine', true, i * 0.11); this._tone(hz(note) * 2.76, 0.5, 0.015, 'sine', true, i * 0.11); }); }
  bell() { this._tone(196, 3.2, 0.16, 'sine', true); this._tone(196 * 2.4, 2.2, 0.06, 'sine', true); this._tone(196 * 5.4, 1.2, 0.02, 'sine', true); }
  turn() { this._tone(880, 0.1, 0.05, 'triangle'); this._tone(1320, 0.14, 0.04, 'triangle', false, 0.09); }

  // A voice made of blips, one per few letters, at the speaker's pitch.
  talk(pitch, text, ms) {
    if (!this.ctx) return;
    const blips = Math.min(40, Math.ceil(text.length / 3));
    const gap = Math.min(0.085, (ms / 1000) * 0.55 / blips);
    for (let i = 0; i < blips; i++) {
      const char = text[i * 3] || ' ';
      if (char === ' ') continue;
      const wobble = 1 + ((char.charCodeAt(0) % 7) - 3) * 0.035;
      this._tone(pitch * wobble, 0.06, 0.07, pitch < 120 ? 'sawtooth' : 'square', false, i * gap);
    }
  }
}
