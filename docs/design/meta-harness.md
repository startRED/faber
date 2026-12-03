# Meta-harness: plan of action, risk-sized review and automatic checks

How Faber acts as the expert who uses the AI for the person (R602–R605). The living idea and thesis are in
[meta-harness.md](../ideas/meta-harness.md).

## Declarative plan of action

One pure data table (`engine-core/src/action_plan.rs`, wired by `engine/src/engine/action_plan.rs`) maps a request's
`Situation` to its `ActionPlan`:

- **Small, low-risk, fresh, non-bug requests**: zero extra prompt overhead (`turn_guidance` returns `None`), no
  auto-plan, no independent review (`ReviewDepth::None`).
- **Auto-plan by size (R603)**: medium and large project requests (or manual Plan mode) receive a concise 3–5 line
  planning prompt and attach the one-read `RequestContract` (`goal`, `limits`, `done_when`).
- **New subject with cold cache**: rotates cleanly to a fresh CLI session (`Conversation::fresh_after`), drops stale
  prior-subject history, clears consecutive debug failure counters, records a quiet `wake.cleared` act, and passes a
  1-line non-code handoff.
- **Carry on to the end by default (R603)**: project requests with a `done_when` contract or medium/large size carry on
  automatically up to `AUTO_CARRY_ON_MAX` (20) turns in `engine/src/engine/carry_on.rs`, while preserving all safety
  guards (Stop, unanswered questions, unchanged files, failing checks, and quota pacing).
- **Debugging with confidence and second opinion**: project bug reports ask the AI to reproduce first and report its
  root cause with a confidence percentage. A failed check escalates the plan (`escalate_after_failure`). When confidence
  is below 80% or two consecutive fixes fail and another maker's AI is available, Faber runs one bounded, read-only
  cross-maker consultation tagged `UsagePart::SecondOpinion` using the cheapest eligible non-Gemini profile.
- **Resuming stale work**: resuming a project conversation idle for at least 24 hours instructs the AI to check current
  files against base and confirm the problem still exists before editing.

## Risk-sized review (R604)

`engine/src/engine/review.rs` scales independent review by `ReviewDepth`:

- `None`: small, low-risk changes skip review and reply immediately (`Next: stop (not needed for small low-risk work)`).
- `Single`: medium risk or medium/large non-high-risk changes run one independent reviewer (other maker if available
  with quota, else a fresh skeptical session of the writer's AI).
- `CrossMaker`: high-risk changes (auth, payments, stored data, permissions, security) and unrouted/hand-picked turns
  run two reviewers (other maker plus fresh skeptic).

Caller-supplied `risk` in the `review` tool input can only raise (`max`) the engine's assessed depth, never downgrade
it (R146).

## Auto-discovered project checks (R603)

When a project has no `## Proof commands` block in `AGENTS.md` or `CLAUDE.md`, `engine-projects/src/project/checks.rs`
discovers safe standard checks using `symlink_metadata` (never following repo symlinks) and validates every command
through `command_tokens`:

- `package.json`: `npm test` (ignoring npm's default `"no test specified"` placeholder), `npm run typecheck`,
  `npm run lint`, `npm run build`
- `Cargo.toml`: `cargo test`
- `go.mod`: `go test ./...`
- `pytest.ini` or `pyproject.toml` mentioning `pytest`: `pytest`
- `Makefile` with a `test:` target (excluding `:=` variable assignments) when nothing else was found: `make test`

Discovered checks that pass validation are marked `ProofView::auto_found = true`.
