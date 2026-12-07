// Player interaction. The player is a participant with a reputation, never the centre.
import type { World, Id, Memory, NPC } from './types';
import { rel, nudge, opinion, relLabel, chance, pick, uid, hourOf, stamp, clamp } from './util';
import { remember, recall } from './memory';
import { feel, emo, logEvent, witnessFact } from './social';
import { claimText, fn } from './dialogue';
import { FIRST_NAMES } from './data';

export type Tone = 'friendly' | 'neutral' | 'rude' | 'flirty' | 'curious' | 'kind';

export function movePlayer(w: World, loc: Id) {
  if (!w.locations[loc]) return { ok: false, error: 'No such place' };
  const l = w.locations[loc];
  if (l.kind === 'home' && !Object.values(w.npcs).some(n => n.home === loc && opinion(rel(w, n.id, 'player')) > 40 && n.loc === loc)) return { ok: false, error: 'That\'s someone\'s home. You\'d need an invitation.' };
  w.player.loc = loc;
  return { ok: true };
}

export function canTalk(w: World, n: NPC): string | null {
  if (n.loc !== w.player.loc) return `${fn(n.id)} isn't here.`;
  if (n.activity.kind === 'sleep') return `${fn(n.id)} is asleep.`;
  const r = rel(w, n.id, 'player');
  if (opinion(r) < -15 || (r.resentment > 60 && n.traits.conflictAvoid > 0.5)) return `${fn(n.id)} turns away. They don't want to talk to you.`;
  return null;
}

const mentioned = (text: string): Id[] => Object.entries(FIRST_NAMES).filter(([, f]) => new RegExp(`\\b${f}\\b`, 'i').test(text)).map(([id]) => id);

// The knowledge an NPC can legitimately use in a reply: only their own memories.
export function talkContext(w: World, npcId: Id, text: string) {
  const n = w.npcs[npcId]; const r = rel(w, npcId, 'player');
  const people = mentioned(text).filter(p => p !== npcId);
  const words = text.toLowerCase().split(/\W+/).filter(x => x.length > 3);
  const mems = recall(w, npcId, { people: people.length ? people : ['player'], words }, 6, false)
    .filter(m => !m.private || r.trust > 72) // private things need trust
    .filter(m => !(m.people.includes('player') && m.source === 'heard' && m.text.includes('people are saying')));
  const aboutPlayer = recall(w, npcId, { people: ['player'] }, 3, false).filter(m => m.people.includes('player'));
  return { n, r, people, mems, aboutPlayer, label: relLabel(r), mood: n.emotions.slice().sort((a, b) => b.intensity - a.intensity)[0] };
}

export function classifyTone(text: string): Tone {
  const t = text.toLowerCase();
  if (/\b(idiot|stupid|shut up|hate you|ugly|loser|boring|useless)\b/.test(t)) return 'rude';
  if (/\b(beautiful|gorgeous|date|kiss|cute|fancy you)\b/.test(t)) return 'flirty';
  if (/\b(thank|lovely|great|love your|kind|sorry|help you|nice to meet)\b/.test(t)) return 'kind';
  if (/\?/.test(t) || /\b(who|what|why|how|where|tell me)\b/.test(t)) return 'curious';
  if (/\b(hi|hello|hey|morning|evening|alright)\b/.test(t)) return 'friendly';
  return 'neutral';
}

