// Deterministic world engine: owns time, needs, schedules, movement, economy, plans and events.
// Never calls the network. AI only ever *proposes* via resolveDecision(), validated here.
import type { World, NPC, Id, ActKind, Ambition, PendingDecision, Plan } from './types';
import { DAY, HOUR, TICK } from './types';
import { rand, chance, pick, rel, nudge, opinion, clamp, hourOf, dayOf, weekday, uid, relLabel } from './util';
import { remember, forget, recall, knows } from './memory';
import { converse, feel, emo, present, proposePlan, applyRsvp, finishPlan, logEvent, witnessFact, mood } from './social';
import { fn } from './dialogue';
import { playerEncounters } from './player';

const OUTDOOR = new Set(['square', 'garden', 'park', 'river', 'woods', 'farm', 'busstop', 'hidden']);
const HOBBY_LOC: Record<string, Id[]> = {
  gardening: ['garden'], fishing: ['river'], guitar: ['park', 'home'], 'night walks': ['woods', 'river'], painting: ['woods', 'hollow', 'park', 'river'],
  birdwatching: ['river', 'woods'], 'model railways': ['home'], crossword: ['cafe'], choir: ['hall'], football: ['park'], 'dog training': ['farm'],
  sketching: ['park', 'river', 'square'], whittling: ['home', 'workshop'], films: ['home'], baking: ['home'], radio: ['home'], roses: ['home', 'garden'],
  'pub quiz': ['cafe'], cricket: ['park'], woodcarving: ['workshop', 'home'], 'long walks': ['woods', 'folly', 'river'],
};
const PRICE: Record<string, number> = { cafe: 4, bakery: 3, shop: 7 };
const WAGES: Record<Id, [Id, number]> = { priya: ['gerald', 22], tomasz: ['wilf', 30], dev: ['agnes', 22] };
const SALARY: Record<Id, number> = { callum: 45, sarah: 45, lena: 38, rosa: 30 };
const BIZ: Record<Id, { base: number; cost: number }> = { cafe: { base: 42, cost: 30 }, bakery: { base: 30, cost: 33 }, shop: { base: 46, cost: 30 }, workshop: { base: 36, cost: 16 }, farm: { base: 95, cost: 40 } };

const isOpen = (w: World, loc: Id, t = w.t) => {
  const l = w.locations[loc]; if (!l || l.status !== 'open') return false;
  if (!l.open) return true; const h = hourOf(t); return h >= l.open[0] && h < l.open[1];
};
const wakeHour = (n: NPC) => (n.workHours ? Math.max(4, n.workHours[0] - 1) : 7) + (n.id === 'dev' ? 0 : 0);
const bedHour = (n: NPC) => (wakeHour(n) + 15 + (n.traits.impulsive > 0.7 ? 2 : 0)) % 24;
function asleepWindow(n: NPC, h: number) { const b = bedHour(n), wk = wakeHour(n); return b > wk ? h >= b || h < wk : h >= b && h < wk; }
const isWorkday = (w: World, n: NPC) => !!n.workDays && n.workDays.includes(weekday(w.t)) || (!!n.workHours && !n.workDays);

interface Cand { kind: ActKind; loc: Id; dur: number; label: string; score: number; with?: Id; planId?: Id }

