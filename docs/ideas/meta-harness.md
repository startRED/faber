# Faber uses the AI the way an expert would, so the person does nothing

Status: built across Orders #1–#6 (2026-12-03, R602–R605); live Week Test run awaits owner budget approval. See
[design/meta-harness.md](../design/meta-harness.md) for the living implementation design.

## In the owner's words

"o faber que é um Meta-Harness que é basicamente o ambiente que as IAs rodam para o usuario utilizar elas de melhor
maneira sem ter que ficar usando tecnicas [...] basicamente ele só falar com a IA sem ter que ficar pensando em como é o
melhor jeito para economizar contexto e tbm fazer o trabalho de melhor qualidade"

"isso de troca de contexto e etc foi só um exemplo de uma das tecnicas usadas para trabalhar eficiente com IA, o Faber
deve lidar com elas todas do melhor jeito para o usuario n precisar fazer nada e ficar tão consciente para economizar
tokens sem perder qualidade e aumentando a qualidade na verdade."

## The thesis

**Faber is the expert who uses the AI for you.** The person says what they want and judges the result. Choosing the
model and effort, deciding when to plan, when to start fresh, what to load, when to review, when to test and what to
remember is Faber's job, and Faber does each of these only when it pays.

The test of the thesis: a layperson writing their own way in Faber reaches what an expert gets from the plain CLI, for
the same tokens or fewer.

## Why Faber is not there yet

Faber already has most of the techniques. Three things keep it from being a meta-harness.

1. **The techniques are controls the person has to know.** Plan is a permission mode the person picks. Keep going is a
   chip they switch on. Compaction has a meter and a Compact now button. The commands that prove a project works are
   confirmed by the person in Settings > Projects, and a vibe coder does not know which they are. Standing goals start
   off. The default reply style is the AI's own, with no brevity. Settings holds about 29 values. Each one asks the
   person to know the technique, which is what a meta-harness exists to remove.
2. **They run every time, not when they pay.** Three small-model calls read the first message (router, ask judge,
   title); the standing text and tool definitions go into every session; review is two sessions. Measured: at least 29%
   more tokens than plain Codex and slower than both plain tools (615 s against 397 s, 255 s against 166 s, on
   10 November); 17 against direct Codex's 18 on the paired twenty tasks; a 10 to 10 tie on the contract suite, with a
   median of 60.6 s against 50.4 s. Today the machinery costs and does not pay yet.
3. **The benchmark measures the wrong place.** Its tasks are single requests on 2 to 4 files, where the model reads the
   whole repository either way. An expert's techniques pay over days of work on one project, and nothing measures that.

## Principles

1. **The person only says what they want and judges.** Faber asks about four things only: taste (how it looks or
   sounds), money and accounts, a public or irreversible action, and an ambiguous intent where a wrong guess would throw
   most of the work away. Everything else it decides and writes down.
2. **Every technique has a trigger, a cost and a proof.** It runs only when the situation calls for it; one that shows
   no measured gain stays off. A small request costs what the plain CLI costs.
3. **One read per request decides the plan of action.** Code first, at most one cheap model call, returning the kind of
   work, its size, its risk, whether the subject is new and whether the request is ambiguous.
4. **Code enforces; text only when the situation needs it.** Limits live in hooks and code. An instruction is one line
   that points to the `.md` for that kind of work ([routed-markdown.md](routed-markdown.md)).
5. **Built on what the makers maintain** (skills, hooks, `AGENTS.md`, subagents): [maker-structures.md](maker-structures.md).
6. **Quality decides where to spend.** Save where it is proven not to lose quality; spend (a second opinion, a review)
   where it is proven to gain, and only there.

## The invisible cycle of each request

