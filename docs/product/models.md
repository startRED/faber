# Models and CLIs

How Auto routes between Claude Code, Codex and Antigravity, and the rules for driving their CLIs.

## Connected providers

Connect Claude, Codex or Antigravity, alone or together. Antigravity runs in Chat and Projects in Ask and Full access.

- **Use a subscription.** An optional API key goes through the CLI's login, where Faber never sees it.
- **First run.** The user connects what they have. Faber finds or installs each official CLI and opens its own sign-in,
  and the router and toolbox only use connected accounts. New users get a short tutorial. Each session can read
  [Faber's guide](../product-map.md#session-kits) when someone asks about the app.
- **Multiple vendors:** reviews prefer a quota-ready vendor that can run a read-only review.
- **One vendor:** reviews come from a different model of the same vendor in a fresh session, and the screen says the
  review is weaker.

### Auto: a blind router

Settings > General sets the starting model for new conversations. The composer can override it.

Each vendor's model tends to prefer its own company's models, so in Auto no model ever sees a model's name or a vendor's
name. Auto aims for a model that does the task well, fast and without waste.

- A small, fast model that is already running (GPT-6 Luna or Haiku at medium effort, whichever is connected) reads the
  request alone and says what kind of task it is, how hard, and whether its scope is tight or open. It never sees the candidates.
- A fixed table then picks the model, tuned for quality first: each profile has general intelligence and
  agentic coding scores, seconds per task, and cost per task priced by the quota left on its subscription right now, so
  a nearly spent subscription hands work to one with room (`engine-core/src/route.rs`).
- Measured on 10/10/2026 with the real router on 22 requests, run twice: 81 of 88 picks right, half the routes under
  2.8 s and nine in ten under 3.9 s. An earlier design that let the router choose among anonymous, shuffled profiles
  got 76 of 88, spent more and was slower: the router judges requests well, the table weighs price against quality.
- On 10/11/2026 the updated router was checked twice on 42 hand-labelled requests. Haiku returned 84 valid lines at each effort: at medium, kind 90%, difficulty 74%, check 85% and scope 98% agreement; at low, 89%, 74%, 79% and 98%. Median time was 2.7 s for both. Luna returned one valid line at medium and none at low, so this run cannot establish its accuracy. These labels are one person’s judgement, not proven answers.
- Profiles use [Artificial Analysis](https://artificialanalysis.ai/leaderboards/models) Intelligence Index v5.1, read
  2026-12-21, one scale for the three makers ([Antigravity rows](cache-router.md#antigravity-benchmark-profiles)): intelligence,
  coding (mean of Terminal-Bench 4.1 and FrontierCode 2.0), seconds and US$ per task. Estimates: the seconds of Claude 5.6,
  and all of GPT-6.1 Sol and GPT-6.2 Astra. Auto excludes max, Fable low and xhigh, and Luna xhigh.
  Luna high (19/12) is the Luna-only fallback. The router stays at medium.
  The table later moves to the live manifest and Faber's scoreboard.

  | Level | General intelligence | Code / project coding |
  | --- | ---: | ---: |
  | Easy | 22 | 15 |
  | Medium | 34 | 32 |
  | Hard | 50 | 48 |
  | Expert | 53 | 48 |
  | Frontier | 58 | 55 |
  | Summit | 61 | 60 |

  With neutral quota: Claude alone runs Haiku medium, Sonnet low, then Opus medium (high at summit); Codex runs Terra
  low, Sol 6.2 low, Sol xhigh, then Astra 6.3 medium and high (Sol xhigh without Astra). With both, easy to hard goes to
  Codex (visual work to Claude), and above it to Opus or Astra. Fable costs more than Opus and scores less, so it runs only when named.
  Medium code has the easy intelligence floor (22); medium math gets the hard one (50).
  Medium chat has intelligence floor 31; easy and medium chat exclude rows over 450 s whenever a row within
  450 s clears the whole bar.
  Projects still add the coding floor to every kind. Other general tasks have no coding floor.
  After finding the cheapest sufficient row, Auto prefers the strongest row that is at least as good on both scores,
  improves one, fits the task's time cap, and costs at most 15% more under the same reading, weight and quota factors.
  Easy/medium chat allows slower premium rows within its 450 s pool.
  Ties favor lower price, then shorter time. Quota factors can apply this rule across vendors.
  The existing stronger retry also carries xhigh through the choice contract; the manual picker still offers three buttons.
- **Long reads are priced by the token** (`engine-core/src/route.rs`, `read_cost`). Per-task prices assume a typical read; a
  message with a long document or many pictures, or a long conversation moved to another model, reads far more, so each
  model's cost adds what that read costs at its own price per token (its long-prompt tiers included), with the context
  the conversation's model already holds read from its cache. The bar does not move: a long read only changes which of the
  models that clear it is cheapest, and keeps a long conversation on its model when spare quota elsewhere would not pay for
  reading it all again.
- No local or hosted classifier: routing spends only the subscriptions, and never picks a [model on this PC](../design/local-models.md).
- Routing runs on the first message and reads later drafts for effort. Only after a light start (a greeting, a small
  request) may a later verdict also select a stronger model, inside the same subscription so the CLI keeps the history. Once a message
  needed more, the conversation stays with that model. One usable model/effort profile needs no classifier. Otherwise,
  the native router runs while the person types, with up to 30 s for CLI startup and inference. Sending reuses a finished,
  still-matching draft verdict; a first message with none (pasted, sent at once, a brief nobody typed) asks on send and
  waits at most 1 s. With no verdict a first message runs the table's row for its area's usual work (hard code, medium
  chat), or a lighter one for a [plainly small request](auto-task-guide.md); a later one keeps its choice, but not that light one. Reusing an easy route preserves its eligibility for later drafts, even
  after an immediate send or a temporary single-profile limit; the displayed explanation is separate from that marker.
  Later sends only read finished verdicts. The first answer shows the chosen model and why. While the person types, the
  draft is routed at most twice per message. An accepted send, including queueing or steering into a running answer,
  resets that conversation's count and discards its queued draft classification; other conversations keep theirs
  (`engine/src/engine/auto.rs`).
  Later messages never warm a spare router on keystrokes: a draft classification opens it only when it fires. Each later
  Auto message may ask the router up to twice. The router uses a thread on the shared
  Codex app-server when Luna is available and allowed, otherwise a separate Claude Haiku process for that request.
- Open hard work gets the expert bar, and open medium work the hard one (the everyday model: Opus at medium or Sol at xhigh), except
  chat, which stays fast, and easy work, which stays easy: the smaller models are for work whose result one sentence can
  state. An unsure verdict or a blind task where quality matters adds a rung, up to frontier (58/55). Missing or unknown scope is tight. Projects use code's agent-work floor at every level, even for writing or research. The original difficulty names the visible reason. A verdict never reaches summit directly; spare quota or a learned rung can lift frontier to it (Opus high). Visual work (pages, animations, code-made videos) has code's bars, stops at hard, is never lifted; asking for the best raises one effort in the fitting model (R568, [guide](auto-task-guide.md)). Opus leads it while Claude has quota, else Sol with a note (R569). If quota bars every model clearing it, the strongest left answers, saying so (`reason.pace.limit`). Nothing steps above summit.
- The router also says how the work can be checked: by a machine (a test, an exit code, a number to recount), at a
  glance, or blind (the person cannot tell a wrong answer from a right one). A blind medium request in code, math or
  research gets the hard bar, as math always did, because the model's own checking matters most where nobody else can
  check (done, `engine-core/src/route.rs`; measured in [quota-pacing.md](cache-router.md#cache-and-router-measured-on-13102026)).
- Code that changed with nothing checking it first offers the makers' first step: the same model checks its own work
  ("Check the work", R565; Faber's verify counts as a check). An answer whose last check failed, or one still unchecked
  right after that offer, offers one step up. Below high, raise the same model one effort first. From high onward, compare that row (if present) with the cheapest row of
  another model of the same vendor that improves at least one score without lowering either. Offer the cheaper,
  then faster on a tie; only account-allowed rows qualify. Sonnet high → Opus low; Opus high → Opus xhigh, the
  top. It runs in a new branch (`engine-core/src/nudge.rs`).
- **Each later Auto message has its own effort inside the conversation's model.** A finished verdict from typing picks the
  cheapest sufficient effort using the same bars as a first message, or the held model's strongest row. Open medium work
  on a smaller model already held (Sonnet, Terra) runs at high at most, never extra high for the scope alone: past high the
  next model at a lower effort costs less, so the answer offers it once (below). No finished verdict
  means the previous effort, with no wait. Raising is immediate; reducing requires confidence at least 0.7 and a non-blind
  check, plus two consecutive matching reductions for Claude's process restart. Claude lowering is held while its session
  has background work or is not idle. Both vendors hold lowering with no resumable session (including temporary Chat); held
  reductions do not count toward the pair. Raises remain immediate. Manual choices and quota hand-overs keep their rules,
  including after steering. No finished verdict keeps the previous reason silently. Later route records stay saved, but
  their screen row appears only on an effort change or a stronger-model offer; the first answer keeps its row. Technical
  details retain kind, difficulty, scope and check. A bar beyond the held model offers the existing stronger retry in a new
  branch once per conversation, taken or ignored; later requests still use the held model's strongest row.
- **The table learns from what the person retries and keeps** (done, `engine-store/src/auto_learned.rs`; the owner said yes, with a
  notice). Only two things count, and only for a conversation's first answer, the one Auto itself picked (later answers keep
  its model): a retry of a finished Auto answer (the same request asked again) says the pick was not good enough, and
  counts twice when it takes the step up above; the next message of that conversation says the answer was kept. An edited request is a new request, a stopped answer may only have been slow, and a failed check is Faber's own
  reading that the person has not judged, so none of them counts, nor does a retry on a model picked by hand that is
  weaker than the one that answered. Per kind of task, over the last ten answers: three retry points that are at least half
  of them lift the kind one rung of the table's ladder (the next level's bar), and eight kept answers in a row bring it
  back down; a kind not marked for 60 days is forgotten. The lift only picks from what the table already may pick (models
  the account lists, vendors the gate admits), never from a vendor with a window past 90% or running fast (four times its daily
  line or more), and inside the time cap of a step up; when the quota already spoke (a step up, fast or low note) the table's pick stands, so the total is never more than one rung over the table and a shown change always says it is learned; otherwise the table's pick stands too. Rule 3 holds: it applies only to the
  first message of a conversation, never to a conversation under way. It lives in `auto-learned.json` in the data folder,
  never leaves the PC, and a missing or damaged file means nothing learned. The answer says so in its pace line ("Auto
  chose a stronger model here because you often retry this kind of task"), and Settings > Accounts and limits has an
  "Auto" card with one "What Auto learned" row and a Forget button.
- **Quota pacing** (built; [spec](../history/superpowers/specs/2026-10-11-auto-quota-pacing-design.md)). Auto
  reads each window against its reset time, the weekday and the plan (detected at start and watched while open, on a
  shared account), and spends quota that would expire on quality: one rung up when a vendor has spare quota.
- The router is measured too: on the benchmark of real requests, its picks must match always using the strongest
  model while spending less quota.

The router's task guide, well-defined and open work, missed requests and the makers' guidance are in
[auto-task-guide.md](auto-task-guide.md).

## Rules for driving the CLIs

These are product rules. They come from research on driving Claude Code and Codex and from the model-use notes. Each is
re-measured when a CLI version changes. Every piece of code that starts a CLI or talks to one follows them, in every
phase.

1. **Never use Codex app-server login.** Faber never calls `account/login/*` and never stores `auth.json`. Sign-in
   happens only through `codex login` or the CLI's own flow.
2. **Always pass the permission mode, the full model id and the effort when starting a CLI session.** An omitted flag is
   a hidden choice.
3. **Keep the conversation's model, tools and system prompt stable; Auto sets each message's effort inside that model.**
   The prompt cache is the biggest saving. A model change always starts a new cache; changing tools or the system prompt
   invalidates everything after it. Changing effort kept Claude's cache through `--resume` and cost Codex nothing measurable
   (13/10/2026, [quota-pacing.md](cache-router.md#cache-and-router-measured-on-13102026)). Facts that change travel as text
   in the next message. Auto reuses a finished draft verdict without waiting; no verdict keeps the previous effort.
   It chooses the cheapest row of the held model that clears the same level, scope and project bars, or that model's strongest
   row. It raises immediately; lowering needs confidence of at least 0.7 and a non-blind check. Claude's lowering also needs
   two consecutive messages wanting the same lower row, because it starts a new process with the same model and `--resume`.
   A busy Claude session holds reductions without counting them toward that pair. Both vendors hold reductions without a resumable session.
   Codex uses the existing manual-change path: a resumed thread on the same app-server, with effort in `turn/start`.
   Queued messages keep the verdict ready at Send for their own next turn; later drafts cannot replace it. Missing or
   pending verdicts keep the previous effort, queue edits discard the old verdict, and reopening keeps the previous effort.
   Queued or steered messages never change the running answer. Quota pacing cannot lower the held model's effort below
   the message's bar. Hand-picked model/effort and plan-limit hand-overs keep their existing rules. The answer says when
   effort rose or fell, only on that change; unchanged later routes stay silent and preserve the previous reason without a
   finished verdict. Its technical details retain kind, difficulty, scope and check. If its model cannot clear the bar, the
   completed answer offers the existing stronger retry on a new branch once per conversation when a rung is available.
   Other changes still need the person's picker, permission mode or setting, revoked or changed Codex catalog tools,
   a plan-limit hand-over (rule 4), Faber's guide arriving in a session, Auto's one move up after a light start or a late verdict, or
   Auto's model by role (R612, `by_role`).
   Proof: `engine/tests/auto.rs`, `a_second_message_without_a_verdict_keeps_the_process_model_and_effort` and `auto_effort_`.
4. **Hand work to another model through a written summary or a diff, not the conversation.** Thinking blocks are tied to
   the model that wrote them.
5. **Interrupt gracefully before killing, watch for silence, and kill the whole process tree on Windows.** The stop uses
   the CLI's control-protocol interrupt, waits for the result, then kills the tree (a job object on Windows, the process
   group elsewhere). An answer whose CLI says nothing for 15 minutes, with no step running and no question waiting, is
   stopped the same way and ends with `reason.silent` (`engine/src/engine/silence.rs`, R396). A native Codex web lookup
   alone uses that cutoff when its turn is the only known writer and no steering delivery is pending. Its interrupt
   targets that turn; a shared service that has not confirmed the stop stays open.
   A lone Claude native search can ask once at the same cutoff, after a fresh process tree check. An acknowledged
   interrupt with a stopped result follows the usual retry rules. An unanswered interrupt leaves Stop available.
6. **Read the CLI's start-up capabilities, the result subtype and the terminal reason, and map them to `reason.*`
   keys.** Faber reads features from the `capabilities` list in `system/init`, never from version strings, and shows
   no raw reason. A new version only triggers the [update sentinels](../design/tool-updates.md).
   Limits and drops are [told apart](../design/answer-line.md#why-a-turn-was-cut).
7. **Keep Faber's own running budget, and apply the big-work rules when it is passed.** The CLI's budget flag is only a
   client-side estimate, so Faber counts spend per turn itself. Passing the estimate only warns and changes to economy
   mode.
8. **No SDK prewarm.** A spare process waiting for a folder costs about 230 to 260 MB, which breaks the idle budget.
9. **Keep each Haiku request under 100K tokens and each GPT-6 request under 272K.** Above those points the whole request
   is billed more.

A project agent can hand reading, building or review to a helper, and is told to give it building and review. With quota factors in the price, reading gets a low-cost model that clears the reading bar and building the project work bar, preferring one no stronger than the lead (an open piece gets the hard bar, as in Auto, not in economy). Review uses the other connected AI when possible. Economy lowers the build bar one level and the review bar. Helpers use the one AI when only one is connected. The agent's own CLI subagents get the same reading and building picks on its AI (`helper::subagents`); a model named on the call wins. Reply token totals include the helpers' cached input and cache writes.

These rules hold today. Work out of quota [moves to any AI with room](../design/keep-going.md#out-of-quota), with
its earlier messages or their summary; a helper gets a brief. The silence cutoff protects commands, other tools, helper
processes and quick questions. A project plan gives an estimate. Past 150% of it, Faber warns once and switches to economy
until `wrap_up` reports done (`engine/src/engine/plan.rs`, `engine-drivers/src/progress.rs`). The running total covers turns,
helpers and quick questions in the conversation and those it started. Unpriced work counts as zero and a rewind restores
no spend. An estimate first given after a costly stretch counts the whole turn. Each session starts with its mode, model
and effort. CLI probes without sessions carry no model. Faber keeps startup `capabilities` and maps results to `reason.*`.
