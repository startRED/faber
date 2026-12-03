# Delegation, schedules, workflows and usage

R590 sets the direction: build Faber's own versions of the four features and fit them into the existing app. The design
below is an AI implementation proposal. The product map marks what has shipped. The behavioral reference was T3 Code's
user guides and its server and web flows for delegated completion, scheduled dispatch, durable steps and usage. Faber
uses its own conversation, permission, routing and storage contracts.

## Give part of the work to another AI

The team row in a project reply shows a piece by name, who is working on it and what came back. A running or waiting child can be stopped from that row. Open a longer piece to
read or write in its own conversation, see a question, or stop that piece. The parent remains one click away. The
person can ask for a specific model or a separate copy of the project in the same conversation. The reply says where
the work happened and gives a short result with links to the change and checks. A separate copy leaves the changes
there for review and uses the existing copy and integration flow.

This extends the R161 helper and R198/R521 started conversation as one delegation concept with two sizes. A quick
helper stays short-lived and can return inline. A longer piece uses the existing full child conversation with its own
composer and the existing family relationship. Native CLI helpers keep their existing reply rows. Faber can wait for
the result or let the parent work in parallel. Waiting releases the parent's turn and wakes it on delivery, so the
parent does not need to poll or hold a paid turn open. Reuse R573 batching for routine successes and send the last
result, questions, failures and stops promptly. Stop only the chosen piece or use the existing team stop when stopping
the whole family. On restart a stopped or interrupted piece is visible and can be resumed explicitly.

The existing project start operation should expose the same options through the shared table and legacy tool. Its
engine rules still own family, depth, permissions and concurrency. Same folder is for read-only work or pieces with
non-overlapping writes. Edits that could overlap get separate copies. A child inherits at most the parent's mode and
authorized folders. The command cannot request a higher mode or grant folders. Auto routes by work type, quota and
available plan, including R563's cross-maker rule; an explicit unavailable choice is returned as such. Preserve
existing conversations, helper receipts, links, pending reports and separate copies. Add optional fields with defaults
matching today's behavior. Use the existing report identifiers for delivery and reuse the child conversation as the
result record.

The shared start command and the legacy tool accept the same work description for model routing. With the parent's
Auto choice, naming a model can choose an eligible AI other than the one answering in the parent.

## Ask Faber to run something later

In Settings > Projects, open the project's schedules next to standing goals. A schedule asks for one prompt, when
to run it, and where its result should appear. The list shows the next run and the last outcome. Open a row to read its
history, edit, pause, resume or Run now. A run opens an ordinary project conversation from the same project and can
also keep returning to a conversation the person chooses. Missing or archived targets are explained in the history
and can be reassigned by the person.

A standing goal watches a condition; a schedule runs a prompt. They share a dispatcher and project entry point. The
existing goal settings, proof requirements, two-failure rule, crash watch and daily cap keep their meaning. A schedule
can use local time, a repeating interval, a one-time instant, or an authenticated event. Display the time zone and
the next actual instant before saving. Record skipped intervals while Faber is closed, with at most one eligible
catch-up run per schedule inside its grace period. A one-time run stays pending until its clear expiry or until it
runs. Local times repeated by a clock change get one occurrence, and a skipped wall-clock time uses the next valid
time. Run now has its own occurrence and leaves the recurrence unchanged.

Use the same `Engine::watch_accounts` Tokio task in `engine/src/engine.rs` that calls `Core::goals_tick` about every
30 seconds. Add one due check beside that call and use the engine's existing admission and unattended billing rules.
Nothing runs when the engine is closed. A schedule below its cap can wait for a known subscription with room, or
use an eligible alternative if set to Auto. Unknown billing, per-use billing and paid fallback cannot start unattended
work (R86/R199). Keep a short reason and the next chance to run. A click on Run now still uses the automation's cap
and subscription-only admission. This avoids accidental charges and shows what a scheduled run would do.

Keep schedule definitions and bounded run history in versioned project data alongside the existing goal file.
Use the existing goal file format as-is and default schedules to empty for earlier projects. A claimed occurrence is
persisted before enqueue, with a stable run and conversation reference. Starting, resuming, editing, or receiving a
duplicate event cannot make that occurrence run twice. On recovery reconcile the claim with the conversation or
surface an interrupted run, keeping history after retirement until its retention limit. File failures surface
through the regular save error path. Put webhook intake behind its own security review. The initial design uses the
existing host's authenticated boundary, with replay protection, bounded request size and rate, a revocable secret held
in the OS credential store, and only mapped data fields passed to a prompt. Credentials and raw request bodies stay
out of logs, conversation files and tooling returns. A local app remains offline while closed.

