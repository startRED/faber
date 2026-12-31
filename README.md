<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup-on-dark.svg" />
  <img src="docs/brand/lockup-on-light.svg" alt="Faber" width="168" />
</picture>

<h1>The expert who uses the AI for you</h1>

Faber is a free, lightweight desktop app that runs Claude Code, Codex and Antigravity on the plans you already pay
for.<br />You say what you want and judge the result. Faber does the expert's part: it picks the model, plans the job,
puts a small team on it, checks that "done" is true and has other AIs review the risky parts.

**[Download Faber](#install)** · [Start in three steps](#start-in-three-steps) · [New in 2.1](#new-in-21) ·
[What it has](#what-faber-has-and-what-is-missing) · [Discord](https://discord.gg/BqAefcJFkf) · [Roadmap](docs/product/README.md)

[![Status: beta](https://img.shields.io/badge/status-beta-e8a33d?style=flat-square&labelColor=141a11)](#what-faber-has-and-what-is-missing)
[![Latest release](https://img.shields.io/github/v/release/startRED/faber?style=flat-square&color=d6dc48&labelColor=141a11)](https://github.com/startRED/faber/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/startRED/faber/ci.yml?branch=main&style=flat-square&label=CI&labelColor=141a11)](https://github.com/startRED/faber/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-f3f0e8?style=flat-square&labelColor=141a11)](LICENSE)

</div>

<img src="docs/media/demo.gif" alt="Twenty seconds of Faber. Someone types that a sourdough loaf costs $2.40 and asks what happens if the price changes; the reply has a chart, and a slider moves the price and the profit. Then a bigger job, an online shop for a bakery: its map of parts, the team of AIs working on it, the review that sent two problems back, and the closing that says what works and what is not done." width="100%" />

<p align="center"><sub>Every screen on this page is the app itself. The bakery and the AIs' answers are examples.</sub></p>

> [!IMPORTANT]
> **Faber is a beta, built by one person, so things will break.** When they do,
> [tell us on Discord](https://discord.gg/BqAefcJFkf) or send a
> [one-minute bug report](https://github.com/startRED/faber/issues/new?template=bug_report.yml).
>
> <!-- older versions -->
> **Coming from an older version?** On Windows, 2.0 updates itself to 2.1: click
> "Update ready, restart" when it shows. Version 1.0.3 cannot, even when it says
> "Update ready, restart": quit Faber from its icon by the clock, download the file [below](#install) and install it
> over the one you have. Your conversations and settings stay.

## Start in three steps

1. **[Download Faber](#install)** for Windows and open it. It is free, and there is no Faber account.
2. **Connect a plan you already have:** Claude Pro or Max, ChatGPT Plus or Pro, or Google AI Pro or Ultra (Antigravity
   also works on its free plan). One is enough. If its program is missing, **Install** gets the official one.
3. **Say what you want.** You never have to pick a model: Auto does it, and tells you which one and why.

| Where | What it is for | Something you can say |
| :--- | :--- | :--- |
| **Chat** | Questions, texts, documents, spreadsheets, decisions | "A loaf costs me $2.40 and I sell 60 a day at $7. What if I change the price?" |
| **Projects** | Work inside a folder on your computer: a site, an app, a game | "Build an online shop for my bakery, with pickup and card payment" |

You do not need to know how to program. If you do, the files, the commands and every changed line are one click away.

## New in 2.1

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/app/reply-visual.png" alt="A Chat reply in Faber about the price of a sourdough loaf. Under two sentences, a chart of the daily profit with a slider for the price, set at $7.00, 60 loaves and $276 a day, and the formula behind it." />
      <p><b>Replies you can use.</b> Charts, pages, pictures and formulas show inside the reply, and you can move a
      slider instead of asking again. Documents and tables open ready to read.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/app/catalog.png" alt="The Catalog in Faber: kits drawn as folders, such as Essential, Sites and web apps, Screen design, Roblox, 3D with Blender, Phone apps and Documents. The Essential kit is open, with six extras ticked and the source of each one, an example of what to ask, and the button Install 6 extras." />
      <p><b>A Catalog made of kits.</b> Pick what you are making (a site, a Roblox game, a spreadsheet, a video) and
      install what teaches the AI to do it well. You can also write your own skills (instructions the AI follows), or
      change ours.</p>
    </td>
  </tr>
</table>

- **See what the AI used.** One click at the top of a conversation lists every tool, how often and why.
- **Work goes on when a plan runs out.** Auto can move it to another AI you connected, with the
  pictures of that message.
- **Pages and pictures.** Claude can put a page at a private link in your account, and ask ChatGPT for a picture when
  you have both.
- **The work ends up in your folder.** When a conversation worked in a copy of its own, one button saves it and brings
  it into your project. Run my app also opens a site that is only pages, with no setup.
- **Find what you archived.** The sidebar shows active, archived or all conversations.
- **Rebuilt inside.** The engine moved to TypeScript and the window to Electron. It stutters less in long use; the cost
  is about 50 MB more memory at rest and a bigger download.

The [release page](https://github.com/startRED/faber/releases/latest) has the full list.

## Why Faber exists

The coding agents got good. Using them well is still a job: which model to pick, how much effort to spend, when to
start a fresh conversation, how to split a big request, whether "done" is true. People who do that job all day now
call it harness engineering and loop engineering: building the checks and routines around an AI so nobody has to
babysit it. They write those by hand.

Faber ships them ready, for people who only want to describe what they need. It drives the official Claude Code,
Codex and Antigravity programs on your own computer and resells nothing. You need no API key and no Faber account,
and nothing about your use is reported to us. You sign in to each tool the way its maker built it, and Faber never
reads those sign-in files.

It is TypeScript on Electron, with one small native piece for what Node cannot do on Windows, and it stays out of the
way while the AI tools do the heavy work. AI agents do most of the typing, and Faber is the tool
used to build Faber.

## One request, start to finish

### You say what you want, and Faber picks the model

Chat is for asking, writing and thinking something through. Projects is where the AI works in a folder on your
computer. Either way you type the request or say it out loud, paste a screenshot or point at a file, and the sidebar
counts what is running and what is waiting for you.

Auto reads your message, chooses the model for the conversation and the effort for each message, minds the quota you
have left, and tells you which one and why. On Claude and ChatGPT plans it aims at a seventh of the weekly quota a
day, and what is left over carries on. If one plan runs out, the conversation goes on in another tool you have
connected. Faber never chooses paid credit for you: that takes two clicks, for one message.

### Big work gets a plan you can read

<img src="docs/media/app/request-map.png" alt="Faber with one big request, an online shop for a bakery, split into parts: 9 of 15 working, 1 being redone, 3 being done now, 2 missing. The cart is open: adding and removing items works, with a link to its proof; the total with the delivery fee is being redone, with the reason it came back; saving the cart is missing." width="100%" />

A big request becomes a map of parts. Each one turns from "being done" to "working" as you watch, and opening one
shows what was run to prove it.

<img src="docs/media/app/plan.png" alt="A plan in Faber, shown before anything changes: Send the receipt by email, in four steps, each with the file it touches, and a note that the test with a real email needs an account from you. Three buttons: Keep planning, Edit plan, and Approve and run." width="100%" />

To see the plan before anything changes, set the conversation to **Read and plan only**: you can edit the plan, and
the work starts when you approve it. Faber does not stop for that by itself before a big job yet.

### A small team does the work

<img src="docs/media/app/team.png" alt="A team at work in Faber. The main AI, Opus 5.6, handed out three pieces: GPT-6.1 Sol builds the card payment, and two Sonnet 5.6 helpers build the holiday calendar and the menu search. One asked the main AI a question and got its answer. Beside the conversation, what the payment helper was asked and the steps it ran." width="100%" />

The main AI keeps your conversation. Up to three helpers at a time take the pieces, 30 minutes each, and with Claude
Code and Codex both connected they work on the same team. A helper starts from a short brief of its own, never from
your whole chat, and answers in a short report, so no agent drags the whole history around. Antigravity reads,
advises and reviews for the team; it does not build pieces yet.

### "Done" has to be proven

Agents say "done" too early. The loop people write by hand for this has a worker, a checker that is not the
worker, and a rule for when to stop. In Projects, Faber runs that loop for you, with the limits written in code:

```mermaid
flowchart LR
  ask([Your request]) --> build[The AI builds]
  build --> proof{"Is 'done' proven<br/>by what really ran?"}
  proof -- "no: sent back, up to three times" --> build
  proof -- yes --> review["Up to two reviewers that did<br/>not write it score it out of 25"]
  review -- "a problem, with evidence" --> build
  review -- "21 of 25, or three rounds" --> done(["Delivered: what was and<br/>was not confirmed, in plain words"])
```

A switched-off test, a placeholder or a file changed outside the plan is flagged. An unproven "done" ends as "Needs
you", with the reason, never as done. A loop that goes nowhere gets caught too: the same check failing three times,
or ten quiet minutes, and Faber says so with Stop beside it.

<img src="docs/media/app/review.png" alt="A review in Faber. In the first round two reviewers, one from Codex and one from Claude, scored the work 19 of 25 and confirmed two problems, each with its evidence: clicking Pay twice charges the card twice, and a pickup time that has passed can still be ordered. After the fixes, the second round scored 24 of 25." width="100%" />

The review grows with the risk: none for small safe work, one reviewer for medium work, two for risky work. With
Claude Code and Codex both connected, the first one comes from the other maker, so the work is not judged only by the
family of models that wrote it. A problem goes back to the builder only with evidence, and one that a single reviewer
raised is checked against the code first.

### It closes the job and keeps the lesson

<img src="docs/media/app/closing.png" alt="The end of a big job in Faber: 14 of 15 parts work, three things confirmed in the open page, and one not done, the receipt by email, with the reason. Below, the score of the review and a lesson from this task, Turn a button off while its payment runs, with two buttons: Yes, from now on, and No thanks." width="100%" />

The closing says in plain words what was confirmed and what was not. When the work ended proven, Faber notes what it
learned for this project. It asks you first when the lesson is a matter of taste, and you can undo any of them.
Lessons stay in Faber's own data, where no AI can write them. Project notes are plain files in your project's folder,
readable by you and by any AI.

## The tools around the conversation

The rest of the work sits in one panel beside the conversation, so you stop jumping between windows.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/app/commit.png" alt="The Changes tab in Faber: five changed files with checkboxes, the added and removed lines of one file, a commit message written by the AI, and two buttons: Save local commit and Review the send to GitHub." />
      <p><b>Changes and commit.</b> Every file and line that changed, with a way back for 30 days. Save a local
      commit, or have the AI prepare the send to GitHub: it shows what will be published and waits for your OK.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/app/pull-request.png" alt="The PR tab in Faber: a pull request with three checks, one failed, with a Prepare a fix button, and two passed. Below, a reviewer's comment, the description, and a Merge into main button that stays off until the failed check is fixed." />
      <p><b>Pull requests.</b> Faber follows the ones the AI opens and wakes the conversation when a check fails.
      Checks and comments have their own tab: one click prepares the fix, and the merge stays locked until all pass.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <p><b>Browser</b> (Windows only). In Projects with Full access, the AI opens your app, reads it, clicks through it and takes before and
      after pictures. You point at the thing that looks wrong and say what you want, or hand it the page's errors.</p>
    </td>
    <td width="50%" valign="top">
      <p><b>Terminal.</b> What the AI ran and what came back, and a terminal of your own beside it.</p>
    </td>
  </tr>
</table>

Six looks, your own accent and fonts, and five languages: English, Brazilian Portuguese, Spanish, French and German.

## What Faber has, and what is missing

<a name="what-works-today-and-what-is-being-built"></a><a name="what-20-has-and-what-is-missing"></a>New parts reach
the preview builds first, minutes after each one is ready. [The stable version](https://github.com/startRED/faber/releases/latest)
gathers them once they have been used for a while.

| On this page | Today |
| :--- | :--- |
| Claude Code, Codex and Antigravity in one app, on your own plans | Yes |
| Auto picks the model and the effort and says why; the weekly quota is paced | Yes |
| The request map, with proof for each part; a team of helpers from two makers | Yes, in Projects |
| "Done" checked against what ran; a review sized by the risk; lessons with undo | Yes, in Projects |
| A first run that asks one question; four access levels for each conversation | Yes; Antigravity has two of the four |
| A plan you edit and approve before anything changes | In **Read and plan only**, with Claude Code and Codex |
| Changed files and lines; a local commit; back to before any message for 30 days | Yes |
| Sending to GitHub; a tab with the pull request's checks and comments | Yes, through your GitHub CLI |
| A terminal tab; dictation that never leaves your computer | Yes; dictation is tested on Windows only |
| Faber's own browser; before and after pictures; pointing at an element; page errors | Yes, Windows only |
| Charts, pages, pictures and formulas inside a reply | Yes |
| Pictures made by the AI | Yes, through Codex on your ChatGPT plan |
| The Catalog: kits for one kind of work, and skills you write yourself | Yes |
| Local models, found on your computer or downloaded in the app | Yes, [with limits](#faq) |
| Your own tool servers, and their apps inside a reply | Yes, in Projects with Full access |
| The AI using your other Windows apps | Yes, off until you turn it on; not with Codex |
| A plan to approve before every big job; full developer tools in the browser | Not yet |
| Auto's priority switch: save quota, balance or quality | Not yet, [open to build](https://github.com/startRED/faber/issues/747) |
| Scheduled agents, workflows with approval steps, a usage page | Not yet, [designed in the open](docs/product/orchestration.md) |

Not in Faber: a phone app, an image model of its own, a spoken conversation, Copilot, Cursor and API keys (that last
one on purpose). The full list is in [parity](docs/product/parity.md); how each promise works and where it stops is in
[Why Faber, in depth](docs/product/why-faber.md).

## The honest numbers

Measured on Faber itself in November, before 2.0; the method and date of each are in
[the numbers](docs/product/why-faber.md#the-numbers-including-the-ones-we-lose).

| What | Result |
| :--- | :--- |
| Tokens against the plain tools, eight requests, one run each (10 November) | **Not cheaper yet**: at least 29% more than Codex alone; against Claude Code alone, five of eight requests cost more |
| Time against the plain tools, same runs | **Slower**: 615 s against 397 s with Codex alone, and 255 s against 166 s with Claude Code alone |
| Blind quality against Codex alone, an earlier run | 3 wins, 1 loss, 4 ties, judged by one AI of the same maker |

Faber's goal is the same work for 70% of the plain tools' cost, and it is not there yet.

## Faber or something else?

**Pick Faber** if you build with Claude Code, Codex or Antigravity and want the loop, the team and the routing done
for you, in plain words.

**Pick [T3 Code](https://github.com/pingdotgg/t3code)** if you are at home with git and want the most reach: many
coding agents (OpenCode, Grok Build and more), agents in parallel copies or on other machines, a phone app and
scheduled tasks. It is the bigger project. Both can use the plan you already have for Claude Code or Codex, so you can
keep both.

**Pick something else** for any provider with API keys ([OpenCode](https://opencode.ai)), many parallel agents on a Mac
([Conductor](https://www.conductor.build)), or cloud sessions (each maker's own app). As of December 2026, from each
project's own pages.

## Install

**Windows** gets the new versions. You need Windows 10 or 11, 64-bit. Open [the latest version](https://github.com/startRED/faber/releases/latest), find
**Assets** at the bottom (click it if it is folded) and download `Faber_<version>_x64-setup.exe` (`<version>` is the
number on that page). Skip the other files: they serve updates and download checks.

**macOS and Linux stay on 2.0.0 for now.** Newer versions are built for Windows only. Get your file from
[Faber 2.0.0](https://github.com/startRED/faber/releases/tag/v2.0.0):

| Computer | File |
| :--- | :--- |
| Mac with Apple silicon (Apple menu > About This Mac says "Chip") | [`Faber_2.0.0_aarch64.dmg`](https://github.com/startRED/faber/releases/download/v2.0.0/Faber_2.0.0_aarch64.dmg) |
| Mac with an Intel processor (About This Mac says "Processor") | [`Faber_2.0.0_x64.dmg`](https://github.com/startRED/faber/releases/download/v2.0.0/Faber_2.0.0_x64.dmg) |
| Linux | [`Faber_2.0.0_amd64.AppImage`](https://github.com/startRED/faber/releases/download/v2.0.0/Faber_2.0.0_amd64.AppImage), or [`Faber_2.0.0_amd64.deb`](https://github.com/startRED/faber/releases/download/v2.0.0/Faber_2.0.0_amd64.deb) on Debian and Ubuntu |

- **Windows:** run the `.exe`. Faber is not code-signed yet, so Windows may say "Windows protected your PC": click
  **More info**, then **Run anyway**. To check first that the file came from this repository, use the command at the
  end of this section.
- **Mac:** open the `.dmg` and drag Faber into **Applications**. Faber is not notarized by Apple yet: if the Mac says
  it cannot check the app, open **System Settings > Privacy & Security**, click **Open Anyway** next to Faber, and
  open it again.
- **Linux:** Ubuntu 22.04, Debian 12 or anything newer. Mark the `.AppImage` as executable and open it, or install
  the `.deb`.
- **First start:** connect one of your plans: Claude Pro or Max for Claude Code, ChatGPT Plus or Pro for Codex, or
  Google AI Pro or Ultra for Antigravity (its free plan works too, with a smaller weekly limit). If a tool is
  missing, **Install** downloads the official program and checks it is the original; **Sign in** opens that tool's
  own sign-in. On Windows, Faber updates itself after that.

Windows is the best tested system. The macOS and Linux files of 2.0.0 open on clean machines, but have seen less use.
Keep a backup of your projects (git, or a copy). Every release carries build provenance:
`gh attestation verify <file> --repo startRED/faber`.

### Uninstall, and what stays on your computer

On Windows, remove Faber in **Settings > Apps**. Your conversations stay, so a new install picks up where you left off.
The uninstaller's box **Delete the application data** does not remove them: it only clears the window's own folder,
which keeps text and files you added to a message and did not send. If you do not tick it, that folder stays too.

<details>
<summary><b>Delete everything Faber kept</b>, for example before you give the computer away</summary>

<br />

Follow these steps in order:

1. Save your work. A project conversation can work in a copy of your project, and changes you never saved to the
   project exist only there. It is easiest to check in Faber, before you uninstall it. If Faber is already gone,
   step 3 says where the copies are.
2. Open File Explorer, type `%APPDATA%` in the address bar and press Enter. If you see `Faber-storage.json`, you chose
   another place for copies and tools. Before you delete anything, open it with Notepad: `roots` lists every place you
   ever chose, and nothing else does. (`D:\\Faber-storage` in it means `D:\Faber-storage`.)
3. Look inside `copies` in `%APPDATA%\Faber` and in each folder on that list, and keep what you need. Then delete each
   `Faber-storage` folder on the list. Models you downloaded to another folder stay in it, unless you delete them
   yourself: `%APPDATA%\Faber\local-models.json` names it after `folder`.
4. With Faber uninstalled, delete these four, then empty the Recycle Bin. For the last one, type `%LOCALAPPDATA%` in the
   address bar; if you ticked the box, it is already gone. If only one of the first two is left, a new install of Faber
   does not open.

   | Name | What it holds |
   | :--- | :--- |
   | `%APPDATA%\Faber` | Conversations, settings, files attached in projects, project copies, tools, downloaded models, and what the browser's developer mode kept, sign-ins included |
   | `%APPDATA%\Faber-chat-work` | Files the AI made for you in Chat, and files you attached there |
   | `%APPDATA%\Faber-storage.json` | The list of places from step 2 |
   | `%LOCALAPPDATA%\io.github.startred.faber` | Text and files you never sent. If you came from Faber 1.0, they are in `%APPDATA%\Faber` |

</details>

Your own project folders are not touched. Claude Code, Codex and Antigravity are separate programs with their own
sign-in and history: sign out of each one, and uninstall it separately.

## FAQ

**What are you selling me?** Nothing. Faber is free and MIT licensed, and it does not resell tokens. You pay only
the plans you already have.

**Does Faber see my login or send my data anywhere?** Your conversations and projects are files on your computer.
Your requests go to the AI tools and servers you connect, so they can answer. A page you ask Claude to put at a
private link is kept in your Claude account. Faber itself goes online to look for updates, to download what you
install and to search public lists when you search the Catalog. You sign in through each tool's own sign-in, Faber
reads none of their sign-in files, and it has no telemetry.

**Is it safe to let the AI change my files?** You choose, for each conversation. A new install starts in Full access:
the AI can change, delete and publish without asking. **Ask for everything** waits for your OK each time, and **Read
and plan only** writes a plan and changes nothing else. In a Git repository each project conversation works on its own
branch by default, Faber never merges by itself, and you can go back to before a message of yours, with its files, for
30 days. In Faber's browser, sign-ins, captchas and payments stay your turn.

**Can I use a model on my own computer?** Yes, if the computer can hold it. Faber finds the files you have or
downloads one, and runs it through the Claude Code program, with no Claude plan. It works only when you pick it,
cannot see pictures or search the web, and is slow on most home computers. Faber installs the engine on Windows; on
other systems you choose it yourself.

## Help Faber grow

Faber is early, so each person who shows up now changes what gets built next.

- Star the repository if you want to see where this goes. It is how other people find a project this small.
- When Faber breaks, freezes, loses something or does what you did not ask,
  [open a bug report](https://github.com/startRED/faber/issues/new?template=bug_report.yml). It takes a minute.
- [Join the Discord](https://discord.gg/BqAefcJFkf) to see new screens before they ship and ask for help, or say
  what you expected in [Discussions](https://github.com/startRED/faber/discussions).
- Try Faber on a Mac or Linux, or correct your own language in the app: both are in
  [help wanted](https://github.com/startRED/faber/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).
- Pick a [good first issue](https://github.com/startRED/faber/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
  Contributing with an AI agent is welcome: point it at [AGENTS.md](AGENTS.md).

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems
privately as described in [SECURITY.md](SECURITY.md).

## For developers and AI agents

| Question | Answer |
| :--- | :--- |
| What it is | A desktop app (TypeScript engine, SolidJS screen, Electron shell) that drives the official Claude Code, Codex and Antigravity command-line tools, unmodified, never through a shell, on the user's own subscriptions |
| What it is not | An API client or a fork of those tools. It holds no API key, reads none of their sign-in files and ships no model |
| Harness rules | A rule like "never touch this folder" denies Claude Code's file edits there in every mode, and Codex keeps it read-only in its guarded modes. Not yet on Codex in Full access, on Antigravity, or on commands the AI runs |
| Long runs | Keep going stops by itself after 200 working turns or six failures in a row. A standing goal tied to one of your checks opens at most two fixes a day, and none once the day's cost reaches US$2 at API prices |
| Where data lives | JSON files on the user's computer; project memory in the project's `.faber/` folder |
| Drive it from outside | The `faber` command (in the Windows installer today) and `faber mcp`: [command line](docs/product/cli.md) |
| How it fits together | [Architecture](docs/product/architecture.md) |
| To work on Faber | Read [AGENTS.md](AGENTS.md), then [docs/README.md](docs/README.md) for which page answers which question |

<details>
<summary>Build from source</summary>

<br />

You need Node 24 or newer. No Rust: the one native piece is committed, built, in `native/prebuilt/`.

Then run `npm ci` and `npm run dev` to build the screen and open the app; `npm run dist` builds the Windows installer.
Windows is the platform Faber is built for: the native piece exists for it only. Before a change goes in, this exits 0:

```bash
npm run proof
```

It runs lint, types, docs, the screen build and the tests of what changed; `npm run test:all` runs every test.

</details>

## License

MIT: anyone may use, modify, share and sell Faber, as long as the copyright notice and the license text stay with
every copy. See [LICENSE](LICENSE), [NOTICE](NOTICE) and [license and distribution](docs/product/distribution.md).
What you create with Faber belongs to you.