function choose(w: World, n: NPC): Cand {
  const h = hourOf(w.t), c: Cand[] = [];
  const rain = w.weather.kind === 'rain' || w.weather.kind === 'storm';
  const outdoorPenalty = (loc: Id) => (rain && OUTDOOR.has(w.locations[loc]?.kind) && !n.likes.some(l => /rain|storm/.test(l)) ? 25 : 0);
  const avoidPenalty = (loc: Id) => present(w, loc).reduce((s, o) => s + Math.max(0, rel(w, n.id, o.id).resentment - 35) * (0.4 + n.traits.conflictAvoid), 0);
  const friendsAt = (loc: Id) => present(w, loc).reduce((s, o) => s + Math.max(0, opinion(rel(w, n.id, o.id)) - 25) * 0.3, 0);
  const add = (x: Omit<Cand, 'score'>, s: number) => c.push({ ...x, score: s - outdoorPenalty(x.loc) - (x.kind !== 'sleep' && x.kind !== 'home' ? avoidPenalty(x.loc) : 0) + rand(w) * (10 + n.traits.impulsive * 25) });

  // 1. Commitments
  for (const p of Object.values(w.plans)) if (p.status === 'planned' || p.status === 'happening') {
    const going = p.host === n.id || p.rsvp[n.id] === 'yes';
    if (going && w.t >= p.t - 20 && w.t < p.t + p.dur) {
      const host = p.host === n.id ? 100 : 55 + n.traits.conscientiousness * 35 + opinion(rel(w, n.id, p.host)) / 4 - emo(n, 'angry') / 3 - (rel(w, n.id, p.host).resentment > 50 ? 30 : 0);
      add({ kind: 'attend', loc: p.loc, dur: p.t + p.dur - w.t, label: `at ${p.title}`, planId: p.id, with: p.host }, host);
    }
  }
  // 2. Sleep
  if (asleepWindow(n, h)) { const wake = (wakeHour(n) - h + 24) % 24 || 24; add({ kind: 'sleep', loc: n.home, dur: wake * HOUR - (w.t % HOUR), label: 'asleep' }, 85 + (100 - n.needs.energy) * 0.3); }
  else if (n.needs.energy < 18) add({ kind: 'sleep', loc: n.home, dur: 90, label: 'having a nap' }, 70);
  // 3. Work
  if (n.work && n.workHours && isWorkday(w, n) && h >= n.workHours[0] && h < n.workHours[1] && w.locations[n.work]?.status === 'open') {
    const unwell = n.needs.energy < 15 ? 40 : 0;
    add({ kind: 'work', loc: n.work, dur: Math.min((n.workHours[1] - h) * HOUR, 3 * HOUR), label: `working at ${w.locations[n.work].name}` }, 80 + n.traits.conscientiousness * 20 - unwell - emo(n, 'sad') / 4);
  } else if (n.workHours && !n.work && h >= n.workHours[0] && h < n.workHours[1] && weekday(w.t) < 5) {
    add({ kind: 'work', loc: n.id === 'callum' ? 'busstop' : n.home, dur: 2 * HOUR, label: n.id === 'lena' ? 'drawing at her desk' : 'working' }, 55 + n.traits.conscientiousness * 20);
  }
  // 4. Eat
  const hunger = 100 - n.needs.hunger;
  if (hunger > 25) {
    add({ kind: 'eat', loc: n.home, dur: 40, label: 'eating at home' }, hunger * 0.9 - n.traits.extraversion * 10);
    for (const l of ['cafe', 'bakery'] as Id[]) if (isOpen(w, l) && n.money > PRICE[l] + 5) {
      const owner = w.locations[l].owner!; const ownerOp = owner === n.id ? 0 : opinion(rel(w, n.id, owner)) / 5 - rel(w, n.id, owner).resentment / 2;
      add({ kind: 'eat', loc: l, dur: 45, label: l === 'cafe' ? 'having something at the café' : 'buying a pastry' }, hunger * 0.8 + n.traits.extraversion * 15 + ownerOp + friendsAt(l) - (n.money < 40 ? 20 : 0));
    }
  }
  // 5. Social
  const lonely = 100 - n.needs.social;
  for (const l of ['cafe', 'square', 'park', 'hall'] as Id[]) if (isOpen(w, l) && h >= 8 && h < 22)
    add({ kind: 'socialise', loc: l, dur: 60 + Math.floor(rand(w) * 60), label: `out at ${w.locations[l].name}` }, lonely * (0.25 + n.traits.extraversion * 0.6) + friendsAt(l) * (0.5 + n.traits.extraversion) - (n.traits.extraversion < 0.3 ? present(w, l).length * 4 : 0));
  // visit a friend not seen for a while
  if (h >= 10 && h < 21 && lonely > 30) {
    const friends = Object.keys(w.npcs).filter(o => o !== n.id && opinion(rel(w, n.id, o)) > 35).sort((a, b) => rel(w, n.id, a).last - rel(w, n.id, b).last);
    const f = friends[0];
    if (f) { const fo = w.npcs[f]; const away = (w.t - rel(w, n.id, f).last) / DAY; add({ kind: 'visit', loc: fo.loc, dur: 75, label: `visiting ${fn(f)}`, with: f }, lonely * 0.4 + Math.min(away, 5) * 6 + rel(w, n.id, f).affection / 4 - (fo.activity.kind === 'sleep' ? 100 : 0) - (w.locations[fo.loc].kind === 'home' && fo.loc !== fo.home ? 30 : 0)); }
  }
  // 5b. Grievances: some people go and have it out
  if (h >= 8 && h < 21 && n.traits.conflictAvoid < 0.5 && emo(n, 'angry') > 25) for (const o of Object.values(w.npcs)) {
    const r = rel(w, n.id, o.id); if (o === n || r.resentment < 55 || o.activity.kind === 'sleep') continue;
    const near = w.locations[o.loc].public || o.loc === o.home && (r.tags.includes('neighbour') || r.familiarity > 60);
    if (near) add({ kind: 'visit', loc: o.loc, dur: 30, label: `going to have a word with ${fn(o.id)}`, with: o.id }, r.resentment * 0.7 + emo(n, 'angry') * 0.4);
  }
  // 6. Hobbies & fun
  const bored = 100 - n.needs.fun;
  for (const hb of n.hobbies) for (const l0 of HOBBY_LOC[hb] ?? ['park']) {
    const l = l0 === 'home' ? n.home : l0; if (!w.locations[l] || (l !== n.home && !isOpen(w, l) && w.locations[l].kind !== 'hidden')) continue;
    if (h < 7 || (h >= 21 && !n.hobbies.includes('night walks') && !(hb === 'guitar' && h < 24))) continue;
    add({ kind: 'hobby', loc: l, dur: 60 + Math.floor(rand(w) * 60), label: `${hb}${l === n.home ? ' at home' : ''}` }, bored * 0.55 + n.traits.openness * 10);
  }
  // 7. Garden upkeep / ambitions
  const g = w.locations.garden;
  if (n.hobbies.includes('gardening') && g.condition < 75 && h >= 8 && h < 18) add({ kind: 'tend', loc: 'garden', dur: 90, label: 'weeding the community garden' }, (75 - g.condition) * 1.2 + n.traits.conscientiousness * 10);
  for (const a of n.ambitions.filter(x => x.status === 'active')) {
    const act = ambitionAction(w, n, a, h); if (act) add(act, act.score);
  }
  // 8. Groceries, rest, wander, retreat
  if (isOpen(w, 'shop') && n.id !== 'gerald' && n.id !== 'priya' && n.money > 10) add({ kind: 'shop', loc: 'shop', dur: 20, label: 'picking up groceries' }, 12 + ((w.t / DAY + n.age) % 3 < 1 ? 20 : 0) - rel(w, n.id, 'gerald').resentment / 3);
  add({ kind: 'home', loc: n.home, dur: 60, label: h >= 19 ? 'pottering about at home' : 'at home' }, 18 + (h >= 19 ? 15 : 0) + (1 - n.traits.extraversion) * 12);
  if (h >= 8 && h < 20) add({ kind: 'walk', loc: pick(w, ['square', 'park', 'river', 'woods', 'garden', 'folly', 'busstop']), dur: 45, label: 'out for a walk' }, 14 + n.traits.openness * 12);
  const hurt = Math.max(emo(n, 'embarrassed'), emo(n, 'sad'));
  if (hurt > 40) add({ kind: 'avoid', loc: n.traits.extraversion < 0.4 ? n.home : pick(w, ['folly', 'woods', 'river']), dur: 90, label: 'keeping to themselves' }, hurt * 0.7);
  c.sort((x, y) => y.score - x.score);
  return c[0];
}

