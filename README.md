<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup-on-dark.svg" />
  <img src="docs/brand/lockup-on-light.svg" alt="Faber" width="168" />
</picture>

<h1>The expert who uses the AI for you</h1>

Faber is a free, lightweight desktop app that runs Claude Code, Codex and Antigravity on the plans you already pay
for.<br />You say what you want and judge the result. Faber does the expert's part: it picks the model, plans the job,
puts a small team on it, checks that "done" is true and asks another AI to review.

**[Download today's build](#install)** · [What works today](#what-works-today-and-what-is-being-built) ·
[Discord](https://discord.gg/upP7DSKYp9) · [Roadmap](docs/product/README.md)

[![Status: Faber 2.0 in progress](https://img.shields.io/badge/status-Faber%202.0%20in%20progress-e8a33d?style=flat-square&labelColor=141a11)](#what-works-today-and-what-is-being-built)
[![Latest release](https://img.shields.io/github/v/release/startRED/faber?style=flat-square&color=d6dc48&labelColor=141a11)](https://github.com/startRED/faber/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/startRED/faber/ci.yml?branch=main&style=flat-square&label=CI&labelColor=141a11)](https://github.com/startRED/faber/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-f3f0e8?style=flat-square&labelColor=141a11)](LICENSE)

</div>

> [!IMPORTANT]
> **Work in progress: Faber 2.0 is being built in the open.** The pictures on this page are its new design, drawn
> before the code. The stable download still has the older look and already does most of what you see here. The new
> parts reach the preview builds first, and [one table](#what-works-today-and-what-is-being-built) says where each
> one stands. Things will break. When they do, [tell us on Discord](https://discord.gg/upP7DSKYp9) or send a
> [one-minute bug report](https://github.com/startRED/faber/issues/new?template=bug_report.yml).

<img src="docs/media/v2/request-map.png" alt="The Faber 2.0 design: a project conversation where one big request, an online shop for a bakery, is split into parts. A bar reads 9 of 15 parts of the request working. The cart is open: adding and removing items works, with a link to see the proof; the total with the delivery fee failed and Faber is fixing it; saving the cart has not started." width="100%" />

<p align="center"><sub>The Faber 2.0 design, with a made-up bakery project. One request, fifteen parts, nine already
working and one being fixed while you watch.</sub></p>

## Why Faber exists

The coding agents got good. Using them well is still a job: which model to pick, how much effort to spend, when to
start a fresh conversation, how to split a big request, whether "done" is true. People who do that job all day now
call it harness engineering and loop engineering: building the checks and routines around an AI so nobody has to
babysit it. They write those by hand.

Faber ships them ready, for people who only want to describe what they need. It drives the official Claude Code,
Codex and Antigravity programs on your own computer and resells nothing. You need no API key and no Faber account,
and nothing about your use is reported to us. You sign in to each tool the way its maker built it, and Faber never
reads those sign-in files.

It is built to stay light: a Rust engine and a native window instead of a bundled browser, so it opens fast and
stays out of the way while the AI tools do the heavy work. One person builds it, with AI agents doing most of the
typing, and Faber is the tool used to build Faber.

## One request, start to finish

The pictures below follow a single request through the 2.0 design. Most of what they show already runs in the
stable build, with the older look.

### You say what you want, and Faber picks the model

<img src="docs/media/v2/auto.png" alt="The Faber 2.0 chat home asks: What shall we build today? A request is typed, and Auto's panel is open under it: for this request Sonnet 5.5 at medium effort, because the change is small and Claude has 62% of its quota free. A switch sets Auto's priority to save quota, balance or quality, and a note says Auto uses Codex if Claude's quota runs out." width="100%" />

Chat is for asking, writing and thinking something through. Projects is where the AI works in a folder on your
computer. Either way you type the request, paste a screenshot or point at a file, and the sidebar counts what is
running and what is waiting for you.

Auto chooses the model for each conversation and the effort for each message, from the quota you have left, and
tells you which one and why. On Claude and ChatGPT plans it spends about a seventh of the weekly quota a day, so the
week does not end on Wednesday. If one plan runs out, the conversation moves to another tool you have connected and
goes on there. Paid credit is never spent without two clicks from you.

### Big work gets a plan you can read

<img src="docs/media/v2/plan.png" alt="A plan in the Faber 2.0 design, shown before anything runs: Google sign-in in four steps, each with the file it touches, a note that the real test needs your Google Client ID, and two buttons, Ask for changes and Approve and run." width="100%" />

A big request becomes a plan first, then a map of parts (the picture at the top of this page). Each part turns
from "being done" to "working" as you watch, and opening one shows what was run to prove it. Today the approval
step shows in Plan mode; in 2.0 it comes before any big job.

### A small team does the work

<img src="docs/media/v2/team.png" alt="A team in the Faber 2.0 design: 9 of 15 parts working and three parts with the team. Codex builds the test card payment, a Claude model waits in the queue to send the email receipt once payment is done, and another Claude model tests the holiday calendar. Each row shows its model and since when it runs." width="100%" />

The lead keeps your conversation. Up to three helpers at a time take the pieces, 30 minutes each, and with Claude
Code and Codex both connected they work on the same team. A helper starts from a short brief of its own, never from
your whole chat, and answers in a short report, so no agent drags the whole history around. Antigravity reads and
reviews for the team; it does not build pieces yet.

### "Done" has to be proven

Agents say "done" too early. The loop people write by hand for this has a worker, a checker that is not the
worker, and a rule for when to stop. In Projects, Faber runs that loop for you, with the limits written in code:

```mermaid
flowchart LR
  ask([Your request]) --> build[The AI builds]
  build --> proof{"Is 'done' proven<br/>by what really ran?"}
  proof -- "no: sent back, up to twice" --> build
  proof -- yes --> review["Two reviewers that did not<br/>write it score it out of 25"]
  review -- "a problem, with evidence" --> build
  review -- "21 of 25, or three rounds" --> done(["Delivered: what was and<br/>was not confirmed, in plain words"])
```

A switched-off test, a placeholder or a file changed outside the plan is flagged. An unproven "done" ends as "Done,
but not confirmed", never as done. A loop that goes nowhere gets caught too: the same check failing three times, or
ten quiet minutes, and Faber says so with Stop beside it.

<img src="docs/media/v2/review.png" alt="A review in the Faber 2.0 design: 3 problems found by 2 AIs that did not write the code, over 2 rounds. The two problems both reviewers saw are fixed. The third, seen by one reviewer and confirmed by Faber, waits for the person with two buttons: Fix now and Put off the fix." width="100%" />

With a second maker's tool connected, the first reviewer comes from that other maker. Two labs' models tend to miss
different things, which is what a second opinion is for. A problem goes back to the builder only with evidence, and
one that a single reviewer raised waits for your call.

### It closes the job and keeps the lesson

<img src="docs/media/v2/closing.png" alt="The end of a big job in the Faber 2.0 design: 14 of 15 parts working, what was confirmed in plain sentences, one item put off as the person chose, and the totals: 23 files, 19 checks passed, 2 h 57 min. Below, the memory for this project: one lesson kept, with Undo, and one suggested, with Keep and No." width="100%" />

The closing says in plain words what was confirmed and what was not. When the work ended proven, Faber writes down
what it learned for this project, and you can undo any lesson. The notes are plain files in your project's `.faber/`
folder, readable by you and by any AI.

## The tools around the conversation

Faber 2.0 puts the rest of the work in one panel beside the conversation, so you stop jumping between windows.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/v2/commit.png" alt="The Changes tab in the Faber 2.0 design: five changed files with checkboxes, the added and removed lines of one file, a commit message written by the AI, and two buttons: Save local commit and Review the push to GitHub." />
      <p><b>Changes and commit.</b> Every file and line that changed, and a way back to before any message of yours
      for 30 days. In 2.0 you also save and publish from here.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/v2/pull-request.png" alt="The PR tab in the Faber 2.0 design: pull request 412, Google sign-in, with three checks. One failed and has a Prepare a fix button on its row; build and test passed. Below are a reviewer's comment, the description, and a Merge into main button locked until the failed check is fixed." />
      <p><b>Pull requests.</b> Faber follows the pull requests the AI opens and wakes the conversation when a
      check fails. In 2.0 the checks and comments get their own tab, with the fix one click away.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/v2/browser.png" alt="The Browser tab in the Faber 2.0 design: the bakery's sign-in page beside the conversation. The Continue with Google button is picked and attached to the message This button does nothing, and the developer tools below show two console errors, also attached." />
      <p><b>Browser.</b> The AI opens your app, reads it, clicks through it and takes before and after pictures
      (Windows today). In 2.0 you point at the thing that looks wrong and say what you want.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/v2/terminal.png" alt="The Terminal tab in the Faber 2.0 design: the list of runs, with the dev server running and the tests passed, and the server's output, where one line is marked as the error and a later line as fixed. A button opens an interactive terminal." />
      <p><b>Terminal.</b> What the AI ran and what came back, in the same window. New in 2.0, along with
      speaking a request instead of typing it.</p>
    </td>
  </tr>
</table>

Six looks, your own accent and fonts, and five languages: English, Brazilian Portuguese, Spanish, French and German.

## What works today, and what is being built

Stable is [the latest version](https://github.com/startRED/faber/releases/latest). Preview builds come out most
days, and a stable one follows about each week.

| On this page | Where it stands |
| :--- | :--- |
| Claude Code, Codex and Antigravity in one app, on your own plans | In the stable build |
| Auto picks the model and the effort and says why; the weekly quota is paced | In the stable build |
| The request map, with proof for each part | In the stable build |
| A team of helpers from two makers | In the stable build |
| "Done" checked against what ran; review by two AIs out of 25 | In the stable build |
| Changed files and lines; back to before any message for 30 days | In the stable build |
| Pull requests followed; a failed check wakes the conversation | In the stable build, through your GitHub CLI |
| Faber's own browser; before and after pictures | In the stable build, Windows only |
| Lessons per project, with undo | In the preview build |
| The new look: sidebar, conversation, composer, settings, command palette | In the code; reaches the next preview build |
| A plan you approve before it runs | Partly: today only in Plan mode |
| Commit and publish from the app | Being built |
| The pull request tab and the terminal tab | Being built |
| Developer tools and pointing at an element in the browser | Being built |
| Voice | Being built |
| A first run that asks one question; four clear access levels; Auto's priority switch | Being built |
| Scheduled agents, workflows with approval steps, a usage ledger | Planned after 2.0, [designed in the open](docs/product/orchestration.md) |

Not in Faber today and not part of 2.0: a phone app, image creation, Copilot, Cursor, local models and API keys
(that last one on purpose). The full list is in [parity](docs/product/parity.md), and every limit and number on this page is explained
in [Why Faber, in depth](docs/product/why-faber.md).

## The honest numbers

Measured on Faber itself; the method and date of each are in
[the numbers](docs/product/why-faber.md#the-numbers-including-the-ones-we-lose).

| What | Result |
| :--- | :--- |
| Tokens against the plain tools, eight requests, one run each (10 November) | **Not cheaper yet**: at least 29% more than Codex alone; against Claude Code alone, five of eight requests cost more |
| Time against the plain tools, same runs | **Slower**: 615 s against 397 s, and 255 s against 166 s |
| Blind quality against Codex alone, an earlier run | 3 wins, 1 loss, 4 ties, judged by one AI of the same maker |

Faber's goal is the same work for 70% of the plain tools' cost, and it is not there yet.

## Faber or something else?

**Pick Faber** if you build with Claude Code, Codex or Antigravity and want the loop, the team and the routing done
for you, in plain words.

**Pick [T3 Code](https://github.com/pingdotgg/t3code)** if you are at home with git and want the most reach: many
coding agents (Cursor, OpenCode and more), agents in parallel copies or on other machines, a phone app and scheduled
tasks. It is the bigger project, with far more users. Both run on the same plans, so you can use both.

**Pick something else** for any provider or local models with API keys ([OpenCode](https://opencode.ai)), many
parallel agents on a Mac ([Conductor](https://www.conductor.build)), or cloud sessions and control of your other
apps (each maker's own app). As of November 2026, from each project's own pages.

## Install

Open [the latest version](https://github.com/startRED/faber/releases/latest), find **Assets** at the bottom (click it
if it is folded) and download the one file for your computer (`<version>` is the number on that page). Skip the
other files: they serve updates and download checks.

| Computer | File |
| :--- | :--- |
| Windows | `Faber_<version>_x64-setup.exe` |
| Mac with Apple silicon (Apple menu > About This Mac says "Chip") | `Faber-<version>-arm64.dmg` |
| Mac with an Intel processor (About This Mac says "Processor") | `Faber-<version>.dmg` |
| Linux | `Faber_<version>_x86_64.AppImage`, or `Faber_<version>_amd64.deb` on Debian and Ubuntu |

- **Windows:** run the `.exe`. Faber is not code-signed yet, so Windows may say "Windows protected your PC": click
  **More info**, then **Run anyway**.
- **Mac:** open the `.dmg` and drag Faber into **Applications**. Faber is not notarized by Apple yet: if the Mac says
  it cannot check the app, open **System Settings > Privacy & Security**, click **Open Anyway** next to Faber, and
  open it again.
- **Linux:** mark the `.AppImage` as executable and open it, or install the `.deb`.
- **First start:** connect one of your plans: Claude Pro or Max for Claude Code, ChatGPT Plus or Pro for Codex, or
  Google AI Pro or Ultra for Antigravity (its free plan works too, with a smaller weekly limit). If a tool is
  missing, **Install** downloads the official program and checks it is the original; **Sign in** opens that tool's
  own sign-in. Faber updates itself after that.

Windows is the best tested system and the only one tried on a clean install; macOS and Linux have seen less use.
Keep a backup of your projects (git, or a copy). Every release carries build provenance:
`gh attestation verify <file> --repo startRED/faber`.

## FAQ

**What are you selling me?** Nothing. Faber is free and MIT licensed, and it does not resell tokens. You pay only
the plans you already have.

**Does Faber see my login or send my data anywhere?** Your conversations and projects are files on your computer.
Your requests go to the AI tools you connect, so they can answer, and nowhere else. You sign in through each tool's
own sign-in, Faber reads none of their sign-in files, and it has no telemetry.

**Is it safe to let the AI change my files?** You choose. A new install starts in Full access, which does not ask
before each change; Ask shows every change for you to allow or deny. In a Git repository each project conversation
works on its own branch by default, Faber never merges by itself, and you can go back to before any message of
yours. In Faber's browser the AI can read, click and type, but sign-ins, captchas and payments stay your turn.

**Can I see the app as it runs today?** Yes: [a 30-second tour](docs/media/faber-demo.gif) made from real
screenshots, and the [project](docs/media/hero.png), [team](docs/media/team.png), [review](docs/media/review.png)
and [changes](docs/media/changes.png) screens, all from before the redesign.

**Do I have to wait for 2.0?** No. The stable build does most of what this page describes, with the older look, and
it updates itself as the new parts arrive.

**When is 2.0 done?** There is no date. It ships in pieces through the preview builds, and
[the table above](#what-works-today-and-what-is-being-built) changes as each piece arrives.

## Help Faber grow

Faber is early, so each person who shows up now changes what gets built next.

- Star the repository if you want to see where this goes. It is how other people find a project this small.
- When Faber breaks, freezes, loses something or does what you did not ask,
  [open a bug report](https://github.com/startRED/faber/issues/new?template=bug_report.yml). It takes a minute.
- [Join the Discord](https://discord.gg/upP7DSKYp9) to see 2.0 screens before they ship and ask for help, or say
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
| What it is | A desktop app (Rust engine, SolidJS screen, Tauri 2 shell) that drives the official Claude Code, Codex and Antigravity command-line tools, unmodified, never through a shell, on the user's own subscriptions |
| What it is not | An API client, a model host or a fork of those tools. It holds no API key and reads none of their sign-in files |
| Harness rules | A rule like "never touch this folder" denies Claude Code's file edits there in every mode, and Codex keeps it read-only in its guarded modes. Not yet on Codex in Full access, on Antigravity, or on commands the AI runs |
| Long runs | Keep going stops by itself after 200 working turns or six failures in a row. A standing goal tied to one of your checks opens at most two fixes a day, and none once the day's cost reaches US$2 at API prices |
| Where data lives | JSON files on the user's computer; project memory in the project's `.faber/` folder |
| Drive it from outside | The `faber` command (in the Windows installer today) and `faber mcp`: [command line](docs/product/cli.md) |
| How it fits together | [Architecture](docs/product/architecture.md) |
| To work on Faber | Read [AGENTS.md](AGENTS.md), then [docs/README.md](docs/README.md) for which page answers which question |

<details>
<summary>Build from source</summary>

<br />

You need Node 24 or newer, a stable Rust toolchain and the [Tauri prerequisites](https://tauri.app/start/prerequisites/)
for your system. On Windows that means the C++ build tools and WebView2. On Linux it means:

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev patchelf
```

Then run `npm ci` and `npm run dev` to open the Tauri app with live reload. Windows is the primary platform.
macOS and Linux are community-supported. Before a change goes in, all of these exit 0:

```bash
npm run lint && npm run typecheck && npm run docs && npm run build && cargo fmt --all --check && npm run test:scripts && node scripts/cargo.mjs t --claims
```

`node scripts/cargo.mjs t` runs the tests that depend on the files you changed; `t --all` runs the full suite,
including the hidden-window screen tests on Windows.

</details>

## License

MIT: anyone may use, modify, share and sell Faber, as long as the copyright notice and the license text stay with
every copy. See [LICENSE](LICENSE), [NOTICE](NOTICE) and [license and distribution](docs/product/distribution.md).
What you create with Faber belongs to you.
