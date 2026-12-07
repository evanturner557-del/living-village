import type { World, Id, NPC, Memory, PendingDecision } from '../sim/types';
import { DAY, HOUR, TICK, TIME_SCALE } from '../sim/types';
import { createWorld } from '../sim/world';
import { tick, advance, resolveDecision } from '../sim/engine';
import { rel, opinion, relLabel, stamp, clock, hourOf, DAYS, weekday, dayOf } from '../sim/util';
import { talkContext, fallbackReply, applyTalk, classifyTone, canTalk, giveGift, helpNpc, respondInvite, passOnRumour, movePlayer, oddJob, buyFood, type Tone } from '../sim/player';
import { recall } from '../sim/memory';
import { fn } from '../sim/dialogue';
import { Renderer, portrait } from './render';
import { net } from './net';
import { Ambience } from './audio';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const DEBUG = new URLSearchParams(location.search).has('debug');
const OFFLINE_CAP = 30 * DAY;

let w: World; let token = ''; let selected: Id | null = null; let sheetMode: string | null = null;
let fast = false; let gameClock = 0; let lastFrame = performance.now(); let lastSave = Date.now(); let dirty = false;
const transcripts: Record<Id, { me: boolean; text: string }[]> = {};
const aiBusy = new Set<string>(); let aiAvailable = true; let aiNote = '';
const renderer = new Renderer($('game') as HTMLCanvasElement);
const ambience = new Ambience();
let seenConvo = 0; let draft = '';