function ambitionAction(w: World, n: NPC, a: Ambition, h: number): Cand | null {
  if (h < 8 || h >= 21) return null;
  const base = 25 + a.priority * 30 + n.traits.ambition * 15 - (100 - n.needs.energy) * 0.2;
  switch (a.kind) {
    case 'open_business': return n.work && h >= 17 ? { kind: 'pursue', loc: n.work, dur: 90, label: 'building furniture to sell', score: base } : null;
    case 'learn_skill': {
      const loc = n.id === 'lena' ? 'hall' : chance(w, 0.5) ? n.home : 'park';
      return { kind: 'pursue', loc, dur: 75, label: n.id === 'lena' ? 'sketching mural ideas' : `practising ${n.hobbies[0]}`, score: base };
    }
    case 'win_show': return { kind: 'pursue', loc: 'garden', dur: 90, label: 'fussing over her dahlias', score: base - 5 };
    case 'reconcile': case 'find_partner': case 'new_friend': {
      const target = a.target ? w.npcs[a.target] : null;
      if (a.kind === 'new_friend') return { kind: 'pursue', loc: pick(w, ['cafe', 'hall', 'square']), dur: 60, label: 'trying to be sociable', score: base - 10 };
      if (!target || target.activity.kind === 'sleep' || w.locations[target.loc].kind === 'home') return null;
      if (a.kind === 'find_partner' && n.partner) return null;
      return { kind: 'pursue', loc: target.loc, dur: 50, label: a.kind === 'reconcile' ? `hoping to catch ${fn(target.id)}` : `happening to pass by where ${fn(target.id)} is`, with: target.id, score: base - 15 + (a.kind === 'reconcile' ? n.traits.agreeableness * 10 : 0) };
    }
    case 'avoid': return null;
    default: return null;
  }
}

function needsTick(w: World, n: NPC) {
  const k = n.activity.kind, here = present(w, n.loc).length - 1;
  const N = n.needs;
  if (k === 'sleep') { N.energy = clamp(N.energy + 5.5); N.hunger = clamp(N.hunger - 0.4); return; }
  N.hunger = clamp(N.hunger - 1.1); N.energy = clamp(N.energy - (k === 'work' || k === 'tend' ? 1.1 : 0.7));
  N.fun = clamp(N.fun - 0.55); N.purpose = clamp(N.purpose - 0.25);
  N.social = clamp(N.social - (here > 0 ? -0.3 : 0.3 + n.traits.extraversion * 0.7));
  if (k === 'eat') N.hunger = clamp(N.hunger + 16);
  if (k === 'hobby' || k === 'walk') N.fun = clamp(N.fun + 4.5);
  if (k === 'work' || k === 'pursue' || k === 'tend') N.purpose = clamp(N.purpose + 2);
  if (k === 'rest' || k === 'home') N.energy = clamp(N.energy + 1);
  if (k === 'socialise' || k === 'attend' || k === 'visit') N.social = clamp(N.social + (here > 0 ? 2.5 : 0));
  if (k === 'tend') w.locations.garden.condition = clamp(w.locations.garden.condition + 1.6);
  if (k === 'pursue') { const a = n.ambitions.find(x => x.status === 'active' && ['learn_skill', 'win_show', 'open_business'].includes(x.kind)); if (a) a.progress = clamp(a.progress + (a.kind === 'learn_skill' ? 0.004 : 0.003), 0, 1); if (a?.kind === 'win_show') w.locations.garden.condition = clamp(w.locations.garden.condition + 0.8); }
  // spending happens on arrival (first tick of activity)
}

function startActivity(w: World, n: NPC, c: Cand) {
  const prevLoc = n.loc;
  n.activity = { kind: c.kind, loc: c.loc, until: w.t + Math.max(TICK, Math.round(c.dur / TICK) * TICK), label: c.label, with: c.with, planId: c.planId };
  n.loc = c.loc;
  if ((c.kind === 'eat' || c.kind === 'shop') && PRICE[w.locations[c.loc].kind]) {
    const l = w.locations[c.loc]; const price = PRICE[l.kind];
    if (l.owner !== n.id) { n.money -= price; const owner = l.owner && w.npcs[l.owner]; if (owner) owner.money += price; l.revenue7d = l.revenue7d ?? []; (l as any)._today = ((l as any)._today ?? 0) + price; l.stock = Math.max(0, (l.stock ?? 0) - 1); }
  }
  if (c.planId) { const p = w.plans[c.planId]; if (p && !p.attended.includes(n.id)) p.attended.push(n.id); }
  if (prevLoc !== c.loc && c.kind === 'visit' && c.with) remember(w, n.id, { cat: 'episodic', text: `Went to see ${fn(c.with)}.`, people: [c.with], loc: c.loc, importance: 2 });
}

