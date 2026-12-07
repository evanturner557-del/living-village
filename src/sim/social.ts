// Social engine: conversations, witnessing, gossip with provenance, plans, romance, conflict.
import type { World, NPC, Id, Rumour, Plan, EmotionKind, LogEvent } from './types';
import { DAY, HOUR } from './types';
import { rand, chance, pick, rel, nudge, opinion, uid, clamp, hourOf, dayOf, stamp } from './util';
import { remember, recall, knows } from './memory';
import { compose, claimText, fn, type Topic } from './dialogue';

export function feel(w: World, n: NPC, kind: EmotionKind, intensity: number, cause: string, hours = 6) {
  const e = n.emotions.find(x => x.kind === kind);
  if (e) { e.intensity = clamp(Math.max(e.intensity, intensity) + intensity * 0.2); e.cause = cause; e.until = Math.max(e.until, w.t + hours * HOUR); }
  else n.emotions.push({ kind, intensity: clamp(intensity), cause, until: w.t + hours * HOUR });
}
export const emo = (n: NPC, k: EmotionKind) => n.emotions.find(e => e.kind === k)?.intensity ?? 0;
export const mood = (n: NPC) => n.emotions.reduce((s, e) => s + (['happy', 'excited', 'relaxed', 'grateful', 'hopeful'].includes(e.kind) ? 1 : ['curious'].includes(e.kind) ? 0 : -1) * e.intensity, 0) / 100;

export function logEvent(w: World, e: Omit<LogEvent, 'id' | 't'>) {
  const ev = { id: uid(w, 'e'), t: w.t, ...e };
  w.log.push(ev);
  if (w.log.length > 600) w.log = w.log.filter(x => x.public || x.importance >= 6).slice(-500);
  return ev;
}

const locName = (w: World, id?: Id) => (id ? w.locations[id]?.name ?? id : 'somewhere');
export const present = (w: World, loc: Id) => Object.values(w.npcs).filter(n => n.loc === loc && n.activity.kind !== 'sleep');
const playerAt = (w: World, loc: Id) => w.player.loc === loc && (w as any)._playerOnline;

// Record ground truth + give witnesses a memory. Gossipy witnesses of ambiguous facts seed rumours.
export function witnessFact(w: World, kind: string, actors: Id[], loc: Id, text: string, opts: { public?: boolean; ambiguous?: boolean; rumourKind?: string; secretText?: string; importance?: number } = {}) {
  const viewers = present(w, loc).map(n => n.id).filter(id => !actors.includes(id));
  if (playerAt(w, loc) && !actors.includes('player')) viewers.push('player');
  const fact = { id: uid(w, 'f'), t: w.t, kind, actors, loc, text, witnesses: viewers, public: !!opts.public };
  w.facts[fact.id] = fact;
  for (const v of viewers) {
    const m = remember(w, v, { cat: 'episodic', text: `I saw: ${text}`, people: actors, loc, importance: opts.importance ?? 4, source: 'witnessed', factId: fact.id, tags: [kind] });
    if (opts.ambiguous && v !== 'player') {
      const viewer = w.npcs[v];
      // interpretation depends on personality: suspicious/gossipy people read more into things
      const lean = viewer.traits.gossip * 0.6 + (1 - viewer.traits.trustProp) * 0.3 + rand(w) * 0.3;
      if (lean > 0.45) {
        const rk = opts.rumourKind ?? kind;
        const r: Rumour = { id: uid(w, 'r'), factId: fact.id, kind: rk, subjects: actors, origin: v, t: w.t, hops: [{ holder: v, from: null, at: w.t, level: lean > 0.8 ? 1 : 0, confidence: 0.9, distorted: lean > 0.8 }], subjectKnows: [] };
        w.rumours[r.id] = r;
        m.rumourId = r.id; m.interpretation = lean > 0.8;
        m.text = `I saw it myself: ${claimText(rk, r.hops[0].level, actors[0], actors[1], locName(w, loc), opts.secretText)}.`;
        m.importance = Math.max(m.importance, 5);
      }
    }
    if (v === 'player') m.tags.push('journal');
  }
  return fact;
}