| Expert technique | What Faber does by itself | Today |
| :-- | :-- | :-- |
| **Understand:** turn a vague request into a contract | The one read writes the goal, the limits and "done when"; the done gate uses it. The person sees it only in the plan of medium or large work | A plan contract exists in Full access; the request itself is not rewritten |
| Ask only when it pays | One question, only when a wrong guess would throw most of the work away | Built, on a project's first short request with Auto, in a call of its own |
| **Prepare:** the right model and effort | As today, inside the one read | Auto (built) |
| A new subject, a new session | New subject and a cold cache: a fresh session with a short handoff. Same subject: keep the cache | An idea; today the person opens a new conversation |
| Load only what serves | The guide for this kind of work, the project map and the lessons that match; the rest is one line | Skills index and `.faber` notes built; a map at the start is an idea |
| Know how to prove the project | Finds or creates the test and build commands | The person confirms them in Settings > Projects |
| Resume old work | Brings the copy up to the base and checks the problem still exists | Not checked |
| **Do:** plan first when it is big | By size: big work plans, small work goes straight to it | Plan is a mode the person picks |
| Ask for the minimal, practical version | A standing rule: no test or extra nobody asked for, and review holds the work to it | "Change only what was asked" in the persona |
| Keep the context clean | Heavy reading goes to a helper, test output is short, compaction happens at the boundary between steps with the goal pinned | Helpers, short test output and the goal pin are built; Faber compacts by itself only under Keep going |
| Carry on to the end | A request with a "done when" runs to the end; Stop stays | The Keep going chip, switched on by the person |
| Debug with method | Reproduce, give the cause with a confidence; under about 80%, or after two failed fixes, ask the other maker's AI | A loop notice (same step six times, same check failing three times); no second opinion by confidence on the pages read |
| **Prove:** real checks before "done" | As today | The done gate (built) |
| Review by another AI, sized by risk | Small and low risk: none. High risk: the other maker | Always two sessions and a score out of 25; the risk-sized version waits on `lane/adaptive-checks` |
| **Deliver:** a short answer, the result first | The default for everyone; detail one click away | The default is the AI's own style; on ten questions one brevity sentence cut output from 6,983 to 4,334 tokens |
| See it working | Opens the app after a change | Run my app (npm, Windows), before and after pictures |
| **Learn:** keep what worked | What a machine checked is kept by itself with undo; taste becomes a card ([learn-by-itself.md](learn-by-itself.md)) | No loop yet (task 453) |
| Remember who the person is | Global preferences (language, taste, stack) learned once | No global memory in code |
| **Look after:** watch without spending | A cheap script checks on a schedule and wakes an AI only when something broke | Standing goals, off by default; pull requests followed |
| Use quota that would expire | A review of the week, clean-up, lessons | An idea |

## A week of someone using it

- **Monday: "faz um site pra minha barbearia com agendamento".** Big and new, so Faber plans by itself. It shows three
  lines of the plan and one question of taste (two or three looks), loads the web-app guide, builds, finds how to test,
  has the other AI review, and opens the site running. The answer: "Done, it is here. Payments are left; they need your
  account."
- **Tuesday: "muda a cor do botão".** Small, same subject: it stays on the cache, low effort, no plan, no review, one
  before-and-after picture. It costs what the plain CLI costs.
- **Wednesday: "não funciona no celular".** A bug: it reproduces at 375 px first and gives the cause with a confidence;
  if the confidence is low, it calls the other AI. It keeps the lesson "test this project at 375 px" and shows one line
  with undo.
- **Thursday: "faz um vídeo de divulgação".** A new subject: a fresh session with a short handoff (brand, colours, the
  site's link) and the video guide. Nothing from Tuesday's code enters the context.
- **At night:** a script looks at dependencies and tests and wakes an AI only if something broke. Quota that would
  expire reviews the week's changes. In the morning, one line: "While you were away: 1 failure fixed, nothing else
  needed."

At no point did the person open a new session, pick a model, switch a mode, compact or ask for a shorter answer.

## What leaves the screen

- **Plan mode:** automatic by the size of the work; the mode stays for whoever wants it.
- **The Keep going chip:** carrying on to the end is the default when the request has a "done when"; Stop stays.
- **The context meter and Compact now:** move to an advanced place.
- **The 19/25 score and review rounds:** become "Reviewed by another AI", with the detail one click away.
- **Checks in Settings > Projects:** Faber finds them; the screen shows only when it cannot.
- **The recipe button:** becomes automatic learning with undo, under the owner's rule (what is checkable goes by itself;
  taste is asked).
- **The 29 settings:** review which still make sense once the defaults are good.

## How we would know it works: the week test

One project and about twelve requests in a row, written the way a layperson writes: vague, with a change of subject, a
bug that comes back, a pause of days and a request to change how something looks. Three arms, all on the same model:

| Arm | How it is used |
| :-- | :-- |
| Layperson, direct | One long session in the plain CLI, the way someone who does not know uses it |
| Expert, direct | Everything by hand: fresh sessions, a plan, review, tests |
| Layperson in Faber | The same texts as the layperson |