// --- per-tick social encounters -------------------------------------------------------------
function encounters(w: World) {
  const byLoc: Record<Id, NPC[]> = {};
  for (const n of Object.values(w.npcs)) if (n.activity.kind !== 'sleep') (byLoc[n.loc] ??= []).push(n);
  const talked = new Set<Id>();
  for (const [loc, ns] of Object.entries(byLoc)) {
    if (ns.length < 2) continue;
    const order = ns.slice().sort(() => rand(w) - 0.5);
    for (const a of order) {
      if (talked.has(a.id)) continue;
      const partners = order.filter(b => b !== a && !talked.has(b.id));
      if (!partners.length) break;
      // prefer the person you came for, otherwise the person you feel most about (love or hate)
      const b = partners.find(p => p.id === a.activity.with) ?? partners.sort((x, y) => Math.abs(opinion(rel(w, a.id, y.id))) + rel(w, a.id, y.id).attraction / 2 - Math.abs(opinion(rel(w, a.id, x.id))) - rel(w, a.id, x.id).attraction / 2)[0];
      const r = rel(w, a.id, b.id);
      if (w.t - r.last < 150 && a.activity.with !== b.id) continue; // cooldown: no endless chatter
      const busy = a.activity.kind === 'work' && !['cafe', 'bakery', 'shop'].includes(w.locations[loc].kind) ? 0.4 : 1;
      const avoid = r.resentment > 50 && a.traits.conflictAvoid > 0.6 ? 0.25 : 1;
      const p = (0.18 + a.traits.extraversion * 0.3 + (100 - a.needs.social) / 250 + (a.activity.with === b.id ? 0.6 : 0) + r.familiarity / 400) * busy * avoid;
      if (!chance(w, Math.min(0.9, p))) continue;
      talked.add(a.id); talked.add(b.id);
      converse(w, a, b);
    }
    // Kindness: empathetic person helps someone they know is struggling (from memory, not omniscience)
    for (const a of ns) {
      if (a.traits.empathy < 0.65 || a.money < 80 || !chance(w, 0.01) || knows(w, a.id, m => m.tags.includes('gave_help') && w.t - m.t < 5 * DAY)) continue;
      const needy = ns.find(b => b !== a && b.money < 60 && knows(w, a.id, m => m.people.includes(b.id) && /money|loan|behind|short of|debt|struggling/i.test(m.text)) && opinion(rel(w, a.id, b.id)) > 30);
      if (!needy) continue;
      const amt = 30; a.money -= amt; needy.money += amt;
      nudge(w, needy.id, a.id, { trust: 8, affection: 8 }); feel(w, needy, 'grateful', 60, `${fn(a.id)}'s help`, 48);
      remember(w, needy.id, { cat: 'emotional', text: `${fn(a.id)} pressed £${amt} into my hand and wouldn't hear a word about it.`, people: [a.id], importance: 8, emotion: 7, tags: ['kindness'] });
      remember(w, a.id, { cat: 'episodic', text: `Helped ${fn(needy.id)} out with £${amt}. They needed it.`, people: [needy.id], importance: 5, emotion: 3, tags: ['gave_help'] });
      witnessFact(w, 'kindness', [a.id, needy.id], loc, `${fn(a.id)} quietly giving ${fn(needy.id)} money`, { ambiguous: true, rumourKind: 'kindness' });
    }
  }
}

// --- initiative: NPCs start things, the engine doesn't script them --------------------------
function initiative(w: World, n: NPC) {
  const h = hourOf(w.t); if (n.activity.kind === 'sleep' || h < 9 || h > 20) return;
  // Organisers organise
  const resp = n.ambitions.find(a => a.kind === 'respected' && a.status === 'active');
  if (resp && !Object.values(w.plans).some(p => p.host === n.id && p.kind === 'gathering' && (p.status === 'planned' || w.t - p.t < 5 * DAY)) && chance(w, 0.04 * n.traits.extraversion)) {
    const daysToSat = (5 - weekday(w.t) + 7) % 7 || 7;
    const isFest = n.id === 'sarah';
    const title = isFest ? 'the Little Wending Autumn Fair' : n.id === 'john' ? 'Quiz Night at the Kettle & Crow' : `${fn(n.id)}'s get-together`;
    const invitees = Object.keys(w.npcs).filter(o => o !== n.id && opinion(rel(w, n.id, o)) > 15);
    if (opinion(rel(w, n.id, 'player')) > 15 || rel(w, n.id, 'player').familiarity > 10) invitees.push('player');
    const p = proposePlan(w, n, invitees, 'gathering', (dayOf(w.t) + (isFest ? daysToSat : 2)) * DAY + (isFest ? 13 : 19) * HOUR, isFest ? 'square' : 'cafe', title);
    if (p) logEvent(w, { kind: 'plan', text: `${fn(n.id)} is organising ${title} (${p.invitees.length} invited).`, actors: [n.id], loc: p.loc, public: true, importance: 5 });
  }
  // Lonely people reach out (extroverts invite; introverts visit — handled in choose())
  if (n.needs.social < 30 && n.traits.extraversion > 0.45 && chance(w, 0.05)) {
    const f = Object.keys(w.npcs).filter(o => o !== n.id && opinion(rel(w, n.id, o)) > 30).sort((a, b) => opinion(rel(w, n.id, b)) - opinion(rel(w, n.id, a)))[0];
    if (f) proposePlan(w, n, [f], 'meetup');
  }
  // Business ambition: open a stall once savings allow
  const ob = n.ambitions.find(a => a.kind === 'open_business' && a.status === 'active');
  if (ob && n.money >= (ob.amount ?? 500)) {
    ob.status = 'achieved'; ob.progress = 1; n.money -= 200;
    w.locations.square.owner = w.locations.square.owner ?? n.id; (w.locations.square as any).stall = `${fn(n.id)}'s Furniture`;
    logEvent(w, { kind: 'business_open', text: `${n.name} opened a furniture stall on Wending Square.`, actors: [n.id], loc: 'square', public: true, importance: 8 });
    feel(w, n, 'excited', 80, 'opening my stall', 72);
  }
}

