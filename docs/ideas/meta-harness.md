# Faber uses the AI the way an expert would, so the person does nothing

Status: building, the owner's (2026-12-03, R602): the aim and the thesis are his; the plan was written by an AI,
approved by him as a whole, and started on 2026-12-03 ([The owner's choices](#the-owners-choices)). Nothing here is
built unless "What exists today" says so.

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
   title); the standing text and tool definitions go into every session; review was two sessions. Measured: at least 29%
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

| Expert technique | What Faber does by itself |
| :-- | :-- |
| **Understand:** turn a vague request into a contract | The one read writes the goal, the limits and "done when"; the done gate uses it. The person sees it only in the plan of medium or large work |
| Ask only when it pays | One question, only when a wrong guess would throw most of the work away |
| **Prepare:** the right model and effort | As today, inside the one read |
| A new subject, a new session | New subject and a cold cache: a fresh session with a short handoff. Same subject: keep the cache |
| Load only what serves | The guide for this kind of work, the project map and the lessons that match; the rest is one line |
| Know how to prove the project | Finds or creates the test and build commands |
| Resume old work | Brings the copy up to the base and checks the problem still exists |
| **Do:** plan first when it is big | By size: big work plans, small work goes straight to it |
| Ask for the minimal, practical version | A standing rule: no test or extra nobody asked for, and review holds the work to it |
| Keep the context clean | Heavy reading goes to a helper, test output is short, compaction happens at the boundary between steps with the goal pinned |
| Carry on to the end | A request with a "done when" runs to the end; Stop stays |
| Debug with method | Reproduce, give the cause with a confidence; under about 80%, or after two failed fixes, ask the other maker's AI |
| **Prove:** real checks before "done" | As today |
| Review by another AI, sized by risk | Small and low risk: none. High risk: the other maker |
| **Deliver:** a short answer, the result first | The default for everyone; detail one click away |
| See it working | Opens the app after a change |
| **Learn:** keep what worked | What a machine checked is kept by itself with undo; taste becomes a card ([learn-by-itself.md](learn-by-itself.md)) |
| Remember who the person is | Global preferences (language, taste, stack) learned once |
| **Look after:** watch without spending | A cheap script checks on a schedule and wakes an AI only when something broke |
| Use quota that would expire | A review of the week, clean-up, lessons |

This table is the aim. What of it is built is in [design/meta-harness.md](../design/meta-harness.md) and
[What exists today](#what-exists-today).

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
- **Per technique:** each runs on and off; one that does not move the score leaves
  ([guide tests](../dev/evals.md#guides-carry-their-tests)).
- The paired twenty tasks stay as a regression check.
- It also answers the launch post: "the same layperson's request, direct and in Faber" is understood in two seconds.

## Order

Homologated v2 (R619), reviewed on 2026-12-06 with GPT-6.2 Astra and real-world Claude Projects beta findings:

1. **Reliable week-test scoreboard.** Wire live execution and require all 12 identical requests plus measured tokens,
   auxiliary/review spend, cost and time across all 3 arms (`incomplete`/`inconclusive` never pass).
2. **On-demand coordination with zero overhead on small requests.** Keep New conversation and direct chats intact; open
   projects at zero AI turns; coordinate in-place with adaptive effort only when delegation pays.
3. **Engine-enforced limits, whole-project pause and 1-to-1 approvals.** Enforce concurrency caps, propose-before-start,
   human-review queue limits and durable whole-project pause across restarts, schedules, quota resets and PR events.
4. **Verifiable batches and "Why stalled?".** Cheap pre-flight access checks, conditional pilot exemplars, integrated
   proof across combined pieces, anti-bloat review and zero-token stall diagnostics in the running column.
5. **Returning after 3 days.** Proof-linked deliverables (marking superseded drafts), repository-free document/media
   projects end to end, and authorized summary continuation across projects (multi-repo deferred until needed).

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

Checked on the base at `ac425cacc` (2027-01-02).

- Review sized by risk (R604), checks found by themselves (R603), the project map, carrying an unfinished turn on,
  lessons (R606, R607), global memory and the watcher of quota that would expire are shipped. There is no single plan of
  action per request, and a new subject only names the conversation again ([design](../design/meta-harness.md)).
- The week test is built, suite, scoreboard and live runner ([week test](../dev/week-test.md)).
- Project pause and limits, checked batches and the deliveries of a request (R615, R619):
  [project controls](../design/project-controls.md).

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
