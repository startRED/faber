# Less text in every session

Status: history, done on or before 2027-01-02.

Before: chosen. An AI proposal of 2026-12-03 (four idea runs, a skeptic's pass, a check against the base); the owner
said "gostei" the same day. Brief: task 454 in `docs/tasks/`.

## What the person gets

Faster first words, more of the plan's allowance left, and answers that follow the few rules that remain. Nothing new on
screen.

## Why in Faber

- A project lead's session starts with up to 11,800 bytes of Faber's own instructions before the person's first word.
  A long rule set loaded into every session lowers accuracy on long work ([growth.md](../../product/growth.md)), and Faber
  spent 29% more tokens than plain Codex on eight requests ([why-faber.md](../../product/why-faber.md)).
- It is [routed-markdown.md](../../ideas/routed-markdown.md) applied to Faber's own words: one line always, the rest on match.

## What it is

Every sentence of the appended instructions goes to one of three places:

1. **A guide loaded on match.** A rule about one kind of work (how to write a plan, how to hand work to a helper)
   becomes a skill; only its one line stays.
2. **Code at the moment.** A rule that matters at one instant (run the checks before saying done, never touch this
   folder) is enforced by Faber's engine or by a hook at start, before a tool, after a tool or at stop, which all three
   tools have ([maker-structures.md](../../ideas/maker-structures.md#what-the-three-share-2026-12-03)). Code does not forget.
3. **It stays**, because every reply needs it: who is speaking, the person's language, and the security rules, which
   stay as text even when code also enforces them.

A sentence that fits none of the three, and that the evaluation does not miss, is deleted.

## What exists today

Checked on `origin/dev` at `3226530e2`.

- The byte budget and its test: `engine/tests/claude_session.rs` (`LEAD_BUDGET` 11,800, `CHAT_BUDGET` 3,900).
- The evaluation that compares old and new instructions on the real tools: `scripts/evals/persona-eval.mjs`.
- "Done" is already enforced by the engine, not by the text: `engine-projects/src/verify.rs`.
- No hook of Faber's own was found in the engine sources.

## Smallest version worth building

Sort the lead's instructions into the three piles on paper, move the largest "guide" pile into one skill, and lower
`LEAD_BUDGET` by what left. Hooks come later and only where the engine cannot already enforce the rule.

## How we would know it works

The evaluation scores the same or better with the smaller text, the budget constant is lower, and tokens per passed
task on the paired run go down.

## What could make it wrong

- **A rule moved to a guide is not loaded when it was needed.** Each move is checked by the evaluation.
- **Hooks are three formats with different powers.** One source generates the three, when a rule changes, and a hook
  that blocks a stop retries once at most so it cannot loop.
- **The prompt cache.** Changing the appended text starts a new cache for every open conversation; ship it in one step.