General project summaries omit private schedule and workflow definitions. Dedicated controls check their own command reach before reading them.

The first scheduler engine slice implements local timers, durable occurrence claims and run receipts. It opens an independent project conversation for a due schedule. A saved draft remains off until an approved control enables it. Continuing in a chosen conversation and external events require later slices.

## Save a repeatable plan

Save a project's ordered plan as a workflow, then open it from the same project controls to edit it, run it or see
what happened. The run shows one short line per step with the outcome and its evidence. The person can open an
agent step as a conversation, answer a question from the existing attention list, retry a failed step, or stop a run.
Build the plan from the conversation or edit the steps in place. The step list supports a prompt, a project check or
approved project command, and a question for the person; schedules and PR or issue events start runs.

Keep going continues the current conversation; the workflow is a saved plan with named steps and durable
checkpoints. Use Keep going's admission, stopping and quota rules for the work, the same full conversations used by
delegation, the Results ledger for evidence and the Follow PR watcher for supported updates. Extend the existing
forge polling only where needed to read new issues and PRs, with a saved cursor and stable event IDs. Keep mission
internals on their current callers. No missions board or second verifier is needed. A workflow can run the project's
confirmed checks and request review rounds sized to the risk, preferring the other AI with quota and otherwise a
fresh read-only session as R146/R543 allow. Completion requires the configured proof and persisted outcomes.

A run snapshots its definition revision and inputs. Save the current step, its stable invocation ID, result or
outstanding question, and each finished step's evidence before advancing. Resume the same revision after restart.
Completed steps stay completed; an interrupted command with an uncertain external effect pauses for a decision.
A new run sees edits. Project commands use the confirmed executable and validated arguments and the existing
process containment. Stop cancels active work and withdraws its open question. Follow and scheduled dispatch feed the
same workflow start so retries are deduplicated. No extra trigger clock or script interpreter is needed.

The first workflow storage slice keeps revisions and immutable run snapshots in project data. It checkpoints the attempt ID and finished receipts, preserves an open question across reload, and leaves interrupted steps for explicit recovery. Step execution and the controls are separate work.

## See how much the AIs used

Open Accounts and limits from the existing sidebar quota shortcut, then see Usage in that same place. Choose Last
24 hours, 7, 30 or 90 days, an AI, or a project. Show input and output tokens, cache reads and writes, cache hit
share where the denominator is known, and what those turns would cost at API rates. Keep each subscription's
current limits, pace and reset time in the existing account cards. The usage view labels estimates and partial
coverage, shows when a limit was last read, and keeps activity outside Faber in the account reading only (R90/R580).

Use Faber's persisted per-turn accounting, helper and background usage where attribution is recorded, Results and
the existing price and quota readers. Do not inspect external CLI transcript directories or any CLI login files.
Price cache reads and writes separately. Use the driver-normalized input convention when computing hit share and
sum token counts before dividing. Count a helper or delegate once, under the AI that ran it and the project that
requested it. Accept older data with missing model, token category, cost or time information, and label the affected
coverage. Respect rewind and deletion for conversation-derived results. Include supported Chat activity in overall
totals. For new accounting that needs an index, use rebuildable, bounded data derived from Faber's own records;
never load all transcripts into the renderer or core at startup.

The first Usage data slice reads reply counters on demand, off the engine lock, and reuses the existing quota snapshot. It counts a saved reply once. Old replies whose helper counters are blended across providers stay in an unattributed row so neither provider is overcounted.

The Usage screen slice adds, in the same single pass, rows per AI (with its conversation count), per model, a timeline of
API value and tokens per local day (per hour over 24 hours, cut on the account clock, which the report returns so the
screen names each step on it) and the eight costliest
conversations with their titles; the meter keeps at most 64 of those in memory while it reads. Each reply's value is
split by kind of token with the model's published rates; a CLI-reported total is split in its counters' proportions and
one that cannot be split (no published price, blended helpers) is "other". What the cache saved is the cache reads priced
at fresh input minus their cache price. The command is screen-only, so agents' reach is unchanged.

