# Building software

How Projects builds software: one voice with a team behind it, many workers, self-development and coherence.

Phase 4's [nightly CLI candidate checks](../dev/cli-qualification.md) detect launch-option and request-schema drift
without sign-in. Their metadata receipts always remain unqualified; authenticated turns, cancellation and cleanup
evidence are still needed before a candidate can authorize installation.

Plans carry a small, normal or risky size that never drops automatically. The engine classifies received permission
requests before approving them, raises the size at a boundary and holds the request for a contract covering that size.
Full access skips this check: only Antigravity asks there, and the other two never do (R644).
The question defaults to stating the contract; the original permission decision still applies afterwards. This layer
sees approval requests only, as described in [recording qualification](../dev/plan-boundary-qualification.md).

## Building software: one voice, a team behind it

Every project receives the same [efficient Git workflow](git-workflow.md): shared-object worktrees, idle incremental
housekeeping, safe copy retirement, existing package-manager caches and affected checks. It respects each project's
instructions and pipeline and needs no maintainer-specific paths or tools.

For frontend work, the existing guide delivery provides Faber's original `frontend-craft` and `frontend-proof`
skills ([contract](frontend.md)): project-aware composition and interaction states, followed by task, accessibility,
layout and resource evidence. They complement installed design skills and never impose Faber's own desktop theme
on another project. Delivery checks do not establish a measured gain in generated interface quality.
Work with sound gets `media-craft` and `media-proof` the same way ([contract](media.md)): the voice sets the clock,
music and effects come from instruments and recorded sounds, and the result is measured, not assumed.
The workflow exercises the latest running UI with isolated data by default, or the live app for authorized actual-state diagnosis, then fixes and rechecks visible defects. It reports unavailable app controls or access without claiming a mock proves the real flow.

Normal mode feels like Claude Code: the user talks only to Faber. Behind it, Claude and Codex sessions work in
parallel, each on what it does best, and the result must read as if one careful team made it.

Helpers split by kind of work rather than size. Each piece supplies `job` (read, build, review or advise), `kind`,
`difficulty` and `scope` (tight by default, or open). A hard open build reaches Auto's expert bar, while a build stays
within the lead model's strongest known row whenever a row there can do it. Economy lowers the level as before. Dependent pieces start after their
prerequisite reports; all helpers see the same folder. Briefs stand alone and reports stay short.

When both subscriptions allow the piece, the first eligible read, build or advice goes to the other maker. The team
includes the lead and every helper started since the last real person message, even if a helper ended or an automatic
continuation followed. Once mixed, quota-aware price chooses normally. Missing quota, billing restrictions, a missing
qualifying row or one connected maker retain normal selection; economy never forces a mix. Reviews still prefer the
other maker. An adviser only reads and recommends an approach, the main risk and what to check, using the cheapest
quota-priced row that clears the expert bar (hard in economy) and dominates the lead in both scores, strictly in at
least one. It may exceed the lead's row. Without one, the other maker's cheapest row over the same bar gives a second opinion; in economy, or with one maker, the lead is told to
decide itself. Advisers share the three-helper
limit. No model switches in the middle of a piece.

Sources read 2026-11-11: Anthropic's [Which Claude model should you build with?, Mixing models](https://claude.dev/blog/which-claude-model-should-you-build-with/#mixing-models)
describes natural handoffs, smaller workers and consulting a stronger adviser. Its reported cost and pass-rate changes
are their experiments, not Faber measurements. OpenAI's [Codex Models](https://developers.openai.com/codex/models/)
(now redirects to Models) distinguishes focused repeatable work, fast writing/visual/computer work and sustained
complex work. Faber applies these patterns through its existing task bars, quota gates and team rather than changing
models during a running task. Checks: `tests/node/drivers/helper.test.ts`, the engine helper tests and `tests/ui/team.check.ts`.

- **The lead keeps the thread.** One live session plans, splits the work and answers the user. Workers get a short
  brief and return a short report; a worker that stays on a part keeps its session while the prompt cache is warm, and
  each step loads only what it needs.
