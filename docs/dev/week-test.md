# The week test

Measures the meta-harness thesis ([meta-harness.md](../ideas/meta-harness.md)) over a realistic week of work on one project
instead of isolated 2-file tasks.

## Suite and arms

`bench/week-test/suite.mjs` defines one starting project (`corte-real-barbershop`) and 12 sequential requests written the
way a layperson writes: vague feature build, small follow-up edits, mobile layout bug, recurring double-booking bug,
subject switches (marketing FAQ, CSV export), a 3-day pause checking if a bug still exists, ambiguous reminders, small copy
tweak, high-risk admin authentication, and confirmation card polish.

Three arms run on the same model:

| Arm | How it runs |
| :--- | :--- |
| `layperson-direct` | One long plain-CLI session across all 12 requests |
| `expert-direct` | Manual fresh sessions on subject switches, plans on medium/large work, verification and cross-maker review on high risk |
| `layperson-faber` | The exact same layperson texts in Faber |

## Commands

```bash
node scripts/bench/week-test.mjs --list
node scripts/bench/week-test.mjs --validate
node scripts/bench/week-test.mjs --preview [--arms ...] [--only ...] [--without <technique>]
node scripts/bench/week-test.mjs --run --budget <usd>
```

- `--validate` runs offline (0 AI tokens): confirms starter tests pass, every step's hidden proof fails before its step,
  and every step's tests and proof pass sequentially after its reference patch.
- `--preview` prints the suite SHA-256 hash, planned session counts, user message counts, and estimated API-equivalent cost
  without calling any model.
- `--without <technique>` switches off one technique at a time (`one-read`, `auto-plan`, `fresh-session`, `carry-on`,
  `risk-review`, `brevity`, `project-map`, `lessons`, `debug-confidence`, `resume-stale-check`) for ablation runs.
- `--run --budget <usd>` requires an explicit positive budget approved by the owner and never runs in `cargo t` or CI.
