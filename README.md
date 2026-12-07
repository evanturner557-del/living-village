# Little Wending: a living village

A persistent AI-driven village of 12 people with their own lives, memories, relationships and rumours. It keeps going when you leave.

**Play:** https://evanturner557-del.github.io/living-village/ (add `?debug` for the omniscient dev panel and AI cost dashboard)

- Deterministic social simulation engine (`src/sim`): needs, routines, utility decisions, memory streams, gossip with provenance, plans, romance, conflict, ambitions, economy, events.
- Canvas presentation (`src/client`), mobile-friendly.
- Persistence: Supabase (`supabase/migrations`), AI orchestration edge function (`supabase/functions/village-ai`) with a deterministic fallback.

```bash
npm install
npm test        # 26 simulation tests
npm run dev     # local
npm run build   # static build to dist/
```
Pushing to `main` builds and deploys to GitHub Pages (`.github/workflows/pages.yml`).
Docs: [research](docs/RESEARCH.md) · [architecture](docs/ARCHITECTURE.md) · [database](docs/DATABASE.md) · [NPC system](docs/NPC_SYSTEM.md) · [tests](docs/TEST_PLAN.md) · [costs](docs/COST_MODEL.md) · [roadmap](docs/ROADMAP.md)