function toast(msg: string, ms = 3200) { const t = $('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout((t as any)._h); (t as any)._h = setTimeout(() => (t.style.display = 'none'), ms); }
function modal(html: string) { $('card').innerHTML = html; $('modal').classList.add('open'); }
function closeModal() { $('modal').classList.remove('open'); }

// ---------------- boot ----------------
async function boot() {
  const qs = new URLSearchParams(location.search);
  token = qs.get('w') ?? localStorage.getItem('lv:token') ?? '';
  if (qs.get('w')) { localStorage.setItem('lv:token', token); history.replaceState(null, '', location.pathname + (DEBUG ? '?debug' : '')); }
  let loaded: World | null = null;
  if (token) { modal('<h1>Little Wending</h1><p class="muted">Finding your village…</p>'); loaded = await net.load(token); }
  if (!loaded) return intro();
  w = loaded;
  await catchUp();
  start();
}

function intro() {
  modal(`<h1>Little Wending</h1>
  <p>A small village of twelve people with their own lives, worries, friendships and grudges. They were here before you, and they'll carry on whether you're watching or not.</p>
  <p class="muted">You arrive on the morning bus as a newcomer. Nobody is obliged to like you. Some people have far more interesting relationships with each other than with you. Close the tab and come back later: whatever happened while you were gone really happened.</p>
  <div class="row"><input type="text" id="pname" maxlength="24" placeholder="Your name" value="Ev" /></div>
  <div class="row"><button class="primary" id="arrive">Step off the bus</button></div>`);
  $('arrive').onclick = async () => {
    const name = ($('pname') as HTMLInputElement).value.trim() || 'Newcomer';
    token = crypto.randomUUID(); localStorage.setItem('lv:token', token);
    w = createWorld((Math.random() * 2 ** 31) | 0, Date.now(), name);
    // the village has already been living for a while before you arrive
    tick(w, true);
    await net.create(token, name, w);
    closeModal(); start();
    setTimeout(() => toast('Tap a place to walk there. Tap a person to talk. They might not want to.', 6000), 800);
  };
}

async function catchUp() {
  const elapsed = Math.floor(((Date.now() - w.realAnchor) / 60000) * TIME_SCALE);
  if (elapsed >= TICK) {
    const target = w.t + Math.min(elapsed, OFFLINE_CAP);
    await simulateAway(target, true);
  } else closeModal();
}

// Real simulation of the absence, chunked so the page stays responsive.
async function simulateAway(target: number, returning: boolean) {
  const fromT = w.t; const logFrom = w.log.length ? w.log[w.log.length - 1].id : '';
  const promisesBefore = w.player.promises.filter(p => p.kept === undefined).length;
  modal(`<h1>Time passes…</h1><p class="muted" id="prog">The village carries on.</p>`);
  while (w.t + TICK <= target) {
    advance(w, Math.min(target, w.t + DAY), false);
    $('prog') && ($('prog').textContent = `${stamp(w.t)} — ${Math.round(((w.t - fromT) / Math.max(1, target - fromT)) * 100)}%`);
    await new Promise(r => setTimeout(r, 0));
  }
  w.realAnchor = Date.now(); w.player.lastVisitT = w.t;
  dirty = true; await save();
  const idx = w.log.findIndex(e => e.id === logFrom);
  const news = w.log.slice(idx + 1).filter(e => e.public && e.kind !== 'arrival');
  const broken = w.player.promises.filter(p => p.kept === false && p.made >= fromT - 7 * DAY).slice(-3);
  const days = (w.t - fromT) / DAY;
  const span = days >= 1 ? `${days.toFixed(days < 3 ? 1 : 0)} days` : `${Math.round((w.t - fromT) / HOUR)} hours`;
  modal(`<h1>${returning ? 'Welcome back' : 'You return'}</h1>
    <p class="muted">You were away ${span}. It's ${stamp(w.t)}.</p>
    ${news.length ? `<h3>On the noticeboard</h3>${news.slice(-10).map(e => `<div class="entry"><time>${stamp(e.t)}</time>${esc(e.text)}</div>`).join('')}` : '<p>Nothing on the noticeboard. Whatever happened, happened behind closed doors.</p>'}
    ${broken.length && promisesBefore ? `<h3>You missed things you'd promised</h3>${broken.map(p => `<div class="entry">${esc(fn(p.npc))} was expecting you.</div>`).join('')}` : ''}
    <p class="muted">People have had ${span} of their own lives. You'll only find out the rest by talking to them.</p>
    <div class="row"><button class="primary" id="ok">Walk into the village</button></div>`);
  $('ok').onclick = closeModal;
}

function start() {
  gameClock = w.t; w.realAnchor = Date.now();
  seenConvo = w.convo.length;
  wireUi(); requestAnimationFrame(loop);
  if (DEBUG) (window as any).__lv = { get w() { return w; }, renderer, talk, simulateAway };
  setInterval(() => { if (dirty && Date.now() - lastSave > 20000) save(); }, 5000);
  addEventListener('pagehide', () => { w.realAnchor = Date.now(); localStorage.setItem(`lv:${token}`, JSON.stringify(w)); net.save(token, w, true); });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') { w.realAnchor = Date.now(); await save(); }
    else if ((Date.now() - w.realAnchor) / 60000 * TIME_SCALE > 3 * HOUR) await catchUp(); // came back after a while: simulate the gap
  });
}

async function save() {
  if (!w) return; lastSave = Date.now(); dirty = false;
  const res = await net.save(token, w);
  if (res === 'conflict') { toast('This village is open in another tab — reloading the latest.'); const fresh = await net.load(token); if (fresh) { w = fresh; gameClock = w.t; w.realAnchor = Date.now(); } }
}

// ---------------- main loop ----------------
function loop(now: number) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  if (w && !$('modal').classList.contains('open')) {
    gameClock += dt * (TIME_SCALE / 60) * (fast ? 30 : 1);
    let n = 0;
    while (w.t + TICK <= gameClock && n < 50) { tick(w, true); n++; dirty = true; afterTick(); }
    if (gameClock - w.t > TICK * 50) gameClock = w.t; // never spiral
    w.realAnchor = Date.now() - ((gameClock - w.t) / TIME_SCALE) * 60000;
    renderer.frame(w, now, dt, selected);
    ambience.update(w);
    hud();
  }
  requestAnimationFrame(loop);
}

function afterTick() {
  // speech bubbles for conversations the player can actually hear
  for (const c of w.convo.slice(Math.max(0, seenConvo - (w.convo.length > 40 ? 0 : 0)))) void c;
  const fresh = w.convo.filter(c => c.t === w.t && c.loc === w.player.loc);
  const now = performance.now();
  for (const c of fresh) c.lines.forEach((l, i) => renderer.bubbles.push({ who: l.who, text: l.text, until: now + 2600 * (i + 1) + 600 }));
  // AI-resolvable decisions (validated by the engine; deterministic fallback at the deadline)
  for (const d of w.pending) if (!d.resolved && !aiBusy.has(d.id) && aiAvailable) decideWithAI(d);
  if (sheetMode && w.t % 30 === 0) refreshSheet();
}

function hud() {
  const h = hourOf(w.t);
  $('clock').innerHTML = `<b>${DAYS[weekday(w.t)]}</b> · Day ${dayOf(w.t) + 1} · ${clock(w.t)} ${h >= 6 && h < 19 ? '☀' : '🌙'}`;
  $('weather').textContent = `${{ clear: '☀️', cloudy: '☁️', rain: '🌧', storm: '⛈' }[w.weather.kind]} ${w.weather.temp}°C · ${w.season}`;
  $('money').textContent = `£${Math.round(w.player.money)}${fast ? ' · ⏩' : ''}${net.online ? '' : ' · offline'}`;
}

// ---------------- AI ----------------
function npcBrief(n: NPC) {
  const mood = n.emotions.slice().sort((a, b) => b.intensity - a.intensity)[0];
  return { name: n.name, age: n.age, occupation: n.occupation, bio: n.bio, voice: n.voice.style, values: n.values.join(', '), likes: n.likes.join(', '), dislikes: n.dislikes.join(', '), mood: mood ? `${mood.kind} (${mood.cause})` : 'even', activity: n.activity.label };
}
function track(meta: any, ok: boolean) {
  const d = String(dayOf(w.t)); w.ai.byDay[d] = (w.ai.byDay[d] ?? 0) + 1;
  if (ok && meta) { w.ai.calls++; w.ai.tokensIn += meta.tokensIn ?? 0; w.ai.tokensOut += meta.tokensOut ?? 0; w.ai.costUsd += meta.cost ?? 0; w.ai.retries += meta.retries ?? 0; }
  else w.ai.failures++;
}
async function decideWithAI(d: PendingDecision) {
  aiBusy.add(d.id);
  const n = w.npcs[d.npc];
  const mems = recall(w, n.id, { people: (d.context.teller ? [d.context.teller as Id] : []).concat(w.plans[d.context.planId as Id]?.host ?? []), words: d.prompt.split(/\W+/).filter(x => x.length > 4) }, 6, false);
  const res = await net.ai('decide', { token, npc: npcBrief(n), traits: n.traits, situation: d.prompt, options: d.options, memories: mems.map(m => ({ id: m.id, text: m.text, heardFrom: m.heardFrom ? fn(m.heardFrom) : undefined })), time: stamp(w.t), weather: w.weather.kind });
  if (!res.ok) { aiAvailable = res.reason !== 'no_provider' && res.reason !== 'budget' ? aiAvailable : false; aiNote = res.reason ?? ''; track(null, false); return; }
  track(res.meta, true); w.ai.byNpc[n.id] = (w.ai.byNpc[n.id] ?? 0) + 1;
  if (!d.resolved && w.t < d.deadline + 30) resolveDecision(w, d, String(res.data?.option ?? ''), 'ai', String(res.data?.reason ?? '').slice(0, 200));
}

async function talk(id: Id, text: string) {
  const n = w.npcs[id];
  const no = canTalk(w, n); if (no) { toast(no); return; }
  (transcripts[id] ??= []).push({ me: true, text });
  refreshSheet();
  let reply = '', tone: Tone = classifyTone(text), delta = 0, shared: Memory[] = [];
  const ctx = talkContext(w, id, text);
  if (aiAvailable) {
    const vibe = `${ctx.label}; trust ${Math.round(ctx.r.trust)}/100, affection ${Math.round(ctx.r.affection)}/100, resentment ${Math.round(ctx.r.resentment)}/100. What you remember of them: ${ctx.aboutPlayer.map(m => m.text).join(' | ') || 'nothing yet — a stranger'}`;
    const res = await net.ai('talk', { token, npc: npcBrief(n), relationship: vibe, memories: ctx.mems.map(m => ({ id: m.id, text: m.text, heardFrom: m.heardFrom ? fn(m.heardFrom) : undefined })), text, time: stamp(w.t), weather: w.weather.kind });
    if (res.ok && typeof res.data?.reply === 'string') {
      track(res.meta, true); w.ai.byNpc[id] = (w.ai.byNpc[id] ?? 0) + 1;
      reply = res.data.reply.slice(0, 400);
      if (['friendly', 'neutral', 'rude', 'flirty', 'curious', 'kind'].includes(res.data.player_tone)) tone = res.data.player_tone;
      delta = Math.max(-3, Math.min(3, Number(res.data.feeling_change) || 0));
      const ids = Array.isArray(res.data.shared_memory_ids) ? res.data.shared_memory_ids.map(String) : [];
      shared = ctx.mems.filter(m => ids.includes(m.id)); // validation: only memories we actually provided
    } else { track(null, false); if (res.reason === 'no_provider' || res.reason === 'budget') { aiAvailable = false; aiNote = res.reason; } }
  }
  if (!reply) { const fb = fallbackReply(w, id, text); reply = fb.reply; shared = fb.share; w.ai.fallbacks++; }
  applyTalk(w, id, text, reply, tone, delta, shared);
  transcripts[id].push({ me: false, text: reply });
  renderer.bubbles.push({ who: id, text: reply, until: performance.now() + 5000 });
  dirty = true; refreshSheet();
}

// ---------------- UI ----------------
function wireUi() {
  const cv = $('game') as HTMLCanvasElement;
  renderer.knows = known;
  let drag: { x: number; pan: number; moved: boolean } | null = null;
  cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, pan: renderer.panX, moved: false }; });
  cv.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x; if (Math.abs(dx) > 8) drag.moved = true; if (drag.moved) { const vis = cv.width / renderer.scale; renderer.manualUntil = performance.now() + 8000; renderer.panX = Math.max(0, Math.min(1640 - vis, drag.pan - dx * Math.min(devicePixelRatio || 1, 2) / renderer.scale)); renderer.ox = -renderer.panX * renderer.scale; } });
  addEventListener('pointerup', () => setTimeout(() => (drag = null), 0));
  cv.addEventListener('click', e => {
    if (drag?.moved) return;
    const h = renderer.hit(w, e.clientX, e.clientY);
    if (h.npc) { selected = h.npc; openSheet('npc'); }
    else if (h.loc) { selected = null; openSheet('loc:' + h.loc); }
  });
  cv.addEventListener('mousemove', e => { renderer.hover = renderer.hit(w, e.clientX, e.clientY).npc ?? null; });
  $('bJournal').onclick = () => openSheet('journal:diary');
  $('bPeople').onclick = () => openSheet('people');
  $('bLeave').onclick = leaveDialog;
  $('bSound').onclick = () => { const on = ambience.toggle(); $('bSound').textContent = on ? '🔊' : '🔈'; };
  $('clock').onclick = () => { fast = !fast; toast(fast ? 'Time runs faster while you watch (⏩).' : 'Normal pace.'); };
  $('clock').style.cursor = 'pointer'; $('clock').title = 'Tap to speed up time';
  $('modal').addEventListener('click', e => { if (e.target === $('modal') && w) closeModal(); });
  if (DEBUG) { const b = document.createElement('button'); b.className = 'chip'; b.textContent = '🔧'; b.onclick = () => openSheet('debug'); document.querySelector('.bar')!.appendChild(b); }
}

function openSheet(mode: string) { sheetMode = mode; $('sheet').classList.add('open'); refreshSheet(); }
function closeSheet() { sheetMode = null; selected = null; $('sheet').classList.remove('open'); }

function vibe(n: NPC) {
  const r = rel(w, n.id, 'player'); const o = opinion(r);
  if (r.familiarity < 8) return 'Doesn\'t know you';
  if (r.resentment > 40) return 'Holds something against you';
  if (r.suspicion > 35) return 'Seems wary of you';
  if (o > 50) return 'Genuinely warm towards you';
  if (o > 32) return 'Friendly with you';
  if (o > 18) return 'Polite enough';
  return 'Cool towards you';
}
const known = (id: Id) => rel(w, id, 'player').familiarity > 6 || w.mem.player.some(m => m.people.includes(id));

function refreshSheet() {
  if (!sheetMode) return;
  const el = $('sheet');
  const head = (title: string, sub = '', img?: HTMLCanvasElement) => `<header>${img ? '<span id="pimg"></span>' : ''}<div><h2>${esc(title)}</h2><small>${sub}</small></div><button class="x" id="sx">✕</button></header>`;
  const scroll = el.querySelector('.body')?.scrollTop ?? 0;
  if (sheetMode === 'npc' && selected) {
    const n = w.npcs[selected]; const isKnown = known(n.id);
    const here = n.loc === w.player.loc;
    const visibleAct = w.locations[n.loc].kind === 'home' && !here ? 'at home' : n.activity.label;
    const facts = w.mem.player.filter(m => m.people.includes(n.id)).slice(-8).reverse();
    const others = Object.values(w.npcs).filter(o => o.id !== n.id && known(o.id));
    const rumours = w.mem.player.filter(m => (m.rumourId || m.factId) && !m.people.includes(n.id)).slice(-12);
    const invite = Object.values(w.plans).find(p => p.host === n.id && p.rsvp.player === 'pending' && p.status === 'planned');
    el.innerHTML = head(isKnown ? n.name : 'Someone you haven\'t met', `${isKnown ? esc(n.occupation) + ' · ' : ''}${esc(visibleAct)} · ${w.locations[n.loc].kind === 'home' && !here ? 'somewhere private' : esc(w.locations[n.loc].name)}`, portrait(n)) +
      `<div class="body"><p class="muted">${vibe(n)}.</p>
      ${invite ? `<div class="entry">📨 ${esc(fn(n.id))} has invited you to <b>${esc(invite.title)}</b> — ${stamp(invite.t)}. <div class="row"><button class="primary" data-inv="${invite.id}" data-a="1">I'll be there</button><button data-inv="${invite.id}" data-a="0">Can't, sorry</button></div></div>` : ''}
      ${here ? `<div class="log">${(transcripts[n.id] ?? []).slice(-12).map(t => `<div class="say ${t.me ? 'me' : 'them'}">${esc(t.text)}</div>`).join('')}</div>
      <div class="row"><input type="text" id="say" maxlength="300" placeholder="Say something to ${esc(fn(n.id))}…" /><button class="primary" id="send">Say</button></div>
      <div class="row"><button data-q="How are you?">How are you?</button><button data-q="Heard any news?">Any news?</button>
        <select id="ask"><option value="">Ask about…</option>${others.map(o => `<option>${esc(o.name.split(' ')[0])}</option>`).join('')}</select></div>
      <div class="row"><button id="gf">💐 Flowers £6</button><button id="gc">🍰 Cake £4</button><button id="hp">🤝 Offer a hand</button></div>
      ${rumours.length ? `<div class="row"><select id="rum"><option value="">Tell them something you know…</option>${rumours.map(m => `<option value="${m.id}">${esc(m.text.slice(0, 80))}</option>`).join('')}</select><button id="tell">Tell</button></div>` : ''}`
        : `<p>${esc(fn(n.id))} isn't here. <button id="goto">Walk to ${w.locations[n.loc].kind === 'home' ? 'their door' : esc(w.locations[n.loc].name)}</button></p>`}
      ${aiNote && !aiAvailable ? `<p class="muted">Conversations are using the village's built-in voices right now${aiNote === 'budget' ? ' (today\'s AI allowance is used up)' : ''}.</p>` : ''}
      <h3>What you know</h3>${facts.length ? facts.map(m => `<div class="entry"><time>${stamp(m.t)}${m.source === 'heard' ? ' · hearsay' : ''}</time>${esc(m.text)}</div>`).join('') : '<p class="muted">Nothing yet.</p>'}</div>`;
    const img = document.getElementById('pimg'); if (img) { const p = portrait(n, 28); p.style.width = p.style.height = '56px'; img.appendChild(p); }
    const say = document.getElementById('say') as HTMLInputElement | null;
    const send = () => { const v = say!.value.trim(); if (!v) return; draft = ''; say!.value = ''; talk(n.id, v); };
    if (say) { say.value = draft; say.oninput = () => (draft = say.value); say.onkeydown = e => { if (e.key === 'Enter') send(); }; if (draft) say.focus(); }
    document.getElementById('send')?.addEventListener('click', send);
    el.querySelectorAll<HTMLButtonElement>('[data-q]').forEach(b => (b.onclick = () => talk(n.id, b.dataset.q!)));
    (document.getElementById('ask') as HTMLSelectElement | null)?.addEventListener('change', e => { const v = (e.target as HTMLSelectElement).value; if (v) talk(n.id, `What do you make of ${v}?`); });
    document.getElementById('gf')?.addEventListener('click', () => act(giveGift(w, n.id, 'flowers')));
    document.getElementById('gc')?.addEventListener('click', () => act(giveGift(w, n.id, 'cake')));
    document.getElementById('hp')?.addEventListener('click', () => act(helpNpc(w, n.id)));
    document.getElementById('tell')?.addEventListener('click', () => { const v = (document.getElementById('rum') as HTMLSelectElement).value; if (v) act(passOnRumour(w, n.id, v)); });
    document.getElementById('goto')?.addEventListener('click', () => goTo(n.loc));
    el.querySelectorAll<HTMLButtonElement>('[data-inv]').forEach(b => (b.onclick = () => { act(respondInvite(w, b.dataset.inv!, b.dataset.a === '1')); }));
  } else if (sheetMode.startsWith('loc:')) {
    const l = w.locations[sheetMode.slice(4)];
    const ppl = Object.values(w.npcs).filter(n => n.loc === l.id && n.activity.kind !== 'sleep' && (l.kind !== 'home' || l.id === w.player.loc));
    const here = w.player.loc === l.id;
    const desc: Record<string, string> = { cafe: 'Steamy windows, mismatched chairs, a chalkboard of terrible puns.', shop: 'Tins in tidy rows. A radio murmurs the cricket.', bakery: 'The smell reaches the end of the lane before you do.', hall: 'Notices about choir, toddler group, and a roof fund.', garden: 'Raised beds shared by whoever turns up.', park: 'Willows, two benches and a dog-walking circuit.', river: 'Still water, a jetty, the odd heron.', woods: 'Beech and bracken. Easy to be alone here.', workshop: 'Sawdust and the smell of linseed oil.', farm: 'Mud, cows and opinions.', busstop: 'The bus comes twice a day, in theory.', square: 'The heart of the village. The noticeboard is here.', hidden: 'Few people come here. That\'s the point.', home: 'Someone\'s home. You\'d need to be invited in.' };
    el.innerHTML = head(l.name, l.status !== 'open' ? `<b style="color:#8f3f2c">${l.status}</b>` : l.open ? `Open ${l.open[0]}:00–${l.open[1]}:00` : '') +
      `<div class="body"><p>${desc[l.kind] ?? ''}</p>
      ${!here ? `<div class="row"><button class="primary" id="go">Walk here</button></div>` : '<p class="muted">You are here.</p>'}
      ${here && ['cafe', 'bakery'].includes(l.kind) ? `<div class="row"><button id="buy">Buy something to eat</button></div>` : ''}
      ${here && ['farm', 'workshop', 'cafe', 'bakery', 'shop'].includes(l.kind) ? `<div class="row"><button id="job">Ask for an hour's work</button></div>` : ''}
      <h3>${here ? 'Here now' : 'You can see'}</h3>${ppl.length ? ppl.map(n => `<div class="entry"><a href="#" data-n="${n.id}">${esc(known(n.id) ? n.name : 'Someone')}</a> — ${esc(n.activity.label)}</div>`).join('') : '<p class="muted">Nobody.</p>'}
      ${l.kind === 'square' ? `<h3>Noticeboard</h3>${w.log.filter(e => e.public).slice(-12).reverse().map(e => `<div class="entry"><time>${stamp(e.t)}</time>${esc(e.text)}</div>`).join('')}` : ''}</div>`;
    document.getElementById('go')?.addEventListener('click', () => goTo(l.id));
    document.getElementById('buy')?.addEventListener('click', () => act(buyFood(w)));
    document.getElementById('job')?.addEventListener('click', () => { const r = oddJob(w); act(r); if (r.ok) { gameClock += 60; } });
    el.querySelectorAll<HTMLAnchorElement>('[data-n]').forEach(a => (a.onclick = e => { e.preventDefault(); selected = a.dataset.n!; openSheet('npc'); }));
  } else if (sheetMode.startsWith('journal')) {
    const tab = sheetMode.split(':')[1];
    const tabs = [['diary', 'Diary'], ['invites', 'Invitations'], ['rumours', 'Hearsay'], ['board', 'Noticeboard']];
    let body = '';
    if (tab === 'diary') body = w.mem.player.filter(m => m.tags.includes('journal')).slice(-60).reverse().map(m => `<div class="entry"><time>${stamp(m.t)}</time>${esc(m.text)}</div>`).join('') || '<p class="muted">Your diary is empty. Go and meet people.</p>';
    if (tab === 'invites') {
      const ps = Object.values(w.plans).filter(p => 'player' in p.rsvp && p.status !== 'cancelled').sort((a, b) => b.t - a.t);
      body = ps.map(p => `<div class="entry"><time>${stamp(p.t)} · ${esc(w.locations[p.loc].name)}</time><b>${esc(p.title)}</b> — from ${esc(fn(p.host))}. ${p.status === 'done' ? (p.attended.includes('player') ? 'You went.' : p.rsvp.player === 'yes' ? '<b>You promised, and didn\'t go.</b>' : 'You didn\'t go.') : p.rsvp.player === 'pending' ? `<div class="row"><button class="primary" data-inv="${p.id}" data-a="1">Accept</button><button data-inv="${p.id}" data-a="0">Decline</button></div>` : p.rsvp.player === 'yes' ? 'You said you\'d go.' : 'You declined.'}</div>`).join('') || '<p class="muted">No invitations. Yet.</p>';
    }
    if (tab === 'rumours') body = w.mem.player.filter(m => m.source === 'heard' || m.rumourId).slice(-40).reverse().map(m => `<div class="entry"><time>${stamp(m.t)}${m.heardFrom ? ` · from ${esc(fn(m.heardFrom))}` : ''}</time>${esc(m.text)}</div>`).join('') || '<p class="muted">Nobody\'s told you anything juicy. You may need to earn some trust.</p>';
    if (tab === 'board') body = w.log.filter(e => e.public).slice(-60).reverse().map(e => `<div class="entry"><time>${stamp(e.t)}</time>${esc(e.text)}</div>`).join('');
    el.innerHTML = head('Journal', esc(w.player.name)) + `<div class="body"><div class="tabs">${tabs.map(([k, v]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${v}</button>`).join('')}</div>${body}
      <p class="muted" style="margin-top:16px">Your village key (to continue on another device): <a href="${location.origin + location.pathname}?w=${token}">copy this link</a>. Keep it private.</p></div>`;
    el.querySelectorAll<HTMLButtonElement>('[data-t]').forEach(b => (b.onclick = () => openSheet('journal:' + b.dataset.t)));
    el.querySelectorAll<HTMLButtonElement>('[data-inv]').forEach(b => (b.onclick = () => { act(respondInvite(w, b.dataset.inv!, b.dataset.a === '1')); }));
  } else if (sheetMode === 'people') {
    const ppl = Object.values(w.npcs);
    el.innerHTML = head('People', 'Only what you\'ve learned yourself') + `<div class="body"><canvas class="map" id="rmap" width="760" height="560"></canvas>
      ${ppl.map(n => known(n.id) ? `<div class="entry"><a href="#" data-n="${n.id}"><b>${esc(n.name)}</b></a> · ${esc(n.occupation)}<br><span class="muted">${vibe(n)}</span></div>` : `<div class="entry muted"><a href="#" data-n="${n.id}">Someone you haven't met</a> · often seen ${esc(n.work ? 'at ' + w.locations[n.work].name : 'around the village')}</div>`).join('')}</div>`;
    drawRelMap($('rmap') as HTMLCanvasElement);
    el.querySelectorAll<HTMLAnchorElement>('[data-n]').forEach(a => (a.onclick = e => { e.preventDefault(); selected = a.dataset.n!; openSheet('npc'); }));
  } else if (sheetMode === 'debug') {
    const ids = Object.keys(w.npcs);
    el.innerHTML = head('Debug (omniscient)', 'not visible to players') + `<div class="body">
      <h3>AI usage (this world)</h3><p>calls ${w.ai.calls} · failures ${w.ai.failures} · fallbacks ${w.ai.fallbacks} · retries ${w.ai.retries} · tokens ${w.ai.tokensIn}/${w.ai.tokensOut} · $${w.ai.costUsd.toFixed(4)} · per NPC ${esc(JSON.stringify(w.ai.byNpc))} · per day ${esc(JSON.stringify(w.ai.byDay))} · status: ${aiAvailable ? 'on' : 'off (' + esc(aiNote) + ')'}</p>
      <div id="glob" class="muted">loading global stats…</div>
      <h3>Relationships (row's view of column; opinion)</h3><table class="dbg"><tr><th></th>${ids.map(i => `<th>${i.slice(0, 3)}</th>`).join('')}</tr>${ids.map(a => `<tr><th>${a}</th>${ids.map(b => a === b ? '<td></td>' : `<td title="${relLabel(rel(w, a, b))}">${Math.round(opinion(rel(w, a, b)))}</td>`).join('')}</tr>`).join('')}</table>
      <h3>NPCs</h3>${ids.map(i => { const n = w.npcs[i]; return `<div class="entry"><b>${n.name}</b> £${Math.round(n.money)} · ${esc(n.activity.label)} @ ${n.loc} · needs ${Object.entries(n.needs).map(([k, v]) => k[0] + Math.round(v)).join(' ')} · ${n.emotions.map(e => e.kind + Math.round(e.intensity)).join(',')}<br>${n.ambitions.map(a => `${esc(a.label)} [${a.status} ${(a.progress * 100) | 0}%]`).join(' · ')}<br><span class="muted">${(w.mem[i] ?? []).slice(-3).map(m => esc(m.text)).join(' | ')}</span></div>`; }).join('')}
      <h3>Rumours</h3>${Object.values(w.rumours).slice(-15).map(r => `<div class="entry">${r.kind} ${r.subjects.join('+')}: ${r.hops.map(h => `${h.from ?? '★'}→${h.holder}${h.distorted ? '*' : ''}`).join(' ')}</div>`).join('')}
      <h3>Pending decisions</h3>${w.pending.slice(-10).map(d => `<div class="entry">${d.npc} ${d.kind}: ${d.resolved ? `${d.resolved.option} (${d.resolved.by}) ${esc(d.resolved.reason ?? '')}` : 'pending'}</div>`).join('')}
      <div class="row"><button id="dbgA">Fast-forward 1 day (offline)</button><button id="dbgB">Close the shop (scenario F)</button></div></div>`;
    net.aiStats().then(rows => { const g = document.getElementById('glob'); if (g) g.innerHTML = rows.length ? `<table class="dbg"><tr><th>day</th><th>worlds</th><th>calls</th><th>tok in</th><th>tok out</th><th>$</th><th>fail</th></tr>${rows.map(r => `<tr><td>${r.day}</td><td>${r.worlds}</td><td>${r.calls}</td><td>${r.tokens_in}</td><td>${r.tokens_out}</td><td>${Number(r.cost_usd).toFixed(4)}</td><td>${r.failures}</td></tr>`).join('')}</table>` : 'No AI calls recorded yet.'; });
    document.getElementById('dbgA')?.addEventListener('click', () => simulateAway(w.t + DAY, false));
    document.getElementById('dbgB')?.addEventListener('click', async () => { (await import('../sim/engine')).closeBusiness(w, 'shop', 'debug scenario'); toast('Shop closed.'); });
  }
  $('sx')?.addEventListener('click', closeSheet);
  const b = el.querySelector('.body'); if (b) b.scrollTop = scroll;
}

function act(r: { ok: boolean; error?: string; text?: string }) { toast(r.ok ? r.text ?? 'Done.' : r.error ?? 'Can\'t do that.'); dirty = true; refreshSheet(); }
function goTo(loc: Id) { const r = movePlayer(w, loc); if (!r.ok) return toast(r.error!); dirty = true; toast(`You head to ${w.locations[loc].name}.`, 1800); refreshSheet(); }

function leaveDialog() {
  modal(`<h1>Leave the village</h1><p>Catch the bus out for a while. The village won't wait for you — everything that happens while you're away is genuinely simulated.</p>
    <div class="row">${[['3 hours', 3 * HOUR], ['1 day', DAY], ['3 days', 3 * DAY], ['1 week', 7 * DAY], ['1 month', 30 * DAY]].map(([l, v]) => `<button data-v="${v}">${l}</button>`).join('')}</div>
    <p class="muted">Or simply close the tab: the clock keeps running (one village day ≈ two real hours).</p><div class="row"><button id="stay">Stay</button></div>`);
  $('stay').onclick = closeModal;
  document.querySelectorAll<HTMLButtonElement>('#card [data-v]').forEach(b => (b.onclick = async () => {
    closeSheet(); w.player.loc = 'busstop'; renderer.sprites.player && (renderer.sprites.player.visible = false);
    await simulateAway(w.t + Number(b.dataset.v), false); gameClock = w.t;
  }));
}

function drawRelMap(c: HTMLCanvasElement) {
  const g = c.getContext('2d')!; const ids = Object.keys(w.npcs).filter(known);
  const W = c.width, H = c.height; const cx = W / 2, cy = H / 2;
  const pos: Record<Id, { x: number; y: number }> = { player: { x: cx, y: cy } };
  ids.forEach((id, i) => { const a = (i / Math.max(1, ids.length)) * Math.PI * 2 - Math.PI / 2; pos[id] = { x: cx + Math.cos(a) * (W * 0.38), y: cy + Math.sin(a) * (H * 0.38) }; });
  g.clearRect(0, 0, W, H); g.lineWidth = 2;
  // edges from the player's own knowledge only
  const edges = new Map<string, string>();
  for (const m of w.mem.player) {
    const ps = m.people.filter(p => p !== 'player' && pos[p]);
    if (ps.length < 2) continue;
    const k = ps.slice(0, 2).sort().join('|');
    const kind = /argu|row|had words/i.test(m.text) ? '#c0483a' : /close|seeing|together|holding hands|carrying on/i.test(m.text) ? '#d06a9a' : /help|kind|gave/i.test(m.text) ? '#4f8a3a' : edges.get(k) ?? '#b0a080';
    edges.set(k, kind);
  }
  for (const e of w.log) if (e.public && e.actors.length === 2 && e.kind === 'couple' && pos[e.actors[0]] && pos[e.actors[1]]) edges.set(e.actors.slice().sort().join('|'), '#d06a9a');
  for (const [k, col] of edges) { const [a, b] = k.split('|'); g.strokeStyle = col; g.beginPath(); g.moveTo(pos[a].x, pos[a].y); g.lineTo(pos[b].x, pos[b].y); g.stroke(); }
  for (const id of ids) { const o = opinion(rel(w, id, 'player')); g.strokeStyle = o > 35 ? 'rgba(79,138,58,.6)' : o < 10 ? 'rgba(192,72,58,.5)' : 'rgba(150,140,120,.35)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(cx, cy); g.lineTo(pos[id].x, pos[id].y); g.stroke(); g.setLineDash([]); }
  g.font = '600 15px "Trebuchet MS"'; g.textAlign = 'center';
  for (const [id, p] of Object.entries(pos)) { g.fillStyle = id === 'player' ? '#d9a334' : '#fbf5e8'; g.strokeStyle = '#7d6a55'; g.beginPath(); g.arc(p.x, p.y, 22, 0, Math.PI * 2); g.fill(); g.stroke(); g.fillStyle = '#2f241a'; g.fillText(id === 'player' ? 'You' : fn(id), p.x, p.y + 38); }
  g.font = '12px "Trebuchet MS"'; g.fillStyle = '#7d6a55'; g.textAlign = 'left'; g.fillText('red: conflict · pink: romance · green: kindness · dashed: how they feel about you', 10, H - 10);
}

boot();
