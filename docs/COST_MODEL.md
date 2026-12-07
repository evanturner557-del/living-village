# Cost model

**The simulation costs nothing to run.** It is deterministic TypeScript, and a 7-day catch-up for 12 NPCs takes about 110 ms on the client. AI is used only for player conversations and contested live decisions.

Per call (measured prompt sizes; prices from the Vercel AI Gateway catalogue on 2026-12-08):
- Talk: ~900 in / 120 out tokens → Flash-Lite $0.00014 · Haiku 5.5 $0.00015
- Decide: ~700 in / 40 out → ~$0.00009

| NPCs | Live decisions per real hour* | Talks per active player-hour (assumed) | AI $/active player-hour | AI $/simulated day (background) |
|---|---|---|---|---|
| 12 | ~3 | 30 | ~$0.0045 | $0 |
| 25 | ~6 | 30 | ~$0.005 | $0 |
| 50 | ~12 | 30 | ~$0.0055 | $0 |
| 100 | ~25 | 30 | ~$0.0065 | $0 |
*Only while the player is watching. Offline decisions always use the fallback.

Caps: 80 AI calls per world per day, 1,500 across all worlds per day (about $0.22/day maximum at Flash-Lite prices). Infrastructure: GitHub Pages (free) plus an existing Supabase project (free-tier usage: a ~0.3 MB row per player).
Simulation CPU scales roughly O(n²) in encounters. At 100 NPCs, expect ~1–2 s per simulated week of catch-up. At that point, move catch-up into a web worker or a server job.
