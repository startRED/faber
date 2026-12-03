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

## Compact project map at start

`engine-projects/src/project_map.rs` scans a project root deterministically with zero LLM calls, zero child processes,
and `symlink_metadata` (never following symlinks) to produce a compact summary (`<= 1,500` bytes: stack, top-level
folders, entry points, key config files, and discovered checks). Results are cached per project root by structural
fingerprint (`CACHE_CAP = 32`) and injected once into the 6 KiB `faber-start-card` at session start (`rules::card_with_context`),
adding zero per-turn overhead.

## Global preferences memory

`engine-store/src/global_memory.rs` stores cross-project preferences (`language`, `taste`, `stack`, `lesson`) in
`<data_dir>/global-memory.json`, never touching `~/.claude`, `~/.codex`, or CLI credentials. Mutations require
`Write Person` host commands (`global_memory_add`, `global_memory_remove`, `global_memory_promote`, `global_memory_dismiss`),
viewable and editable inside a closed fold under Settings > General > You (`ui/GlobalMemory.tsx`, zero DOM when closed).
Every preference is validated on both write and read (`validate_text` + defense-in-depth in `for_card`), rejecting URLs,
secrets, credentials, private CLI paths, control/bidi characters, backtick fences, and permission-widening or check-skipping
instructions. Repeating patterns seen across 3 distinct projects (`PROMOTION_PROJECTS = 3`) surface as promotion suggestions
for the person to keep or dismiss.

## Off hours: expiring quota and script-gated morning summary (R605)

Background AI work runs only on expiring subscription quota (`engine-core/src/budget.rs::expiring_quota_candidate`):
`Billing::Subscription`, fresh reading (`<= 1 h`), no overage/paid fallback/counting/shared-account jump,
all vendor-wide windows below 80%, and a live window with `<= 20%` remaining (`> 10 min` left) and `>= 30%` unused quota.
`engine/src/engine/expiring_quota.rs` rides on the existing 30-second `watch_accounts` tick (checked every 5 minutes,
at most once per expiring window via cooldown, zero new timers/processes at rest) and runs one bounded read-only pass
tagged `UsagePart::Watcher` on a quiet project with off-hours watching enabled. Standing goals record zero-spend passing
script checks, fixes, and expiring-quota reviews in `Goals::Day` and surface a calm one-line morning summary (`away.summary.*`)
in the project's Standing goals fold.

## Screen simplification (Order #6)

What became automatic leaves the everyday surface while staying reachable when needed (R125: zero hidden detail DOM mounted):

- **Review summary (`ui/Thread.tsx`)**: finished replies show one quiet button (`review.calm`, "Reviewed by another AI") instead of the raw `19 of 25` score; clicking it reveals the score and stop reason one click away.
- **Auto-discovered checks (`ui/ProjectSettings.tsx`)**: when `ProofView.autoFound` is true and checks have not changed, Settings > Projects shows `"Faber found how to check this project"` (`projects.proof.autoFound`) and folds raw shell commands behind `"View commands"`. When Faber cannot find checks or a project changes its checks, the full list and Confirm button remain shown.
- **Settings simplification (`ui/Settings.tsx`)**: under *How the AI works*, the expert switches (`set-hooks`, `set-trust`, `set-stronger`) live inside a closed `<Fold id="set-ai-advanced">` ("Advanced"), mounting zero DOM while closed.
- **Context meter and Keep going (`ui/App.tsx`)**: for everyday users (`experience !== 'experienced'`), the topbar hides `ContextMeter` (`Compact now`) until context is near full (`>= 85%`), and the composer hides the manual `Keep going` chip when off (carrying on to the end is automatic on project requests, R603; Stop always stays, and an active Keep going run still shows its chip). Experienced users continue to see both controls directly.



