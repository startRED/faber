# Meta-harness: plan of action, risk-sized review and automatic checks

How Faber acts as the expert who uses the AI for the person (R602–R605). The living idea and thesis are in
[meta-harness.md](../ideas/meta-harness.md).

## What a request gets

R602 and R603 describe one table with a plan per kind of request (coordination mode, a planning prompt by size, a second
opinion on low confidence). No such table was in the code when the engine moved, on either engine. What is there is
below: the routing answer's size and risk (`src/core/route.ts`) size the review, and a new subject names the conversation
again (`src/engine/auto/turn.ts`).

## Risk-sized review (R604)

`src/engine/review.ts` scales independent review by `ReviewDepth`:

- `None`: small, low-risk changes skip review and reply immediately (`Next: stop (not needed for small low-risk work)`).
- `Single`: medium risk or medium/large non-high-risk changes run one independent reviewer (other maker if available
  with quota, else a fresh skeptical session of the writer's AI).
- `CrossMaker`: high-risk changes (auth, payments, stored data, permissions, security) and unrouted/hand-picked turns
  run two reviewers (other maker plus fresh skeptic).

Caller-supplied `risk` in the `review` tool input can only raise (`max`) the engine's assessed depth, never downgrade
it (R146).

## Auto-discovered project checks (R603)

When a project has no `## Proof commands` block in `AGENTS.md` or `CLAUDE.md`, `src/projects/project/checks.ts`
discovers safe standard checks without following repo symlinks and validates every command
through `commandTokens`:

- `package.json`: `npm test` (ignoring npm's default `"no test specified"` placeholder), `npm run typecheck`,
  `npm run lint`, `npm run build`
- `Cargo.toml`: `cargo test`
- `go.mod`: `go test ./...`
- `pytest.ini` or `pyproject.toml` mentioning `pytest`: `pytest`
- `Makefile` with a `test:` target (excluding `:=` variable assignments) when nothing else was found: `make test`

Discovered checks that pass validation are marked `autoFound`.

## Compact project map at start

`src/projects/project_map.ts` scans a project root deterministically with zero LLM calls, zero child processes,
and never follows symlinks to produce a compact summary (`<= 1,500` bytes: stack, top-level
folders, entry points, key config files, and discovered checks). Results are cached per project root by structural
fingerprint (`CACHE_CAP = 32`) and injected once into the 6 KiB `faber-start-card` at session start (`cardWithContext`),
adding zero per-turn overhead.

## Global preferences memory

`src/store/global_memory.ts` stores cross-project preferences (`language`, `taste`, `stack`, `lesson`) in
`<data_dir>/global-memory.json`, never touching `~/.claude`, `~/.codex`, or CLI credentials. Mutations require
`Write Person` host commands (`global_memory_add`, `global_memory_remove`, `global_memory_promote`, `global_memory_dismiss`),
viewable and editable inside a closed fold under Settings > General > You (`ui/GlobalMemory.tsx`, zero DOM when closed).
Every preference is validated on both write and read (`validateText`, `src/store/global_memory.ts`), rejecting URLs,
secrets, credentials, private CLI paths, control/bidi characters, backtick fences, and permission-widening or check-skipping
instructions. Repeating patterns seen across 3 distinct projects (`PROMOTION_PROJECTS = 3`) surface as promotion suggestions
for the person to keep or dismiss.

## Off hours: expiring quota and script-gated morning summary (R605)

Background AI work runs only on expiring subscription quota (`expiringQuotaCandidate` in `src/core/budget.ts`):
`Billing::Subscription`, fresh reading (`<= 1 h`), no overage/paid fallback/counting/shared-account jump,
all vendor-wide windows below 80%, and a live window with `<= 20%` remaining (`> 10 min` left) and `>= 30%` unused quota.
`src/engine/expiring_quota.ts` rides on the existing 30-second look (checked every 5 minutes,
at most once per expiring window via cooldown, zero new timers/processes at rest) and runs one bounded read-only pass
tagged `watcher` on a quiet, unpaused project with off-hours watching enabled. Standing goals record zero-spend
passing script checks, fixes, and expiring-quota reviews in `Goals::Day` and surface a calm one-line morning summary
(`away.summary.*`) in the project's Standing goals fold.

## Engine-enforced limits, durable pause and 1-to-1 approvals (R619)

`src/core/project_guard.ts` and `src/engine/project_guard.ts` enforce project-level limits in code rather
than prompt hints (a project's `paused` and `limits`, `project_pause` and `project_limits` in `Person` reach):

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
