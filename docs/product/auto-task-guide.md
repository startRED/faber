# Auto's task guide

What Auto's router is told about each kind of work, how scope decides which model starts it, and the makers' guidance
both follow (read 2026-11-11). The bars, the table and the rules of a conversation are in [models.md](models.md#auto-a-blind-router).

## Levels

Difficulty follows the work, not message length; ties use the harder level. The router sees no model or maker names.
Writing includes documents, slides and spreadsheets. Visual work is building something judged by eye (a page or
interface design, an animation, a video or explainer film made with code, a designed deck): code's bars, never past
hard, so it starts on the everyday model (R568). Claude leads it while its quota has room, Sol otherwise (R569).

- Easy: greetings and short facts; sorting, tagging, extracting and summarising supplied text; finding files and reading
  logs; one-line rewrites or renames; simple arithmetic.
- Medium: everyday documents, emails, slides and spreadsheets; translations; scoped code (a named bug, one function or
  file, a clear spec or a small script); routine investigations, reviews and explanations.
- Hard: engineering across files, unknown bugs, features across parts and large reviews; many screenshots or computer
  operation; financial models and documents from many sources; proofs; costly subtle errors in concurrency, security,
  legal, medical and money work.

## Scope

Scope decides who starts the work. Tight: the finished result can be stated in one sentence (a named bug or one with clear
steps to reproduce, one file or function, a spec, one deliverable, a feature whose parts are already decided even across
several files). Open: explore and decide, choices nobody has written down, many services, sources or milestones, a migration, major refactor, architecture, deep research or a long
unattended run; a clear spec does not make a migration tight. Anthropic's own split, from its launch video for Fable 5.2
(transcript read 2026-11-11): most work starts on Opus at medium; Sonnet takes well-defined work where speed and cost
matter; Haiku takes high-volume sorting, routing and summarising; Fable takes ambitious, open-ended work and can lead
while Sonnet does the well-defined pieces; and when a result falls short, raise effort before changing model. Since
2026-12-21 the table departs from it on Fable: Opus 5.6 medium scores higher for a third of the price, so it takes that
work too. At neutral quota, with only Claude: medium tight work runs on Sonnet low, medium open work and research nobody
can check on Opus medium; with Codex: Sol low, Sol xhigh and Astra medium. Not measured: how often
the router calls real requests medium and open, and what that costs in quota.

## Requests the router missed

A sent message waits one second for the router, and half its answers take about 2.7 s, so a request nobody read while it
was typed (pasted, short, queued, from the command line or from an agent) starts without a verdict. In a project that
used to mean the row for hard code every time.

- **Faber reads it alone** (`engine-core/src/route/simple.rs`, `Core::unjudged`), with word lists in the five screen languages and no
  model call. It knows four small jobs: one edit to a page's text, color, font or icon that says its result ("the title in
  blue"); spelling fixed on a page or in one file; one document translated; and the files of a folder put in order. Those
  start on the table's medium row of their kind and say `reason.autoSimple`. A document to translate also needs a file
  name whose every word is plainly harmless (`menu.md`, `docs/notes.md`): `rental-contract.docx`, `mietvertrag.docx` and
  any name Faber does not know keep the usual row, because a wrong word there may be costly.
- **Every word must be known.** Each job has its list, and one word outside it ("editor", "unread", "visitor") makes the request
  "not sure", which keeps the usual row; so do an attachment, a question and a language the lists do not cover. Heavy work
  read as small is the error to avoid, and no list of heavy words is ever complete. A program or a page to build is
  never read as small, whatever it says about its size; nor are files whose contents go into a new one ("into one
  spreadsheet"), scripts, or a request to keep only some.
- **The light model answers that request, not the ones after it.** A later message runs on what its own verdict needs. One
  nobody judged goes to the usual row, even a "thanks", unless it is plainly small too. After that one move up the
  conversation keeps its model like any other. The move starts a new CLI process. The
  old one stays until the commands it left running end, but no longer tells the agent that they did, so the move waits for
  work the agent waits for (a test run, a build, a render the last answer still needs), six hours at most. It does not wait
  for a server left on (`npm run dev`, or whatever still runs after an answer that closed as done), unless Faber itself sent
  the turn. A plan under way and a model the person names move it up by the same rule. When Faber only asks for the closing
  box again, or for red checks to be repaired, the model that answered does it.
- **Nothing in between keeps it light.** An answer of the model on this PC, a plan limit that stopped the first answer, a new
  version whose table lost the light model, a first answer that never started and a named model whose limit is spent all
  leave the next message free to move up.
- **What is sent while the light model works** joins that answer only when it is plainly small too or its verdict fits the light
  model. Any other message waits for its own turn, on the model it needs, and so does every message behind it, so none
  overtakes another. Its row reads "goes after this reply", with the button that still hands it to the running answer. Once
  the conversation moved up, the messages still waiting join its answers as usual; what the person pressed stays.
- **Chat is not read.** Its usual row is already Sonnet low, and Haiku would save 16% of its price.
- **A late verdict counts for the next message.** The router finishes (30 s at most) after a first answer started without it.
  When the work needed more than what answered, the next message steps up once inside the same subscription
  (`reason.autoLate`); it never steps down.

Measured on 2026-12-24 on hand-labelled project requests, with Claude alone and no quota pressure
(`engine-core/src/route/labelled.rs`; the test `no_heavy_request_is_read_as_simple_and_unread_ones_cost_less` prints it for
the other accounts too). Price is the table's US$ per task, summed; no set has a heavy request read as small.

| Requests | Read as small | On the label's model, before and after | Price before, after, and by label |
| :--- | ---: | :--- | :--- |
| 48 of the router's set | 0 | 27, 27 | 75.7, 75.7, 53.4 |
| 170 the words were chosen on | 32 | 106, 124 | 268.1, 235.3, 200.1 |
| 50 held out | 18 | 30, 38 | 78.9, 60.4, 57.4 |
| 8 of the light benchmark | 0 | 0, 0 | 12.6, 12.6, 4.4 |

"Put" joined the list after the first run of the held-out set, for the benchmark's folder request; that run read 17. That
request is no longer read as small (it saved US$1.0): it names scripts and asks to keep contents, words that also
open heavy work. The list of harmless file names came later still, with that set in sight, so its three translations no
longer count as unseen.

Two earlier versions listed heavy words instead of known ones and leaked: any program named by its one file, then "an
invitation page that saves the answers" or "replace the text editor". Their requests are in the second row now. The labels
are one author's reading, the same who wrote the lists.

## Sources

Read **2026-11-11**: [Anthropic tasks](https://claude.dev/blog/which-claude-model-should-you-build-with/)
and [cost and intelligence guidance](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence),
and [OpenAI models](https://developers.openai.com/codex/models) and
[reasoning](https://developers.openai.com/api/docs/guides/reasoning). Measured floors and quota gates still apply.
