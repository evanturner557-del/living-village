# Test plan & results

`npm test`: 26 automated tests (Vitest), all passing on 2026-12-08.

| Area | Tests |
|---|---|
| Functional | NPC creation and distinct voices · determinism for a seed · JSON save/load mid-simulation is identical · schedules (asleep at 01:00, working at 10:00) · retrieval relevance · gradual relationship change |
| Provenance | every rumour hop's teller held it first · memory→rumour holder consistency · only present people witness · someone who never heard a rumour cannot transmit it |
| Scenarios | A: missing player for 7 days (world changes, player sees nothing) · B: broken promise remembered, trust drops · C: rumour spreads more than 2 hops and distorts · D: strangers → familiarity only through repetition · E: conflict persists and cools rather than vanishing · F: shop closure reaches staff and customers · G: AI outage, all decisions resolved by fallback |
| Behavioural (3 seeds × 14 days) | not everyone friends (<50%) and not everyone hostile (<25%) · nobody stuck or socially dead · conversation diversity >35% unique lines · personality distinctness · ambitions progress and change state · bounded state size |
| Player | replies use only the NPC's own memories · help and rudeness change per-NPC reputation · player-originated rumour provenance · invalid AI option falls back |

Browser end-to-end (Playwright, headless Chrome, desktop 1400×860 and mobile 390×844): create player → village renders → talk → leave 7 days → return report → journal → reload (state restored from Supabase). No console errors.

Human-review checklist per milestone: read 3 NPC memory streams, the rumour chains in the debug panel (`?debug`), and the event log for one simulated week.