// --- hourly & daily -------------------------------------------------------------------------
function hourly(w: World) {
  if (w.t >= w.weather.until) {
    const r = rand(w), season = w.season;
    const pRain = season === 'autumn' || season === 'winter' ? 0.35 : 0.2;
    w.weather = { kind: r < pRain * 0.15 ? 'storm' : r < pRain ? 'rain' : r < pRain + 0.3 ? 'cloudy' : 'clear', until: w.t + (3 + Math.floor(rand(w) * 8)) * HOUR, temp: Math.round((season === 'winter' ? 4 : season === 'autumn' ? 10 : 16) + rand(w) * 6) };
  }
  for (const n of Object.values(w.npcs)) { n.emotions = n.emotions.filter(e => e.until > w.t).map(e => ({ ...e, intensity: e.intensity * 0.93 })).filter(e => e.intensity > 5); initiative(w, n); }
  // Noise travels: late guitar at Mill Flat reaches Mill House next door.
  const h = hourOf(w.t);
  for (const n of Object.values(w.npcs)) if (n.home === 'h_flat' && n.loc === 'h_flat' && n.activity.label.startsWith('guitar') && (h >= 21 || h < 2)) {
    const g = w.npcs.gerald; if (!g || g.loc !== 'h_gerald') continue;
    nudge(w, 'gerald', n.id, { resentment: 4 }); feel(w, g, 'angry', 45, 'the racket from Mill Flat', 14);
    remember(w, 'gerald', { cat: 'emotional', text: `${fn(n.id)}'s guitar again, at ${h}:00. Some of us have work in the morning.`, people: [n.id], loc: 'h_gerald', importance: 5, emotion: -5, tags: ['noise'] });
  }
  // loneliness emerges from unmet social need
  for (const n of Object.values(w.npcs)) if (n.needs.social < 20 && emo(n, 'lonely') < 30) feel(w, n, 'lonely', 40 + n.traits.extraversion * 30, 'nobody to talk to', 12);
}

function daily(w: World) {
  const day = dayOf(w.t);
  for (const n of Object.values(w.npcs)) {
    forget(w, n.id);
    // Economy: wages, salaries, living costs
    n.money -= 12;
    if (SALARY[n.id] && weekday(w.t) < 5) n.money += SALARY[n.id];
    const wage = WAGES[n.id]; if (wage && n.work && w.locations[n.work]?.status === 'open' && n.workDays?.includes((weekday(w.t) + 6) % 7)) { n.money += wage[1]; w.npcs[wage[0]].money -= wage[1]; }
    if (n.money < 0) { feel(w, n, 'anxious', 50, 'money', 30); if (!n.worries.includes('money')) n.worries.unshift('money'); }
    reflect(w, n);
    drift(w, n);
    evaluateAmbitions(w, n, day);
  }
  for (const [lid, b] of Object.entries(BIZ)) {
    const l = w.locations[lid]; if (l.status !== 'open') continue;
    const owner = w.npcs[l.owner!]; const today = (l as any)._today ?? 0; (l as any)._today = 0;
    const ext = b.base * (0.7 + rand(w) * 0.6) * (lid === 'workshop' && chance(w, 0.2) ? 2.5 : 1);
    owner.money += ext - b.cost; l.revenue7d = [...(l.revenue7d ?? []), Math.round(ext + today)].slice(-7);
    if (owner.money < -60 && !knows(w, owner.id, m => m.tags.includes('bizworry') && w.t - m.t < 3 * DAY)) remember(w, owner.id, { cat: 'emotional', text: `${l.name} is losing money. I don't know how long I can keep going.`, importance: 7, emotion: -6, tags: ['bizworry'], private: true });
    if (owner.money < -220) closeBusiness(w, lid, 'money ran out');
  }
  // Environment: the garden goes wild if nobody tends it
  const g = w.locations.garden; g.condition = clamp(g.condition - 4);
  if (g.condition < 30 && !w.log.some(e => e.kind === 'garden_neglect' && w.t - e.t < 5 * DAY)) logEvent(w, { kind: 'garden_neglect', text: 'The community garden is going to seed. Nobody seems to have time for it.', actors: [], loc: 'garden', public: true, importance: 4 });
  // Garden show every second Saturday
  if (weekday(w.t) === 5 && Math.floor(day / 7) % 2 === 1) gardenShow(w);
  // Seasons: 28-day seasons
  w.season = (['autumn', 'winter', 'spring', 'summer'] as const)[Math.floor(day / 28) % 4];
  // clean old plans/pending
  for (const [id, p] of Object.entries(w.plans)) if ((p.status === 'done' || p.status === 'cancelled') && w.t - p.t > 7 * DAY) delete w.plans[id];
  w.pending = w.pending.filter(p => !p.resolved || w.t - p.t < DAY);
  // bounded growth: drop old rumours/facts nobody remembers any more
  const alive = new Set<Id>(); for (const list of Object.values(w.mem)) for (const m of list) { if (m.rumourId) alive.add(m.rumourId); if (m.factId) alive.add(m.factId); }
  for (const [id, r] of Object.entries(w.rumours)) if (!alive.has(id) && w.t - r.t > 14 * DAY) delete w.rumours[id];
  const liveFacts = new Set(Object.values(w.rumours).map(r => r.factId));
  for (const [id, f] of Object.entries(w.facts)) if (!alive.has(id) && !liveFacts.has(id) && w.t - f.t > 14 * DAY) delete w.facts[id];
}

