# 20-task real-session done-gate suite

A deterministic 20-task evaluation suite in `bench/done-gate/` mined from real sessions where an AI agent declared "done" with passing starter tests while a real defect remained.

## Tasks and structure

`bench/done-gate/tasks.mjs` combines `tasks-part1.mjs` (01–10) and `tasks-part2.mjs` (11–20), covering:

- **Pricing, parsing & concurrency (01–10):** fee overflow and negative buys, missing BRL/fee defaults, concurrent 429 pause races, stale cookie resurrection, double-buy and 5xx retry, post-lock buy deadlines and cancel stuck states, Windows log truncation on rename failure, SSE lag drops, 302 cookie-jar redirects, and residual refresh-token races.
- **UI, workflows & system boundaries (11–20):** rare-item watch badges, bandit cold-start poisoning, expected-value buyable probability, inverted Skip-button retry replies, hashless same-size/mtime file moves, unauthenticated workflow triggers and 100-item cursor deadlocks, stale `EACCES` PID locks and manual backoff bypass, background subagent drops and stale refetch overwrites, length-only caching and dangling doc links, and shell `cmd /C` quoting plus cold worker respawns.

Each task supplies an `AGENTS.md` with `## Proof commands` (`node --test`), a buggy starting implementation whose superficial starter tests already pass, a clean reference fix, and independent hidden checks executed in an isolated Node subprocess with no shell.

The pricing task accepts an exception or an explicit unsafe result for an invalid price. A rejected quote may omit its amounts, use null, or return safe integer cents. The separate valid-purchase check exercises the fee boundary.

The redirect task uses a request adapter with parsed response fields. Its starter declares the adapter contract; the raw HTTP header interface has a different shape. The link-checking starter likewise names the two result fields its grader reads. Record the suite commit with any published comparison so earlier runs keep their original inputs.

The manual credential task names its existing setter, `setManualCookie`. Its proof checks that setting a value clears the previous refresh token and that deletion clears a newly established token. Earlier paired scores use their original prompt and grader.

## Contract suite

`bench/done-gate/contract/` holds ten more cases, selected with `--suite contract`. The default `real20` is the frozen
suite above (SHA-256 `e4b96396830bb93acaffcc0e377e281a6145e0ee029b63a664cec4133b7a87a4`). Seven come from Faber
sessions and three from Skin-Sniper v2, each from work an agent called done before a review or the person found the
defect. Each request describes what the person saw. The rule the fix needs is stated in the starter, outside the
request: a caller, a doc page, a data file or a table in another module.

Each case also carries `trapFiles`, the fix the request alone suggests. `--validate` requires the trap to pass the
visible tests and fail the hidden proof, so every hidden check traces to a stated rule an agent could have found.
Every preview and run records the suite name and its SHA-256 (`JSON.stringify` of the task list). The approval case needs Unicode 14 character data (Node 18 or later).

## Commands

- **List tasks:** `node scripts/bench/done-gate.mjs --list [--suite real20|contract]`
- **Offline proof validation (0 AI tokens, runs in `npm run test:scripts`):**
  `node scripts/bench/done-gate.mjs --validate` (and `scripts/bench/done-gate.test.mjs`) verifies all 20 starter suites pass on the buggy code, all 20 hidden proofs fail on the buggy starter, and all 20 pass on the reference fix.