## Reach through the shared command table

The screen, terminal and agent use the same command table (R459/R499/R585). Find and run apply the same reach
checks. Plan and Isolated receive true reads only; project commands stay in Projects. The project and caller are
resolved from engine-owned state. The draft for a recurring or externally triggered run carries no authority to
activate it later.

| Reach | What is available |
| :--- | :--- |
| Free | Usage, limits and existing shareable results. List and read schedules and workflows for the allowed project, returning public status and short outcomes without credentials, private webhook payloads or unrelated conversation text. Keep the existing exception for starting a project agent's own child, with its current engine checks. |
| Own | Inspect, wait for or stop work the agent owns under the existing family rules. Pausing or resuming an automation is distinct from stopping one active child. |
| Ask | Draft a schedule or workflow, and request an edit, run, pause, retirement or resume. An explicit card remains necessary for recurring work and actions that spend quota even in Full access (R587). The person can also send allowed operations from the terminal. A workflow question is answered by a person through the existing card. |
| Person | Sign in, allow charges, add or raise authority, save or change credentials, enable or change external triggers and trust, and answer approval cards. The agent sees connection status only. |

The shared table and the existing dispatcher enforce admission again at execution, even after the definition has
been saved. Review any changes to reach, unattended authority or secrets with two security reviewers before shipping.

## Implementation order and acceptance

Each row is a target of 300–1,000 changed lines including focused tests. Tests use fake clocks, drivers, storage,
forge responses and check runners; unit tests never start real processes, CLIs or Git. Add each deliverable to the
product map and this page when it lands. A visible slice also keeps the design page and five hand-written locales
in sync, checks keyboard and screen-reader paths, and gets the existing visual proof. The plan does not modify
lane A's reply, lane B's quota policy or lane C's updater. Their minimal integration points are the existing row,
admission API and account clock, with the seam named in the commit when changed.

| Slice | Acceptance |
| :--- | :--- |
| 1. Delegation engine | Reuse child startup and receipt delivery. Validate model and copy choice; same-folder and separate-copy tests cover scope and cross-maker routing, and wait and cancel tests cover restart and duplicate delivery. |
| 2. Delegation commands | Expose in the shared table and legacy tool with a single engine contract. Tests exercise real dispatch with fakes, legacy arguments, allowed families and other-family refusal. Pause for two reviews if effective reach changes. |
| 3. Scheduler engine | Timer, versioned definitions, run claims and history on the account clock. Fake time covers missed runs, edits, overlap, time changes, restart and unknown or billed accounts. |
| 4. Usage data | Range and project filters over saved Faber usage with cached tokens, estimates and coverage. Fixtures cover older data, cutoffs, rewinds, duplicate accounting and current limits. |
| 5. Delegation and Usage screens | Ship as separate screen changes. Open and stop a child from its existing row; open the account usage view on demand and filter by time, AI and project. |
| 6. Schedule controls | List, edit, pause and Run now with history and next-run labels. Test shared dispatch and screen flows through the same project data. Review the authority changes before shipping. |
| 7. Workflow engine | Persist definitions and step checkpoints and reuse project admission. Test re-opening at an approval, interruption mid-step, cancel, process result capture and refusal to replay uncertain side effects. Split command approvals into a reviewed slice if they change reach. |
| 8. Workflow controls | Save and edit the ordered plan, follow its run and answer its waiting question. Test that an edited definition does not change a run already in progress. |
| 9. Event triggers | Reuse forge polling for PR and issue starts, then add authenticated webhooks in a separate slice. Replay, revocation, hostile inputs and offline recovery have focused tests. The webhook diff stops for two security reviews before ship. |

## Idle cost

No new resident process, thread, timer, transcript scan or mounted view while idle. The existing account tick
checks one cached next-due value and returns when nothing is due. Load one compact schedule index when first needed
and keep bounded run records on disk. Usage loads on demand and can release the response when the view closes.
Running agents and confirmed commands use the existing worker limits; waiting for a result or a question holds no
running child merely to wait. Measure idle RAM and CPU against the base with and without configured schedules, a
waiting workflow and a closed Usage view. R125 remains under 500 MB idle with the existing 400 MB test gate.
Record measurements in each change that adds resident state or changes work done by a process.