- **One map of the product, read before and updated after every change.** The design system (tokens, components,
  type, spacing, voice) and an inventory of every screen, button and flow with its purpose. A worker building UI starts
  from it; nothing ships that the map does not account for.
- **No duplicates, no strangers.** Before a new screen, button or setting, the agent searches the inventory for one
  with the same purpose and extends it instead. Code checks enforce the design system: only its tokens and components.
  A coherence pass looks at the whole app, every screen side by side at each size, not just the diff, and flags
  anything that does not look or behave like the rest.
- **Design starts from references.** Three directions grounded in real references come first; in autonomous mode the
  two judges from different vendors pick, with a written rubric. The final screens are checked in a real browser at
  1920, 1440 and phone width.
- **Done means it works.** The proof is written before the work and run after it: unit tests, end-to-end runs in a
  real browser or the real app, and a ghost user from another vendor that uses the result like a person, recorded.
  A bug hunter tries edge cases and broken paths on purpose. Every bug found gets its root cause fixed and a test that
  fails without the fix.
- **Everything persists.** The mode, the plan, each worker's progress and session, the product map, open question
  cards, parked actions and the report are saved as they change. Closing Faber, a crash or a reboot resumes exactly
  where it was, autonomous runs included; Faber keeps working from the tray when its window is closed.
- **Measured against the TL-ADE.** The same requests run on both: design scores from blind judges, bugs found after
  delivery, coherence findings, time, tokens and how often the user had to step in.

**Big work always reaches a conclusion.**

- "Stop" pauses, and the work resumes from where it stopped.
- Going 50% over the estimate only warns and switches to economy mode: cheaper models for support work, extras put
  off. Faber preserves unfinished work. Projects narrows or pauses before its live worker, mission and daily cost caps;
  an estimate overrun only warns. R88/R90/R91 govern admission, not the estimate. Built for a project agent that gives an estimate in its plan: past half again it, the screen says so once, helpers run one rung cheaper and no conversation starts (`src/engine/plans.ts`, R414).
- A stuck attempt is dropped while what it produced stays. The lead tries another path (another approach, a stronger
  model or one from the other vendor, a clean session) and only then asks the user about that one point, while the rest
  goes on.
- When a quota runs out, the work moves to another subscription with room, or waits and resumes by itself at the renewal.

**Decision list.** Every project keeps a decision list with authors. The AI's decisions show as "not reviewed".
The list is `.faber/decisions.md`: each entry ends with a short mark, `[by AI]` or `[by person]`, so the file reads
the same in any editor and either side can write it by hand. The project's agent is told to add a lasting choice, and only then, ending it with
`[by person]` when the person made it and `[by AI]` when it did; an entry with no mark has an unknown author and is never shown as the AI's. The Memory view of the project
shows the author, and "Keep" on an AI decision stores, outside the project, that the person kept those words, so a review is never read from the project, where an agent writes, and reworded words read "not reviewed" again (R415).

## Running many workers

Taken from Claude Code Projects and pushed further (AI proposal, not reviewed; research in
[projects-orchestration.md](../history/research/2026-10-14/projects-orchestration.md)).

- **The lead routes every message.** A quick question is answered in place; new work goes to a new worker or to the
  worker already in that area; several tasks in one message become several workers. It can list suggested workers
  with "start all".
- **The lead never reads the whole history.** It works at low effort from worker reports, recent turns and the
  `.faber/` memory, so a project can run for weeks.
- **A brief in five parts** goes to every worker, written by Faber, not by the user: what the project is for, where
  the work happens, how a worker checks its work, what to do when something is missing, and what needs approval.
- **A new project starts with proposals.** Faber reads the recent work and proposes the first tasks; the first worker
  only reads and proposes next steps.
