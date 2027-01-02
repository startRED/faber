# Checks and done

"Done" needs proof. A project conversation shows its plan, runs the project's own checks, may be reviewed by another AI, and ends in a closing box that Faber weighs against what the work really did.

## Code

- `src/engine/plans.ts`, `src/engine/plans/conclusion.ts`: the plan with its parts, and the closing box.
- `src/engine/conclude.ts`: asks once for a missing conclusion, and for the notes the work made untrue (memory).
- `src/core/proof.ts`: which claim has a proof. Pure.
- `src/engine/checks.ts`, `src/engine/verifying.ts`: Faber's own run before a done may stand, and the agent's `verify`.
- `src/projects/verify.ts`: runs the project's checks and shortens what they print. Its parts are in `src/projects/verify/`.
- `src/engine/review.ts`, `src/core/review.ts`: reviewers that did not write the change.
- `src/engine/pictures.ts`, `ui/BeforeAfter.tsx`, `ui/PlanBeforeAfter.tsx`, `ui/PictureCrop.tsx`: a page before and after the work.
- `src/engine/look.ts`, `src/core/look.ts`: after a fix, the same mistake elsewhere.
- `src/core/guard.ts`, `src/core/nudge.ts`: signs in the request's own edits, and one step up when a model stops early.
- `ui/Plan.tsx`, `ui/PlanMap.tsx`, `ui/ReplyCards.tsx`: the plan, its map and the verdict under a reply.

## Depends on

- [projects](projects.md): where the checks of a project are declared.
- [changes](changes.md): what the request changed is what its checks must cover.
- browser: takes the pictures.
- [keep-going](keep-going.md): goes on when the box says something is left.

## Pages

| Page | Read it when |
| :-- | :-- |
| [request-map](../../docs/design/request-map.md) | The map below a project reply, its proof, and how saved captures compare |
| [meta-harness](../../docs/design/meta-harness.md) | Declarative plan of action, risk-sized review, auto-discovered checks, project map and global preferences (R602–R605) |
| [test-runs](../../docs/design/test-runs.md) | What the AI reads after a test run, and which AI can get the short form of its own runs |
| [plan-boundary-qualification](../../docs/dev/plan-boundary-qualification.md) | Task 500 approval-layer size admission, recorded coverage and ungated observations |

## Checks

`tests/node/engine/checks.test.ts`, `tests/node/engine/conclude.test.ts`, `tests/node/engine/plans.test.ts`, `tests/ui/plan.check.ts`, `tests/ui/donecard.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R8: done needs proof, review, undo, plan first.
- R190: Faber gets its own built-in verifier.
- R369: offer Look around after a real fix.
- R509: done only with the AI's closing conclusion.
- R534: no automatic reply checks or fix wakes.
- R543: review runs as scored rounds with fixes.
- R549: plan size gates permissions behind a contract.
- R565: offer self-check when changed code went unchecked.
- R571: done after edits needs matched proof.
- R572: hidden acceptance tests not built now.
- R576: assumptions list stays off, no switch.
- R589: non-programmer sees what works within ten seconds.
- R595: closing review depth follows plan size.
- R599: no done without passing code-verified checks.
- R604: review depth follows the risk.
- R626: agent also reads evidenced single-reviewer problems.
