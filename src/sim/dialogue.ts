// Deterministic dialogue + rumour wording. Used when the AI provider is off, over budget,
// or for background NPC↔NPC chatter (the LLM is reserved for player-facing moments).
import type { World, NPC, Id } from './types';
import { pick, rand } from './util';
import { FIRST_NAMES } from './data';

export const fn = (id: Id) => (id === 'player' ? 'the newcomer' : FIRST_NAMES[id] ?? id);

export const RUMOUR_LEVELS: Record<string, string[]> = {
  closeness: ['{a} and {b} were having a long chat at {loc}', '{a} and {b} seem very close lately', '{a} and {b} are seeing each other', '{a} and {b} are carrying on behind everyone\'s back'],
  argument: ['{a} and {b} had words at {loc}', '{a} and {b} had a proper row', '{a} and {b} aren\'t speaking any more', '{a} practically threatened {b}'],
  money: ['{a} looked worried about money', '{a} is short of cash', '{a} is in debt', '{a}\'s about to lose everything'],
  noshow: ['{a} didn\'t turn up to meet {b}', '{a} stood {b} up', '{a} can\'t be relied on', '{a} makes promises they never keep'],
  kindness: ['{a} helped {b} out', '{a} has taken a real shine to {b}', '{a} is always round at {b}\'s', '{a} is after something from {b}'],
  secret: ['{text}', '{text} — and apparently that\'s not even the half of it', 'everyone\'s saying {text}', '{text}, and they\'ve been lying about it for years'],
  business: ['{loc} is struggling', '{loc} might close', '{loc} is closing down', '{loc} is finished'],
  couple: ['{a} and {b} are together now', '{a} and {b} are serious', '{a} and {b} are practically engaged', '{a} and {b} are getting married'],
  breakup: ['{a} and {b} have split up', '{a} dumped {b}', '{a} broke {b}\'s heart', '{a} was cheating on {b}'],
};

export function claimText(kind: string, level: number, a: Id, b: Id | undefined, loc: string, text = ''): string {
  const arr = RUMOUR_LEVELS[kind] ?? ['{text}'];
  return arr[Math.min(level, arr.length - 1)].replace('{a}', fn(a)).replace('{b}', b ? fn(b) : 'someone').replace('{loc}', loc).replace('{text}', text);
}

const SMALLTALK = [
  'Weather\'s turned, hasn\'t it?', 'Busy day?', 'You look tired.', 'Did you see the state of the bins?', 'The bus was late again.',
  'Kettle\'s been on all morning.', 'Have you tried the new loaf?', 'Lovely light this evening.', 'My knees know it\'s going to rain.',
];
const REPLIES_POS = ['Ha, true.', 'Tell me about it.', 'Same as ever.', 'Can\'t complain.', 'Go on then.', 'Fair enough.'];
const REPLIES_NEG = ['If you say so.', 'Hm.', 'I\'m busy, actually.', 'Right.', 'Whatever.', 'Not now.'];

const lineFor = (w: World, n: NPC, core: string) => {
  const v = n.voice; let s = core;
  if (rand(w) < 0.35) s = `${pick(w, v.openers)} ${s}`;
  if (v.length !== 'short' && rand(w) < 0.3) s = s.replace(/\.$/, `, ${pick(w, v.fillers)}.`);
  return s;
};

export type Topic = 'smalltalk' | 'gossip' | 'worry' | 'ambition' | 'interest' | 'argument' | 'apology' | 'invite' | 'flirt' | 'comfort' | 'secret';

export function compose(w: World, a: NPC, b: NPC, topic: Topic, warm: boolean, detail = ''): { who: Id; text: string }[] {
  const L: { who: Id; text: string }[] = [];
  const say = (n: NPC, t: string) => L.push({ who: n.id, text: lineFor(w, n, t) });
  const reply = (n: NPC) => L.push({ who: n.id, text: pick(w, warm ? REPLIES_POS : REPLIES_NEG) });
  switch (topic) {
    case 'gossip': say(a, `Did you hear? ${detail}.`); L.push({ who: b.id, text: warm ? pick(w, ['No! Really?', 'Get away.', 'I had no idea.', 'Doesn\'t surprise me.']) : 'I don\'t really go in for gossip.' }); break;
    case 'worry': say(a, `I keep thinking about ${detail}.`); L.push({ who: b.id, text: warm ? 'It\'ll work out. You want to talk about it?' : 'Everyone\'s got problems.' }); break;
    case 'ambition': say(a, `I\'ve been thinking — ${detail}.`); L.push({ who: b.id, text: warm ? 'You should go for it.' : 'Bit ambitious, isn\'t it?' }); break;
    case 'interest': say(a, `Have you been doing much ${detail} lately?`); L.push({ who: b.id, text: 'A bit! Can\'t get enough of it.' }); break;
    case 'argument': say(a, pick(w, ['You always do this.', 'I haven\'t forgotten, you know.', 'Don\'t start with me.', 'Busy avoiding me?'])); L.push({ who: b.id, text: pick(w, ['I didn\'t say that.', 'You\'re overreacting.', 'Oh, here we go.', 'Leave it.']) }); say(a, 'You didn\'t have to.'); break;
    case 'apology': say(a, `I owe you an apology. ${detail}`); L.push({ who: b.id, text: warm ? 'Thank you. That means something.' : 'Bit late for that.' }); break;
    case 'invite': say(a, `Fancy ${detail}?`); L.push({ who: b.id, text: warm ? 'Go on then, yes.' : 'I\'ll... see. Maybe.' }); break;
    case 'flirt': say(a, pick(w, ['You look nice today.', 'I was hoping I\'d bump into you.', 'Walk with me a bit?'])); L.push({ who: b.id, text: warm ? 'Oh! Well. Thank you.' : 'Ha. Right.' }); break;
    case 'comfort': say(a, 'Are you alright? You seem a bit down.'); L.push({ who: b.id, text: warm ? 'Honestly? Not really. Thanks for asking.' : 'I\'m fine.' }); break;
    case 'secret': say(a, `Keep this to yourself, but ${detail}.`); L.push({ who: b.id, text: 'I won\'t say a word.' }); break;
    default: say(a, pick(w, SMALLTALK)); reply(b);
  }
  if (rand(w) < 0.4) L.push({ who: a.id, text: pick(w, a.voice.signoffs) });
  return L;
}
