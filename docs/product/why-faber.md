# Why Faber, in depth

What each promise on the [README](../../README.md) means, how it works, where it stops, and the numbers behind it,
including the ones Faber loses. When this page and the README disagree, this page has the detail and the
[product map](../product-map.md) has the final word.

The makers publish how to get the most out of their tools: which model for which job, when a team helps, what makes
a long conversation expensive, why agents say "done" too early. Few people have time to apply all of it by hand in
every conversation. Faber turns that guidance into behaviour and, where it can, into limits in code that a long
session cannot forget. [Where each idea comes from](#where-the-ideas-come-from) is listed below.

## 1. "Done" has to be proven

<img src="../media/app/review.png" alt="A review in Faber. Two rounds by two reviewers each, scored 19 and then 24 of 25. Beside the conversation, the first round's five questions with their scores, and two confirmed problems with their evidence and the file and line: clicking Pay twice charges the card twice, and a pickup time that has passed can still be ordered." width="100%" />

A common complaint about coding agents is that they say "done" without doing the work. In Projects, after the AI
changes code, Faber checks that word itself. It answers with code first: matching a "done" against what really ran
costs no model call.

- **A closing box in Faber's own words.** "Faber confirmed 3 of 4 things asked", "Not confirmed: ...", "The last
  check after the edits failed". It also flags a test that was turned off or deleted, code left as a placeholder, and
  files changed outside the plan. An unproven or failing "done" is sent back up to three times with the failing command,
  exit code and error output; if checks still fail, Faber stops the task as "Needs you" (never "Done"). In Full access,
  Faber runs the project's checks itself at the "done" boundary if `verify` has not passed since the last edit.
- **Review by reviewers that did not write the code**, sized by the risk: none on small safe work, one fresh session on
  medium work, two on risky work. The first is the other maker's AI when Claude Code and Codex are both connected and it
  has quota left. They score the change out of 25 on five plain lines. A problem goes back only with evidence, and the AI
  that builds judges one that a single reviewer saw against the code. It stops at 21 of 25 or three rounds.
- **A loop gets noticed.** The same step six times, the same check failing three times, or ten quiet minutes (thirty
  while a command runs), and Faber says so, with Stop beside it. It stops a reply by itself only after 15 silent
  minutes.

<details>
<summary>More: your project's checks, and one question before the work</summary>

<br />

- **Your project's checks.** You say which commands prove the project works. In Full access the AI runs them through
  Faber and gets back a short failure list instead of the whole log, with file and line for common compilers,
  linters and test runners (others: the last 20 lines). On the quick pass, a check that already passed on exactly the same content
  is not run again; the full pass before delivery runs them all.
- **One question before the work starts.** On a project's first short request with Auto, only when a wrong guess
  would throw most of the work away (or two or three looks to pick from when you name none).

</details>

## 2. You see the work, and you can take it back

<img src="../media/app/commit.png" alt="The Changes tab beside a project conversation: five changed files with checkboxes, one of them open with the lines added and removed, a commit message written by the AI, and two buttons, Save local commit and Review the send to GitHub." width="100%" />

- **Faber's own browser**, on Windows today. In Projects with Full access (the default) the AI can read, click and type
  in it; sign-ins, captchas and payments stay "Your turn". You can point at what looks wrong or send it the page's errors.
- **Before and after pictures.** On Windows, Faber keeps each known local page of your app before and after a finished
  project answer, up to three pages, and the AI shows them when the change is worth seeing.
- **What changed, listed.** Changed files under each answer, a Changes tab in Projects with the exact lines, a local
  commit and the send to GitHub, and a work log in plain words, with the AI asked to answer without jargon.
- **Go back.** Return to before a message of yours with its saved files restored (kept 30 days, up to 1 GB), and Redo
  while it lasts. Saving the files needs Git installed.

<details>
<summary>More: Run my app, answers you can use, access levels</summary>

<br />

- **Run my app** (npm projects, Windows today) opens it beside the chat; the AI can check it at several screen sizes
  and flags one that runs past the edge. The project map shows your screens and main parts as rooms (up to 12).
- **Answers you can use.** Charts, tables, sliders, checklists, steps and forms drawn inside the answer, plus HTML
  and SVG previews with versions, and Mermaid diagrams when web access is on (not yet on Linux).
- **Stay in the conversation while it works.** Queue up to ten messages and edit them. With Claude Code or Codex,
  steer the work at its next step or ask a quick side question.
- **Four access levels, for each conversation.** A new install does not ask before each change (Full access). Pick Edits
  on its own, Ask for everything or Read and plan only for a tighter hand (Antigravity: Ask for everything or Full access).

</details>

## 3. Your quota is treated like money

- **Auto.** The right model for each conversation and the right effort for each message, priced by the quota you
  have left. With Claude or ChatGPT connected, a small model reads your request alone and never sees the candidates.
  A fixed table of benchmark profiles (a few rows estimated) then picks, with Claude and ChatGPT models priced by the
  quota left right now. The first answer says which model was picked and why.
- **A conversation stays cheap to continue.** The makers charge much less for a message that continues a recent
  conversation (the prompt cache), and changing the model throws that discount away. So Auto keeps a conversation on
  one model unless you change it or quota runs out. Changing the effort keeps the discount, and a tool Faber closed
  after two idle minutes costs nothing to resume within the hour: both measured on the real tools.
- **Pacing.** For Claude and ChatGPT, each day adds a seventh of your weekly quota and unused days carry over. Auto hands
  work to the other tool when one runs low, and never goes below what the task needs without telling you.
- **Out of quota is not the end.** With a second tool connected, the conversation goes on there, from the earlier
  messages or a summary of them. Faber never chooses paid credit for you: that takes two clicks, for one message.

These mechanisms do not add up to a cheaper total yet. Measured end to end on eight requests, Faber used at least
29% more tokens than Codex on its own and was slower than both tools.
[The numbers](#the-numbers-including-the-ones-we-lose) has the detail.

<details>
<summary>More: a small context, free waiting, the price on every answer</summary>

<br />

- **A small context.** From the Catalog, a session loads at most six skills and tool servers, the ones you pinned or
  named; in Projects the other skills are a short index the AI chooses from. Faber's own standing instructions have a size budget that
  a test enforces. Faber's browser rereads a page as only what changed.
- **Waiting costs no tokens.** A timer follows the pull request a project conversation opened, and quota is read by
  local commands, not by a model (one tiny fallback request on Claude Code aside).
- **You see the price.** Claude and ChatGPT answers show their cost in API value (an estimate, never a bill). On
  Claude, the latest answer's cost says until when the next message is cheaper. Settings shows every quota window
  your AI tools report, with a mark for how much of its time has gone.

</details>

## 4. The project remembers, and keeps its promises

- **Memory in plain files.** Lasting choices are saved as plain text (Markdown) in the project's `.faber/` folder,
  readable in any editor and by any AI. Each one says who decided it. The AI's stay "AI, not reviewed" until you
  press Keep, and new Claude Code and Codex sessions in the project start already knowing the newest ones you kept.
- **"Never touch" is enforced.** Write and keep a rule of your own like "never touch `migrations/`" and Claude Code's
  file tools are denied that path in every mode; Codex keeps it read-only in its guarded modes. A prompt can be
  forgotten in a long session; a deny rule cannot. Not enforced yet: shell commands, Codex in Full access (which is
  how a new install starts) and Antigravity.
- **Standing goals.** "Every check passes", tied to one of your checks, off until you switch it on. Faber then looks
  every six hours. After two failures in a row it opens a conversation in a separate copy to fix it and leaves the
  result for you to approve. It starts no more than two fixes a day per project, none once the day's cost reaches
  US$2 at API prices.
- **Its own copy of your project per conversation.** In a Git repository each project conversation works on its own
  branch by default (a switch in Settings), so two conversations and your own folder do not overwrite each other.
  Faber never merges by itself. In a folder that is not a Git repository, the AI changes your own files.

<details>
<summary>More: pull requests followed for you, and Keep going</summary>

<br />

- **Pull requests the AI opens are followed for you** (through your GitHub CLI). If checks fail or the pull request
  conflicts, Faber wakes the conversation to fix it when quota allows. Nothing is spent while it is green.
- **Keep going.** Leave a job running: it stops by itself after 200 working turns or six failures in a row, and you
  get a "While you were away" summary.

</details>

## 5. A team that does not reread itself

<img src="../media/app/team.png" alt="A team at work in Faber. The lead handed out three pieces to three helpers, each with its model and what it is doing now. One helper asked the lead a question and got an answer. Beside the conversation, the brief one helper was given and the steps it ran." width="100%" />

Extra agents cost extra tokens: [Claude Code's](https://code.claude.com/docs/en/agent-teams) and
[Codex's](https://learn.chatgpt.com/docs/agent-configuration/subagents) own docs say so. So in Projects, Faber bounds
what comes back and what the team says to each other. **A helper adds a brief and a report to the lead's
conversation, never a second copy of it.**

- **A helper never gets your chat history.** It starts from a brief of its own, written for its piece. (A reviewer of
  finished work is also given your request.)
- **It is asked for a short report**, about 1,200 characters. One over 2,000 is cut to an excerpt, and the full
  report goes to a file the lead opens only if it needs it.
- **They talk only when they need to.** At most six questions or notes of 1,000 characters per helper per reply,
  plus the lead's answers. A question nobody answers lapses with "decide yourself".
- **Faber picks each helper's model, not the lead.** A small model reads, a builder stays within the lead's level
  whenever that level can do the piece, and an adviser has to be stronger. With Claude Code and Codex both connected
  and quota on both, the first piece goes to the other maker, so the team is mixed.

<details>
<summary>More: the caps, and watching the team work</summary>

<br />

- **The size is capped.** Three helpers at a time per conversation, 30 minutes each (told five minutes before to hand back what it has), and a helper gets no helper
  tool of its own. Antigravity takes reading, advice and review pieces, never a building one.
- **You watch it happen.** Each helper is a card in the reply with its model, its state and the messages it
  exchanged. Write to one in the middle of its work, or stop them all.

</details>

Is a team cheaper than one model doing everything? We have not measured that, so we do not claim it. Each helper is
a whole session and its tokens are spent; what the design bounds is how much of that flows back into your
conversation. [How teams work](../design/helper-team.md).

## 6. Light on your computer, and yours

- **Light, with no fixed number promised.** A TypeScript engine and an Electron window: the browser comes bundled, so
  Faber downloads and rests heavier than 2.0 did. A waiting AI tool
  is closed after two idle minutes and resumed on your next message.
- **Your login stays yours.** You sign in through each tool's own sign-in. Faber reads none of the tools' credential
  files; it only asks each tool whether you are signed in. Installing a tool from inside Faber downloads the official
  program and checks it against the maker's own checksum.
- **No third-party tool, skill or model is bundled.** The Catalog lists 112 skills, 3 tool servers and a plugin,
  each pinned to a version, checked and shown with its license, and downloads them from their original source when
  you install them.
- **No telemetry.** Faber does not report your usage anywhere.
- **Scriptable.** The `faber` command (in the Windows installer today) and `faber mcp` let a terminal, a script or
  another AI app list, read, search, send to and wait on conversations, over a local channel only your user can open.
- **Yours to shape.** Six looks, your own accent, fonts and density, and five languages: English, Brazilian
  Portuguese, Spanish, French and German.

## Where the ideas come from

Faber's behaviour is built from published guidance, read and cited in its own documentation and code. Their numbers
are theirs; Faber's own measurements are in the next section.

| In Faber | Where it comes from |
| :--- | :--- |
| Mixed teams: small workers, a stronger adviser, natural handoffs | Anthropic, [Which Claude model should you build with?, Mixing models](https://claude.dev/blog/which-claude-model-should-you-build-with/#mixing-models) |
| Raise effort before raising the model; step up only after a check | Anthropic's [cost and intelligence guidance](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence); OpenAI's [reasoning guide](https://developers.openai.com/api/docs/guides/reasoning) for raising effort only when evals show a benefit |
| Which kind of work goes to which kind of model | OpenAI's [models](https://learn.chatgpt.com/docs/models) page and Anthropic's launch material for its newest model |
| Auto's model profiles: quality, speed and cost per task | [Artificial Analysis](https://artificialanalysis.ai/leaderboards/models) runs |
| Cache rules: one model per conversation, effort is free to change | Faber's own probe of the real tools, in [cache and router, measured](./cache-router.md) |
| Review rounds and the evaluation of Faber's own instructions | The council skill in [tstack](https://github.com/t3dotgg/tstack) and [T3 Code](https://github.com/pingdotgg/t3code/tree/main/evals)'s evals |
| "Change only what was asked, and name the rest" | The OverEager-Bench study of unasked changes |
| Standing goals | Locke and Latham's goal-setting research and [Felix Rieseberg's essay](https://felixrieseberg.com/how-to-be-more-ambitious-a-tutorial-for-humans-with-models/) |
| Building and checking screens | WCAG 2.2, the WAI-ARIA practices, Fluent, Apple's interface guidelines, GOV.UK patterns, web.dev |
| The Roblox game pipeline | Roblox's own Creator documentation |

## The numbers, including the ones we lose

Every number here was measured on Faber itself, with its date and its method one click away. "Plain" means the same
tool used on its own, without Faber. Where a goal is not met yet, the table says so.

| What | Result | Read more |
| :--- | :--- | :--- |
| Memory with no AI tool running | The end-to-end test fails any build above 500 MB | [architecture](./architecture.md#architecture) |
| Auto picking the right model | 81 of 88 picks right in October 2026, on 22 requests with the real router; half the routes under 2.8 s. The table has changed since | [models](./models.md) |
| Prompt cache across a change of effort, Claude Code | The whole earlier conversation still read from the cache (10,876 tokens read both times); Codex showed no loss beyond its usual variance | [cache and router](./cache-router.md) |
| Rereading a page in Faber's browser | 67 tokens, against 899 and 2,254 for the whole page again; the first read is larger | [benchmark](../dev/benchmark.md#browser-reads) |
| Tokens against the plain tools, eight requests, one run each (10 November) | **Not cheaper yet.** At least 29% more than plain Codex; 5% less than plain Claude Code on a count that leaves out Faber's routing and helper tokens, with five of eight requests costing more | [release checklist](../history/reports/release-1.0.md#real-use-the-owners-pc-real-subscriptions) |
| Time against the plain tools, same runs | **Slower.** 615 s against 397 s, and 255 s against 166 s | same page |
| Blind quality against plain Codex, an earlier run (6 November) | 3 wins, 1 loss, 4 ties, judged by one AI of the same maker | same page |

What Faber holds itself to, from the public [roadmap](./README.md#goals):

| Goal | Target |
| :--- | :--- |
| Quality in Projects | Win or tie 9 of 10 requests against the plain tools, by a blind judge from another maker plus proof that runs |
| Quality in Chat | Win or tie 8 of 10 against the same question asked in the makers' own chat apps, with zero invented citations |
| Quota and tokens | No more than 70% of the plain tool's cost for the same approved task |
| Precision | Half the corrections you have to ask for after "done" |
| Memory | Under 625 MB with no AI tool running |

Of these, the rows above measure two: memory is met and cost is not. This page will say so until it is. The
[benchmark](../dev/benchmark.md) runs with one command and uses a blind judge.
