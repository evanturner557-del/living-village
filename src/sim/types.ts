// Canonical world-state types. The simulation engine is the ONLY writer of these.

export type Id = string;

export type LocKind =
  | 'square' | 'cafe' | 'shop' | 'bakery' | 'home' | 'garden' | 'park'
  | 'river' | 'woods' | 'hall' | 'workshop' | 'farm' | 'busstop' | 'hidden';

export interface Location {
  id: Id; name: string; kind: LocKind;
  x: number; y: number; w: number; h: number; // map rect (world units)
  open?: [number, number];   // opening hours [from,to) in game hours
  owner?: Id;                // business owner npc
  status: 'open' | 'closed' | 'vacant';
  condition: number;         // 0..100 (garden upkeep, building tidiness)
  stock?: number;            // business stock units
  revenue7d?: number[];      // rolling daily revenue
  public: boolean;           // homes are private
}

export interface Traits {
  openness: number; conscientiousness: number; extraversion: number;
  agreeableness: number; neuroticism: number;
  gossip: number; jealousy: number; loyalty: number; ambition: number;
  impulsive: number; trustProp: number; conflictAvoid: number; empathy: number;
  humour: number;
}

export interface Needs { hunger: number; energy: number; social: number; fun: number; purpose: number }

export type EmotionKind =
  | 'happy' | 'sad' | 'frustrated' | 'excited' | 'lonely' | 'embarrassed'
  | 'anxious' | 'jealous' | 'curious' | 'relaxed' | 'angry' | 'grateful' | 'hopeful';

export interface Emotion { kind: EmotionKind; intensity: number; cause: string; until: number }

export type AmbitionKind =
  | 'save_money' | 'find_partner' | 'reconcile' | 'respected' | 'open_business'
  | 'learn_skill' | 'win_show' | 'keep_business' | 'avoid' | 'new_friend';

export interface Ambition {
  id: Id; kind: AmbitionKind; label: string; reason: string;
  target?: Id; amount?: number; priority: number; progress: number;
  status: 'active' | 'achieved' | 'abandoned' | 'failed';
  obstacles: string[]; strategy: string; startedDay: number; deadlineDay?: number;
}

export interface Secret { id: Id; text: string; about: Id[]; knownBy: Id[] }

export interface Voice {
  style: string;            // prompt descriptor
  length: 'short' | 'medium' | 'long';
  openers: string[]; fillers: string[]; signoffs: string[];
}

export interface Appearance { skin: string; hair: string; hairStyle: number; shirt: string; trousers: string; hat?: string; glasses?: boolean; height: number }

export type ActKind =
  | 'sleep' | 'eat' | 'work' | 'socialise' | 'visit' | 'hobby' | 'shop'
  | 'walk' | 'attend' | 'rest' | 'pursue' | 'tend' | 'avoid' | 'home';

export interface Activity { kind: ActKind; loc: Id; until: number; label: string; with?: Id; planId?: Id }

export interface NPC {
  id: Id; name: string; age: number; occupation: string; home: Id; work?: Id;
  workHours?: [number, number]; workDays?: number[]; // 0=Mon
  appearance: Appearance; bio: string; education: string; family: string[];
  values: string[]; fears: string[]; likes: string[]; dislikes: string[]; hobbies: string[]; skills: Record<string, number>;
  moral: string; worries: string[];
  traits: Traits; needs: Needs; money: number;
  emotions: Emotion[]; ambitions: Ambition[]; secrets: Secret[]; voice: Voice;
  activity: Activity; loc: Id; partner?: Id; ex?: Id[];
  lastTold: Record<Id, number>; // rumourId|memId -> time told (to anyone), anti-repetition
  told: Record<string, true>;   // `${listener}:${rumourId}` already told
  alive: true;
}

// Directed relationship: how `a` sees `b`.
export interface Rel {
  trust: number; affection: number; respect: number; familiarity: number;
  attraction: number; resentment: number; jealousy: number; suspicion: number;
  last: number; count: number; tags: string[]; // family, colleague, neighbour, partner, ex
}

export type MemCat = 'episodic' | 'social' | 'emotional' | 'semantic' | 'reflection';
export type MemSource = 'witnessed' | 'experienced' | 'heard' | 'inferred';

export interface Memory {
  id: Id; owner: Id; t: number; cat: MemCat; text: string;
  people: Id[]; loc?: Id; emotion: number; importance: number; confidence: number;
  source: MemSource; heardFrom?: Id; private: boolean; interpretation: boolean;
  factId?: Id; rumourId?: Id; recalls: number; lastRecall: number; tags: string[];
  strength: number; // decays; forgotten when < threshold (unless importance high)
}

// Ground truth record of something that happened.
export interface Fact {
  id: Id; t: number; kind: string; actors: Id[]; loc: Id; text: string; witnesses: Id[]; public: boolean;
}

export interface RumourHop { holder: Id; from: Id | null; at: number; level: number; confidence: number; distorted: boolean }
export interface Rumour {
  id: Id; factId: Id; kind: string; subjects: Id[]; origin: Id; t: number;
  hops: RumourHop[]; subjectKnows: Id[];
}

export interface Plan {
  id: Id; kind: 'meetup' | 'date' | 'gathering' | 'apology' | 'opening';
  host: Id; invitees: Id[]; rsvp: Record<Id, 'yes' | 'no' | 'pending'>;
  loc: Id; t: number; dur: number; status: 'planned' | 'happening' | 'done' | 'cancelled';
  attended: Id[]; title: string;
}

export interface LogEvent { id: Id; t: number; kind: string; text: string; actors: Id[]; loc?: Id; public: boolean; importance: number }

export interface PendingDecision {
  id: Id; npc: Id; t: number; deadline: number; kind: string; prompt: string;
  options: { id: string; label: string }[]; fallback: string; context: Record<string, unknown>;
  resolved?: { option: string; by: 'ai' | 'fallback'; reason?: string };
}

export interface PlayerState {
  id: 'player'; name: string; loc: Id; money: number; joinedT: number;
  lastVisitT: number; promises: { planId: Id; npc: Id; made: number; kept?: boolean }[];
  inventory: Record<string, number>;
}

export interface AiStats {
  calls: number; failures: number; retries: number; tokensIn: number; tokensOut: number; costUsd: number;
  byNpc: Record<Id, number>; byDay: Record<string, number>; fallbacks: number; lastError?: string;
}

export interface World {
  schema: 3; seed: number; rng: number; t: number; // game minutes since start
  realAnchor: number;   // real ms corresponding to game time `t`
  weather: { kind: 'clear' | 'cloudy' | 'rain' | 'storm'; until: number; temp: number };
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  locations: Record<Id, Location>;
  npcs: Record<Id, NPC>;
  rels: Record<string, Rel>; // key `${a}>${b}`
  mem: Record<Id, Memory[]>; // includes 'player'
  facts: Record<Id, Fact>;
  rumours: Record<Id, Rumour>;
  plans: Record<Id, Plan>;
  log: LogEvent[];
  pending: PendingDecision[];
  convo: { t: number; loc: Id; a: Id; b: Id; lines: { who: Id; text: string }[] }[]; // recent dialogue (presentation)
  player: PlayerState;
  ai: AiStats;
  seq: number;
}

export const MIN = 1, HOUR = 60, DAY = 1440;
export const TICK = 10; // game minutes per tick
export const TIME_SCALE = 12; // game minutes per real minute (a village day = 2 real hours)