export function closeBusiness(w: World, lid: Id, why: string) {
  const l = w.locations[lid]; if (l.status !== 'open') return;
  l.status = 'closed';
  const owner = w.npcs[l.owner!];
  logEvent(w, { kind: 'business_closed', text: `${l.name} has closed its doors (${why}). A note on the door says "Thank you for everything".`, actors: [l.owner!], loc: lid, public: true, importance: 9 });
  for (const n of Object.values(w.npcs)) {
    if (n.work === lid) {
      feel(w, n, n.id === l.owner ? 'sad' : 'anxious', 80, `${l.name} closing`, 96);
      remember(w, n.id, { cat: 'emotional', text: `${l.name} closed. ${n.id === l.owner ? 'Years of my life, gone.' : 'I\'ve lost my job.'}`, importance: 9, emotion: -8, people: [l.owner!] });
      n.work = undefined; n.needs.purpose = 20;
      const keep = n.ambitions.find(a => a.kind === 'keep_business' && a.status === 'active'); if (keep) keep.status = 'failed';
      if (n.id !== l.owner) n.ambitions.push({ id: uid(w, 'a'), kind: 'save_money', label: 'Find work and get back on my feet', reason: `${l.name} closed`, priority: 0.9, progress: 0, status: 'active', obstacles: [], strategy: 'default', startedDay: dayOf(w.t), amount: 200 });
    } else {
      const regular = knows(w, n.id, m => m.loc === lid);
      if (regular) remember(w, n.id, { cat: 'semantic', text: `${l.name} has closed. ${opinion(rel(w, n.id, l.owner!)) > 30 ? `Poor ${fn(l.owner!)}.` : 'Shame.'}`, importance: 6, people: [l.owner!], loc: lid });
    }
  }
  void owner;
}

function gardenShow(w: World) {
  const entrants = Object.values(w.npcs).filter(n => n.hobbies.includes('gardening') || n.hobbies.includes('roses'));
  if (!entrants.length) return;
  const score = (n: NPC) => (n.skills.gardening ?? 4) + (n.ambitions.find(a => a.kind === 'win_show')?.progress ?? 0) * 8 + rand(w) * 6;
  const ranked = entrants.map(n => [score(n), n] as const).sort((a, b) => b[0] - a[0]);
  const win = ranked[0][1];
  logEvent(w, { kind: 'garden_show', text: `${win.name} won best in show at the garden show.${ranked[1] ? ` ${fn(ranked[1][1].id)} came second.` : ''}`, actors: entrants.map(e => e.id), loc: 'hall', public: true, importance: 7 });
  for (const [i, [, n]] of ranked.entries()) {
    if (i === 0) { feel(w, n, 'happy', 85, 'winning the garden show', 72); const a = n.ambitions.find(x => x.kind === 'win_show' && x.status === 'active'); if (a) { a.status = 'achieved'; a.progress = 1; } remember(w, n.id, { cat: 'emotional', text: 'I won the garden show!', importance: 9, emotion: 9 }); }
    else { feel(w, n, i === 1 ? 'jealous' : 'sad', 40, `${fn(win.id)} winning`, 24); nudge(w, n.id, win.id, { jealousy: 8, respect: 3 }); remember(w, n.id, { cat: 'emotional', text: `${fn(win.id)} won the garden show. ${i === 1 ? 'Second. Again.' : ''}`, people: [win.id], importance: 6, emotion: -4 }); }
  }
}

function reflect(w: World, n: NPC) {
  const recent = (w.mem[n.id] ?? []).filter(m => w.t - m.t < 3 * DAY);
  const byPerson: Record<Id, number[]> = {};
  for (const m of recent) for (const p of m.people) (byPerson[p] ??= []).push(m.emotion);
  for (const [p, ems] of Object.entries(byPerson)) {
    const neg = ems.filter(e => e <= -4).length, pos = ems.filter(e => e >= 4).length;
    if (neg >= 2 && !knows(w, n.id, m => m.cat === 'reflection' && m.people.includes(p) && w.t - m.t < 5 * DAY))
      remember(w, n.id, { cat: 'reflection', text: n.traits.agreeableness > 0.6 ? `Things keep going wrong between me and ${fn(p)}. Maybe I'm part of the problem.` : `${fn(p)} is impossible. I'm done making the effort.`, people: [p], importance: 7, emotion: -3, interpretation: true });
    if (pos >= 3 && !knows(w, n.id, m => m.cat === 'reflection' && m.people.includes(p) && w.t - m.t < 5 * DAY))
      remember(w, n.id, { cat: 'reflection', text: `I've come to rely on ${fn(p)} more than I expected.`, people: [p], importance: 6, emotion: 4, interpretation: true });
  }
  const spoke = recent.filter(m => m.tags.some(t => ['smalltalk', 'gossip', 'worry', 'interest', 'comfort', 'invite', 'flirt'].includes(t))).length;
  if (spoke === 0 && dayOf(w.t) > 2 && !knows(w, n.id, m => m.tags.includes('isolation') && w.t - m.t < 4 * DAY)) {
    remember(w, n.id, { cat: 'reflection', text: 'I\'ve barely spoken to anyone in days. I feel invisible here.', importance: 7, emotion: -5, tags: ['isolation'] });
    feel(w, n, 'lonely', 60, 'days without real conversation', 24);
    if (!n.ambitions.some(a => a.kind === 'new_friend' && a.status === 'active') && n.ambitions.filter(a => a.status === 'active').length < 3)
      n.ambitions.push({ id: uid(w, 'a'), kind: 'new_friend', label: 'Get out more and make a friend', reason: 'Loneliness', priority: 0.6, progress: 0, status: 'active', obstacles: [], strategy: 'go to busy places', startedDay: dayOf(w.t) });
  }
}