// --- Gossip transmission -------------------------------------------------------------------
function bestRumourToTell(w: World, a: NPC, b: NPC) {
  const cands = (w.mem[a.id] ?? []).filter(m => m.rumourId && m.strength > 0.2 && !a.told[`${b.id}:${m.rumourId}`]);
  let best: { m: (typeof cands)[0]; score: number } | null = null;
  for (const m of cands) {
    const r = w.rumours[m.rumourId!]; if (!r) continue;
    if (r.subjects.includes(b.id) && a.traits.agreeableness > 0.4) continue; // don't gossip about someone to their face (usually)
    if (r.subjects.includes(a.id)) continue;
    if (knows(w, b.id, x => x.rumourId === r.id)) { a.told[`${b.id}:${r.id}`] = true; continue; }
    // protective: loyal people don't spread rumours about close friends
    const protect = r.subjects.some(s => s !== 'player' && opinion(rel(w, a.id, s)) > 55) ? a.traits.loyalty : 0;
    const score = m.importance + (w.t - m.t < 2 * DAY ? 2 : 0) - protect * 8 + rand(w) * 2;
    if (score > 3 && (!best || score > best.score)) best = { m, score };
  }
  return best?.m;
}

export function transmit(w: World, a: NPC, listenerId: Id, rumourId: Id): string | null {
  const r = w.rumours[rumourId];
  const myHop = r.hops.filter(h => h.holder === a.id).pop();
  if (!myHop) return null; // can only pass on what you actually hold
  a.told[`${listenerId}:${rumourId}`] = true;
  const exaggerate = a.traits.gossip * 0.25 + (1 - a.traits.conscientiousness) * 0.15 + (r.subjects.some(s => rel(w, a.id, s).jealousy > 40 || rel(w, a.id, s).resentment > 40) ? 0.2 : 0);
  const distorted = rand(w) < exaggerate;
  const level = Math.min(3, myHop.level + (distorted ? 1 : 0));
  const trustInTeller = rel(w, listenerId, a.id).trust;
  const confidence = clamp(myHop.confidence * (0.45 + trustInTeller / 180), 0.05, 1);
  r.hops.push({ holder: listenerId, from: a.id, at: w.t, level, confidence, distorted });
  const fact = w.facts[r.factId];
  const claim = claimText(r.kind, level, r.subjects[0], r.subjects[1], locName(w, fact?.loc), (fact as any)?.secretText ?? fact?.text);
  const isSubject = r.subjects.includes(listenerId);
  remember(w, listenerId, {
    cat: 'social', text: isSubject ? `${fn(a.id)} told me people are saying ${claim}.` : `${fn(a.id)} told me ${claim}.`,
    people: [...r.subjects, a.id], importance: isSubject ? 8 : 4 + level, confidence, source: 'heard', heardFrom: a.id,
    interpretation: true, rumourId, emotion: isSubject ? -6 : 0, tags: ['rumour', r.kind, ...(listenerId === 'player' ? ['journal'] : [])],
  });
  if (listenerId !== 'player') reactToRumour(w, w.npcs[listenerId], r, level, confidence, a.id);
  return claim;
}