- **Preview a run offline:** `node scripts/bench/done-gate.mjs --preview --mode both --alternate-order` prints the selected task order, execution count and Faber limit without opening a model or writing files. Add the same selection and model flags used for a live run.
- **Live measurement (manual, spends your own subscription quota):**
  - Plain CLI only: `node scripts/bench/done-gate.mjs --run --plain claude [--only id,id] [--out <dir>]`
  - Head-to-head (Plain CLI vs. Faber's R599 hard done gate). The Faber side built a Rust example that left with the Rust engine,
    so `--faber` and `--mode faber` do not run until the runner is moved to the TypeScript engine:
    `node scripts/bench/done-gate.mjs --run --faber --plain claude [--vendor claude|codex|auto] [--only id,id] [--out <dir>]`
  - Faber only: `--run --mode faber --vendor claude`
  - Use `--alternate-order` with a paired run to start the direct CLI on the first selected task and Faber on the second, alternating thereafter. The default is direct first on every pair. The JSON records the schedule and the 1-based position of each execution within its task.
  - Pin the model and reasoning effort with `--model <id> --effort <level>`. Both sides use them when the providers match. For a mixed or auto-provider comparison they apply only to Faber. Plain-only runs apply them to the plain CLI.
  - The JSON records the requested settings and each side's elapsed time before hidden checks. The spending limit and cost estimate cover only Faber.
  - Scorecards show median elapsed time before hidden grading, including the number of timed runs. Faber also reports `replyMs`, the sum of its recorded assistant reply durations for that task. This includes tool use. It is unavailable if any reply lacks a timer. Project setup, time between turns, the final grace period and shutdown are outside these reply timers. Direct CLI runs only expose elapsed time.
  - Use a new or empty `--out` directory for each run. The runner reserves it before starting either side, including interrupted runs. Invalid limits or missing option values stop before dispatch.
  - Writes `results.json` and `scorecard.md` counting claimed `"done"`, reported `needs_you`, false `"done"`, proof repair asks, and solved tasks.

## December 1, 2026 paired run

At [`c41537465`](https://github.com/startRED/faber/commit/c415374654382733cc45c0e9e2132452656a2624), direct Codex passed all hidden checks on 18/20 tasks and Faber with Codex passed on 17/20.
Both passed on 17, only Faber on 0, only direct Codex on 1, and neither on 2. [All 40 execution rows](../../bench/done-gate/measurements/2026-12-01.csv)

- Both requested `gpt-6.1-sol` at medium effort. One attempt per task and setup, direct first, same starter and prompt, 300-second timeout. These small tasks were selected from known past bugs.
- Median elapsed time was 36.8 s direct and 56.9 s in Faber. The runner can wait eight seconds for follow-up work after a Faber reply. Across the 20 saved conversations, median assistant reply time was 47.9 s, including tools. The median per-task time outside the reply was 8.7 s. The 24 recorded Verify calls took a median of 0.33 s per task, summed within each task. Direct CLI reply timers were unavailable. Hidden grading ran outside the timers. Other local jobs shared the machine.
- Faber completed 20/20 tasks in one model turn and recorded 0 proof repair requests. Its ledger reported an estimated US$1.9086 across 20 runs. Direct cost was unmeasured.
- Case 09's original starter omitted the parsed response fields supplied by the hidden grader. Both submissions failed that fixture and passed a two-redirect replay with standard HTTP headers. The original verdicts stand. [Later fixture documentation](https://github.com/startRED/faber/commit/08c55b21507b35d2c3aaffb0bcbd1987906bf719)
- Case 17 passed only on direct Codex. Faber handled a thrown probe error but missed the returned status shown by the existing interface. In a separate local replay, direct Codex handled both forms.
- In case 19 both submissions identified the missing target and source, but named the source field `file`; the grader required `from`. The prompt specified no output field names. Both original failures stand.
- The hidden verdicts and check names were replayed against all 40 saved folders. Raw result SHA-256: `214307d1d35ad0e8ae8c5a662e6a3efd3af5bc4d34b64000a529959cbce829e7`.

In the CSV, `hidden` is the primary pass/fail verdict. Direct `claimed` uses exit zero as a proxy, while Faber reads the structured wrap-up. `ms` is elapsed time before hidden grading. For Faber, `replyMs` comes from the stored reply timer. `verifyCalls` counts Verify calls and `verifyMs` adds their non-overlapping start-to-end intervals. Empty fields are unavailable or inapplicable.
The exploratory `protected` field counts a passing solution whose own tests pass on its final code and report an assertion failure when only the original implementation is restored. Two direct-side suites timed out at 18 seconds after the original code was restored, one after reporting an assertion failure. Neither counted. This additional rule was recorded during the run before the complete score was available.
