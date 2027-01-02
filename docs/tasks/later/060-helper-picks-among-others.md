# A reviewer comes from whichever other AI has the most room

Area: Helper from the other AI
Files: src/engine/helpers/choice.ts, src/engine/review.ts, src/engine/creative_judges.ts, tests/node/engine/, docs/product-map.md
Depends: none
Size: about 100 changed lines

Why: the owner wants reviews by "the other vendor" and quota balanced over Claude, Codex and Antigravity. A helper that
builds or advises is already picked by the quota pace over every connected AI (`src/engine/helpers/choice.ts`). A reviewer
is not: `choice.ts` and `reviewersFor` (`src/engine/review.ts`) take the first other AI in the fixed order Claude, Codex,
Antigravity.

Build: the reviewer is the connected AI that did not write the work and has the most room by the same pace reading Auto
uses (ties broken by the order Claude, Codex, Antigravity), one rule for the helper's review job and the review tool. The
creative judges use it too. With exactly two connected AIs every behaviour is unchanged.

Leave out: a new setting, letting the agent name the AI, any screen change.

Done: tests that fail today: with Claude writing and both others connected, the review goes to the one with more room and
to the other when the first is out; with two connected AIs the old helper and review tests pass unchanged. Extends:
"Helper from the other AI" and "Quota reading, pacing, recovery" in `docs/product-map.md`. Review: the other vendor. Cost:
none at rest.
