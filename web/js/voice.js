// Character voices: clips the server made with Inworld TTS, played one at a time through the
// game's own audio (so the sound on/off button silences them too). Each line's speech bubble is
// shown when its clip starts, so the words and the voice stay together. If a clip fails, comes
// too late or sound is off, the bubble is shown at once and the line simply stays text.

const LATE_MS = 9000;      // a clip that cannot start within this long of its line is dropped
const QUEUE_MAX = 5;

export class Voice {
  constructor(sound) {
    this.sound = sound;
    this.queue = [];
    this.busy = false;
    this.current = null;
    // Phones keep audio locked until a tap; wake the game's audio on every tap if it went to sleep.
    const wake = () => { const ctx = this.sound.ctx; if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); };
    document.addEventListener('pointerdown', wake, { passive: true });
    document.addEventListener('keydown', wake);
  }

  // Can a clip be heard right now? If not, the caller shows the line as text straight away.
  ready() {
    const ctx = this.sound.ctx;
    return !!(this.sound.on && ctx && ctx.state !== 'closed');
  }

  // start(ms) runs when the voice begins (ms = clip length); skip() runs if it never will.
  play(url, { start = () => {}, skip = () => {} } = {}) {
    if (!url || !this.ready()) { skip(); return; }
    const item = { url, at: performance.now(), data: null, start, skip };
    item.data = fetch(url, { credentials: 'same-origin' })
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .catch(() => null);
    this.queue.push(item);
    while (this.queue.length > QUEUE_MAX) this.queue.shift().skip();
    if (!this.busy) this._next();
  }

  stop() {
    const left = this.queue;
    this.queue = [];
    for (const item of left) item.skip();
    if (this.current) { try { this.current.stop(); } catch (error) { /* already stopped */ } }
  }

  async _next() {
    const item = this.queue.shift();
    if (!item) { this.busy = false; return; }
    this.busy = true;
    let played = false;
    try {
      const data = await item.data;
      const ctx = this.sound.ctx;
      if (data && ctx && this.sound.on && performance.now() - item.at < LATE_MS) {
        const buffer = await ctx.decodeAudioData(data);
        if (ctx.state === 'suspended') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]).catch(() => {});
        if (ctx.state === 'running' && this.sound.on && performance.now() - item.at < LATE_MS) {
          played = true;
          item.start(Math.round(buffer.duration * 1000));
          await this._sound(ctx, buffer);
        }
      }
    } catch (error) {
      // a broken clip is skipped
    }
    if (!played) item.skip();
    this._next();
  }

  _sound(ctx, buffer) {
    return new Promise((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = 1.1;
      source.connect(gain);
      gain.connect(this.sound.master || ctx.destination);
      const done = () => { clearTimeout(guard); this.current = null; resolve(); };
      const guard = setTimeout(done, buffer.duration * 1000 + 800);   // never let a stuck clip block the queue
      source.onended = done;
      this.current = source;
      source.start();
    });
  }
}
