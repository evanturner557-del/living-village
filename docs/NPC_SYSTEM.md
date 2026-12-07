# NPC system

**12 residents of Little Wending.** Each has a profile (age, job, home, family, history, education, values, fears, likes/dislikes, hobbies, skills, moral line, worries, secrets), 14 traits (Big Five plus gossip, jealousy, loyalty, ambition, impulsiveness, trust propensity, conflict avoidance, empathy, humour), a voice spec (style, length, openers, fillers, sign-offs), needs (hunger, energy, social, fun, purpose), a list of emotions (kind, intensity, cause, expiry) and ambitions (reason, priority, progress, obstacles, status).

## Decision loop (every 10 game minutes)
perceive (who is here) → interpret (relationships, emotions) → recall (memories) → evaluate (utility of ~15 candidate activities: commitments, sleep, work, eat, socialise, visit a friend, confront, hobby, tend garden, ambition actions, shop, wander, retreat) → decide (highest score plus personality-weighted noise) → act → observe (encounters, witnesses) → update memory → reassess (hourly initiative, daily ambitions).

Traits shift probabilities, never certainties. For example, introverts are penalised for crowds, conflict-avoiders steer away from people they resent, and the impulsive get more noise.

## Social engine
- **Conversation topics** come from state: gossip (a held rumour the listener lacks), worries (needs trust), ambitions, shared interests, arguments (resentment plus anger), apologies (reconcile ambition, cooldown), flirting (attraction or partner ambition), comfort (the other person is sad and the speaker is empathetic), secrets (very high trust), invitations.
- **Relationships** are directed and have 8 dimensions. Changes are capped (±12) and damped by history, so there are no instant best friends. Neglect decays affection, resentment slowly cools, and labels are derived (stranger, acquaintance, friend, close friend, rival, enemy, avoids, partner, family, ex).
- **Gossip.** Ambiguous scenes create facts with real witnesses. Gossipy witnesses seed rumours. Each retelling adds a hop {holder, from, level, confidence, distorted}. Exaggeration depends on the teller. Belief depends on trust in the teller. Loyal people protect friends. Subjects who hear about themselves get a decision (confront, deny, ignore or withdraw), and they can only suspect the person who told them. Beliefs have consequences: jealousy, suspicion, lost respect.
- **Plans:** meet-ups, dates (which can form couples), gatherings (the Autumn Fair, Quiz Night, Dev's gig). No-shows are remembered and can become rumours.
- **Environment:** the garden decays unless tended, businesses can close (staff lose jobs), a furniture stall can open, the hall can get a mural, and a garden show runs fortnightly.

## Memory
Five categories, scored retrieval (Generative-Agents style), daily forgetting. Importance ≥ 8 or intense emotion is unforgettable. Faded memories are tagged `vague`, and their text is never rewritten. There is a 220-memory cap per NPC, with near-duplicates merged. Reflections are generated from patterns (repeated conflict, reliance, isolation).

## Player
Talk (AI or memory-built fallback), gifts, help, odd jobs, buying food, accepting or declining invitations (promises tracked), passing on rumours (the player can be the origin). Reputation is per NPC. NPCs greet, snub, or give unprompted thank-you gifts based on what they remember.
