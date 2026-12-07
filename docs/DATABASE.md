# Database (Supabase project `mfudxqjljjurclnkodme`, isolated schema `village`)

Migration: `supabase/migrations/20261208000000_village.sql` (applied as `village_init`).

| Table | Purpose |
|---|---|
| `village.worlds(token pk, player_name, version, game_t, state jsonb, created_at, updated_at)` | One persistent world per player. `state` is the canonical world JSON (~150–300 KB, bounded by memory caps and pruning). |
| `village.history(token, event_id, game_t, kind, text)` unique (token,event_id) | Durable public village history (noticeboard archive); idempotent inserts. |
| `village.ai_usage(day, token, calls, tokens_in, tokens_out, cost_usd, failures)` | AI budget + cost dashboard. |

RLS is enabled with no policies, so tables are unreachable through the API. Access is only through functions:
- `village_create / village_load / village_save / village_history / village_ai_stats`: anon-executable, scoped by an unguessable UUID token. `village_save` uses optimistic versioning (`version conflict` → client reloads) and caps state at 1.5 MB.
- `village_ai_take / village_ai_record`: service_role only (edge function).

Security advisor: the "anon can execute SECURITY DEFINER" warnings on the five player functions are **intentional** (token-scoped). No other village findings.

World JSON shape: see `src/sim/types.ts` (`World`). Memory record fields: id, owner, t, cat (episodic/social/emotional/semantic/reflection), text, people, loc, emotion, importance, confidence, source (witnessed/experienced/heard/inferred), heardFrom, private, interpretation, factId, rumourId, recalls, strength.
