# The week test

Measures the meta-harness thesis ([meta-harness.md](../ideas/meta-harness.md), R605, R619) over a realistic week of work on
one project instead of isolated 2-file tasks.

The Faber arm (`scripts/bench/week-test.mjs`) still builds a Rust example that left with the Rust engine, so it does
not run until it is moved to the TypeScript engine.

## Suite and arms

`bench/week-test/suite.mjs` defines one starting project (`corte-real-barbershop`) and 12 sequential requests written the
way a layperson writes: vague feature build, small follow-up edits, mobile layout bug, recurring double-booking bug,
subject switches (marketing FAQ, CSV export), a 3-day pause checking if a bug still exists, ambiguous reminders, small copy
tweak, high-risk admin authentication, and confirmation card polish.

Three arms run on the same model:

| Arm | How it runs |
| :--- | :--- |
| `layperson-direct` | One long plain-CLI session across all 12 requests (reusing the same CLI session id) |
| `expert-direct` | Manual fresh sessions on subject switches, plans on medium/large work, verification and cross-maker review on high risk |
| `layperson-faber` | The exact same layperson texts in one Faber project conversation via `done_gate_turn` |

## Commands

```bash
node scripts/bench/week-test.mjs --list
node scripts/bench/week-test.mjs --validate
node scripts/bench/week-test.mjs --preview [--arms ...] [--only ...] [--without <technique>]
node scripts/bench/week-test.mjs --run --budget <usd> [--plain claude|codex] [--vendor auto|claude|codex] [--out <dir>]
```

- `--validate` runs offline (0 AI tokens): confirms starter tests pass, every step's hidden proof fails before its step,
  and every step's tests and proof pass sequentially after its reference patch.
- `--preview` prints the suite SHA-256 hash, planned session counts, user message counts, and **planning-only** cost
  estimates without calling any model.
- `--without <technique>` switches off one technique at a time (`one-read`, `auto-plan`, `fresh-session`, `carry-on`,
  `risk-review`, `brevity`, `project-map`, `lessons`, `debug-confidence`, `resume-stale-check`) for ablation runs.
- `--run --budget <usd>` requires an explicit positive budget approved by the owner, executes the arms sequentially through
  the real CLI/Faber runners, stops before exceeding `--budget`, writes `week-test-receipt.json` and
  `week-test-scorecard.md` when `--out` is set, and never runs in `cargo t` or CI.

## Scoreboard contract (R619)

`scoreWeekRun` refuses to declare `pass` on partial or unmeasured runs:

- **Completeness:** all three arms must cover the exact same 12 request IDs with no missing, duplicate, or unknown rows;
  otherwise `thesisVerdict` is `incomplete`.
- **Measured usage:** every row must report finite non-negative input, output, and cache-read tokens, USD cost, and elapsed
  milliseconds with `incompleteUsage !== true` and non-zero total tokens per arm; otherwise `thesisVerdict` is `inconclusive`.
- **Full accounting:** helper, review, and auxiliary tokens are counted in `firstTimeTokens`; post-done corrections, human
  review minutes, and out-of-scope changes are tracked alongside proofs, cost, and time.
