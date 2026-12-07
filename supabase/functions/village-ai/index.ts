// Living Village — AI orchestration edge function.
// Provider abstraction: tries configured providers in order, strict JSON output, timeouts,
// per-world + global daily caps, usage logging. Returns {ok:false} so the game falls back
// to deterministic behaviour whenever AI is unavailable. Never mutates world state.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, apikey, authorization', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Provider = { name: string; url: string; key: string; model: string; priceIn: number; priceOut: number; anthropic?: boolean };
function providers(): Provider[] {
  const p: Provider[] = [];
  const gw = Deno.env.get('AI_GATEWAY_API_KEY');
  if (gw) p.push({ name: 'vercel-gateway', url: 'https://ai-gateway.vercel.sh/v1/chat/completions', key: gw, model: Deno.env.get('AI_MODEL') ?? 'google/gemini-2.5-flash-lite', priceIn: 0.1, priceOut: 0.4 });
  const an = Deno.env.get('ANTHROPIC_API_KEY');
  if (an) p.push({ name: 'anthropic', url: 'https://api.anthropic.com/v1/messages', key: an, model: Deno.env.get('ANTHROPIC_MODEL') ?? 'claude-haiku-4-5', priceIn: 1, priceOut: 5, anthropic: true });
  const oa = Deno.env.get('OPENAI_API_KEY');
  if (oa) p.push({ name: 'openai', url: 'https://api.openai.com/v1/chat/completions', key: oa, model: Deno.env.get('OPENAI_MODEL') ?? 'gpt-4.1-nano', priceIn: 0.1, priceOut: 0.4 });
  return p;
}

const clip = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);

// Prompts are assembled HERE from structured fields only, so the endpoint can't be used as a general chatbot.
function buildPrompt(kind: string, b: any): { system: string; user: string } | null {
  const npc = b.npc ?? {};
  const persona = `You are ${clip(npc.name, 40)}, ${clip(npc.age, 3)}, ${clip(npc.occupation, 60)} in the English village of Little Wending.
Bio: ${clip(npc.bio, 300)}
Voice: ${clip(npc.voice, 200)}
Values: ${clip(npc.values, 120)}. Likes: ${clip(npc.likes, 120)}. Dislikes: ${clip(npc.dislikes, 120)}.
Current mood: ${clip(npc.mood, 80)}. Currently: ${clip(npc.activity, 80)}. Time: ${clip(b.time, 40)}, weather: ${clip(b.weather, 20)}.`;
  const mems = (Array.isArray(b.memories) ? b.memories : []).slice(0, 8).map((m: any) => `[${clip(m.id, 12)}] ${clip(m.text, 220)}${m.heardFrom ? ` (heard from ${clip(m.heardFrom, 20)}, unconfirmed)` : ''}`).join('\n');
  const rules = `RULES: You only know what is in YOUR MEMORIES below. Never invent events, people or facts about the village. If asked about something you don't remember, say you don't know or deflect, in character. Private feelings stay private unless trust is high. Don't mention being an AI. Keep it natural, specific, mundane is fine; not every reply is profound. British English.`;
  if (kind === 'talk') {
    return {
      system: `${persona}\n${rules}\nHow you feel about the newcomer you're talking to: ${clip(b.relationship, 160)}.\nYOUR MEMORIES (most relevant first):\n${mems || '(nothing relevant)'}\n\nReply ONLY with JSON: {"reply": string (1-3 sentences, in your voice), "player_tone": one of "friendly","neutral","rude","flirty","curious","kind", "feeling_change": integer -3..3 (how this exchange changes your feeling toward them), "shared_memory_ids": array of memory ids from YOUR MEMORIES that you actually revealed in the reply (may be empty)}`,
      user: `The newcomer says: "${clip(b.text, 300)}"`,
    };
  }
  if (kind === 'decide') {
    const opts = (Array.isArray(b.options) ? b.options : []).slice(0, 5).map((o: any) => `- ${clip(o.id, 20)}: ${clip(o.label, 100)}`).join('\n');
    return {
      system: `${persona}\nPersonality (0-1): ${clip(JSON.stringify(b.traits ?? {}), 400)}\n${rules}\nYOUR MEMORIES:\n${mems || '(nothing relevant)'}\n\nDecide what YOU would actually do, consistent with your personality and history. Reply ONLY with JSON: {"option": one of the option ids, "reason": one short first-person sentence (your private thought)}`,
      user: `${clip(b.situation, 400)}\nOptions:\n${opts}`,
    };
  }
  if (kind === 'overhear') {
    const other = b.other ?? {};
    return {
      system: `Write a short, natural overheard exchange (4-6 lines) between two villagers. ${rules}\nA: ${clip(npc.name, 40)} — voice: ${clip(npc.voice, 160)}; mood ${clip(npc.mood, 60)}.\nB: ${clip(other.name, 40)} — voice: ${clip(other.voice, 160)}; mood ${clip(other.mood, 60)}.\nTheir relationship: ${clip(b.relationship, 200)}. Topic: ${clip(b.topic, 120)}.\nShared context they both know:\n${mems || '(small talk only)'}\nReply ONLY with JSON: {"lines": [{"who": "A"|"B", "text": string}]}`,
      user: 'Write it.',
    };
  }
  return null;
}