// Deterministic reply when the AI is off/over budget. Built only from what the NPC knows.
export function fallbackReply(w: World, npcId: Id, text: string): { reply: string; share: Memory[] } {
  const { n, r, people, mems, mood } = talkContext(w, npcId, text);
  const v = n.voice, t = text.toLowerCase(), tone = classifyTone(text);
  const open = pick(w, v.openers);
  if (tone === 'rude') return { reply: pick(w, ['Charming.', 'There\'s no need for that.', 'Right. I\'m done here.', 'Who raised you?']), share: [] };
  if (people.length) {
    const p = people[0];
    const about = mems.find(m => m.people.includes(p));
    if (!about) return { reply: `${fn(p)}? Can't say I know much. ${pick(w, v.fillers)}, ask someone else.`, share: [] };
    const reluctant = n.traits.gossip < 0.25 && about.source === 'heard';
    if (reluctant) return { reply: `I don't really like talking about people behind their backs.`, share: [] };
    const src = about.heardFrom ? ` ${fn(about.heardFrom)} told me, anyway.` : '';
    const body = about.text.replace(/^I saw: /, 'I saw ').replace(/^I saw it myself: /, 'I saw it myself — ');
    return { reply: `${open} ${body}${src}`, share: [about] };
  }
  if (/how are you|you ok|how's it going|how are things/.test(t)) {
    if (mood && mood.intensity > 35) return { reply: `${open} ${['sad', 'lonely', 'anxious', 'frustrated', 'embarrassed', 'angry', 'jealous'].includes(mood.kind) ? `Honestly? A bit ${mood.kind}. It's ${mood.cause}.` : `Pretty ${mood.kind}, actually — ${mood.cause}.`}`, share: [] };
    return { reply: `${open} Can't complain. ${n.activity.label.charAt(0).toUpperCase() + n.activity.label.slice(1)}, as you can see.`, share: [] };
  }
  if (/news|gossip|happening|heard anything/.test(t)) {
    const g = mems.find(m => m.rumourId) ?? recall(w, npcId, { tags: ['rumour'] }, 1, false)[0];
    if (g && n.traits.gossip > 0.3 && r.trust > 35) return { reply: `${open} Well... ${g.text}`, share: [g] };
    const pub = w.log.filter(e => e.public && e.kind !== 'arrival' && w.t - e.t < 4 * 1440).at(-1);
    return { reply: pub ? `Did you hear? ${pub.text}` : 'Quiet as ever round here.', share: [] };
  }
  if (/work|job|money|help/.test(t)) {
    const a = n.ambitions.find(x => x.status === 'active');
    return { reply: a && r.trust > 40 ? `If I'm honest, I'm trying to ${a.label.toLowerCase()}. ${a.reason}.` : n.work ? `Busy at ${w.locations[n.work].name}, same as always.` : 'Oh, this and that.', share: [] };
  }
  if (tone === 'flirty') return { reply: rel(w, npcId, 'player').attraction > 40 ? 'Oh! Well... you\'re not so bad yourself.' : 'Ha. Steady on — we\'ve only just met.', share: [] };
  if (tone === 'kind') return { reply: `${pick(w, ['That\'s kind of you.', 'Aw. Thank you.', 'Well, that\'s nice to hear.'])} ${r.familiarity < 20 ? 'You\'re the new one, aren\'t you?' : ''}`, share: [] };
  const lines = [`${open} ${r.familiarity < 15 ? `I'm ${n.name.split(' ')[0]}. ${n.occupation}. You'll have seen me about.` : `Nice to see you again.`}`, `${open} ${w.weather.kind === 'rain' ? 'Grim out, isn\'t it?' : 'Not a bad day for it.'}`, `${open} I'm ${n.activity.label}. Riveting stuff.`];
  return { reply: pick(w, lines), share: [] };
}

// Apply the consequences of a conversation with the player (AI or fallback result, validated).
export function applyTalk(w: World, npcId: Id, text: string, reply: string, tone: Tone, feelingDelta: number, shared: Memory[]) {
  const n = w.npcs[npcId];
  const d = clamp(feelingDelta, -3, 3);
  const base: Record<Tone, Partial<Record<'affection' | 'trust' | 'respect' | 'familiarity' | 'attraction' | 'resentment', number>>> = {
    friendly: { affection: 2, familiarity: 3 }, neutral: { familiarity: 2 }, curious: { familiarity: 2, trust: 0.5 }, kind: { affection: 3, trust: 1, familiarity: 2 },
    rude: { affection: -6, resentment: 6, respect: -4, familiarity: 2 }, flirty: { familiarity: 2, attraction: n.traits.openness > 0.6 ? 3 : -1, affection: 1 },
  };
  nudge(w, npcId, 'player', { ...base[tone], affection: (base[tone].affection ?? 0) + d });
  rel(w, npcId, 'player').last = w.t; rel(w, npcId, 'player').count++;
  n.needs.social = clamp(n.needs.social + 8);
  const nosy = mentioned(text).filter(p => p !== npcId);
  remember(w, npcId, { cat: tone === 'rude' ? 'emotional' : 'episodic', text: tone === 'rude' ? `The newcomer was rude to me: "${text.slice(0, 80)}"` : nosy.length ? `The newcomer was asking me about ${nosy.map(fn).join(' and ')}.` : `Chatted with the newcomer. They said: "${text.slice(0, 80)}"`, people: ['player', ...nosy], loc: n.loc, importance: tone === 'rude' ? 6 : 3, emotion: tone === 'rude' ? -5 : Math.max(0, d), tags: ['player', tone] });
  if (tone === 'rude') { feel(w, n, 'angry', 40, 'the newcomer being rude', 6); witnessFact(w, 'argument', ['player', npcId], n.loc, `the newcomer being rude to ${fn(npcId)}`, { ambiguous: true, importance: 5 }); }
  remember(w, 'player', { cat: 'episodic', text: `${fn(npcId)}: "${reply.slice(0, 240)}"`, people: [npcId], loc: n.loc, importance: 3, source: 'experienced', tags: ['journal', 'talk'] });
  for (const m of shared) {
    if (m.rumourId && w.rumours[m.rumourId]) {
      const hop = w.rumours[m.rumourId].hops.filter(h => h.holder === npcId).pop();
      if (hop) w.rumours[m.rumourId].hops.push({ holder: 'player', from: npcId, at: w.t, level: hop.level, confidence: hop.confidence * 0.8, distorted: false });
    }
    remember(w, 'player', { cat: 'social', text: `${fn(npcId)} told me: ${m.text}`, people: m.people, importance: 5, source: 'heard', heardFrom: npcId, rumourId: m.rumourId, interpretation: m.interpretation || m.source === 'heard', confidence: m.confidence * 0.8, tags: ['journal', 'heard'] });
  }
}

export function giveGift(w: World, npcId: Id, item: 'flowers' | 'cake') {
  const n = w.npcs[npcId]; const why = canTalk(w, n); if (why) return { ok: false, error: why };
  const cost = item === 'flowers' ? 6 : 4; if (w.player.money < cost) return { ok: false, error: 'Not enough money.' };
  w.player.money -= cost;
  const liked = n.likes.some(l => (item === 'flowers' ? /rose|dahlia|flower|garden/ : /bak|cake|food|pierog|curry|spicy/).test(l));
  const r = rel(w, npcId, 'player');
  const odd = r.familiarity < 10 && n.traits.trustProp < 0.4; // gifts from strangers can feel strange
  nudge(w, npcId, 'player', odd ? { suspicion: 4, affection: 1 } : { affection: liked ? 7 : 4, trust: 2 });
  remember(w, npcId, { cat: 'emotional', text: `The newcomer gave me ${item}. ${liked ? 'They must have noticed I love that.' : odd ? 'Bit odd, from someone I barely know.' : 'Thoughtful.'}`, people: ['player'], importance: liked ? 6 : 4, emotion: odd ? 0 : liked ? 6 : 3, tags: ['gift'] });
  if (!odd) feel(w, n, 'grateful', liked ? 50 : 30, 'a gift from the newcomer', 24);
  return { ok: true, text: odd ? `${fn(npcId)} takes the ${item} with a puzzled look.` : liked ? `${fn(npcId)} lights up. "How did you know?"` : `${fn(npcId)} smiles. "That's kind of you."` };
}

export function helpNpc(w: World, npcId: Id) {
  const n = w.npcs[npcId]; const why = canTalk(w, n); if (why) return { ok: false, error: why };
  const k = n.activity.kind;
  if (!['work', 'tend', 'pursue', 'hobby'].includes(k)) return { ok: false, error: `${fn(npcId)} doesn't need a hand right now.` };
  if (rel(w, npcId, 'player').trust < 22) return { ok: false, error: `"I'm fine, thanks." ${fn(npcId)} doesn't know you well enough to accept help.` };
  nudge(w, npcId, 'player', { trust: 6, affection: 5, respect: 4, familiarity: 4 });
  const a = n.ambitions.find(x => x.status === 'active'); if (a && k === 'pursue') a.progress = Math.min(1, a.progress + 0.06);
  if (k === 'tend') w.locations.garden.condition = clamp(w.locations.garden.condition + 8);
  if (k === 'work' && n.work && w.locations[n.work].owner === npcId) n.money += 10;
  remember(w, npcId, { cat: 'emotional', text: `The newcomer rolled their sleeves up and helped me while I was ${n.activity.label}. Didn't ask for anything.`, people: ['player'], loc: n.loc, importance: 7, emotion: 6, tags: ['player_help'] });
  feel(w, n, 'grateful', 45, 'the newcomer helping', 48);
  witnessFact(w, 'kindness', ['player', npcId], n.loc, `the newcomer helping ${fn(npcId)}`, { importance: 4 });
  remember(w, 'player', { cat: 'episodic', text: `Helped ${fn(npcId)} (${n.activity.label}).`, people: [npcId], importance: 4, tags: ['journal'] });
  return { ok: true, text: `You spend a while helping ${fn(npcId)}. They seem genuinely grateful.` };
}

export function respondInvite(w: World, planId: Id, accept: boolean) {
  const p = w.plans[planId]; if (!p || p.status !== 'planned' || !(planId in p.rsvp ? true : 'player' in p.rsvp)) return { ok: false, error: 'No such invitation.' };
  p.rsvp.player = accept ? 'yes' : 'no';
  if (accept) { w.player.promises.push({ planId, npc: p.host, made: w.t }); nudge(w, p.host, 'player', { affection: 2 }); remember(w, p.host, { cat: 'episodic', text: `The newcomer promised to come to ${p.title}.`, people: ['player'], importance: 4, tags: ['promise'] }); }
  else nudge(w, p.host, 'player', { affection: -1 });
  remember(w, 'player', { cat: 'semantic', text: `${accept ? 'Promised to go to' : 'Declined'} ${p.title} (${stamp(p.t)}).`, people: [p.host], importance: 5, tags: ['journal', 'promise'] });
  return { ok: true };
}

export function passOnRumour(w: World, npcId: Id, memId: Id) {
  const n = w.npcs[npcId]; const why = canTalk(w, n); if (why) return { ok: false, error: why };
  const m = (w.mem.player ?? []).find(x => x.id === memId); if (!m) return { ok: false, error: 'You don\'t know that.' };
  let rumourId = m.rumourId;
  if (!rumourId && m.factId) { // player starts a rumour from something they witnessed
    const f = w.facts[m.factId];
    rumourId = uid(w, 'r');
    w.rumours[rumourId] = { id: rumourId, factId: f.id, kind: ['argument', 'closeness', 'kindness', 'noshow'].includes(f.kind) ? f.kind : 'secret', subjects: f.actors, origin: 'player', t: w.t, hops: [{ holder: 'player', from: null, at: w.t, level: 0, confidence: 1, distorted: false }], subjectKnows: [] };
    m.rumourId = rumourId;
  }
  if (!rumourId) return { ok: false, error: 'That\'s not really news.' };
  const r = w.rumours[rumourId]; const hop = r.hops.filter(h => h.holder === 'player').pop();
  if (!hop) return { ok: false, error: 'You don\'t know that.' };
  const believe = clamp(hop.confidence * (0.4 + rel(w, npcId, 'player').trust / 150), 0, 1);
  r.hops.push({ holder: npcId, from: 'player', at: w.t, level: hop.level, confidence: believe, distorted: false });
  const f = w.facts[r.factId];
  const claim = claimText(r.kind, hop.level, r.subjects[0], r.subjects[1], w.locations[f?.loc]?.name ?? 'the village', f?.text);
  const subject = r.subjects.includes(npcId);
  remember(w, npcId, { cat: 'social', text: subject ? `The newcomer told me people are saying ${claim}.` : `The newcomer told me ${claim}.`, people: [...r.subjects, 'player'], importance: subject ? 8 : 5, source: 'heard', heardFrom: 'player', rumourId, confidence: believe, interpretation: true, emotion: subject ? -6 : 0, tags: ['rumour', r.kind] });
  // Gossiping has reputational cost with people who dislike gossip, and about their friends
  const fond = r.subjects.some(s => s !== 'player' && opinion(rel(w, npcId, s)) > 45);
  nudge(w, npcId, 'player', n.traits.gossip > 0.5 && !fond ? { affection: 2, familiarity: 2 } : { respect: -4, trust: fond ? -6 : -2 });
  if (subject) { feel(w, n, 'embarrassed', 60, 'what people are saying', 24); r.subjectKnows.push(npcId); }
  return { ok: true, text: subject ? `${fn(npcId)} goes very still. "Who's saying that?"` : n.traits.gossip > 0.5 ? `${fn(npcId)}'s eyes widen. "No!"` : `${fn(npcId)} frowns. "I'd rather not hear it, to be honest."` };
}

export function oddJob(w: World) {
  const loc = w.player.loc; const h = hourOf(w.t);
  if (!['farm', 'workshop', 'cafe', 'bakery', 'shop'].includes(loc) || w.locations[loc].status !== 'open') return { ok: false, error: 'There\'s no work going here.' };
  if (h < 7 || h > 18) return { ok: false, error: 'Nobody\'s hiring at this hour.' };
  const owner = w.locations[loc].owner!; const o = w.npcs[owner];
  if (o.loc !== loc) return { ok: false, error: `${fn(owner)} isn't around to give you work.` };
  if (rel(w, owner, 'player').trust < 20) return { ok: false, error: `${fn(owner)} doesn't know you well enough to pay you.` };
  const pay = 12; w.player.money += pay; o.money -= pay * 0.5; // extra hands generate some value
  nudge(w, owner, 'player', { respect: 3, trust: 2, familiarity: 3 });
  remember(w, owner, { cat: 'episodic', text: 'The newcomer did a shift of work for me. Hard worker.', people: ['player'], importance: 4, emotion: 2 });
  return { ok: true, text: `You work an hour for ${fn(owner)} and earn £${pay}.`, minutes: 60 };
}

export function buyFood(w: World) {
  const l = w.locations[w.player.loc];
  if (!['cafe', 'bakery'].includes(l.kind) || l.status !== 'open') return { ok: false, error: 'Nothing to buy here.' };
  const price = l.kind === 'cafe' ? 4 : 3; if (w.player.money < price) return { ok: false, error: 'Not enough money.' };
  w.player.money -= price; const o = w.npcs[l.owner!]; o.money += price;
  if (o.loc === l.id) nudge(w, o.id, 'player', { familiarity: 2, affection: 1 });
  return { ok: true, text: l.kind === 'cafe' ? 'You get a tea and a toastie.' : 'You buy a warm cheese scone.' };
}

// NPCs notice the player on their own terms.
export function playerEncounters(w: World) {
  const here = Object.values(w.npcs).filter(n => n.loc === w.player.loc && n.activity.kind !== 'sleep');
  for (const n of here) {
    const r = rel(w, n.id, 'player');
    if (w.t - r.last < 240 || !chance(w, 0.08)) continue;
    let line = '';
    const grateful = recall(w, n.id, { people: ['player'], tags: ['player_help', 'gift'] }, 1, false)[0];
    const grudge = (w.mem[n.id] ?? []).find(m => m.people.includes('player') && m.emotion <= -5 && w.t - m.t < 10 * 1440);
    if (grudge && r.resentment > 25) line = pick(w, ['Oh. It\'s you.', 'Don\'t think I\'ve forgotten.', '...']);
    else if (grateful && grateful.emotion >= 5 && r.affection > 45 && chance(w, 0.35) && !(w.mem[n.id] ?? []).some(m => m.tags.includes('gave_player') && w.t - m.t < 5 * 1440)) {
      const gift = n.occupation === 'Baker' ? 'a still-warm loaf' : n.hobbies.includes('gardening') ? 'a jar of chutney from the garden' : n.id === 'tomasz' || n.id === 'wilf' ? 'a little carved wooden bird' : 'a bag of apples';
      line = `I've been meaning to give you this. For the other day. (${gift})`;
      w.player.inventory[gift] = (w.player.inventory[gift] ?? 0) + 1;
      remember(w, n.id, { cat: 'episodic', text: 'Gave the newcomer something to say thanks.', people: ['player'], importance: 4, tags: ['gave_player'] });
      remember(w, 'player', { cat: 'emotional', text: `${fn(n.id)} gave me ${gift}, unprompted — remembering when I helped.`, people: [n.id], importance: 7, emotion: 6, tags: ['journal'] });
    } else if (r.familiarity < 8 && n.traits.extraversion > 0.55) line = pick(w, ['You must be the new one! Welcome to Little Wending.', 'New face! Where are you staying?']);
    else if (opinion(r) > 40) line = pick(w, ['Hiya, you!', 'There you are.', 'Alright?']);
    else continue;
    r.last = w.t; r.familiarity = clamp(r.familiarity + 2);
    w.convo.push({ t: w.t, loc: n.loc, a: n.id, b: 'player', lines: [{ who: n.id, text: line }] });
    remember(w, 'player', { cat: 'episodic', text: `${fn(n.id)} said: "${line}"`, people: [n.id], importance: 2, tags: ['journal'] });
  }
  void emo; void logEvent;
}
