# A guide stays only while it helps

Status: history, done on or before 2027-01-02.

Before: chosen. An AI proposal of 2026-12-03 (four idea runs, a skeptic's pass, a check against the base); the owner
said "gostei" the same day. Brief: task 451 in `docs/tasks/`.

## What the person gets

Nothing to look at. Faber's guides on how to do a kind of work keep getting better or disappear, instead of piling up:
a guide that no longer improves the result is removed, so sessions stay short and answers do not get worse with time.

## Why in Faber

- It is how guides stay current without a person re-reading them. Models improve; a guide written for an older model
  becomes dead weight or a wrong instruction. A measurement notices; a file does not.
- Faber measured itself at 17 of 20 against the plain tool's 18 ([growth.md](../../product/growth.md)), and at 29% more
  tokens than plain Codex on eight requests ([why-faber.md](../../product/why-faber.md)). Every guide adds bytes; one
  that adds no passes is pure cost.
- It answers [routed-markdown.md](../../ideas/routed-markdown.md#how-a-page-stays-true) rule 7 with evidence instead of age.

## Rides on

- Claude Code's `claude plugin eval`: each case runs with the plugin and with none, and the report gives both scores
  and the difference. Cases live in the plugin's `evals/` folder
  ([maker-structures.md](../../ideas/maker-structures.md#what-they-do-not-share)).
- No equivalent was found for Codex or Antigravity, so Faber's own paired runner covers them.

## What exists today

Checked on `origin/dev` at `3226530e2`.

- An old-words against new-words evaluation of Faber's instructions on the real tools, with plain-function graders:
  `scripts/evals/persona-eval.mjs`, described in `docs/dev/evals.md`.
- A paired run of 20 tasks, Faber against the plain tool: `scripts/bench/done-gate.mjs`, `bench/done-gate/`.
- Neither is run per guide, and no guide carries cases.

## Smallest version worth building

Three to five cases per first-party guide, chosen where the plain tool fails without the guide, kept in the guide's
folder in the maker's `evals/` layout. Run by hand when a guide changes and when a new model or tool version arrives;
the result is logged beside the guide. A guide with no lift on two runs in a row is removed.

## How we would know it works

A guide deliberately emptied scores no better than no guide, and the run says so. If the run cannot tell an empty guide
from a real one, the cases are too easy and prove nothing.

## What could make it wrong

- **Noise.** A few cases cannot show a small lift. Cases must be ones the plain tool fails, and a decision needs two runs.
- **It spends the person's plan.** It runs only on a budget the owner gives, never by itself.
- **One maker's tool.** The with-and-without command is Claude Code's alone; the other two depend on Faber's runner.
- **Unit tests never call a real tool** (`AGENTS.md`), so this stays an opt-in run outside the test suite.