function drift(w: World, n: NPC) {
  for (const o of Object.keys(w.npcs)) if (o !== n.id) {
    const r = rel(w, n.id, o);
    if (w.t - r.last > 3 * DAY && r.familiarity > 40 && !r.tags.includes('partner') && !r.tags.includes('family')) { r.affection = clamp(r.affection - 0.4); r.familiarity = clamp(r.familiarity - 0.25); }
    r.resentment = clamp(r.resentment - (0.3 + n.traits.agreeableness * 0.5) * (1 - n.traits.loyalty * 0.3)); // slow cooling
    r.jealousy = clamp(r.jealousy - 1);
  }
  // personality evolves slightly through experience (bounded)
  const T = n.traits; const day = (w.mem[n.id] ?? []).filter(m => w.t - m.t < DAY);
  const warm = day.filter(m => m.emotion >= 4).length, hurt = day.filter(m => m.emotion <= -5).length;
  T.trustProp = clamp(T.trustProp + (warm - hurt) * 0.003, 0.05, 0.95);
  T.extraversion = clamp(T.extraversion + (warm > 2 ? 0.002 : 0) - (hurt > 2 ? 0.002 : 0), 0.05, 0.95);
}

function evaluateAmbitions(w: World, n: NPC, day: number) {
  for (const a of n.ambitions) {
    if (a.status !== 'active') continue;
    const before = a.progress;
    switch (a.kind) {
      case 'save_money': a.progress = clamp(n.money / (a.amount ?? 500), 0, 1); break;
      case 'keep_business': a.progress = clamp(0.5 + n.money / 800, 0, 1); break;
      case 'reconcile': { const r = rel(w, a.target!, n.id); a.progress = clamp((100 - r.resentment) / 100 * 0.5 + r.affection / 200, 0, 1); if (r.resentment < 12 && r.affection > 55) a.status = 'achieved'; if (r.resentment > 85) { a.status = 'failed'; a.obstacles.push('they won\'t forgive'); } break; }
      case 'new_friend': { const f = Object.keys(w.npcs).find(o => o !== n.id && ['friend', 'close friend'].includes(relLabel(rel(w, n.id, o))) && opinion(rel(w, o, n.id)) > 35); if (f) { a.status = 'achieved'; a.progress = 1; remember(w, n.id, { cat: 'reflection', text: `I think ${fn(f)} is actually my friend now.`, people: [f], importance: 8, emotion: 7 }); logEvent(w, { kind: 'friendship', text: `${fn(n.id)} and ${fn(f)} have become friends.`, actors: [n.id, f], public: false, importance: 6 }); } break; }
      case 'learn_skill': if (a.progress >= 1) { a.status = 'achieved'; achieveSkill(w, n); } break;
    }
    if (a.kind === 'save_money' && a.progress >= 1) { a.status = 'achieved'; logEvent(w, { kind: 'ambition', text: `${fn(n.id)} reached a goal: ${a.label.toLowerCase()}.`, actors: [n.id], public: false, importance: 6 }); feel(w, n, 'happy', 60, a.label, 48); }
    if (a.status === 'achieved') remember(w, n.id, { cat: 'reflection', text: `I did it: ${a.label.toLowerCase()}.`, importance: 9, emotion: 8 });
    if (a.status === 'failed') { remember(w, n.id, { cat: 'reflection', text: `I have to accept it: ${a.label.toLowerCase()} isn't going to happen.`, importance: 8, emotion: -6 }); feel(w, n, 'sad', 60, a.label, 48); }
    // stall → reconsider (some people give up, some double down)
    if (a.status === 'active' && Math.abs(a.progress - before) < 0.001 && day - a.startedDay > 10 && chance(w, 0.08 * (1 - n.traits.ambition) * (0.5 + n.traits.neuroticism))) {
      a.status = 'abandoned'; remember(w, n.id, { cat: 'reflection', text: `I've let go of wanting to ${a.label.toLowerCase()}. Maybe it was never realistic.`, importance: 7, emotion: -3 });
    }
  }
  // New ambitions from circumstance (envy, success elsewhere)
  if (n.ambitions.filter(a => a.status === 'active').length === 0 && chance(w, 0.2)) {
    const pool: Ambition['kind'][] = n.partner ? ['save_money', 'respected', 'learn_skill'] : ['find_partner', 'save_money', 'respected', 'new_friend'];
    const kind = pick(w, pool);
    const target = kind === 'find_partner' ? Object.keys(w.npcs).filter(o => o !== n.id && !w.npcs[o].partner).sort((x, y) => rel(w, n.id, y).attraction - rel(w, n.id, x).attraction)[0] : undefined;
    n.ambitions.push({ id: uid(w, 'a'), kind, target, label: kind === 'find_partner' ? `Get closer to ${fn(target!)}` : kind === 'save_money' ? 'Put some money aside' : kind === 'respected' ? 'Make a mark on the village' : kind === 'learn_skill' ? 'Learn something new' : 'Make a new friend', reason: 'a fresh start', priority: 0.5, progress: 0, status: 'active', obstacles: [], strategy: 'default', startedDay: day, amount: 300 });
  }
}