- **Target:** Faber ties or beats the expert on quality, spends the same tokens or fewer, and is well above the
  layperson direct.
- **Measures:** proofs passed, corrections asked for after "done", messages the person had to send, tokens and time.
- **Per technique:** each runs on and off; one that does not move the score leaves ([guides-with-tests.md](guides-with-tests.md)).
- The paired twenty tasks stay as a regression check.
- It also answers the launch post: "the same layperson's request, direct and in Faber" is understood in two seconds.

## Order

1. **Measure.** The week test and the cost ledger per part ("every part pays its way", raised in [README.md](README.md)).
   Without it, every technique is a guess.
2. **Zero overhead on a small request.** One read instead of three calls, slim standing text
   ([slim-standing-text.md](slim-standing-text.md), task 454), a short answer by default, no plan or review on a small
   low-risk request. Target: a small request at or under the plain CLI in tokens and time. This is what closes the 29%.
3. **The plan of action.** One data table of situation to techniques, in one place, not spread through the code: plan by
   size, a new subject in a new session, carry on to the end by default, debugging with confidence and a second
   opinion, Faber finding the checks, review by risk (`lane/adaptive-checks` has half of this).
4. **Know the work.** Guides per kind of work with their tests (tasks 450, 451), the project map at the start, the
   lesson loop (task 453), a global memory of preferences.
5. **Off hours.** Script-gated watchers, quota that would expire, a notice when an update broke something
   (built: [tool-updates.md](../design/tool-updates.md)).
6. **Screen.** Take away what became automatic.

Tasks 450 to 455 fit this order unchanged; 455 has landed ([short-test-output.md](short-test-output.md)).

## From the videos the owner researched

Sources, collected by the owner on 2026-12-03; the numbers in them are their authors' and were not verified:

- Nate Herk, "Steal My Exact AI OS Setup (5 simple tips)", 2026-07-23, https://www.youtube.com/watch?v=Ek1NBfnnTH0
- Nate Herk, "Build & Sell with Codex (5+ Hour Course)", 2026-09-21, https://www.youtube.com/watch?v=X-pbJWKmwi0
- Davi Xavier, "Transforme o Claude Code no Seu Sistema Operacional de IA (7 Camadas)", 2026-12-02,
  https://www.youtube.com/watch?v=6unMnCQkv9o