function reactToRumour(w: World, n: NPC, r: Rumour, level: number, conf: number, teller: Id) {
  const [s0, s1] = r.subjects;
  if (r.subjects.includes(n.id)) {
    if (!r.subjectKnows.includes(n.id)) r.subjectKnows.push(n.id);
    feel(w, n, n.traits.neuroticism > 0.5 ? 'embarrassed' : 'angry', 50 + level * 12, `hearing people say ${claimText(r.kind, level, s0, s1, '')}`, 24);
    nudge(w, n.id, teller, { trust: -4, resentment: 3 });
    queueDecision(w, n.id, 'rumour_response', `${fn(teller)} just told ${n.name} that people are saying "${claimText(r.kind, level, s0, s1, 'the village')}". What does ${n.name.split(' ')[0]} do?`,
      [{ id: 'confront', label: 'Find out who started it and confront them' }, { id: 'deny', label: 'Set the record straight with whoever will listen' }, { id: 'ignore', label: 'Rise above it' }, { id: 'withdraw', label: 'Keep a low profile for a while' }],
      n.traits.conflictAvoid > 0.6 ? 'withdraw' : n.traits.agreeableness < 0.4 ? 'confront' : 'deny', { rumourId: r.id, teller });
    return;
  }
  const weight = conf * (level + 1) * 6;
  // Beliefs have consequences: partners and admirers react to "closeness" rumours.
  if (r.kind === 'closeness' || r.kind === 'couple') for (const [x, y] of [[s0, s1], [s1, s0]]) {
    if (!x || !y || x === 'player' || y === 'player') continue;
    const myView = rel(w, n.id, x);
    if (w.npcs[n.id].partner === x || myView.attraction > 45) {
      nudge(w, n.id, y, { jealousy: weight, resentment: weight / 2 }); nudge(w, n.id, x, { suspicion: weight, trust: -weight / 2 });
      feel(w, n, 'jealous', 30 + weight * 3, `hearing that ${fn(x)} and ${fn(y)} are close`, 24);
    }
  }
  if (r.kind === 'argument' || r.kind === 'noshow') for (const s of r.subjects) if (s !== 'player') nudge(w, n.id, s, { respect: -weight / 3, trust: -weight / 4 });
  if (r.kind === 'kindness') nudge(w, n.id, s0, { respect: weight / 3 });
  if (s0 === 'player' && r.kind === 'noshow') nudge(w, n.id, 'player', { trust: -weight / 2 });
}

// --- Decisions (LLM-resolvable, deterministic fallback) ------------------------------------
export function queueDecision(w: World, npc: Id, kind: string, prompt: string, options: { id: string; label: string }[], fallback: string, context: Record<string, unknown>) {
  if (w.pending.some(p => p.npc === npc && p.kind === kind && !p.resolved)) return;
  w.pending.push({ id: uid(w, 'd'), npc, t: w.t, deadline: w.t + 30, kind, prompt, options, fallback, context });
}

// --- Conversations ---------------------------------------------------------------------------
const sharedLikes = (a: NPC, b: NPC) => a.likes.filter(x => b.likes.includes(x)).length + a.hobbies.filter(x => b.hobbies.includes(x)).length;