- **Missing-item gate.** A worker finishes through a report with required "assumed" and "could not reach" fields. A
  missing login, tool, file or secret, or a stand-in (a mock, a fake key, an invented path), keeps the step waiting
  with the missing item named, and "done" is refused. The user's answer goes into the brief, and every new brief is
  checked against past gaps first. The reviewer from the other vendor checks "assumed" against the diff. Built for a
  single project conversation (R571, R599): a done after edits names each thing asked with its proof and must satisfy
  every plan step's executable `check`; Faber matches the proofs with what ran after the last edit, runs the project's
  `verify` checks itself in Full access if `verify` has not passed since the last edit (or marks `noCheck` when none are
  declared), and refuses an unproven or failing done up to three times with the failing command, exit code and error
  output before downgrading the conclusion to `needs_you` (never `done`). A command proves only what its exit covers: a chain joined by `&&`, or
  the last command after `;` or `|` (so `npm test | tail` proves no test), unless a closing `echo …$?` printed a zero
  in an output kept whole. When that is all a done lacks, Full access does not send the AI back: Faber runs the same known
  check itself, with no AI call, and weighs the done again with its exit code. It repeats only a check this request already
  ran in the project's folder, never one that fixes files, watches or publishes. A `cd` in any earlier message still
  counts, so a check that may have run elsewhere goes back to the AI, as does every one of Codex, whose calls name no
  folder. A picture the agent opens is a look when its file is newer than the last edit. A done that does go back asks
  for the corrected block alone when the person has the closing message and it stays on screen; the answer to a
  message Faber sent folds under the next one, so it is written again. The command right after `||`, a call left
  running with `&` and a `#` comment prove nothing. Each check keeps its newest result, per folder unless it is the
  project's own, so a passing lint does not
  hide a failed test and a test that passed then failed proves nothing. Pages, styles and their component files
  (html, css, vue, svelte, astro) need a proof like code; a look counts.
  What is left of the request (not done) sends the agent on by itself; what it leaves outside the request on purpose
  (left out: a commit, an extra review or a check nobody asked for) does not, so a finished page is not reworked for
  extras (bakery-dashboard bench, 2026-11-28: a second turn spent 36% of the run on them). Left out still shows in the
  recap; a requested check that cannot run here is "could not reach", so it is never done.
- **A canary before a batch.** When the lead fans out similar workers (one per repository, file, chapter or
  thumbnail), one runs first and passes its proof and a review from the other vendor; its mistakes become rules in
  the brief, then the rest start in parallel. Batches of three or fewer, or with a very cheap proof, skip it.
- **Workers leave a written state and exit.** A worker's lease renews only with evidence of progress. When it lapses
  or the work ends, the worker writes its state (step, branch, next step, proof, files) to `.faber/` and its process
  closes. A follow-up resumes the session while the one-hour cache is warm and starts a fresh one from that state when
  it is cold, showing both token estimates. The same file serves vendor switches and crash recovery.
- **Workers claim their files (R155).** Before it writes, each worker states the files it will change; Faber refuses a
  change outside the claim or a claim that overlaps another worker's, and the reviewer sees the claim. It comes with
  missions of more than one task, as Faber's own lanes already do (R154).
- **Limits in plain words become real limits.** "At most two at a time" or "ask before starting" is stored as a
  setting the engine enforces, not a hint for the model. New workers have a daily cap.
- **After delivery the worker keeps watching.** A worker that opened a pull request fixes failing checks and review
  comments until it lands. Its row offers the next step as a plain button ("Fix the failing check", "Publish"), and
  publishing still follows guardrail 3.
- **The progress view adds "Waiting on you" and "Landing"** (approved, waiting to merge), and a worker idle for a week
  is resolved by itself.
- **A library per project** lists the files the user added and the files workers produced.
- **One question explains a stall:** for every worker, what it was asked, what it assumed, what it could not reach and
  what it waits on.

## Self-development (R96, through the project conversation)

R96 put a minimal Projects slice for self-development before Full Chat. It was first planned as missions (a lead,
roles, a board and a serial proof queue; [spec](../history/superpowers/specs/2026-10-12-self-development-mvp-design.md)), and
R202 replaces that shape: self-development is the project conversation of R160 and R161, and the mission machinery
stays in the engine only for what still uses it, with no way to start one. How to start it, step by step:
[dev/self-development.md](../dev/self-development.md). The local development instance never touches the installed
release in E:\Apps\Faber (R95).

