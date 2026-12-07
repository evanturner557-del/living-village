// Canvas presentation layer. Reads canonical state only; never invents events.
import type { World, NPC, Location, Appearance, Id } from '../sim/types';
import { hourOf } from '../sim/util';

export const WORLD_W = 1640, WORLD_H = 980;
const TAU = Math.PI * 2;

const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; };
const center = (l: Location) => ({ x: l.x + l.w / 2, y: l.y + l.h / 2 });

export interface Sprite { x: number; y: number; tx: number; ty: number; walking: boolean; phase: number; face: number; visible: boolean }
export interface Bubble { who: Id; text: string; until: number }

export const PLAYER_LOOK: Appearance = { skin: '#e9c3a0', hair: '#4a3020', hairStyle: 1, shirt: '#d9a334', trousers: '#3b5b8a', height: 1.05, glasses: true };

export class Renderer {
  cv: HTMLCanvasElement; ctx: CanvasRenderingContext2D; bg?: HTMLCanvasElement; bgKey = '';
  scale = 1; ox = 0; oy = 0; sprites: Record<Id, Sprite> = {}; bubbles: Bubble[] = []; hover: Id | null = null;
  drops: { x: number; y: number; s: number }[] = Array.from({ length: 220 }, () => ({ x: Math.random() * WORLD_W, y: Math.random() * WORLD_H, s: 0.6 + Math.random() }));
  constructor(cv: HTMLCanvasElement) { this.cv = cv; this.ctx = cv.getContext('2d')!; this.resize(); addEventListener('resize', () => this.resize()); }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const r = this.cv.getBoundingClientRect();
    this.cv.width = r.width * dpr; this.cv.height = r.height * dpr;
    const s = Math.min(r.width / WORLD_W, r.height / WORLD_H) * dpr;
    const portrait = r.height > r.width * 1.2;
    this.scale = portrait ? (r.height * dpr) / WORLD_H * 0.9 : s;
    this.ox = (this.cv.width - WORLD_W * this.scale) / 2; this.oy = (this.cv.height - WORLD_H * this.scale) / 2;
    this.panX = 0;
  }
  panX = 0; manualUntil = 0; knows: (id: Id) => boolean = () => true;
  focusOn(x: number) {
    if (performance.now() < this.manualUntil) return; // on narrow screens keep the player in view
    const vis = this.cv.width / this.scale; if (vis >= WORLD_W) { this.panX = 0; return; }
    const want = Math.max(0, Math.min(WORLD_W - vis, x - vis / 2));
    this.panX += (want - this.panX) * 0.08; this.ox = -this.panX * this.scale;
  }
  toWorld(cx: number, cy: number) { const dpr = Math.min(devicePixelRatio || 1, 2); return { x: (cx * dpr - this.ox) / this.scale, y: (cy * dpr - this.oy) / this.scale }; }

  slot(w: World, id: Id, loc: Id) {
    const l = w.locations[loc]; const k = hash(id + loc);
    if (['cafe', 'shop', 'bakery', 'hall', 'workshop'].includes(l.kind)) return { x: l.x + 20 + k * (l.w - 40), y: l.y + l.h + 14 + hash(id) * 22 };
    if (l.kind === 'river') return { x: l.x + 30 + k * (l.w - 60), y: l.y - 4 + hash(id + 'y') * 12 };
    if (l.kind === 'home') return { x: l.x + l.w / 2 + (k - 0.5) * 40, y: l.y + l.h + 12 };
    return { x: l.x + 24 + k * (l.w - 48), y: l.y + 30 + hash(id + 'y') * (l.h - 50) };
  }

  sync(w: World, dt: number) {
    const all: [Id, Id, boolean][] = Object.values(w.npcs).map(n => [n.id, n.loc, !(w.locations[n.loc].kind === 'home' && n.loc !== w.player.loc) && n.activity.kind !== 'sleep']);
    all.push(['player', w.player.loc, true]);
    for (const [id, loc, visible] of all) {
      const t = this.slot(w, id, loc);
      let s = this.sprites[id];
      if (!s) s = this.sprites[id] = { x: t.x, y: t.y, tx: t.x, ty: t.y, walking: false, phase: 0, face: 1, visible };
      s.tx = t.x; s.ty = t.y;
      const dx = s.tx - s.x, dy = s.ty - s.y, d = Math.hypot(dx, dy);
      const speed = (id === 'player' ? 170 : 85) * dt;
      if (d > 2) { s.walking = true; s.x += (dx / d) * Math.min(speed, d); s.y += (dy / d) * Math.min(speed, d); s.phase += dt * 9; s.face = dx >= 0 ? 1 : -1; s.visible = true; }
      else { s.walking = false; s.visible = visible; }
    }
  }

  private buildBg(w: World) {
    const key = `${w.season}|${w.locations.garden.condition > 50}|${(w.locations.hall as any).mural}|${(w.locations.square as any).stall}|${Object.values(w.locations).map(l => l.status).join()}`;
    if (key === this.bgKey && this.bg) return;
    this.bgKey = key;
    const c = this.bg ?? document.createElement('canvas'); c.width = WORLD_W; c.height = WORLD_H; this.bg = c;
    const g = c.getContext('2d')!;
    const grass = { autumn: ['#93a35a', '#a8a65c'], winter: ['#9fae9a', '#b9c4b4'], spring: ['#7fb85a', '#94c86a'], summer: ['#6fae4a', '#86bd55'] }[w.season];
    const grad = g.createLinearGradient(0, 0, 0, WORLD_H); grad.addColorStop(0, grass[1]); grad.addColorStop(1, grass[0]);
    g.fillStyle = grad; g.fillRect(0, 0, WORLD_W, WORLD_H);
    for (let i = 0; i < 2600; i++) { const x = hash('gx' + i) * WORLD_W, y = hash('gy' + i) * WORLD_H; g.fillStyle = `rgba(${hash('c' + i) > .5 ? '60,90,30' : '220,210,140'},${0.08 + hash('a' + i) * 0.12})`; g.fillRect(x, y, 2, 3 + hash('h' + i) * 3); }
    // paths: a minimum spanning tree between doorsteps reads like a real village lane network
    const nodes = Object.values(w.locations).map(l => ({ id: l.id, x: l.kind === 'square' ? l.x + l.w / 2 : l.x + l.w / 2, y: l.kind === 'square' ? l.y + l.h / 2 : l.y + l.h + 6, hidden: l.kind === 'hidden' }));
    const inTree = new Set([nodes.findIndex(n => n.id === 'square')]); const edges: [number, number][] = [];
    while (inTree.size < nodes.length) {
      let best: [number, number, number] = [-1, -1, Infinity];
      for (const i of inTree) for (let j = 0; j < nodes.length; j++) if (!inTree.has(j)) { const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y); if (d < best[2]) best = [i, j, d]; }
      inTree.add(best[1]); edges.push([best[0], best[1]]);
    }
    g.lineCap = 'round';
    for (const [wid, col] of [[26, '#b9a27a'], [19, '#dccb9f']] as [number, string][]) for (const [i, j] of edges) {
      const a = nodes[i], b = nodes[j]; g.strokeStyle = col; g.lineWidth = a.hidden || b.hidden ? wid * 0.45 : wid;
      g.beginPath(); g.moveTo(a.x, a.y); g.quadraticCurveTo((a.x + b.x) / 2 + (hash(a.id + b.id) - 0.5) * 60, (a.y + b.y) / 2 + (hash(b.id + a.id) - 0.5) * 60, b.x, b.y); g.stroke();
    }
    // stream along the south
    g.strokeStyle = '#6aa6c8'; g.lineWidth = 46; g.beginPath(); g.moveTo(-20, 950); g.bezierCurveTo(400, 900, 800, 980, 1060, 880); g.bezierCurveTo(1300, 820, 1500, 900, 1660, 860); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 3; g.stroke();
    for (const l of Object.values(w.locations)) this.drawLocation(g, w, l);
    // scattered trees
    for (let i = 0; i < 70; i++) {
      const x = hash('tx' + i) * WORLD_W, y = hash('ty' + i) * WORLD_H;
      if (Object.values(w.locations).some(l => x > l.x - 30 && x < l.x + l.w + 30 && y > l.y - 40 && y < l.y + l.h + 40)) continue;
      this.tree(g, x, y, 14 + hash('ts' + i) * 14, w.season);
    }
  }

  tree(g: CanvasRenderingContext2D, x: number, y: number, r: number, season: string) {
    g.fillStyle = 'rgba(0,0,0,.15)'; g.beginPath(); g.ellipse(x + 4, y + r * 0.9, r * 0.9, r * 0.35, 0, 0, TAU); g.fill();
    g.fillStyle = '#6b4a2e'; g.fillRect(x - 3, y, 6, r * 0.9);
    const cols = { autumn: ['#c8762e', '#d9a23a', '#a55a2a'], winter: ['#7d8f7a', '#9aa697', '#6c7d6a'], spring: ['#6dbb5a', '#8fd06a', '#e7a9c4'], summer: ['#3f8a3a', '#5aa548', '#2f7a34'] }[season as 'autumn']!;
    for (let k = 0; k < 4; k++) { g.fillStyle = cols[k % 3]; g.beginPath(); g.arc(x + (hash(`${x}${k}`) - 0.5) * r, y - r * 0.4 + (hash(`${y}${k}`) - 0.5) * r * 0.6, r * (0.55 + hash(`${x}${y}${k}`) * 0.3), 0, TAU); g.fill(); }
  }

  building(g: CanvasRenderingContext2D, l: Location, wall: string, roof: string, sign?: string) {
    const { x, y, w: W, h: H } = l;
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x + 6, y + 10, W, H);
    g.fillStyle = wall; g.fillRect(x, y + H * 0.35, W, H * 0.65);
    g.fillStyle = roof; g.beginPath(); g.moveTo(x - 8, y + H * 0.4); g.lineTo(x + W * 0.5, y - 6); g.lineTo(x + W + 8, y + H * 0.4); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#5b3b26'; g.fillRect(x + W / 2 - 9, y + H - 26, 18, 26);
    g.fillStyle = '#cfe6f2'; for (const fx of [0.2, 0.72]) g.fillRect(x + W * fx - 8, y + H * 0.52, 16, 14);
    if (sign) { g.font = '600 12px "Trebuchet MS", sans-serif'; const tw = g.measureText(sign).width + 12; g.fillStyle = '#f4ead2'; g.fillRect(x + W / 2 - tw / 2, y + H * 0.36, tw, 17); g.fillStyle = '#4a3423'; g.textAlign = 'center'; g.fillText(sign, x + W / 2, y + H * 0.36 + 13); }
    if (l.status === 'closed') { g.strokeStyle = '#7a2b22'; g.lineWidth = 5; g.beginPath(); g.moveTo(x + W / 2 - 16, y + H - 30); g.lineTo(x + W / 2 + 16, y + H - 4); g.moveTo(x + W / 2 + 16, y + H - 30); g.lineTo(x + W / 2 - 16, y + H - 4); g.stroke(); }
  }

  drawLocation(g: CanvasRenderingContext2D, w: World, l: Location) {
    const { x, y, w: W, h: H } = l;
    switch (l.kind) {
      case 'square': {
        g.fillStyle = '#cdbb92'; g.beginPath(); g.roundRect(x, y, W, H, 22); g.fill();
        g.strokeStyle = '#b29e75'; g.lineWidth = 2; for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(x + (W / 6) * i, y + 6); g.lineTo(x + (W / 6) * i, y + H - 6); g.stroke(); }
        const c = center(l); g.fillStyle = '#9aa5ad'; g.beginPath(); g.arc(c.x, c.y, 26, 0, TAU); g.fill(); g.fillStyle = '#7fb6d6'; g.beginPath(); g.arc(c.x, c.y, 19, 0, TAU); g.fill();
        if ((l as any).stall) { g.fillStyle = '#8a5a34'; g.fillRect(x + 16, y + 16, 60, 30); g.fillStyle = '#e0c070'; g.fillRect(x + 12, y + 10, 68, 8); }
        break;
      }
      case 'cafe': this.building(g, l, '#e8d6b8', '#3d6f68', 'The Kettle & Crow'); break;
      case 'shop': this.building(g, l, '#dcd2c0', '#7a4e3a', "Pennyworth's"); break;
      case 'bakery': this.building(g, l, '#f1dcc4', '#b5563f', 'Rise & Crumb'); break;
      case 'workshop': this.building(g, l, '#c9b08c', '#5a5a5a', 'Hollis & Nowak'); break;
      case 'hall': this.building(g, l, '#cfc6b8', '#4d4a5c', "St Brigid's Hall"); if ((l as any).mural) { const gr = g.createLinearGradient(x, 0, x + 40, 0); gr.addColorStop(0, '#6aa6c8'); gr.addColorStop(1, '#7fb85a'); g.fillStyle = gr; g.fillRect(x + 6, y + H * 0.5, 30, H * 0.4); } break;
      case 'home': this.building(g, l, ['#efe3cf', '#e2cdb0', '#d8c9c0', '#e9dccb'][Math.floor(hash(l.id) * 4)], ['#8a4a3a', '#5a6a7a', '#6a5a4a', '#7a3a3a'][Math.floor(hash(l.id + 'r') * 4)]); break;
      case 'garden': {
        const good = l.condition > 50;
        g.fillStyle = '#7a5a3a'; g.fillRect(x, y, W, H);
        for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) { g.fillStyle = good ? ['#5aa548', '#e0b040', '#c84a6a', '#5aa548'][(r + c) % 4] : '#8a8a4a'; g.beginPath(); g.arc(x + 20 + c * 32, y + 25 + r * 38, good ? 9 : 6, 0, TAU); g.fill(); }
        if (!good) for (let i = 0; i < 40; i++) { g.strokeStyle = '#6a7a3a'; g.beginPath(); g.moveTo(x + hash('w' + i) * W, y + hash('v' + i) * H); g.lineTo(x + hash('w' + i) * W + 3, y + hash('v' + i) * H - 10); g.stroke(); }
        g.strokeStyle = '#6b4a2e'; g.lineWidth = 3; g.strokeRect(x, y, W, H); break;
      }
      case 'park': {
        g.fillStyle = 'rgba(80,140,60,.35)'; g.beginPath(); g.roundRect(x, y, W, H, 40); g.fill();
        this.tree(g, x + 40, y + 50, 30, w.season); this.tree(g, x + W - 40, y + H - 50, 26, w.season);
        g.fillStyle = '#7a5434'; for (const [bx, by] of [[x + 90, y + 120], [x + 150, y + 60]]) { g.fillRect(bx, by, 40, 7); g.fillRect(bx + 3, by + 7, 4, 8); g.fillRect(bx + 33, by + 7, 4, 8); }
        break;
      }
      case 'river': { g.fillStyle = '#5e9cc0'; g.beginPath(); g.ellipse(x + W / 2, y + H / 2, W / 2, H / 2, 0, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,.2)'; g.beginPath(); g.ellipse(x + W / 2 - 30, y + H / 2 - 10, W / 4, H / 6, 0, 0, TAU); g.fill(); g.fillStyle = '#8a6a44'; g.fillRect(x + W - 70, y + H / 2 - 4, 60, 8); break; }
      case 'woods': for (let i = 0; i < 26; i++) this.tree(g, x + hash('wx' + i) * W, y + hash('wy' + i) * H, 18 + hash('wr' + i) * 16, w.season); break;
      case 'farm': {
        g.fillStyle = '#b89a58'; g.fillRect(x, y + 80, W, H - 80); g.strokeStyle = '#a08040'; g.lineWidth = 3;
        for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(x + 6, y + 92 + i * 20); g.lineTo(x + W - 6, y + 92 + i * 20); g.stroke(); }
        this.building(g, { ...l, h: 80 } as Location, '#a8443a', '#5a3a2a', 'Brook Farm'); break;
      }
      case 'busstop': g.fillStyle = '#3a5a7a'; g.fillRect(x + 10, y + 10, 70, 8); g.fillRect(x + 12, y + 18, 4, 34); g.fillRect(x + 74, y + 18, 4, 34); g.fillStyle = 'rgba(200,230,250,.6)'; g.fillRect(x + 16, y + 20, 58, 20); g.fillStyle = '#c03a2a'; g.beginPath(); g.arc(x + 85, y + 6, 7, 0, TAU); g.fill(); break;
      case 'hidden':
        if (l.id === 'folly') { g.fillStyle = '#a9a294'; g.fillRect(x + 40, y + 20, 50, 70); g.fillStyle = '#8c8577'; g.beginPath(); g.arc(x + 65, y + 22, 25, Math.PI, 0); g.fill(); g.fillStyle = '#4a4438'; g.fillRect(x + 57, y + 60, 16, 30); }
        else { for (let i = 0; i < 30; i++) { g.fillStyle = '#7a6ad0'; g.beginPath(); g.arc(x + hash('b' + i) * W, y + hash('c' + i) * H, 3, 0, TAU); g.fill(); } this.tree(g, x + W / 2, y + H / 2, 22, w.season); }
        break;
    }
    if (['park', 'garden', 'river', 'woods', 'hidden', 'busstop', 'square'].includes(l.kind)) {
      g.font = '600 12px "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.fillStyle = 'rgba(40,30,20,.75)'; g.fillText(l.name, x + W / 2, y + H + (l.kind === 'square' ? -6 : 14));
    }
  }

  person(g: CanvasRenderingContext2D, x: number, y: number, a: Appearance, s: Sprite, label?: string, highlight = false, emote?: string, zoom = 1.35) {
    g.save(); g.translate(x, y); g.scale(zoom, zoom); g.translate(-x, -y);
    const bob = s.walking ? Math.abs(Math.sin(s.phase)) * 3 : 0, k = a.height;
    g.fillStyle = 'rgba(0,0,0,.22)'; g.beginPath(); g.ellipse(x, y + 2, 10, 4, 0, 0, TAU); g.fill();
    const leg = s.walking ? Math.sin(s.phase) * 4 : 0;
    g.fillStyle = a.trousers; g.fillRect(x - 5 + leg, y - 12 * k, 4, 12 * k); g.fillRect(x + 1 - leg, y - 12 * k, 4, 12 * k);
    g.fillStyle = a.shirt; g.beginPath(); g.roundRect(x - 8, y - 28 * k - bob, 16, 18 * k, 5); g.fill();
    g.fillStyle = a.skin; g.beginPath(); g.arc(x, y - 34 * k - bob, 8, 0, TAU); g.fill();
    g.fillStyle = a.hair;
    const hy = y - 34 * k - bob;
    switch (a.hairStyle % 9) {
      case 0: g.beginPath(); g.arc(x, hy - 2, 8, Math.PI, 0); g.fill(); break;
      case 1: g.beginPath(); g.arc(x, hy - 3, 8.5, Math.PI * 1.05, -0.05); g.fill(); g.fillRect(x - 8, hy - 4, 3, 5); break;
      case 2: g.beginPath(); g.arc(x, hy - 4, 7, 0, TAU); g.fill(); g.beginPath(); g.arc(x, hy - 11, 4, 0, TAU); g.fill(); break;
      case 3: g.beginPath(); g.arc(x, hy - 1, 10, Math.PI, 0); g.fill(); g.fillRect(x - 10, hy - 1, 4, 10); g.fillRect(x + 6, hy - 1, 4, 10); break;
      case 4: g.beginPath(); g.arc(x, hy - 2, 9, Math.PI, 0); g.fill(); g.fillRect(x - 9, hy - 2, 18, 4); g.fillRect(x - 3, hy, 6, 16); break;
      case 5: g.fillRect(x - 8, hy - 3, 3, 4); g.fillRect(x + 5, hy - 3, 3, 4); break;
      case 6: for (let i = -2; i <= 2; i++) { g.beginPath(); g.arc(x + i * 3.5, hy - 7, 3.2, 0, TAU); g.fill(); } break;
      case 7: g.beginPath(); g.arc(x, hy - 2, 9, Math.PI, 0); g.fill(); g.fillRect(x + 6, hy - 2, 4, 12); break;
      case 8: g.fillRect(x - 9, hy - 9, 18, 6); g.fillRect(x - 9, hy - 3, 4, 9); g.fillRect(x + 5, hy - 3, 4, 9); break;
    }
    if (a.hat) { g.fillStyle = a.hat; g.fillRect(x - 10, hy - 8, 20, 3); g.fillRect(x - 6, hy - 14, 12, 7); }
    g.fillStyle = '#2a2020'; g.fillRect(x - 3.5 + s.face, hy, 1.8, 1.8); g.fillRect(x + 2 + s.face, hy, 1.8, 1.8);
    if (a.glasses) { g.strokeStyle = '#2a2a2a'; g.lineWidth = 1; g.strokeRect(x - 5 + s.face, hy - 1.5, 4, 3.5); g.strokeRect(x + 1 + s.face, hy - 1.5, 4, 3.5); }
    if (highlight) { g.strokeStyle = '#fff6c8'; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y + 2, 14, 6, 0, 0, TAU); g.stroke(); }
    if (label) { g.font = '600 11px "Trebuchet MS", sans-serif'; g.textAlign = 'center'; const tw = g.measureText(label).width + 8; g.fillStyle = 'rgba(255,250,240,.82)'; g.beginPath(); g.roundRect(x - tw / 2, y + 6, tw, 15, 6); g.fill(); g.fillStyle = '#3a2a1a'; g.fillText(label, x, y + 17); }
    if (emote) { g.font = '15px serif'; g.textAlign = 'center'; g.fillText(emote, x + 13, hy - 12); }
    g.restore();
  }

  bubble(g: CanvasRenderingContext2D, x: number, y: number, text: string) {
    g.font = '13px "Trebuchet MS", sans-serif';
    const words = text.split(' '); const lines: string[] = []; let cur = '';
    for (const wd of words) { if (g.measureText(cur + ' ' + wd).width > 190) { lines.push(cur); cur = wd; } else cur = cur ? cur + ' ' + wd : wd; }
    lines.push(cur);
    const wd = Math.max(...lines.map(l => g.measureText(l).width)) + 16, ht = lines.length * 16 + 10;
    const bx = Math.max(4, Math.min(WORLD_W - wd - 4, x - wd / 2)), by = y - 62 - ht;
    g.fillStyle = 'rgba(255,253,246,.96)'; g.strokeStyle = 'rgba(60,40,20,.35)'; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(bx, by, wd, ht, 9); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(x - 6, by + ht); g.lineTo(x, by + ht + 9); g.lineTo(x + 6, by + ht); g.fill();
    g.fillStyle = '#2a1f14'; g.textAlign = 'left'; lines.forEach((l, i) => g.fillText(l, bx + 8, by + 19 + i * 16));
  }

  frame(w: World, now: number, dt: number, selected: Id | null) {
    this.buildBg(w); this.sync(w, dt);
    if (this.sprites.player) this.focusOn(this.sprites.player.x);
    const g = this.ctx; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#2b3a2a'; g.fillRect(0, 0, this.cv.width, this.cv.height);
    g.setTransform(this.scale, 0, 0, this.scale, this.ox, this.oy);
    g.drawImage(this.bg!, 0, 0);
    // pond shimmer
    const rv = w.locations.river; g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1.5;
    for (let i = 0; i < 4; i++) { const p = ((now / 1600 + i / 4) % 1); g.beginPath(); g.ellipse(rv.x + rv.w / 2 + (i - 1.5) * 50, rv.y + rv.h / 2 + (i % 2) * 14, 10 + p * 24, 3 + p * 6, 0, 0, TAU); g.globalAlpha = 1 - p; g.stroke(); }
    g.globalAlpha = 1;
    // festival bunting when a gathering is happening
    for (const p of Object.values(w.plans)) if (p.status === 'happening' && p.kind === 'gathering') { const l = w.locations[p.loc]; for (let i = 0; i < 14; i++) { g.fillStyle = ['#e05a4a', '#f0c040', '#4a90d0', '#60b060'][i % 4]; const bx = l.x + (l.w / 14) * i; g.beginPath(); g.moveTo(bx, l.y - 10); g.lineTo(bx + l.w / 14, l.y - 10); g.lineTo(bx + l.w / 28, l.y + 2); g.fill(); } }
    // people sorted by y
    const ids = Object.keys(this.sprites).sort((a, b) => this.sprites[a].y - this.sprites[b].y);
    for (const id of ids) {
      const s = this.sprites[id]; if (!s.visible) continue;
      if (id === 'player') { this.person(g, s.x, s.y, PLAYER_LOOK, s, w.player.name, false, '⭐'); continue; }
      const n = w.npcs[id]; const e = n.emotions.slice().sort((a, b) => b.intensity - a.intensity)[0];
      const emote = e && e.intensity > 45 ? ({ happy: '😊', sad: '😢', angry: '😠', lonely: '🫥', excited: '✨', embarrassed: '😳', anxious: '😟', jealous: '😒', grateful: '🙏', hopeful: '🌱', frustrated: '😤', relaxed: '😌', curious: '🤔' } as Record<string, string>)[e.kind] : undefined;
      this.person(g, s.x, s.y, n.appearance, s, this.knows(id) ? n.name.split(' ')[0] : '?', id === selected || id === this.hover, emote);
    }
    // windows glow & night
    const h = hourOf(w.t) + (w.t % 60) / 60;
    const dark = h < 6 ? 0.55 : h < 8 ? 0.55 - (h - 6) * 0.27 : h < 17 ? 0 : h < 20 ? (h - 17) * 0.17 : 0.55;
    const cloudy = w.weather.kind === 'cloudy' ? 0.08 : w.weather.kind === 'rain' ? 0.15 : w.weather.kind === 'storm' ? 0.25 : 0;
    if (dark + cloudy > 0) { g.fillStyle = `rgba(20,28,70,${dark + cloudy})`; g.fillRect(0, 0, WORLD_W, WORLD_H); }
    if (dark > 0.2) for (const l of Object.values(w.locations)) if (['home', 'cafe', 'hall'].includes(l.kind)) {
      const lit = Object.values(w.npcs).some(n => n.loc === l.id && n.activity.kind !== 'sleep');
      if (lit) { g.fillStyle = `rgba(255,210,120,${dark})`; for (const fx of [0.2, 0.72]) g.fillRect(l.x + l.w * fx - 8, l.y + l.h * 0.52, 16, 14); const gl = g.createRadialGradient(l.x + l.w / 2, l.y + l.h * 0.6, 4, l.x + l.w / 2, l.y + l.h * 0.6, 70); gl.addColorStop(0, `rgba(255,200,110,${dark * 0.35})`); gl.addColorStop(1, 'rgba(255,200,110,0)'); g.fillStyle = gl; g.fillRect(l.x - 40, l.y - 20, l.w + 80, l.h + 60); }
    }
    if (w.weather.kind === 'rain' || w.weather.kind === 'storm') {
      g.strokeStyle = 'rgba(200,215,240,.55)'; g.lineWidth = 1.2; g.beginPath();
      for (const d of this.drops) { d.y += dt * 700 * d.s; d.x -= dt * 90; if (d.y > WORLD_H) { d.y = -10; d.x = Math.random() * WORLD_W; } if (d.x < 0) d.x += WORLD_W; g.moveTo(d.x, d.y); g.lineTo(d.x - 3, d.y + 11 * d.s); }
      g.stroke();
      if (w.weather.kind === 'storm' && Math.sin(now / 900) > 0.995) { g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(0, 0, WORLD_W, WORLD_H); }
    }
    // speech bubbles (only what the player can hear)
    this.bubbles = this.bubbles.filter(b => b.until > now);
    const shown = new Set<Id>();
    for (const b of this.bubbles) { if (shown.has(b.who)) continue; const s = this.sprites[b.who]; if (s?.visible) { this.bubble(g, s.x, s.y, b.text); shown.add(b.who); } }
  }

  hit(w: World, cx: number, cy: number): { npc?: Id; loc?: Id } {
    const p = this.toWorld(cx, cy);
    let best: Id | undefined, bd = 34;
    for (const [id, s] of Object.entries(this.sprites)) { if (!s.visible || id === 'player') continue; const d = Math.hypot(s.x - p.x, s.y - 26 - p.y); if (d < bd) { bd = d; best = id; } }
    if (best) return { npc: best };
    const l = Object.values(w.locations).find(l => p.x >= l.x - 10 && p.x <= l.x + l.w + 10 && p.y >= l.y - 10 && p.y <= l.y + l.h + 30);
    return { loc: l?.id };
  }
}

export function portrait(n: NPC | null, size = 72): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size * 2; const g = c.getContext('2d')!;
  g.scale(size / 36, size / 36); g.fillStyle = '#f3e7cf'; g.beginPath(); g.arc(36, 36, 34, 0, TAU); g.fill();
  const r = new Renderer(Object.assign(document.createElement('canvas'), { width: 1, height: 1 }));
  r.person(g, 36, 82, n ? n.appearance : PLAYER_LOOK, { x: 0, y: 0, tx: 0, ty: 0, walking: false, phase: 0, face: 0, visible: true }, undefined, false, undefined, 1);
  return c;
}