async function callProvider(p: Provider, system: string, user: string, signal: AbortSignal) {
  if (p.anthropic) {
    const r = await fetch(p.url, { method: 'POST', signal, headers: { 'x-api-key': p.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: p.model, max_tokens: 300, system, messages: [{ role: 'user', content: user }] }) });
    if (!r.ok) throw new Error(`${p.name} ${r.status}`);
    const j = await r.json();
    return { text: j.content?.[0]?.text ?? '', inTok: j.usage?.input_tokens ?? 0, outTok: j.usage?.output_tokens ?? 0 };
  }
  const r = await fetch(p.url, { method: 'POST', signal, headers: { Authorization: `Bearer ${p.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: p.model, max_tokens: 300, temperature: 0.8, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
  if (!r.ok) throw new Error(`${p.name} ${r.status}`);
  const j = await r.json();
  return { text: j.choices?.[0]?.message?.content ?? '', inTok: j.usage?.prompt_tokens ?? 0, outTok: j.usage?.completion_tokens ?? 0 };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, reason: 'method' }, 405);
  let body: any; try { body = await req.json(); } catch { return json({ ok: false, reason: 'bad_json' }, 400); }
  const ps = providers();
  if (body?.kind === 'status') return json({ ok: true, providers: ps.map(p => `${p.name}:${p.model}`) });
  if (!ps.length) return json({ ok: false, reason: 'no_provider' });
  const token = clip(body?.token, 36);
  if (!/^[0-9a-f-]{36}$/.test(token)) return json({ ok: false, reason: 'bad_token' }, 400);
  const prompt = buildPrompt(clip(body.kind, 12), body);
  if (!prompt) return json({ ok: false, reason: 'bad_kind' }, 400);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: exists } = await db.rpc('village_load', { p_token: token });
  if (!exists?.length) return json({ ok: false, reason: 'unknown_world' }, 403);
  const { data: allowed, error } = await db.rpc('village_ai_take', { p_token: token });
  if (error || !allowed) return json({ ok: false, reason: 'budget' });
  let retries = 0;
  for (const p of ps) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 9000);
    const t0 = Date.now();
    try {
      const out = await callProvider(p, prompt.system, prompt.user, ctl.signal);
      const m = out.text.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(m ? m[0] : out.text);
      const cost = (out.inTok * p.priceIn + out.outTok * p.priceOut) / 1e6;
      await db.rpc('village_ai_record', { p_token: token, p_in: out.inTok, p_out: out.outTok, p_cost: cost, p_failed: false });
      return json({ ok: true, data: parsed, meta: { provider: p.name, model: p.model, ms: Date.now() - t0, tokensIn: out.inTok, tokensOut: out.outTok, cost, retries } });
    } catch (e) {
      retries++;
      await db.rpc('village_ai_record', { p_token: token, p_in: 0, p_out: 0, p_cost: 0, p_failed: true });
      console.error('provider failed', p.name, String(e));
    } finally { clearTimeout(timer); }
  }
  return json({ ok: false, reason: 'providers_failed', retries });
});
