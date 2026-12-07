// Generated ambience (no audio assets): wind, rain and the odd bird by day.
import type { World } from '../sim/types';
import { hourOf } from '../sim/util';

export class Ambience {
  ctx?: AudioContext; wind?: GainNode; rain?: GainNode; on = false; nextBird = 0;
  toggle() {
    if (!this.ctx) this.init();
    this.on = !this.on;
    if (this.on) this.ctx!.resume(); else this.ctx!.suspend();
    return this.on;
  }
  private noise(ctx: AudioContext) {
    const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = b.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { const white = Math.random() * 2 - 1; last = (last + 0.02 * white) / 1.02; d[i] = last * 3.5; }
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.start(); return s;
  }
  private init() {
    const ctx = (this.ctx = new AudioContext());
    const mk = (freq: number) => { const src = this.noise(ctx); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq; const g = ctx.createGain(); g.gain.value = 0; src.connect(f).connect(g).connect(ctx.destination); return g; };
    this.wind = mk(400); this.rain = mk(2600);
  }
  update(w: World) {
    if (!this.on || !this.ctx) return;
    const t = this.ctx.currentTime; const wet = w.weather.kind === 'rain' ? 0.35 : w.weather.kind === 'storm' ? 0.6 : 0;
    this.rain!.gain.setTargetAtTime(wet, t, 1.5); this.wind!.gain.setTargetAtTime(w.weather.kind === 'storm' ? 0.5 : 0.18, t, 2);
    const h = hourOf(w.t);
    if (!wet && h >= 6 && h < 19 && t > this.nextBird) {
      this.nextBird = t + 2 + Math.random() * 6;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = 'sine';
      const base = 2200 + Math.random() * 1600; o.frequency.setValueAtTime(base, t); o.frequency.exponentialRampToValueAtTime(base * 1.4, t + 0.08); o.frequency.exponentialRampToValueAtTime(base * 0.9, t + 0.16);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.04, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + 0.25);
    }
  }
}
