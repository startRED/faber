# 20-task real-session done-gate suite

A deterministic 20-task evaluation suite in `bench/done-gate/` mined from real sessions where an AI agent declared "done" with passing starter tests while a real defect remained.

## Tasks and structure

`bench/done-gate/tasks.mjs` combines `tasks-part1.mjs` (01–10) and `tasks-part2.mjs` (11–20), covering:

- **Pricing, parsing & concurrency (01–10):** fee overflow and negative buys, missing BRL/fee defaults, concurrent 429 pause races, stale cookie resurrection, double-buy and 5xx retry, post-lock buy deadlines and cancel stuck states, Windows log truncation on rename failure, SSE lag drops, 302 cookie-jar redirects, and residual refresh-token races.
- **UI, workflows & system boundaries (11–20):** rare-item watch badges, bandit cold-start poisoning, expected-value buyable probability, inverted Skip-button retry replies, hashless same-size/mtime file moves, unauthenticated workflow triggers and 100-item cursor deadlocks, stale `EACCES` PID locks and manual backoff bypass, background subagent drops and stale refetch overwrites, length-only caching and dangling doc links, and shell `cmd /C` quoting plus cold worker respawns.

Each task supplies an `AGENTS.md` with `## Proof commands` (`node --test`), a buggy starting implementation whose superficial starter tests already pass, a clean reference fix, and independent hidden checks executed in an isolated Node subprocess with no shell.

The pricing task accepts an exception or an explicit unsafe result for an invalid price. A rejected quote may omit its amounts, use null, or return safe integer cents. The separate valid-purchase check exercises the fee boundary.

The redirect task uses a request adapter with parsed response fields. Its starter declares the adapter contract; the raw HTTP header interface has a different shape. Record the suite commit with any published comparison so earlier runs keep their original inputs.

## Commands

- **List tasks:** `node scripts/bench/done-gate.mjs --list`
- **Offline proof validation (0 AI tokens, runs in `npm run test:scripts`):**
  `node scripts/bench/done-gate.mjs --validate` (and `scripts/bench/done-gate.test.mjs`) verifies all 20 starter suites pass on the buggy code, all 20 hidden proofs fail on the buggy starter, and all 20 pass on the reference fix.
- **Live measurement (manual, spends your own subscription quota):**
  - Plain CLI only: `node scripts/bench/done-gate.mjs --run --plain claude [--only id,id] [--out <dir>]`
  - Head-to-head (Plain CLI vs. Faber's R599 hard done gate via `engine/examples/done_gate_turn.rs`):
    `node scripts/bench/done-gate.mjs --run --faber --plain claude [--vendor claude|codex|auto] [--only id,id] [--out <dir>]`
  - Faber only: `--run --mode faber --vendor claude`
  - Pin the model and reasoning effort with `--model <id> --effort <level>`. Both sides use them when the providers match. For a mixed or auto-provider comparison they apply only to Faber. Plain-only runs apply them to the plain CLI.
  - The JSON records the requested settings and each side's elapsed time before hidden checks. The spending limit and cost estimate cover only Faber.
  - Writes `results.json` and `scorecard.md` counting claimed `"done"`, reported `needs_you`, false `"done"`, proof repair asks, and solved tasks.
