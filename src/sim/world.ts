import type { World, NPC, Location } from './types';
import { HOUR } from './types';
import { LOCATIONS, NPCS, REL_SEEDS } from './data';
import { rel, rand, blankRel } from './util';
import { remember } from './memory';

export const START_T = 7 * HOUR; // Day 1, Monday 07:00

export function createWorld(seed: number, realNow: number, playerName = 'Newcomer'): World {
  const w: World = {
    schema: 3, seed, rng: seed | 0, t: START_T, realAnchor: realNow,
    weather: { kind: 'clear', until: START_T + 6 * HOUR, temp: 11 }, season: 'autumn',
    locations: {}, npcs: {}, rels: {}, mem: { player: [] }, facts: {}, rumours: {}, plans: {},
    log: [], pending: [], convo: [], seq: 0,
    player: { id: 'player', name: playerName, loc: 'busstop', money: 60, joinedT: START_T, lastVisitT: START_T, promises: [], inventory: { flowers: 0, cake: 0 } },
    ai: { calls: 0, failures: 0, retries: 0, tokensIn: 0, tokensOut: 0, costUsd: 0, byNpc: {}, byDay: {}, fallbacks: 0 },
  };
  for (const l of LOCATIONS) w.locations[l.id] = structuredClone(l) as Location;
  for (const s of NPCS) {
    const n: NPC = {
      ...structuredClone(s),
      needs: { hunger: 70 + rand(w) * 20, energy: 80 + rand(w) * 15, social: 50 + rand(w) * 30, fun: 50 + rand(w) * 30, purpose: 60 },
      emotions: [], loc: s.home, activity: { kind: 'home', loc: s.home, until: START_T, label: 'waking up' },
      lastTold: {}, told: {}, alive: true,
    };
    w.npcs[n.id] = n;
    w.mem[n.id] = [];
  }
  const ids = Object.keys(w.npcs);
  // Small village: everyone knows of everyone, at varying familiarity.
  for (const a of ids) for (const b of ids) if (a !== b) {
    const r = rel(w, a, b);
    r.familiarity = 20 + rand(w) * 30; r.affection = 10 + rand(w) * 25; r.trust = 25 + rand(w) * 20; r.respect = 30 + rand(w) * 20;
  }
  for (const [a, b, o] of REL_SEEDS) Object.assign(rel(w, a, b), { ...o, tags: o.tags ?? [] });
  // Housemates/neighbours know each other's homes etc.
  for (const a of ids) { w.rels[`${a}>player`] = { ...blankRel(), familiarity: 0, affection: 10, trust: 25 + w.npcs[a].traits.trustProp * 20, respect: 30 }; }

  // Seed starting memories (history before the player arrives).
  const m = (o: string, text: string, extra: Parameters<typeof remember>[2] extends infer X ? Partial<X> : never) =>
    remember(w, o, { cat: 'episodic', text, importance: 5, ...extra } as any);
  const past = (days: number) => ({ t: START_T - days * 1440 });
  w.t = START_T - 40 * 1440;
  m('martha', 'John laughed at my bread in front of everyone at the harvest supper.', { cat: 'emotional', people: ['john'], emotion: -7, importance: 8, tags: ['humiliation'] });
  m('john', 'I made a joke about Martha\'s bread at the harvest supper. Went down badly with her, I think.', { people: ['martha'], emotion: -2, importance: 4 });
  w.t = START_T - 21 * 1440;
  m('martha', 'Sarah took John\'s side about the hall kitchen rota. I felt betrayed.', { cat: 'emotional', people: ['sarah', 'john'], emotion: -6, importance: 7 });
  m('sarah', 'Martha went cold on me after the hall kitchen rota row. I miss her.', { cat: 'social', people: ['martha'], emotion: -4, importance: 6, interpretation: true });
  w.t = START_T - 5 * 1440;
  m('gerald', 'The racket from Mill Flat kept me up until gone midnight. That Mistry boy and his guitar.', { cat: 'emotional', people: ['dev'], emotion: -5, importance: 5 });
  m('tomasz', 'Priya laughed at my joke about the broccoli. I think about it more than I should.', { cat: 'emotional', people: ['priya'], emotion: 5, importance: 6, private: true });
  m('callum', 'Delivered a letter to Sarah from a Manchester school. Job application, by the look of it.', { cat: 'semantic', people: ['sarah'], importance: 5, private: true, source: 'witnessed' });
  m('rosa', 'Came second in the dahlia class again. Gerald\'s cousin won. Again.', { cat: 'emotional', people: [], emotion: -4, importance: 6 });
  m('priya', 'The till was £30 short again and Gerald just said "never mind". Odd.', { cat: 'semantic', people: ['gerald'], importance: 5, interpretation: true, private: true });
  void past;
  // Semantic routine knowledge everybody shares.
  for (const id of ids) for (const other of ids) if (id !== other && w.npcs[other].work)
    if (rand(w) < 0.5) remember(w, id, { cat: 'semantic', text: `${w.npcs[other].name.split(' ')[0]} usually works at ${w.locations[w.npcs[other].work!].name}.`, people: [other], importance: 2 });
  w.t = START_T;
  w.log.push({ id: 'e0', t: START_T, kind: 'arrival', text: `${playerName} stepped off the 7 o'clock bus into Little Wending.`, actors: ['player'], loc: 'busstop', public: true, importance: 5 });
  return w;
}
