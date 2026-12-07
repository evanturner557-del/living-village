# Architecture

```
Browser (GitHub Pages, static)
 ├─ PRESENTATION  src/client/render.ts  canvas village, day/night, weather, sprites, bubbles
 │                src/client/main.ts    UI panels, input, save loop, AI calls
 ├─ WORLD ENGINE  src/sim/engine.ts     time, needs, schedules, utility decisions, economy,
 │                                      plans, events, reflection, forgetting, offline catch-up
 ├─ SOCIAL        src/sim/social.ts     conversations, witnessing, rumours + provenance, plans, romance, conflict
 ├─ MEMORY        src/sim/memory.ts     per-NPC memory stream, retrieval scoring, forgetting
 ├─ PLAYER        src/sim/player.ts     validated player actions; NPC replies built ONLY from NPC memory
 └─ net.ts ──► Supabase
        ├─ RPC village_create/load/save   (token-scoped SECURITY DEFINER, optimistic versioning)
        ├─ village.history                durable public event log
        └─ Edge fn village-ai             provider abstraction → JSON proposals only
```

## The three layers
1. **Deterministic simulation (canonical truth).** Seeded RNG stored in the world, so replays are identical (tested). Works with no network and no AI.
2. **NPC intelligence.** Utility scoring for routine decisions. Memory retrieval feeds conversation topics. The LLM is used only where it changes outcomes: player conversations, and contested decisions (conflicted RSVPs, how to react to a rumour about yourself). These are queued as `PendingDecision` items with listed options and a deadline. The AI may pick an option; anything off-list is rejected and the fallback is used. If nobody answers before the deadline, the fallback fires. The AI never writes state.
3. **Presentation.** Reads state only. Private homes hide their occupants. Speech bubbles show only conversations at the player's location, and sensitive talk can hush when you arrive.

## Time and offline progression
- 1 real minute = 12 game minutes (a village day is about 2 real hours). Ticks are 10 game minutes.
- On load: `elapsed = (now − realAnchor) × 12`. Every tick is simulated with the player absent, capped at 30 game days. A week takes about 110 ms. The results are persisted, then summarised from the actual log. Nothing is generated after the fact.
- "Leave the village" runs the same code for 3 h, 1 d, 3 d, 1 wk or 1 mo.
- **Trade-off (honest):** the simulation runs in the client and catches up on return, not in a server cron. The outcome is identical because it is deterministic and seeded, and it costs nothing. A server worker becomes worthwhile for shared multiplayer worlds (see the roadmap).

## Engineering rules, as implemented
LLM never mutates state ✓ · every AI choice validated against the option list ✓ · AI-shared memories must be in the provided set ✓ · unique IDs via `w.seq` ✓ · optimistic concurrency on save ✓ · idempotent history insert (`unique(token,event_id)`) ✓ · provider timeout 9 s + next-provider retry ✓ · per-world (80/day) and global (1,500/day) AI caps ✓ · keys only in edge secrets ✓ · deterministic fallback ✓ · renderer independent of the engine ✓ · localStorage mirror for offline/recovery ✓
