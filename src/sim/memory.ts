// Per-character private memory store. Retrieval scoring follows the Generative Agents
// recipe (recency + importance + relevance), with relevance from keyword/person overlap
// instead of embeddings (cheap, deterministic, testable).
import type { World, Memory, Id, MemCat, MemSource } from './types';
import { DAY, HOUR } from './types';
import { uid, rand } from './util';

export interface MemInput {
  cat: MemCat; text: string; people?: Id[]; loc?: Id; emotion?: number; importance?: number;
  confidence?: number; source?: MemSource; heardFrom?: Id; private?: boolean; interpretation?: boolean;
  factId?: Id; rumourId?: Id; tags?: string[];
}

const CAP = 220;

export function remember(w: World, owner: Id, m: MemInput): Memory {
  const list = (w.mem[owner] ??= []);
  // merge near-duplicate routine memories (same text within 2 days) instead of piling up
  const dup = list.find(x => x.text === m.text && w.t - x.t < 2 * DAY);
  if (dup) { dup.t = w.t; dup.strength = Math.min(1, dup.strength + 0.2); dup.importance = Math.max(dup.importance, m.importance ?? 3); return dup; }
  const mem: Memory = {
    id: uid(w, 'm'), owner, t: w.t, cat: m.cat, text: m.text, people: m.people ?? [], loc: m.loc,
    emotion: m.emotion ?? 0, importance: m.importance ?? 3, confidence: m.confidence ?? 1,
    source: m.source ?? 'experienced', heardFrom: m.heardFrom, private: m.private ?? false,
    interpretation: m.interpretation ?? false, factId: m.factId, rumourId: m.rumourId,
    recalls: 0, lastRecall: w.t, tags: m.tags ?? [], strength: 1,
  };
  list.push(mem);
  if (list.length > CAP) prune(w, owner);
  return mem;
}

export function memScore(w: World, m: Memory, query: { people?: Id[]; tags?: string[]; words?: string[] }): number {
  const hours = (w.t - Math.max(m.t, m.lastRecall)) / HOUR;
  const recency = Math.pow(0.995, hours);
  const importance = m.importance / 10;
  let relevance = 0;
  if (query.people) relevance += m.people.filter(p => query.people!.includes(p)).length * 0.5;
  if (query.tags) relevance += m.tags.filter(t => query.tags!.includes(t)).length * 0.4;
  if (query.words) { const lt = m.text.toLowerCase(); relevance += query.words.filter(x => lt.includes(x.toLowerCase())).length * 0.3; }
  const emo = Math.abs(m.emotion) / 10;
  return recency + importance * 1.2 + Math.min(relevance, 1.5) + emo * 0.5 + Math.min(m.recalls, 5) * 0.04;
}

export function recall(w: World, owner: Id, query: { people?: Id[]; tags?: string[]; words?: string[] }, k = 6, touch = true): Memory[] {
  const list = (w.mem[owner] ?? []).filter(m => m.strength > 0.15);
  const ranked = list.map(m => [memScore(w, m, query), m] as const).sort((a, b) => b[0] - a[0]).slice(0, k).map(x => x[1]);
  if (touch) for (const m of ranked) { m.recalls++; m.lastRecall = w.t; m.strength = Math.min(1, m.strength + 0.05); }
  return ranked;
}

// Daily forgetting: minor memories fade; important/emotional ones persist.
// Text is never rewritten (facts stay facts) — a faded memory loses detail via `vague`.
export function forget(w: World, owner: Id) {
  const list = w.mem[owner]; if (!list) return;
  for (const m of list) {
    if (m.importance >= 8 || Math.abs(m.emotion) >= 8) continue; // unforgettable
    const decay = 0.06 * (1 - m.importance / 10) * (1 - Math.abs(m.emotion) / 12);
    m.strength = Math.max(0, m.strength - decay - rand(w) * 0.02);
    if (m.strength < 0.45 && !m.tags.includes('vague')) m.tags.push('vague'); // remembers gist, not detail
  }
  w.mem[owner] = list.filter(m => m.strength > 0.08 || m.importance >= 8);
  if (w.mem[owner].length > CAP) prune(w, owner);
}

function prune(w: World, owner: Id) {
  const list = w.mem[owner];
  list.sort((a, b) => (b.importance + b.strength * 4 + Math.abs(b.emotion)) - (a.importance + a.strength * 4 + Math.abs(a.emotion)));
  w.mem[owner] = list.slice(0, CAP - 20).sort((a, b) => a.t - b.t);
}

export const knows = (w: World, owner: Id, pred: (m: Memory) => boolean) => (w.mem[owner] ?? []).some(m => m.strength > 0.1 && pred(m));
