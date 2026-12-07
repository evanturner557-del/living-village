import { describe, it, expect } from 'vitest';
import { createWorld } from '../src/sim/world';
import { advance, tick, closeBusiness, resolveDecision } from '../src/sim/engine';
import { rel, relLabel, opinion } from '../src/sim/util';
import { recall, remember } from '../src/sim/memory';
import { converse, witnessFact, transmit, proposePlan } from '../src/sim/social';
import { applyTalk, fallbackReply, helpNpc, respondInvite, passOnRumour, movePlayer } from '../src/sim/player';
import type { World } from '../src/sim/types';
import { DAY, HOUR } from '../src/sim/types';

const ids = (w: World) => Object.keys(w.npcs);
const week = (seed = 7) => { const w = createWorld(seed, 0); advance(w, w.t + 7 * DAY); return w; };

describe('functional', () => {
  it('creates 12 distinct NPCs with persistent identity', () => {
    const w = createWorld(1, 0);
    expect(ids(w)).toHaveLength(12);
    expect(new Set(Object.values(w.npcs).map(n => n.voice.style)).size).toBe(12);
  });
  it('is deterministic for a seed (replayable offline progression)', () => {
    const a = week(3), b = week(3);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it('survives JSON save/load mid-simulation identically', () => {
    const a = createWorld(5, 0); advance(a, a.t + 2 * DAY);
    const b: World = JSON.parse(JSON.stringify(a));
    advance(a, a.t + 2 * DAY); advance(b, b.t + 2 * DAY);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it('advances time and runs schedules (sleep at night, work by day)', () => {
    const w = createWorld(2, 0); advance(w, w.t + 18 * HOUR); // Monday 01:00
    expect(Object.values(w.npcs).filter(n => n.activity.kind === 'sleep').length).toBeGreaterThanOrEqual(9);
    advance(w, w.t + 9 * HOUR); // Monday 10:00
    const workers = Object.values(w.npcs).filter(n => n.work && n.workDays?.includes(1));
    expect(workers.filter(n => n.activity.kind === 'work').length / workers.length).toBeGreaterThan(0.5);
  });
  it('memory retrieval prefers relevant, important memories', () => {
    const w = createWorld(1, 0);
    const top = recall(w, 'martha', { people: ['john'] }, 1)[0];
    expect(top.text).toMatch(/John laughed/);
  });
  it('relationships change gradually, never stranger→best friend in one chat', () => {
    const w = createWorld(9, 0); const before = opinion(rel(w, 'callum', 'lena'));
    w.npcs.callum.loc = w.npcs.lena.loc = 'cafe';
    converse(w, w.npcs.callum, w.npcs.lena, 'interest');
    expect(opinion(rel(w, 'callum', 'lena')) - before).toBeLessThan(8);
  });
});

describe('knowledge provenance', () => {
  it('NPCs only hold rumours through a traceable chain from a witness', () => {
    const w = week(11);
    for (const r of Object.values(w.rumours)) {
      const holders = new Set<string>();
      for (const h of r.hops) {
        if (h.from === null) expect(h.holder).toBe(r.origin);
        else expect(holders.has(h.from)).toBe(true); // teller must have held it first
        holders.add(h.holder);
      }
    }
    for (const [owner, list] of Object.entries(w.mem)) for (const m of list) if (m.rumourId && w.rumours[m.rumourId]) {
      expect(w.rumours[m.rumourId].hops.some(h => h.holder === owner)).toBe(true);
    }
  });
  it('witnesses are only people actually present', () => {
    const w = createWorld(4, 0);
    for (const id of ids(w)) w.npcs[id].loc = 'farm';
    w.npcs.rosa.loc = 'cafe'; w.npcs.rosa.activity.kind = 'socialise';
    const f = witnessFact(w, 'argument', ['john', 'martha'], 'cafe', 'test');
    expect(f.witnesses).toEqual(['rosa']);
    expect(w.mem.agnes.some(m => m.factId === f.id)).toBe(false);
  });
  it('a liar cannot transmit what they never heard', () => {
    const w = createWorld(4, 0);
    w.npcs.rosa.loc = w.npcs.john.loc = 'cafe'; w.npcs.dev.loc = 'farm';
    const f = witnessFact(w, 'closeness', ['john', 'sarah'], 'cafe', 'x', { ambiguous: true });
    const r = Object.values(w.rumours).find(r => r.factId === f.id);
    if (r) expect(transmit(w, w.npcs.dev, 'agnes', r.id)).toBeNull();
  });
});

describe('scenarios', () => {
  it('A: the missing player — the world changes over 7 days without them', () => {
    const w = createWorld(21, 0);
    const snap = JSON.stringify(w.rels);
    advance(w, w.t + 7 * DAY, false);
    expect(JSON.stringify(w.rels)).not.toBe(snap);
    expect(w.log.length).toBeGreaterThan(2);
    expect(Object.values(w.rumours).length).toBeGreaterThan(0);
    expect(w.mem.player.filter(m => m.tags.includes('journal') && !m.tags.includes('invite')).length).toBe(0); // saw nothing; only invitations through the door
  });
  it('B: broken promises are remembered by the host', () => {
    const w = createWorld(8, 0);
    const host = w.npcs.sarah; host.loc = 'square';
    const p = proposePlan(w, host, ['player'], 'meetup', w.t + 3 * HOUR, 'cafe')!;
    respondInvite(w, p.id, true);
    w.player.loc = 'farm';
    advance(w, p.t + p.dur + 20, true);
    expect(w.mem.sarah.some(m => m.tags.includes('broken_promise') && m.people.includes('player'))).toBe(true);
    expect(rel(w, 'sarah', 'player').trust).toBeLessThan(40);
    expect(w.player.promises[0].kept).toBe(false);
  });
  it('C: a rumour spreads hop by hop and can distort', () => {
    let maxHops = 0, distorted = false;
    for (const seed of [1, 2, 3, 4, 5]) { const w = week(seed); for (const r of Object.values(w.rumours)) { maxHops = Math.max(maxHops, r.hops.length); distorted ||= r.hops.some(h => h.distorted); } }
    expect(maxHops).toBeGreaterThan(2);
    expect(distorted).toBe(true);
  });
  it('D: strangers build a relationship only through repeated contact', () => {
    const w = createWorld(13, 0);
    const r0 = { ...rel(w, 'callum', 'dev') };
    for (let i = 0; i < 15; i++) { w.t += 200; w.npcs.callum.loc = w.npcs.dev.loc = 'park'; converse(w, w.npcs.callum, w.npcs.dev, 'smalltalk'); }
    expect(rel(w, 'callum', 'dev').familiarity).toBeGreaterThan(r0.familiarity + 15);
  });
  it('E: a serious conflict persists, then cools over time rather than vanishing', () => {
    const w = createWorld(14, 0);
    w.npcs.gerald.loc = w.npcs.dev.loc = 'square';
    for (let i = 0; i < 3; i++) { w.t += 200; converse(w, w.npcs.gerald, w.npcs.dev, 'argument'); }
    const hot = rel(w, 'dev', 'gerald').resentment;
    expect(hot).toBeGreaterThan(35);
    advance(w, w.t + 3 * DAY);
    const later = rel(w, 'dev', 'gerald').resentment;
    expect(later).toBeGreaterThan(10);
    expect(w.mem.dev.some(m => m.people.includes('gerald') && m.emotion <= -5)).toBe(true);
  });
  it('F: a shop closing reaches staff and customers through memory', () => {
    const w = createWorld(15, 0); advance(w, w.t + DAY);
    closeBusiness(w, 'shop', 'test');
    expect(w.locations.shop.status).toBe('closed');
    expect(w.npcs.priya.work).toBeUndefined();
    expect(w.npcs.priya.ambitions.some(a => /Find work/.test(a.label))).toBe(true);
    advance(w, w.t + 2 * DAY);
    expect(Object.values(w.npcs).some(n => n.activity.loc === 'shop')).toBe(false);
  });
  it('G: AI outage — every pending decision resolves by deterministic fallback', () => {
    const w = week(16);
    expect(w.pending.every(d => d.resolved)).toBe(true);
  });
});

describe('behavioural health (multi-seed, 14 days)', () => {
  const worlds = [31, 32, 33].map(s => { const w = createWorld(s, 0); advance(w, w.t + 14 * DAY); return w; });
  it('not everyone becomes friends, and not everyone becomes hostile', () => {
    for (const w of worlds) {
      const labels = ids(w).flatMap(a => ids(w).filter(b => b !== a).map(b => relLabel(rel(w, a, b))));
      const friendly = labels.filter(l => /friend|partner|family/.test(l)).length / labels.length;
      const hostile = labels.filter(l => /enemy|rival|avoids/.test(l)).length / labels.length;
      expect(friendly).toBeLessThan(0.5); expect(friendly).toBeGreaterThan(0.03); expect(hostile).toBeLessThan(0.25);
    }
  });
  it('nobody gets stuck and everyone stays socially alive', () => {
    for (const w of worlds) for (const n of Object.values(w.npcs)) {
      const talks = w.mem[n.id].filter(m => w.t - m.t < 7 * DAY && m.people.length > 0).length;
      expect(talks).toBeGreaterThan(0);
      expect(n.activity.until).toBeGreaterThan(w.t - 1);
    }
  });
  it('conversations are not repetitive', () => {
    for (const w of worlds) { const lines = w.convo.flatMap(c => c.lines.map(l => l.text)); expect(new Set(lines).size / lines.length).toBeGreaterThan(0.35); }
  });
  it('personalities stay distinct (activity mix differs between people)', () => {
    const w = worlds[0];
    const mix = (id: string) => w.mem[id].filter(m => m.cat !== 'semantic').length;
    expect(new Set(ids(w).map(mix)).size).toBeGreaterThan(6);
  });
  it('ambitions progress and some change state', () => {
    const states = worlds.flatMap(w => Object.values(w.npcs).flatMap(n => n.ambitions.map(a => a.status)));
    expect(states.filter(s => s !== 'active').length).toBeGreaterThan(0);
    expect(states.filter(s => s === 'active').length).toBeGreaterThan(5);
  });
  it('world state size stays bounded', () => { for (const w of worlds) expect(JSON.stringify(w).length).toBeLessThan(900_000); });
});

describe('player', () => {
  it('NPC replies only use the NPC\'s own memories', () => {
    const w = createWorld(3, 0);
    w.npcs.callum.loc = w.player.loc = 'busstop';
    const r = fallbackReply(w, 'callum', 'What do you know about Sarah?');
    for (const m of r.share) expect(m.owner).toBe('callum');
  });
  it('helping is remembered and changes reputation per-NPC', () => {
    const w = createWorld(3, 0); advance(w, w.t + 3 * HOUR, true);
    const n = Object.values(w.npcs).find(x => x.activity.kind === 'work')!;
    rel(w, n.id, 'player').trust = 40;
    movePlayer(w, n.loc);
    expect(helpNpc(w, n.id).ok).toBe(true);
    expect(w.mem[n.id].some(m => m.tags.includes('player_help'))).toBe(true);
    applyTalk(w, n.id, 'you are stupid', 'Charming.', 'rude', -3, []);
    expect(rel(w, n.id, 'player').resentment).toBeGreaterThan(0);
  });
  it('the player can start a rumour and is recorded as its origin', () => {
    const w = createWorld(6, 0);
    w.player.loc = 'cafe'; w.npcs.john.loc = w.npcs.martha.loc = w.npcs.rosa.loc = 'cafe'; (w as any)._playerOnline = true;
    const f = witnessFact(w, 'argument', ['john', 'martha'], 'cafe', 'John and Martha arguing');
    delete (w as any)._playerOnline;
    const m = w.mem.player.find(x => x.factId === f.id)!;
    expect(passOnRumour(w, 'rosa', m.id).ok).toBe(true);
    const r = Object.values(w.rumours).find(r => r.factId === f.id)!;
    expect(r.origin).toBe('player');
    expect(w.mem.rosa.some(x => x.heardFrom === 'player')).toBe(true);
  });
  it('AI decisions are validated: invalid option falls back', () => {
    const w = createWorld(2, 0);
    const p = proposePlan(w, w.npcs.john, ['martha'], 'meetup')!;
    const d = w.pending.find(x => x.kind === 'rsvp');
    if (d) { resolveDecision(w, d, 'burn_down_the_cafe', 'ai'); expect(d.resolved!.by).toBe('fallback'); expect(['yes', 'no']).toContain(p.rsvp.martha); }
  });
});
void tick; void remember;
