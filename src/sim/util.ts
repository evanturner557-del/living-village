import type { World, Rel, Id } from './types';
import { DAY, HOUR } from './types';

// Deterministic RNG (mulberry32) whose state lives in the world → reproducible simulations.
export function rand(w: World): number {
  let t = (w.rng = (w.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const chance = (w: World, p: number) => rand(w) < p;
export const pick = <T>(w: World, arr: T[]): T => arr[Math.floor(rand(w) * arr.length)];
export const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
export const uid = (w: World, p: string) => `${p}${(++w.seq).toString(36)}`;

export const hourOf = (t: number) => Math.floor((t % DAY) / HOUR);
export const minuteOfDay = (t: number) => t % DAY;
export const dayOf = (t: number) => Math.floor(t / DAY);
export const weekday = (t: number) => dayOf(t) % 7; // day 0 = Monday
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const clock = (t: number) => `${String(hourOf(t)).padStart(2, '0')}:${String(Math.floor(minuteOfDay(t) % 60)).padStart(2, '0')}`;
export const stamp = (t: number) => `Day ${dayOf(t) + 1} (${DAYS[weekday(t)]}) ${clock(t)}`;

export const relKey = (a: Id, b: Id) => `${a}>${b}`;
export const blankRel = (): Rel => ({ trust: 30, affection: 15, respect: 35, familiarity: 25, attraction: 0, resentment: 0, jealousy: 0, suspicion: 0, last: 0, count: 0, tags: [] });
export function rel(w: World, a: Id, b: Id): Rel {
  const k = relKey(a, b);
  return w.rels[k] ?? (w.rels[k] = blankRel());
}
// Bounded relationship change. Familiarity grows with contact; strong swings are damped
// by existing history so one conversation never turns strangers into best friends.
export function nudge(w: World, a: Id, b: Id, d: Partial<Record<keyof Omit<Rel, 'last' | 'count' | 'tags'>, number>>) {
  const r = rel(w, a, b);
  const inertia = 1 / (1 + r.count / 40);
  for (const [k, v] of Object.entries(d) as [keyof typeof d, number][]) {
    const lim = Math.max(-12, Math.min(12, v)) * (k === 'familiarity' ? 1 : 0.5 + inertia * 0.5);
    (r as any)[k] = clamp((r as any)[k] + lim);
  }
}
export const opinion = (r: Rel) => r.affection * 0.4 + r.trust * 0.3 + r.respect * 0.2 - r.resentment * 0.5 - r.suspicion * 0.2;

export function relLabel(r: Rel): string {
  if (r.tags.includes('partner')) return 'partner';
  if (r.tags.includes('family')) return 'family';
  if (r.tags.includes('ex')) return 'ex';
  const o = opinion(r);
  if (r.resentment > 55 && r.familiarity > 30) return o < -10 ? 'enemy' : 'rival';
  if (r.familiarity < 20) return 'stranger';
  if (o > 55 && r.familiarity > 70) return 'close friend';
  if (o > 38 && r.familiarity > 50) return 'friend';
  if (o < 5) return 'avoids';
  return 'acquaintance';
}
