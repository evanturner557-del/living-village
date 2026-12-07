// Persistence + AI transport. Only the publishable key is shipped; all writes go through
// token-scoped SECURITY DEFINER RPCs. AI calls go to an edge function that holds provider keys.
import type { World, LogEvent } from '../sim/types';

const URL_ = 'https://mfudxqjljjurclnkodme.supabase.co';
const KEY = 'sb_publishable_-wT0qC8PObupANEK9cUmiQ_OtSlHyeq';
const H = { apikey: KEY, 'Content-Type': 'application/json' };

async function rpc<T>(fn: string, args: Record<string, unknown>, keepalive = false): Promise<T> {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(args), keepalive });
  if (!r.ok) { const t = await r.text(); throw Object.assign(new Error(`${fn}: ${r.status} ${t.slice(0, 200)}`), { status: r.status, body: t }); }
  return r.json();
}

export const net = {
  online: true,
  version: 0,
  savedEventIds: new Set<string>(),
  async load(token: string): Promise<World | null> {
    try {
      const rows = await rpc<{ version: number; state: World }[]>('village_load', { p_token: token });
      if (!rows.length) return null;
      this.version = rows[0].version; this.online = true;
      for (const e of rows[0].state.log) this.savedEventIds.add(e.id);
      return rows[0].state;
    } catch (e) { console.warn('load failed, using local copy', e); this.online = false; const l = localStorage.getItem(`lv:${token}`); return l ? JSON.parse(l) : null; }
  },
  async create(token: string, name: string, w: World) {
    localStorage.setItem(`lv:${token}`, JSON.stringify(w));
    try { await rpc('village_create', { p_token: token, p_name: name, p_state: w }); this.version = 1; this.online = true; } catch (e) { console.warn(e); this.online = false; }
  },
  async save(token: string, w: World, keepalive = false): Promise<'ok' | 'conflict' | 'offline'> {
    const body = JSON.stringify(w);
    try { localStorage.setItem(`lv:${token}`, body); } catch { /* quota */ }
    const events: LogEvent[] = w.log.filter(e => e.public && !this.savedEventIds.has(e.id));
    try {
      this.version = await rpc<number>('village_save', { p_token: token, p_version: this.version, p_state: w, p_events: events.map(e => ({ id: e.id, t: e.t, kind: e.kind, text: e.text })) }, keepalive && body.length < 60000);
      for (const e of events) this.savedEventIds.add(e.id);
      this.online = true; return 'ok';
    } catch (e: any) {
      if (String(e.body ?? '').includes('version conflict')) return 'conflict';
      this.online = false; return 'offline';
    }
  },
  async history(token: string) { try { return await rpc<{ game_t: number; kind: string; text: string }[]>('village_history', { p_token: token, p_limit: 300 }); } catch { return []; } },
  async aiStats() { try { return await rpc<any[]>('village_ai_stats', {}); } catch { return []; } },
  async ai(kind: string, payload: Record<string, unknown>): Promise<{ ok: boolean; data?: any; meta?: any; reason?: string }> {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(`${URL_}/functions/v1/village-ai`, { method: 'POST', headers: H, body: JSON.stringify({ kind, ...payload }), signal: ctl.signal });
      return await r.json();
    } catch (e) { return { ok: false, reason: String(e) }; } finally { clearTimeout(t); }
  },
};