export function converse(w: World, a: NPC, b: NPC, forced?: Topic) {
  const ra = rel(w, a.id, b.id), rb = rel(w, b.id, a.id);
  const lastKey = `${[a.id, b.id].sort().join('|')}`;
  const loc = a.loc;
  // Choose topic from state, personality and memory — not at random.
  const weights: [Topic, number][] = [['smalltalk', 2]];
  const hostile = (ra.resentment > 45 || rb.resentment > 55) && (emo(a, 'angry') > 20 || a.traits.conflictAvoid < 0.5 || ra.resentment > 70);
  if (hostile) weights.push(['argument', 4 + ra.resentment / 15]);
  const rumourMem = a.traits.gossip > 0.15 ? bestRumourToTell(w, a, b) : undefined;
  if (rumourMem) weights.push(['gossip', a.traits.gossip * 8]);
  if (ra.trust > 55 && a.worries.length) weights.push(['worry', 2 + ra.trust / 30]);
  const amb = a.ambitions.find(x => x.status === 'active');
  if (amb && ra.trust > 45) weights.push(['ambition', 1.5]);
  const shared = sharedLikes(a, b); if (shared) weights.push(['interest', shared * 1.5]);
  const sadB = Math.max(emo(b, 'sad'), emo(b, 'lonely'));
  if (sadB > 30 && a.traits.empathy > 0.5 && ra.affection > 30) weights.push(['comfort', 3 + a.traits.empathy * 3]);
  const recon = a.ambitions.find(x => x.kind === 'reconcile' && x.target === b.id && x.status === 'active');
  const apologisedRecently = knows(w, a.id, m => m.tags.includes('apology') && m.people.includes(b.id) && w.t - m.t < 3 * DAY);
  if (!apologisedRecently && (recon || (rb.resentment > 35 && a.traits.agreeableness > 0.65 && knows(w, a.id, m => m.people.includes(b.id) && m.emotion < -3)))) weights.push(['apology', (recon ? 5 : 2) * (1 - a.traits.conflictAvoid * 0.7) * (ra.resentment > 30 ? 0.3 : 1)]);
  const suitor = a.ambitions.find(x => x.kind === 'find_partner' && x.target === b.id && x.status === 'active');
  if ((suitor || ra.attraction > 60) && !a.partner && !b.partner) weights.push(['flirt', suitor ? 4 : 2]);
  if (opinion(ra) > 35 && a.needs.social < 55 && !Object.values(w.plans).some(p => p.host === a.id && p.status === 'planned')) weights.push(['invite', 1 + a.traits.extraversion * 2]);
  if (ra.trust > 78 && a.secrets.some(s => !s.knownBy.includes(b.id)) && a.traits.agreeableness > 0.5) weights.push(['secret', 0.6]);
  let topic: Topic = forced ?? 'smalltalk';
  if (!forced) { const total = weights.reduce((s, x) => s + x[1], 0); let r = rand(w) * total; for (const [t, wt] of weights) { r -= wt; if (r <= 0) { topic = t; break; } } }

  // Warmth: compatibility + mood + history
  const compat = shared * 6 + (a.traits.agreeableness + b.traits.agreeableness) * 12 + (1 - Math.abs(a.traits.humour - b.traits.humour)) * 6 + opinion(rb) / 4 + mood(b) * 10 - rb.resentment / 3;
  let warm = compat + rand(w) * 25 > 30;
  let detail = '';
  const lines = () => compose(w, a, b, topic, warm, detail);
  let summaryA = '', summaryB = '', imp = 3, emoA = warm ? 2 : -2, emoB = warm ? 2 : -2;

  switch (topic) {
    case 'gossip': {
      const claim = transmit(w, a, b.id, rumourMem!.rumourId!);
      detail = claim ?? 'something'; warm = warm || b.traits.gossip > 0.4;
      summaryA = `Told ${fn(b.id)} that ${detail}.`; imp = 4; summaryB = '';
      if (b.traits.gossip < 0.2) nudge(w, b.id, a.id, { respect: -2 });
      break;
    }
    case 'worry': { detail = a.worries[0]; summaryA = `Confided in ${fn(b.id)} about ${detail}.`; summaryB = `${fn(a.id)} confided in me about ${detail}.`; if (warm) { nudge(w, a.id, b.id, { trust: 3, affection: 2 }); nudge(w, b.id, a.id, { affection: 2, trust: 2 }); } imp = 5; break; }
    case 'ambition': { detail = amb!.label.toLowerCase(); summaryA = `Told ${fn(b.id)} I want to ${detail}.`; summaryB = `${fn(a.id)} wants to ${detail}.`; if (warm) { amb!.progress = clamp(amb!.progress + 0.02, 0, 1); feel(w, a, 'hopeful', 30, `${fn(b.id)} encouraged me`); } imp = 4; break; }
    case 'interest': { detail = a.hobbies.find(h => b.hobbies.includes(h)) ?? a.likes.find(l => b.likes.includes(l)) ?? 'it'; warm = true; nudge(w, a.id, b.id, { affection: 3 }); nudge(w, b.id, a.id, { affection: 3 }); summaryA = summaryB = `Talked about ${detail} with ${'{other}'}.`; break; }
    case 'argument': {
      warm = false; emoA = -6; emoB = -6; imp = 7;
      nudge(w, a.id, b.id, { resentment: 6, affection: -4 }); nudge(w, b.id, a.id, { resentment: 7, affection: -4, trust: -3 });
      feel(w, a, 'angry', 55, `arguing with ${fn(b.id)}`, 8); feel(w, b, b.traits.neuroticism > 0.5 ? 'sad' : 'angry', 55, `arguing with ${fn(a.id)}`, 8);
      summaryA = `Had words with ${fn(b.id)} at ${locName(w, loc)}.`; summaryB = `${fn(a.id)} started on me at ${locName(w, loc)}.`;
      witnessFact(w, 'argument', [a.id, b.id], loc, `${fn(a.id)} and ${fn(b.id)} arguing at ${locName(w, loc)}`, { ambiguous: true, importance: 6 });
      break;
    }
    case 'apology': {
      const accept = rb.resentment < 70 && (b.traits.agreeableness + b.traits.empathy) / 2 + rand(w) * 0.4 > 0.6;
      warm = accept; imp = 8; detail = 'I handled things badly.';
      if (accept) {
        nudge(w, b.id, a.id, { resentment: -9, trust: 4, affection: 4 }); nudge(w, a.id, b.id, { resentment: -7, affection: 3 });
        feel(w, a, 'relaxed', 40, `making peace with ${fn(b.id)}`); feel(w, b, 'grateful', 40, `${fn(a.id)}'s apology`);
        summaryA = `Apologised to ${fn(b.id)}. They accepted. Felt a weight lift.`; summaryB = `${fn(a.id)} apologised to me. I think they meant it.`; emoA = emoB = 6;
        logEvent(w, { kind: 'reconciliation', text: `${fn(a.id)} and ${fn(b.id)} patched things up.`, actors: [a.id, b.id], loc, public: false, importance: 6 });
      } else {
        nudge(w, a.id, b.id, { affection: -2 }); feel(w, a, 'frustrated', 40, `${fn(b.id)} rejecting my apology`);
        summaryA = `Tried to apologise to ${fn(b.id)}. They weren't having it.`; summaryB = `${fn(a.id)} tried to apologise. Too little, too late.`; emoA = -5;
      }
      break;
    }
    case 'flirt': {
      const interest = rb.attraction + rb.affection / 2 + rand(w) * 30 - (b.partner ? 60 : 0);
      warm = interest > 55; imp = 7;
      if (warm) {
        nudge(w, b.id, a.id, { attraction: 6, affection: 3 }); nudge(w, a.id, b.id, { attraction: 3 });
        feel(w, a, 'excited', 50, `${fn(b.id)} smiling back`); summaryA = `Flirted with ${fn(b.id)}. They didn't hate it!`; summaryB = `${fn(a.id)} was being... sweet with me.`;
        if (suitor) { suitor.progress = clamp(suitor.progress + 0.1, 0, 1); if (suitor.progress >= 0.5 && !knows(w, a.id, m => m.tags.includes('asked_date') && w.t - m.t < 3 * DAY) && proposePlan(w, a, [b.id], 'date')) remember(w, a.id, { cat: 'episodic', text: `Asked ${fn(b.id)} out for a drink. Heart going like the clappers.`, people: [b.id], importance: 7, emotion: 4, tags: ['asked_date'] }); }
        witnessFact(w, 'closeness', [a.id, b.id], loc, `${fn(a.id)} and ${fn(b.id)} laughing together, heads close, at ${locName(w, loc)}`, { ambiguous: true, rumourKind: 'closeness' });
      } else {
        nudge(w, a.id, b.id, { attraction: -2 }); feel(w, a, 'embarrassed', 45, `${fn(b.id)} brushing me off`);
        summaryA = `Tried my luck with ${fn(b.id)}. Awkward.`; summaryB = `${fn(a.id)} was being a bit odd with me.`; emoA = -4;
        if (suitor) { suitor.obstacles.push('brushed off'); if (suitor.obstacles.length >= 3) { suitor.status = 'abandoned'; summaryA += ' I think I should give up.'; } }
      }
      break;
    }
    case 'comfort': {
      warm = true; nudge(w, b.id, a.id, { affection: 5, trust: 4 }); nudge(w, a.id, b.id, { affection: 2 });
      b.emotions = b.emotions.map(e => (e.kind === 'sad' || e.kind === 'lonely' ? { ...e, intensity: e.intensity * 0.6 } : e));
      feel(w, b, 'grateful', 35, `${fn(a.id)} checking on me`); summaryA = `Checked on ${fn(b.id)}; they were having a rough time.`; summaryB = `${fn(a.id)} noticed I was down and asked. That was kind.`; imp = 6; emoB = 5;
      break;
    }
    case 'secret': {
      const s = a.secrets.find(x => !x.knownBy.includes(b.id))!; s.knownBy.push(b.id); detail = s.text.charAt(0).toLowerCase() + s.text.slice(1).replace(/\.$/, '');
      nudge(w, b.id, a.id, { trust: 4, affection: 4 }); imp = 8;
      summaryA = `Told ${fn(b.id)} a secret: ${s.text}`; summaryB = `${fn(a.id)} trusted me with something: ${s.text}`;
      // the listener now holds it; a gossipy listener may leak it later
      if (b.traits.gossip > 0.5 && b.traits.loyalty < 0.85) {
        const f = { id: uid(w, 'f'), t: w.t, kind: 'secret', actors: [a.id], loc, text: s.text, witnesses: [b.id], public: false, secretText: detail };
        w.facts[f.id] = f as any;
        const r: Rumour = { id: uid(w, 'r'), factId: f.id, kind: 'secret', subjects: [a.id], origin: b.id, t: w.t, hops: [{ holder: b.id, from: a.id, at: w.t, level: 0, confidence: 1, distorted: false }], subjectKnows: [a.id] };
        w.rumours[r.id] = r;
        remember(w, b.id, { cat: 'social', text: `${fn(a.id)} told me: ${s.text}`, people: [a.id], importance: 7, source: 'heard', heardFrom: a.id, rumourId: r.id, private: true });
        summaryB = '';
      }
      break;
    }
    case 'invite': {
      const p = proposePlan(w, a, [b.id], 'meetup'); detail = p ? `${p.title.toLowerCase()} ${dayOf(p.t) === dayOf(w.t) ? 'later' : 'tomorrow'}` : 'a cuppa sometime';
      summaryA = `Invited ${fn(b.id)} for ${detail}.`; summaryB = `${fn(a.id)} invited me for ${detail}.`; imp = 5; break;
    }
    default: summaryA = summaryB = `Passed the time of day with {other} at ${locName(w, loc)}.`; imp = 2;
  }
  // Relationship effects common to all conversations
  nudge(w, a.id, b.id, { familiarity: 2, affection: warm ? 1.5 : -1 }); nudge(w, b.id, a.id, { familiarity: 2, affection: warm ? 1.5 : -1.5 });
  ra.last = rb.last = w.t; ra.count++; rb.count++;
  a.needs.social = clamp(a.needs.social + 14); b.needs.social = clamp(b.needs.social + 12);
  if (summaryA) remember(w, a.id, { cat: topic === 'argument' ? 'emotional' : 'episodic', text: summaryA.replace('{other}', fn(b.id)), people: [b.id], loc, emotion: emoA, importance: imp, tags: [topic] });
  if (summaryB) remember(w, b.id, { cat: topic === 'argument' ? 'emotional' : 'episodic', text: summaryB.replace('{other}', fn(a.id)), people: [a.id], loc, emotion: emoB, importance: imp, tags: [topic], private: topic === 'secret' || topic === 'worry' });
  const ls = lines();
  // "Invisible life": sensitive talk hushes if the player is right there.
  const hushed = playerAt(w, loc) && ['gossip', 'secret', 'worry', 'flirt'].includes(topic) && rand(w) < 0.6;
  w.convo.push({ t: w.t, loc, a: a.id, b: b.id, lines: hushed ? [{ who: a.id, text: '…' }, { who: b.id, text: '(they stop talking as you come closer)' }] : ls });
  if (w.convo.length > 40) w.convo.shift();
  if (playerAt(w, loc)) remember(w, 'player', {
    cat: 'episodic', text: hushed ? `${fn(a.id)} and ${fn(b.id)} went quiet when I got near.` : `Overheard ${fn(a.id)} and ${fn(b.id)}: "${ls.map(l => l.text).slice(0, 2).join(' … ')}"`,
    people: [a.id, b.id], loc, importance: topic === 'smalltalk' ? 2 : 4, source: 'witnessed', tags: ['journal', topic],
  });
  void lastKey;
  return topic;
}

