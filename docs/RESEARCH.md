# Research summary

Status legend: **[verified]** checked during this build (source linked) · **[assumed]** from prior knowledge, not re-checked.

## 1. Academic
- **Generative Agents (Park et al., UIST 2023, arXiv 2304.03442)** [verified: https://arxiv.org/abs/2304.03442]. Memory stream + retrieval scored by recency, importance and relevance; periodic reflection; planning. 25 agents in "Smallville". Every agent step calls an LLM: expensive and slow, which is why we only borrow the architecture.
  - **Reused conceptually:** memory stream per agent, retrieval score (recency·importance·relevance), reflection from clusters of recent memories, plans that other agents RSVP to.
  - **Rebuilt differently:** routine behaviour is utility-scored, not LLM-planned; relevance uses person/keyword overlap, not embeddings (cheap, deterministic, testable); the LLM can only choose from engine-validated options.
- Agent memory/reflection literature generally finds that retrieval quality, not context size, drives coherence [assumed]. That's why we retrieve 6–8 memories per call and never send whole histories.

## 2. Open source
| Project | Licence | What it is | Decision |
|---|---|---|---|
| a16z-infra/ai-town | MIT [verified: github.com/a16z-infra/ai-town] | Convex-based town; engine/agent/game-logic split; agents mix rules and LLM | Borrowed the idea of a separate engine that processes inputs from humans and agents alike. Not adopted: Convex lock-in, LLM-heavy conversations |
| joonspk-research/generative_agents | Apache-2.0 [assumed] | Reference implementation of the paper, Python + Django replay | Reference only; one LLM call per agent step is far too expensive for a persistent game |
| "AI Village Simulation", "Omniira", "Agent Sandbox" (from your brief) | not verified | Gossip provenance, emotional residue, validation and fallback | Concepts used (provenance chains, emotional memories, validation layer, deterministic fallback); no code copied |

No third-party simulation code is vendored. Runtime dependencies: **none** (Vite and TypeScript are build-time only).

## 3. Games: what creates attachment
- **Stardew Valley / Animal Crossing**: predictable routines make faces recognisable, and small mundane interactions build familiarity. → Strong routines, with deviations driven by emotion, weather and plans.
- **The Sims**: needs and moods are legible. → Needs plus multi-emotion state (with a cause) shown as small emotes.
- **RimWorld / Dwarf Fortress**: stories emerge from interacting systems, and the log becomes the story. → Event log, noticeboard, durable history table.
- **Kenshi / Mount & Blade**: the world doesn't revolve around you. → The player is a participant; NPCs hush gossip when you walk up; private homes stay hidden.
- **Where we differ:** knowledge provenance. Every rumour has a traceable chain, and NPCs can only say what they hold in memory.

## 4. Models and hosting (prices verified 2026-12-08 via Vercel AI Gateway catalogue)
| Model | $/M in | $/M out | Use |
|---|---|---|---|
| google/gemini-2.5-flash-lite | 0.10 | 0.40 | default (cheap, JSON-reliable) |
| anthropic/claude-haiku-5.5 | 0.10 | 0.50 | recommended for character voice |
| anthropic/claude-haiku-4.5 | 1.00 | 5.00 | fallback via direct Anthropic key |
Hosting: Vercel was at capacity on this account, so the build uses **GitHub Pages** (static, free) + **Supabase** (Postgres + Edge Functions, existing project) [verified working].

## 5. Tested facts vs assumptions
Tested: simulation determinism, save/load, 7–14-day behaviour, provenance, the AI-outage fallback, persistence round-trip against the live database, the edge function deployed and answering. Assumed: real LLM reply quality (no provider key is configured yet; see ROADMAP).
