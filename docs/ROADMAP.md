# Roadmap & honest status

| Milestone | Status |
|---|---|
| 0 Discovery | ✅ docs in /docs |
| 1 World foundation (map, time, DB, characters, movement) | ✅ |
| 2 Character intelligence (traits, needs, routines, ambitions, decisions) | ✅ |
| 3 Memory (5 categories, retrieval, reflection, forgetting) | ✅ (keyword relevance; embeddings not needed yet) |
| 4 Social (graph, conversations, gossip + provenance) | ✅ |
| 5 Autonomous society (initiative, events, offline progression) | ✅ |
| 6 Player experience (talk, journal, people map, mobile) | ✅ first pass |
| 7 Simulation testing | ✅ 26 automated + browser e2e |
| 8 Optimisation | ⏳ web-worker catch-up, sprite caching |
| 9 Deployment | ✅ GitHub Pages + Supabase |

## Known issues / not done yet
- **No AI provider key configured yet.** The edge function is live and the game runs on deterministic voices. Add `AI_GATEWAY_API_KEY` (or `ANTHROPIC_API_KEY`) as a Supabase edge secret to switch on LLM conversations.
- Single-player worlds (one village per player). A shared village needs a server-authoritative tick worker.
- Simulation runs client-side and catches up on return (deterministic, so outcomes are identical). There is no background cron.
- Sound is generated ambience only. No character animation beyond walking and bobbing. Placeholder-procedural art.
- No deaths, births or ageing yet (generational continuity is next). No player housing or theft.
- Player accounts are anonymous tokens with a recovery link (no email login).

## Next
1. LLM-generated overheard dialogue when standing close ("listen in"), cached per conversation.
2. NPC daily diaries (LLM reflection over the day's memories, once per NPC per game day, when online).
3. Generational continuity: ageing, newcomers arriving by bus, people moving away.
4. Server-side world worker plus shared multiplayer village.
