---
name: property-proof
description: Use when building or changing stateful logic, rules, money, permissions, parsers, workflows or protocols that need property and must-not-break proof.
---

# Property and must-not-break proof

Turn critical software logic into concrete properties a program can check, prove the check can catch a real defect, and report the exact level of certainty. Never try to formally verify a whole app at once: isolate small blocks with clear contracts, check each block, then check how blocks meet.

## 1. Build the riskiest block first and name what must not break

When building a new feature or app, implement and verify the riskiest logic block first before building secondary screens around it. Before writing broad tests, state in one plain sentence what would make the person stop using the software if it broke (for example: "Totals never lose or invent cents" or "A cancelled order can never be paid").

- If domain rules sit inside screen, route or UI handler code, extract them into pure functions that depend only on their inputs first. That is often the most valuable change.
- For visual, layout or responsive invariants, use `frontend-proof` and Faber's `browse` tool instead of duplicating browser harnesses.

## 2. State six properties for each logic block

Write each property as a concrete claim that can be false (never vague prose like "money is handled properly"):

| Property | Question | What to test |
| :--- | :--- | :--- |
| State | What shapes and values can exist? | Initial state and valid value domains |
| Transitions | How can state change? | Every allowed action plus boundary inputs: zero, negative, fraction, empty, past-limit, invalid type |
| Preconditions | When is a step allowed? | Both allowed and refused cases against the real function; verify refusal behavior (error or unchanged state) |
| Postconditions | What holds right after a step? | Every changed field's guarantee and what stays untouched |
| Invariants | What holds in every reachable state? | Rules that never break (e.g., no negative share, refunded <= paid, sum of shares == total) |
| Liveness | What must eventually happen? | Progress from state A to state B under explicit assumptions (e.g., fairness, finite retries) |

## 3. Check seams across blocks

When block A hands a value or state to block B:

1. Check that A's postcondition satisfies B's precondition.
2. Run a small combined model whose steps call the real functions of both blocks in the order the product uses them, checking cross-block invariants (for example: money in equals money out, or revoked permissions block downstream actions).

## 4. Pick the cheapest check that can fail

Stop at the first level that fits the block:

- **Exhaustive state walk (`exhaustive`)**: when the small model has a finite reachable state space (hundreds to a few tens of thousands of states), enumerate reachable states in a short test script calling the real functions and check all invariants, guards, postconditions and liveness.
- **Bounded state walk (`bounded`)**: when exploration stops at a state or depth cap. Never claim liveness on a bounded search.
- **Property or boundary suite (`sampled`)**: for large domains (arbitrary amounts, strings, parsers), test edge values (zero, negative, fractional, boundary, overflow, malformed) and randomized/table-driven inputs against invariants.
- **Project verifier**: use an already installed model checker or formal prover only when the repository already uses it.

Put lasting checks in the project's own test suite. Keep any temporary proof scripts or outputs in `.faber/verify/` (ignored by git) rather than inventing a separate tool folder.

## 5. Prove the check can fail before trusting green

A check that has never failed proves nothing.

1. Plant one realistic single-edit defect in the real logic (for example: drop an integer check, flip a boundary from `>=` to `>`, skip a refusal guard) in a temporary copy or dedicated negative test.
2. Run the check and confirm it fails with a message naming the broken property or input.
3. Restore the real code (never loosen limits, drop cases or weaken assertions to go green) and rerun after your last edit.

## 6. Keep proofs current, conciliate with Faber's tools and report honestly

- Tie each property check to the exact files or functions it covers; whenever covered code changes, treat the earlier proof as stale and rerun it (never reuse an old green result).
- Run project checks through Faber's `verify` tool and independent second-model review through Faber's `review` tool when risk requires it. If a late fix changes checked logic, rerun the property checks and call `review` again so the final code is never shipped unreviewed. Never install or invoke external harness CLIs.
- In your closing summary and wrap-up, state plainly:
  - the proof **level** (`exhaustive`, `bounded`, or `sampled`) — never claim "verified" beyond that level;
  - concrete **counts** (states visited, cases/transitions, invariants, and the seeded defect caught);
  - explicit **assumptions** (what the model left out: concurrency, clock, network, external services, bounds);
  - anything still **unverified** and the command that would settle it.