// --- Plans ----------------------------------------------------------------------------------
export function proposePlan(w: World, host: NPC, invitees: Id[], kind: Plan['kind'], at?: number, locId?: Id, title?: string): Plan | null {
  if (Object.values(w.plans).some(p => p.status === 'planned' && p.host === host.id && p.kind === kind)) return null;
  const nextDay = (dayOf(w.t) + (hourOf(w.t) > 15 ? 1 : 0)) * DAY;
  const t = at ?? nextDay + (kind === 'date' ? 19 : 11 + Math.floor(rand(w) * 7)) * HOUR;
  const loc = locId ?? (kind === 'date' ? pick(w, ['cafe', 'river', 'park']) : pick(w, ['cafe', 'cafe', 'park', 'square']));
  const p: Plan = {
    id: uid(w, 'p'), kind, host: host.id, invitees, rsvp: Object.fromEntries(invitees.map(i => [i, 'pending'])), loc, t,
    dur: kind === 'gathering' ? 4 * HOUR : 90, status: 'planned', attended: [],
    title: title ?? (kind === 'date' ? 'a drink together' : kind === 'meetup' ? `a catch-up at ${w.locations[loc].name}` : 'a get-together'),
  };
  w.plans[p.id] = p;
  for (const i of invitees) {
    if (i === 'player') { remember(w, 'player', { cat: 'semantic', text: `${fn(host.id)} invited me to ${p.title} — ${stamp(p.t)} at ${w.locations[loc].name}.`, people: [host.id], importance: 6, tags: ['journal', 'invite'] }); continue; }
    const inv = w.npcs[i]; const r = rel(w, i, host.id);
    const conflicted = r.resentment > 30 || (r.trust < 30 && r.affection > 30);
    const score = opinion(r) + inv.traits.extraversion * (kind === 'gathering' ? 35 : 20) + (kind === 'date' ? r.attraction - 30 : 0) + rand(w) * 20 - (kind === 'gathering' ? 15 : 0);
    const fb = score > 35 ? 'accept' : kind !== 'gathering' && opinion(r) > 15 ? 'later' : 'decline';
    if (conflicted) queueDecision(w, i, 'rsvp', `${host.name} has invited ${inv.name} to ${p.title} (${stamp(p.t)}).`, [{ id: 'accept', label: 'Accept' }, { id: 'later', label: 'Suggest another day' }, { id: 'decline', label: 'Decline politely' }], fb, { planId: p.id });
    else applyRsvp(w, p, i, fb);
  }
  return p;
}