Since R160 the person reaches this through the project conversation, not a mission screen: Faber builds Faber the way
the sessions that build it work. The project's agent starts conversations of its own for separate pieces (R198,
"Conversation started by the agent" in the product map), each conversation can work in its own copy of the folder, a
conversation can keep going while the person is away, and a red check on its pull request wakes it. A landed change
reaches the installed app through the public updater (R156). Live probes on the real Claude Code CLI
(`node scripts/bench/selfdev.mjs start`, two small Haiku turns; then a Rust example) checked it on 2026-10-17: the agent started a
conversation, read it back, and the new conversation wrote its file in 16 s. A second probe (`selfdev.mjs task`; `--review` asks for the other AI's helper) ran one whole task: the
agent fixed a failing test in a throwaway crate in its own separate copy, checked its work with the `verify` tool and
committed on its `faber/…` branch while the person's checkout stayed untouched, and Faber's own checks under the reply
ended `passed`. A second scenario had the person confirm a check the agent could not see: Faber's check failed on the
reply, Faber sent the fix turn by itself and the next ended `passed`. Both passed on Haiku (26 s and 44 s, about US$0.01 each), and with `--review` the helper from the
other AI sent its report back.

Partly built (R190): the engine's `verify` tool runs a project's declared checks on the PC, summarizes failures and
keeps the full output, with no extra process while idle. Faber's landing workflow also checks its exact queued tree
locally and posts that coverage to GitHub. The wider evidence-bound review and completion contract remains planned;
the existing checks tool does not enforce it ([current inventory](areas.md#toolbox),
[spec](../history/superpowers/specs/2026-10-17-built-in-verifier.md)).

## Coherence of a project's work (R146)

A mission keeps a project as coherent as the agents that build Faber keep Faber (R145). Planned, not built:

- **A project map built from the code (built for the project's agent).** Extractors list what the project has
  (settings, commands, texts, browser storage keys, screen files, package scripts, exports) and stay tied to the files
  they came from; no AI-written overview. The agent gets the index through Faber's `map` tool and looks details up.
  Routes and other languages come with the first project that needs them.
- **A contract before writing.** The Lead names what the change touches, the closest thing that already exists, and
  `Extends:` it or `New:` with why it does not fit; the Writer starts only once the contract exists.
- **Faber decides "done".** After the Writer's turn Faber runs the project's checks and the map check itself; a Writer
  cannot declare its own work done.
- **Short check output (R155; reading built for Cargo, tsc and oxlint, pytest, jest or vitest, eslint and go test
  next).** The roles read only what failed: each failure with its file and line, the tool's
  suggested fix when it has one, measurements and a one-line summary. The whole output stays in the mission's log, and
  a format Faber does not know falls back to its first lines that name an error and its last lines. Faber's own runner cut a passing run from about 34k tokens
  to about 50 this way (R154).
- **Lessons need the owner's yes.** A mission's retrospective proposes rule or card changes with their evidence, and
  each becomes a rule only after the owner's yes.
- **Sized by risk.** A small change in one area gets the Writer and the checks; a change across areas gets the whole
  chain.
- **The reviewer** follows guardrail 5: the other vendor when it can, a fresh read-only session otherwise. It reviews
  by the rules of [product-rules.md](../product-rules.md) (R147): an empty review is a pass, only a break for a person, for
  data, for security or for a written rule blocks, a fix needs a failing test or a repro, and each round gets the
  findings already decided so the loop ends.

## Independent plan review and delivery checks

Roadmap direction requested by the owner; not implemented. Phase 4 starts with a measured Faber pilot, then expands
only if the evidence supports it. Extend the existing project conversation, helpers, contracts and verifier rather
than introducing a separate workflow screen or bundling a third-party plugin. Read the
[implementation proposal](../history/superpowers/specs/2026-10-26-independent-plan-review.md) for the sequence, prerequisites,
review independence, incremental project knowledge, delivery-to-plan checks and acceptance evidence. Its technical
choices remain AI proposals; scheduling the work does not approve every detail or claim a measured benefit.
