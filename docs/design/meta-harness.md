# Meta-harness: plan of action, risk-sized review and automatic checks

How Faber acts as the expert who uses the AI for the person (R602–R605). The living idea and thesis are in
[meta-harness.md](../ideas/meta-harness.md).

## Declarative plan of action

One pure data table (`engine-core/src/action_plan.rs`, wired by `engine/src/engine/action_plan.rs`) maps a request's
`Situation` to its `ActionPlan`:

- **Small, low-risk, fresh, non-bug requests**: zero extra prompt overhead (`turn_guidance` returns `None`, `CoordinationMode::Direct`), no
  auto-plan, no independent review (`ReviewDepth::None`). Opening or adding a project starts zero CLI sessions.
- **On-demand coordination with adaptive effort (R619)**: preserves New conversation and direct chats; when a follow-up matches an active child conversation in the same project, `CoordinationMode::FollowUpChild` routes it back to that child without an extra model call; large or open medium work uses `CoordinationMode::DelegateWithBrief` (5-part brief: deliverable, scope/non-goals, proof check, stop on missing access/data, approval boundary); user-initiated open-hard turns step up to `TurnRole::Planning` even while a plan is under way so decomposition is never pinned to low effort.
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
tagged `UsagePart::Watcher` on a quiet, unpaused project with off-hours watching enabled. Standing goals record zero-spend
passing script checks, fixes, and expiring-quota reviews in `Goals::Day` and surface a calm one-line morning summary
(`away.summary.*`) in the project's Standing goals fold.

## Engine-enforced limits, durable pause and 1-to-1 approvals (R619)

`engine-core/src/project_guard.rs` and `engine/src/engine/project_guard.rs` enforce project-level limits in code rather
than prompt hints (`Project::paused`, `Project::limits`, `project_pause` and `project_limits` in `Person` reach):

- **Durable whole-project pause**: `set_project_paused(id, true)` persists `paused = true` to `projects.json` before
  interrupting active conversations, helpers and PR timers, and blocks schedules, standing goals, quota-reset resumes,
  PR auto-fixes, expiring-quota passes, helpers and child starts across restarts until resumed. Queued messages stay queued,
  and sends, session starts and compaction wait for resume. Unsaved local work stays intact and uncertain external actions
  are never replayed.
- **Structured limits**: `maxConcurrent` caps simultaneous helpers, child conversations, schedules and standing-goal fixes;
  `proposeBeforeStart` blocks automatic child spawns until approved; `maxPendingReviews` holds new parallel children and
  schedules once finished child deliveries await review (while keeping review helpers admitted so work can close).
- **1-to-1 approvals**: permission answers resolve only the exact `(conversation, turn, request_id)` once and reject
  replays as `error.permission.stale`, never releasing a second pending approval.

## Verifiable batches and stall diagnosis (R619)

The lead can add `contract.batch` to the existing plan. `items` is keyed by writable step id and records optional catalog
tool ids, subscription ids, whether the piece repeats a pattern, and whether failure would be costly. Each piece names
its own plan `check`, and `integratedCheck` names an executable check for the joined result. Ordinary plans need no batch.

The plan response checks the project folder, installed catalog tools that the project has not disabled, and connected
subscriptions. It reports each shared blocker once with the affected step ids. Child starts through `conversation.start`
recheck the same prerequisites. Dependent work runs in order. Independent work can run together within the existing
project limits, with a pilot first only when at least three ready pieces repeat a pattern and failure is costly. The lead
joins and marks the pilot done, then proves it in the lead's copy before it can start the rest. File reservations, scope,
project pause, worker limits and approvals still use their existing checks.

The lead joins and marks every piece done, then verifies the named checks in its copy. The conclusion gate needs the
pieces' checks and a separate integrated check that began after the latest piece change and covers the latest source
edit. A new edit or an unsettled failed check prevents an older pass from closing the batch.
A follow-up alone does not remove the saved batch or its proof requirement.

**Why stalled?** is a disclosure on an existing running row with a diagnosis. It shows the blocker, who can unblock the
work, and the last progress when available. The engine uses conversation, running-row and existing project-list state.
Opening the disclosure adds no request, process, timer, or approval action.


The person sets the rules in Settings ([project controls](project-controls.md)); `set_project_limits` replaces the whole
record. The `rules` argument of `project_limits` still takes whole directives, one per line, and patches the saved
limits; no screen uses it. Conversation prompts, quoted lines and examples embedded in other text do not configure a
project.

A child start or resume under the proposal rule shows its title and brief on the conversation's consent card. Approval
spends that proposal once and rechecks admission, including pause, concurrency, and pending reviews. A new turn or a
restart invalidates the request. Helpers continue to use their own admission rules.

Enabling publish approval saves the rule, interrupts active project work and retires warm sessions before another
turn can use them. Project sessions and writing helpers use Ask instead of Full access, Auto or Accept edits.
Plan and Isolated keep their mode. Native hooks and native subagents are off while the rule is enabled. Faber starts
its own helpers with the project's effective mode. On new and resumed sessions,
Codex gets untrusted approval with a human reviewer and Claude Code gets command ask rules. Antigravity's default mode
can run commands without a request, so protected projects only use it for read-only helpers. Helpers that cannot show
permission cards decline requests. Disabling the rule returns the project's next sessions to the person's saved access.

Faber asks once for each recognized publication request it receives, such as a Git push, a GitHub pull request write
or a package publish. Approval is not remembered and cannot approve a neighboring request. The command table has no
native publishing verb. External terminals, scripts, aliases, integrations and browser actions outside the agent's
permission requests are outside this control. An action already in progress when the rule is enabled may have taken effect.

## Request deliveries and continuation (R619 Slice 5)

- **Request files** on the user message calls `request_deliveries`, which takes a conversation and a saved user message. It uses that request's
  saved reply links, file cards, visual snapshots and successful editing steps. It checks only the named paths using
  the conversation's existing file boundary. A plain folder works through the same project path, including reports,
  research notes and rendered media. Opening a project does not start this lookup or an AI turn.
- The response identifies the source reply and whether the named file is current, changed, unavailable or superseded.
  It compares the recorded reply intervals to the later of the file's write and filesystem change times, plus the
  recorded size when available.
  An observed later write to the same path earns the superseded label only when the file belongs to that later
  interval. The newer reply ID is the evidence. The older request can open the current file and show its own proof.
  Distinct filenames do not establish replacement.
- Proof includes a recorded inspection or check ID and its start/end times. It must name the file and start strictly
  after the file's modification time. An unrelated project-wide pass or prose claim does not qualify. A file changed
  outside the recorded interval loses the proof. An unresolved failed check suppresses earlier receipts.
- **Continue in another project** in the reply menu opens an empty summary and destination picker. Send explicitly
  calls `continue_project_summary` with the source reply. The destination links back to the source conversation. The normal send creates a fresh conversation, saving the summary and
  origin link together. The source history, attachments, tools and model session are not transferred; the destination
  applies its own project folder, permissions and pause.
