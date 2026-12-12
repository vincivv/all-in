// Character voices: clips the server made with Inworld TTS, played one at a time through the
// game's own audio (so the sound on/off button silences them too). If anything fails, the line
// simply stays text: the speech bubbles are the main channel.

const LATE_MS = 8000;      // a clip that cannot start within this long of its line is dropped
const QUEUE_MAX = 6;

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

  play(url) {
    if (!url || !this.sound.on || !this.sound.ctx) return;
    const item = { url, at: performance.now(), data: null };
    item.data = fetch(url, { credentials: 'same-origin' })
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .catch(() => null);
    this.queue.push(item);
    while (this.queue.length > QUEUE_MAX) this.queue.shift();
    if (!this.busy) this._next();
  }

  stop() {
    this.queue = [];
    if (this.current) { try { this.current.stop(); } catch (error) { /* already stopped */ } }
  }

  async _next() {
    const item = this.queue.shift();
    if (!item) { this.busy = false; return; }
    this.busy = true;
    try {
      const data = await item.data;
      const ctx = this.sound.ctx;
      if (data && ctx && this.sound.on && performance.now() - item.at < LATE_MS) {
        const buffer = await ctx.decodeAudioData(data);
        if (this.sound.on && performance.now() - item.at < LATE_MS) await this._sound(ctx, buffer);
      }
    } catch (error) {
      // a broken clip is skipped silently
    }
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
      source.onended = () => { this.current = null; resolve(); };
      this.current = source;
      source.start();
    });
  }
}