export function applyRsvp(w: World, p: Plan, who: Id, choice: string) {
  if (!p || p.status !== 'planned') return;
  const host = w.npcs[p.host];
  if (choice === 'accept') { p.rsvp[who] = 'yes'; remember(w, who, { cat: 'semantic', text: `Agreed to ${p.title} with ${fn(p.host)} — ${stamp(p.t)}.`, people: [p.host], importance: 5, tags: ['plan'] }); }
  else if (choice === 'later') { p.rsvp[who] = 'yes'; p.t += DAY; remember(w, p.host, { cat: 'episodic', text: `${fn(who)} said another day would suit better.`, people: [who], importance: 3 }); }
  else {
    p.rsvp[who] = 'no'; if (host) { nudge(w, p.host, who, { affection: -2 }); feel(w, host, 'sad', 20 + (p.kind === 'date' ? 30 : 0), `${fn(who)} saying no`); remember(w, p.host, { cat: 'emotional', text: `${fn(who)} turned down ${p.title}.`, people: [who], importance: p.kind === 'date' ? 7 : 4, emotion: -4 }); }
    if (p.kind === 'date') { const s = host?.ambitions.find(a => a.kind === 'find_partner' && a.target === who); if (s) { s.obstacles.push('turned down a date'); s.progress = Math.max(0, s.progress - 0.3); } }
    if (Object.values(p.rsvp).every(v => v === 'no') && p.kind !== 'gathering') p.status = 'cancelled';
  }
}