- David Ondrej, "What 3,000 hours of AI coding looks like", 2026-11-30, https://www.youtube.com/watch?v=JlF6prIdOXU
  (promotes the author's own Cloudroom)

**Take:** review by another maker; "the cause and a confidence in %"; concise answers and "minimal and practical"; a
plan before execution; a loop that runs a script check before waking an AI; a short decision record, only when the code
does not make it obvious; checking that a problem still exists before resuming old work; production data read-only;
the person decides product and looks. From Nate Herk, the instructions file as a router, which is the owner's line that
points to a file. From Davi Xavier, the layers (map, memory, skills, routines, alarm), which Faber ships assembled
instead of the person building them.

**Leave:** fifty agents in cloud machines, forty to seventy pinned threads, "spend tokens without fear", only frontier
models at maximum effort. That serves a programmer with several US$ 200 plans. For a layperson with one plan, the gain
is one conversation that does the right thing. "Venture capital with tokens" fits only quota that would expire.

## What exists today

Built across Orders #1–#6 (2026-12-03, see [design/meta-harness.md](../design/meta-harness.md)):

- **Order #1 (Measure):** Week Test 12-request benchmark harness (`bench/week-test/suite.mjs`, `scripts/bench/week-test.mjs`, `docs/dev/week-test.md`, `9bbad4708`) and per-part cost ledger (`UsagePart`, `VendorLedger::part_spend`, `usage_history::Report`, `516cf81ad`). Live `--run` awaits owner budget approval.
- **Order #2 (Zero overhead on small requests):** Unified one-read (`ONE_READ_INSTRUCTIONS`, skipping standalone `ask_judge` and `title` calls when handled) and short answers by default (`ReplyStyle::Short`, R605, `516cf81ad`). Short test output landed (`cb10a90c1`, task 455).
- **Order #3 (Plan of action):** Declarative `Situation` -> `ActionPlan` table (`engine-core/src/action_plan.rs`, `engine/src/engine/action_plan.rs`, `d27c05380`): auto-plan by size, cold-cache fresh-session rotation with non-code handoff, carry-on to the end by default (`AUTO_CARRY_ON_MAX = 20`), debugging with confidence % and cross-maker second opinion (`UsagePart::SecondOpinion`), stale-work check (>= 24h), risk-sized review (`ReviewDepth::{None, Single, CrossMaker}`, R604), and safe auto-discovered project checks (`ProofView.auto_found`, R603).
- **Order #4 (Know the work):** Deterministic zero-LLM compact project map injected once at session start (`engine-projects/src/project_map.rs`) and global preferences memory (`engine-store/src/global_memory.rs`, `ui/GlobalMemory.tsx`, `02fd46f11`); project skills (`dbdc67616`, task 450) and automatic lessons (`070aaf7ef`, task 453).
- **Order #5 (Off hours):** Expiring-quota candidate check (`engine-core/src/budget.rs::expiring_quota_candidate`, R605), quiet expiring-quota watcher on the existing 30s tick (`engine/src/engine/expiring_quota.rs`), and script-gated morning summary (`Goals::morning_summary`, `ui/ProjectGoals.tsx`, `f1a4722a7`); update sentinels (`0a705eacf`, task 452).
- **Order #6 (Screen):** Calm "Reviewed by another AI" disclosure in `ui/Thread.tsx`, calm auto-discovered checks in `ui/ProjectSettings.tsx`, expert toggles folded under `Advanced` in `ui/Settings.tsx`, and everyday topbar/composer hiding of `ContextMeter` (unless near full or experienced) and off-state `Keep going` chip in `ui/App.tsx`.

## What could make it wrong

- **Silent choices the person disagrees with.** Each automatic choice is one line in the work log and can be undone;
  taste is always asked.
- **A wrong read of the situation** sends small work down the heavy path, or the reverse. The week test counts misreads;
  when unsure, take the cheaper path and step up after a failed check.
- **New defaults change what people get** (short answers, carrying on to the end). That is the owner's call.
- **Carrying on by default spends quota.** It keeps Keep going's limits (200 turns, six failures in a row) and pacing.
- **A rewritten request can drift from the intent.** The contract keeps the person's own words and shows in the plan of
  medium or large work.
- **The week test is expensive:** three arms of about twelve requests. It needs a budget from the owner.

## The owner's choices

On 2026-12-03, in his words: "Sim o especialista que usa IA por você. Pode aprovar o plano e salvar para dps fazer
quando eu quiser."

1. **The thesis**, "the expert who uses the AI for you": chosen by name. The README and `docs/product/README.md` are
   rewritten on it when the work starts.
2. **The plan**, approved as a whole, not item by item. It carried three recommendations, which this approval covers:
   - short answers, plan by size, carrying on to the end and Faber finding the checks become the defaults;
   - background work runs only on quota that would expire, until the week test shows more is worth it;
   - the week test replaces the twenty-task race as the launch post's scoreboard.
3. **When:** later, when he asks. Nothing starts on its own.

## Still open

- **The week test's budget.** About twelve live requests in each of three arms. Money is the owner's: ask with an
  estimate before the first live run.
- **Decisions this plan revises.** The commit that starts the work writes the decision rows and names what each
  revises, so the owner sees it: carrying on by default against R199 (Keep going as a chip, "never a setting"); review
  sized by risk, none on small low-risk work, against R571 (two reviewers, chosen by the owner); short answers by
  default against today's `replyStyle` default. Approving the plan as a whole covers them; if one of these is not what
  he meant, it is his to say.

## Starting it

When the owner says go:

1. Land `docs/ideas/` in a `docs` commit (teach `scripts/docs.mjs` the folder, one row in `docs/README.md`, one line in
   `AGENTS.md`) and write the decision rows above. The main checkout is behind the base: work from a worktree cut from
   `origin/phase-1-base`.
2. Step 1 of [Order](#order): write the week test's twelve requests and the expert arm's script; validate and preview
   freely, and ask for the budget before any live run.
3. Step 2 can run beside it in a lane of its own (at most three lanes): the one read, slim standing text (task 454),
   short answers by default.
4. Tasks 450 to 454 are already briefed in `docs/tasks/`; place them in the order instead of writing new briefs.