function achieveSkill(w: World, n: NPC) {
  if (n.id === 'dev') { proposePlan(w, n, Object.keys(w.npcs).filter(o => o !== 'dev').concat('player'), 'gathering', (dayOf(w.t) + 2) * DAY + 19 * HOUR, 'hall', 'Dev Mistry Live at St Brigid\'s'); logEvent(w, { kind: 'plan', text: 'Posters have gone up: "Dev Mistry — Live at St Brigid\'s Hall".', actors: ['dev'], loc: 'hall', public: true, importance: 6 }); }
  else if (n.id === 'lena') { (w.locations.hall as any).mural = true; logEvent(w, { kind: 'mural', text: 'A mural of the millpond and willows has appeared across the hall\'s side wall. Lena painted it.', actors: ['lena'], loc: 'hall', public: true, importance: 7 }); for (const o of Object.keys(w.npcs)) if (o !== 'lena') nudge(w, o, 'lena', { respect: 4 }); }
  else logEvent(w, { kind: 'ambition', text: `${fn(n.id)} has got rather good at ${n.hobbies[0]}.`, actors: [n.id], public: false, importance: 4 });
}

// --- decisions --------------------------------------------------------------------------------
export function resolveDecision(w: World, d: PendingDecision, option: string, by: 'ai' | 'fallback', reason?: string) {
  if (d.resolved) return;
  if (!d.options.some(o => o.id === option)) { option = d.fallback; by = 'fallback'; } // validation: AI can only pick listed options
  d.resolved = { option, by, reason };
  const n = w.npcs[d.npc]; if (!n) return;
  if (d.kind === 'rsvp') applyRsvp(w, w.plans[d.context.planId as Id] as Plan, n.id, option);
  if (d.kind === 'rumour_response') {
    const r = w.rumours[d.context.rumourId as Id]; const teller = d.context.teller as Id;
    if (option === 'confront') {
      // they can only confront who they *believe* started it: the person who told them
      const suspect = teller; nudge(w, n.id, suspect, { resentment: 10, trust: -6 });
      remember(w, n.id, { cat: 'episodic', text: `Decided to have it out with ${fn(suspect)} about what people are saying.`, people: [suspect], importance: 6 });
      n.ambitions.push({ id: uid(w, 'a'), kind: 'reconcile', target: suspect, label: `Have it out with ${fn(suspect)}`, reason: 'the rumour', priority: 0.4, progress: 0, status: 'active', obstacles: [], strategy: 'confront', startedDay: dayOf(w.t) });
      const s = w.npcs[suspect]; if (s && s.loc === n.loc) converse(w, n, s, 'argument');
    } else if (option === 'deny') {
      for (const h of r?.hops ?? []) if (h.holder !== n.id) { const m = (w.mem[h.holder] ?? []).find(x => x.rumourId === r.id); if (m && w.npcs[h.holder]?.loc === n.loc) m.confidence *= 0.5; }
      remember(w, n.id, { cat: 'episodic', text: 'Told people straight: the rumour isn\'t true.', importance: 5 });
    } else if (option === 'withdraw') feel(w, n, 'embarrassed', 70, 'the rumour', 48);
    else remember(w, n.id, { cat: 'reflection', text: 'People will talk. I won\'t give them the satisfaction.', importance: 5 });
  }
  if (reason && by === 'ai') remember(w, n.id, { cat: 'reflection', text: reason, importance: 4, interpretation: true, private: true });
}

// --- tick & advance ---------------------------------------------------------------------------
export function tick(w: World, playerOnline: boolean) {
  (w as any)._playerOnline = playerOnline;
  w.t += TICK;
  const mod = w.t % DAY;
  if (w.t % HOUR === 0) hourly(w);
  if (mod === 3 * HOUR) daily(w);
  for (const d of w.pending) if (!d.resolved && w.t >= d.deadline) { resolveDecision(w, d, d.fallback, 'fallback'); w.ai.fallbacks++; }
  for (const p of Object.values(w.plans)) {
    if (p.status === 'planned' && w.t >= p.t) p.status = 'happening';
    if (p.status === 'happening' && w.t >= p.t + p.dur) finishPlan(w, p);
    if (p.status === 'happening' && playerOnline && w.player.loc === p.loc && !p.attended.includes('player')) p.attended.push('player');
  }
  for (const n of Object.values(w.npcs)) {
    needsTick(w, n);
    // re-plan when activity ends, or when something more urgent comes up (interrupts)
    const urgent = n.activity.kind !== 'sleep' && n.activity.kind !== 'attend' && (n.needs.hunger < 12 || Object.values(w.plans).some(p => (p.host === n.id || p.rsvp[n.id] === 'yes') && p.status !== 'done' && Math.abs(p.t - w.t) < TICK && n.activity.planId !== p.id));
    if (w.t >= n.activity.until || urgent) startActivity(w, n, choose(w, n));
  }
  encounters(w);
  if (playerOnline) playerEncounters(w);
  delete (w as any)._playerOnline;
}

// Advance the world to a target game-time. This IS the offline simulation: every tick runs.
export function advance(w: World, toT: number, playerOnline = false, maxTicks = 6 * 6 * 24 * 60) {
  let n = 0;
  while (w.t + TICK <= toT && n < maxTicks) { tick(w, playerOnline); n++; }
  return n;
}

export { recall, mood };
