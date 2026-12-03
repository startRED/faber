# Ideas

What Faber could become next, one line per idea. Read this page, then open only the idea your task names.

The bar, in the owner's words (2026-12-03): Faber is "um harness de trabalho real", the replacement for Claude Desktop,
ChatGPT Desktop, Antigravity Desktop, T3 Code and the other harnesses of that kind, "um ambiente melhor para as IAs
usarem todo seu potencial". The person is almost always a vibe coder and a layperson: they should not have to read much.
Proof that the work is right is one feature of that, never the whole offer.

An idea is not a decision and not a task. The owner's choices go to [decisions.md](../decisions.md); work that starts
goes to the [task queue](../tasks/README.md). On 2026-12-03 the owner chose eight of the pages below ("gostei") and asked
for a brief each; the briefs are tasks 450 to 455. Later that day he chose the meta-harness thesis and approved its plan.

## Ideas with a page

| Idea | Status | Read it when |
| :--- | :--- | :--- |
| [meta-harness.md](meta-harness.md) | building, the owner's (R602) | Deciding what Faber does by itself instead of the person, ordering the ideas below, or measuring Faber over a week of work |
| [maker-structures.md](maker-structures.md) | chosen, the owner's | Choosing a format or mechanism for a feature, or asking what Claude Code, Codex and Antigravity share today |
| [learn-by-itself.md](learn-by-itself.md) | chosen, the owner's; tasks 450, 453 | Changing what Faber remembers from finished work, lessons, project or global memory, or comparing with Hermes |
| [routed-markdown.md](routed-markdown.md) | chosen, the owner's; tasks 450, 454 | Adding or moving instructions an AI reads (persona, guides, notes, docs), or deciding how such files stay current |
| [recipes.md](recipes.md) | chosen, changed by the owner; task 453 | Letting a person save how a finished piece of work was done |
| [guides-with-tests.md](guides-with-tests.md) | chosen, an AI proposal; task 451 | Adding, measuring or removing a guide; deciding whether an instruction earns its bytes |
| [update-sentinels.md](update-sentinels.md) | chosen, an AI proposal; task 452 | Detecting or reporting that a tool update broke something of Faber's |
| [slim-standing-text.md](slim-standing-text.md) | chosen, an AI proposal; task 454 | Changing the instructions Faber appends to every session, or using hooks to enforce a rule |
| [short-test-output.md](short-test-output.md) | chosen, an AI proposal; task 455 | Changing what a tool's output looks like to the AI, or cutting tokens on equal work |

## Raised, not discussed yet

AI proposals from 2026-12-03. One line each. A line gets a page when the owner talks it through, or when it survives a
curation he asked for.

- **A map of the project at the start.** Faber keeps what every session rediscovers (how to run, test, where things are).
- **A clean context per piece of work.** Each step of a plan starts fresh with only its guide and the map.
- **A screen for a layperson.** The result first, the process one click away; less on screen than T3 Code shows.
- **See it working, then put it online.** The app opens by itself after a change; publishing is one guided step.
- **Starting recipes.** A new project starts on a stack Faber has guides and checks for.
- **Quota that would expire does useful work.** Reviews and lesson-keeping run on it, instead of "burn every token".
- **What the chat apps have.** Dictation, a quick box from anywhere, images, documents, connectors ([parity](../product/parity.md)).
- **The phone as a remote.** A notice when Faber needs the person, and a way to answer.
- **Compare two results.** Two AIs build the same thing; the person sees both side by side and votes blind.

From a critical pass on usage limits (2026-12-03), checked on `origin/phase-1-base` at `84b8acac2`:

- **One read of the first request.** Router (`engine/src/engine/auto.rs`), ask judge (`clarify.rs`) and title
  (`title.rs`) are three small-model calls on the same first message; one call could return kind, level, open question
  and title, with fewer processes and less wait before the first word.
- **A new subject starts a new conversation.** The router already reads each request; when it is unrelated and the
  conversation's cache went cold, Faber starts fresh with a short handoff, or compacts a big one before sending.
- **Every part pays its way.** Each engine-started call carries its part's name in the ledger; Usage shows what Faber
  added on top of the person's work, and parts are judged by proofs passed per dollar, not by a judge who prefers length.
- **Helpers started together share one cache.** Start the first, release the others once its answer begins, as Claude
  Code's workflows do; only pays when their standing text is identical, so measure first.
- **"Answer concisely" in Chat.** No general brevity line in the persona today; on ten questions that one sentence cut
  output from 6,983 to 4,334 tokens, and caveman added 3% more. Fits "a layperson reads little".

## Keeping these pages true

Rules for whoever edits this folder, person or AI. They are the first draft of
[routed-markdown.md](routed-markdown.md#how-a-page-stays-true), applied to itself.

1. **A row routes, it never explains.** Title, status, when to read. The row changes only when a page is added, removed,
   renamed or changes status.
2. **Facts about today live in one section.** Each page has "What exists today", every fact with a path in backticks and
   the base commit it was checked on. The rest of the page is intent, which does not go stale.
3. **Whoever uses a page checks it.** A session that opens a page for a task re-reads "What exists today" against the
   current base and fixes it in the same commit as the work.
4. **Never copy, link.** A fact written in two pages is wrong in one of them within a week. What the makers offer is
   written once, in [maker-structures.md](maker-structures.md).
5. **A built idea leaves.** The commit that builds it deletes the page and its row, and the product map gets the row. A
   dropped idea becomes one line under "Dropped" with the reason.
6. **Status is one of:** `idea`, `chosen` (the owner said do it), `building` (names its task or branch), plus the author:
   the owner's or an AI proposal.

## Dropped

Cut in the curation of 2026-12-03 (four idea runs, a skeptic's pass, then a check against the makers' pages and the base).

- **The catalog pointing at the makers' plugin marketplaces.** A plugin runs code with the person's permissions and
  changes upstream without notice; the catalog stays reviewed by hand.
- **Usage read from the tools' telemetry export.** Faber already counts from the tools' own streamed output, and the
  export was not confirmed for Antigravity.
- **Project memory written into `AGENTS.md`.** Claude Code ignores it whenever a `CLAUDE.md` exists, so the memory
  would vanish without a sign in many projects. Skills are read by all three.
- **A lesson stored beside the code it describes.** Codex does not load by path, so one of three AIs would never see it.
- **Questions and result screens through MCP forms and MCP Apps.** Only some of the three support them; Faber's own
  cards behave the same for all.
- **Helpers defined as the makers' subagent files instead of Faber's helper.** Such a file cannot call another maker's AI.
- **Click what is wrong in the browser.** Already built: "Point at something on the page" (`ui/Composer.tsx`).
- **A line that says where the work stopped, a closing card, a notice when Faber needs the person, carrying on when a
  plan's limit is reached.** Already built.
