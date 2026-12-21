// Tiny WebAudio synth for all game sounds (no asset downloads).
export class Sfx {
  constructor() { this.ctx = null; this.vol = 0.7; this.listener = { x: 0, y: 0, z: 0 }; this.last = {}; }
  unlock() {
    if (!this.ctx) {
      try {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.master = this.ctx.createGain(); this.master.gain.value = this.vol;
        const comp = this.ctx.createDynamicsCompressor(); this.master.connect(comp); comp.connect(this.ctx.destination);
        const len = this.ctx.sampleRate; this.noise = this.ctx.createBuffer(1, len, len);
        const d = this.noise.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch (e) { this.ctx = null; }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }
  setVol(v) { this.vol = v; if (this.master) this.master.gain.value = v; }
  env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  tone(type, f0, f1, dur, vol, t0 = 0, out) {
    const c = this.ctx, t = c.currentTime + t0, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    this.env(g, t, 0.005, vol, dur); o.connect(g); g.connect(out || this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  noiseHit(type, f0, f1, q, dur, vol, t0 = 0, out) {
    const c = this.ctx, t = c.currentTime + t0, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    this.env(g, t, 0.008, vol, dur); s.connect(f); f.connect(g); g.connect(out || this.master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  // pos: optional [x,y,z] for distance falloff
  play(name, pos, vol = 1) {
    if (!this.ctx || this.vol <= 0 || this.muted) return;
    const now = performance.now();
    if (this.last[name] && now - this.last[name] < 40) return;
    this.last[name] = now;
    if (pos) {
      const l = this.listener, d = Math.hypot(pos[0] - l.x, pos[1] - l.y, pos[2] - l.z);
      vol *= 1 / (1 + d * 0.07); if (vol < 0.03) return;
    }
    const v = vol, r = Math.random;
    switch (name) {
      case 'jump': this.tone('sine', 300, 620, 0.12, 0.12 * v); break;
      case 'djump': this.tone('triangle', 500, 1100, 0.15, 0.12 * v); break;
      case 'land': this.noiseHit('lowpass', 500, 80, 1, 0.2, 0.35 * v); break;
      case 'step': this.noiseHit('lowpass', 900, 200, 1, 0.05, 0.05 * v); break;
      case 'grab': this.tone('square', 180, 90, 0.08, 0.08 * v); this.noiseHit('bandpass', 1200, 600, 2, 0.06, 0.15 * v); break;
      case 'throw': this.noiseHit('bandpass', 400, 2400, 3, 0.35, 0.45 * v); break;
      case 'push': this.noiseHit('bandpass', 700, 1600, 2, 0.15, 0.3 * v); break;
      case 'hit': this.tone('sine', 160 + r() * 60, 45, 0.18, 0.5 * v); this.noiseHit('lowpass', 2500, 300, 1, 0.1, 0.35 * v); break;
      case 'bonk': this.tone('square', 520 + r() * 100, 260, 0.09, 0.12 * v); this.tone('sine', 140, 60, 0.12, 0.3 * v); break;
      case 'boom': this.noiseHit('lowpass', 1800, 60, 0.7, 1.1, 0.9 * v); this.tone('sine', 90, 30, 0.7, 0.8 * v); break;
      case 'shock': this.tone('sine', 120, 35, 0.5, 0.7 * v); this.noiseHit('lowpass', 900, 80, 1, 0.4, 0.4 * v); break;
      case 'clap': this.noiseHit('highpass', 1500, 900, 1, 0.12, 0.7 * v); this.tone('sine', 200, 50, 0.4, 0.4 * v); break;
      case 'kick': this.noiseHit('bandpass', 300, 1800, 2, 0.3, 0.4 * v); break;
      case 'dash': this.noiseHit('bandpass', 2000, 500, 2, 0.25, 0.35 * v); break;
      case 'whistle': this.tone('sine', 1800, 300, 0.45, 0.12 * v); break;
      case 'coin': this.tone('square', 988, 988, 0.07, 0.08 * v); this.tone('square', 1319, 1319, 0.2, 0.08 * v, 0.07); break;
      case 'splash': this.noiseHit('highpass', 3000, 400, 0.5, 0.6, 0.5 * v); this.noiseHit('lowpass', 600, 100, 1, 0.3, 0.3 * v); break;
      case 'sizzle': this.noiseHit('highpass', 5000, 2000, 0.5, 0.9, 0.35 * v); break;
      case 'boing': { const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(600, t + 0.08); o.frequency.exponentialRampToValueAtTime(250, t + 0.3); this.env(g, t, 0.005, 0.3 * v, 0.35); o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.4); break; }
      case 'squeak': this.tone('sawtooth', 1400, 2600, 0.12, 0.06 * v); this.tone('sawtooth', 2400, 1300, 0.12, 0.06 * v, 0.12); break;
      case 'slap': this.noiseHit('highpass', 2500, 1200, 0.8, 0.08, 0.9 * v); break;
      case 'count': this.tone('square', 660, 660, 0.12, 0.1 * v); break;
      case 'go': this.tone('square', 880, 880, 0.08, 0.12 * v); this.tone('square', 1320, 1320, 0.3, 0.12 * v, 0.08); break;
      case 'ko': this.tone('square', 600, 150, 0.4, 0.1 * v); break;
      case 'buy': this.tone('triangle', 1200, 1200, 0.06, 0.15 * v); this.tone('triangle', 1600, 1600, 0.15, 0.15 * v, 0.06); this.noiseHit('highpass', 6000, 3000, 1, 0.2, 0.1 * v, 0.06); break;
      case 'cannon': this.noiseHit('lowpass', 1200, 50, 0.7, 0.8, 0.8 * v); this.tone('sine', 70, 30, 0.5, 0.6 * v); break;
      case 'crack': for (let i = 0; i < 4; i++) this.noiseHit('highpass', 3000, 1500, 1, 0.04, 0.3 * v, i * 0.05 + r() * 0.03); break;
      case 'pad': this.tone('sine', 220, 1200, 0.3, 0.25 * v); break;
      case 'rumble': this.noiseHit('lowpass', 300, 40, 0.5, 1.6, 0.7 * v); break;
      case 'win': [523, 659, 784, 1046].forEach((f, i) => this.tone('square', f, f, 0.18, 0.09 * v, i * 0.11)); break;
      case 'lose': [400, 330, 260].forEach((f, i) => this.tone('triangle', f, f * 0.95, 0.25, 0.1 * v, i * 0.18)); break;
      case 'ding': this.tone('sine', 1320, 1320, 0.3, 0.15 * v); this.tone('sine', 1980, 1980, 0.3, 0.08 * v); break;
      case 'click': this.tone('square', 900, 700, 0.03, 0.05 * v); break;
      case 'alarm': for (let i = 0; i < 3; i++) this.tone('sawtooth', 700, 500, 0.25, 0.07 * v, i * 0.3); break;
      case 'struggle': this.tone('triangle', 300 + r() * 200, 200, 0.06, 0.05 * v); break;
      case 'pop': this.tone('sine', 400, 900, 0.07, 0.12 * v); break;
    }
  }
}