export function finishPlan(w: World, p: Plan) {
  p.status = 'done';
  const host = w.npcs[p.host];
  const came = p.attended;
  for (const [who, v] of Object.entries(p.rsvp)) {
    if (v !== 'yes' || came.includes(who) || !host) continue;
    // A promise broken. Remembered, and maybe talked about.
    nudge(w, p.host, who, { trust: -8, affection: -4, resentment: 6 });
    feel(w, host, 'frustrated', 45, `${fn(who)} not turning up`, 12);
    remember(w, p.host, { cat: 'emotional', text: `${fn(who)} said they'd come to ${p.title} and never showed.`, people: [who], loc: p.loc, importance: 7, emotion: -6, tags: ['noshow', 'broken_promise'] });
    const f = witnessFact(w, 'noshow', [who, p.host], p.loc, `${fn(who)} not turning up for ${fn(p.host)}`, { importance: 5 });
    const r: Rumour = { id: uid(w, 'r'), factId: f.id, kind: 'noshow', subjects: [who, p.host], origin: p.host, t: w.t, hops: [{ holder: p.host, from: null, at: w.t, level: 0, confidence: 1, distorted: false }], subjectKnows: [] };
    if (host.traits.gossip > 0.25 || host.traits.agreeableness < 0.5) { w.rumours[r.id] = r; (w.mem[p.host].at(-1)!).rumourId = r.id; }
    if (who === 'player') { const pr = w.player.promises.find(x => x.planId === p.id); if (pr) pr.kept = false; }
  }
  if (p.kind === 'date' && host && came.length >= 2) {
    const other = came.find(c => c !== p.host)!;
    const ob = w.npcs[other];
    if (ob) {
      const chemistry = rel(w, other, p.host).attraction + rel(w, p.host, other).attraction + rand(w) * 40;
      if (chemistry > 110 && !host.partner && !ob.partner) {
        host.partner = other; ob.partner = host.id;
        rel(w, host.id, other).tags.push('partner'); rel(w, other, host.id).tags.push('partner');
        feel(w, host, 'happy', 80, `${fn(other)}`, 72); feel(w, ob, 'happy', 70, `${fn(host.id)}`, 72);
        for (const x of [host, ob]) { const s = x.ambitions.find(a => a.kind === 'find_partner'); if (s) { s.status = 'achieved'; s.progress = 1; } remember(w, x.id, { cat: 'emotional', text: `${fn(x.id === host.id ? other : host.id)} and I are together now.`, people: [other, host.id], importance: 9, emotion: 8 }); }
        logEvent(w, { kind: 'couple', text: `${fn(host.id)} and ${fn(other)} have been seen holding hands. They're a couple.`, actors: [host.id, other], loc: p.loc, public: true, importance: 8 });
        witnessFact(w, 'couple', [host.id, other], p.loc, `${fn(host.id)} and ${fn(other)} holding hands`, { ambiguous: true, rumourKind: 'couple', public: true });
      } else {
        remember(w, host.id, { cat: 'episodic', text: `The drink with ${fn(other)} was nice. Not sure it was more than that.`, people: [other], importance: 6, emotion: 1 });
      }
    }
  }
  if (p.kind === 'gathering' && host) {
    const n = came.length;
    const success = n >= 5;
    logEvent(w, { kind: 'gathering', text: `${p.title} at ${w.locations[p.loc].name}: ${n} came.${success ? ' A good turnout.' : ' A thin crowd.'}`, actors: [p.host, ...came], loc: p.loc, public: true, importance: success ? 7 : 5 });
    for (const c of came) if (c !== p.host && c !== 'player') nudge(w, c, p.host, { respect: success ? 5 : 1, affection: 2 });
    const amb = host.ambitions.find(a => a.kind === 'respected' && a.status === 'active');
    if (amb) { amb.progress = clamp(amb.progress + (success ? 0.5 : 0.15), 0, 1); if (amb.progress >= 1) { amb.status = 'achieved'; logEvent(w, { kind: 'ambition', text: `${fn(p.host)} pulled it off — people are talking about ${p.title} for days.`, actors: [p.host], public: true, importance: 7 }); } }
    feel(w, host, success ? 'happy' : 'sad', success ? 70 : 45, p.title, 24);
    for (const [who, v] of Object.entries(p.rsvp)) if (v !== 'yes' && !came.includes(who) && who !== 'player') remember(w, p.host, { cat: 'social', text: `${fn(who)} didn't come to ${p.title}.`, people: [who], importance: 3 });
  }
  if (came.includes('player') && host) { nudge(w, p.host, 'player', { trust: 6, affection: 5 }); remember(w, p.host, { cat: 'episodic', text: `The newcomer came to ${p.title}, like they said.`, people: ['player'], importance: 6, emotion: 4 }); const pr = w.player.promises.find(x => x.planId === p.id); if (pr) pr.kept = true; }
}

export { recall };
