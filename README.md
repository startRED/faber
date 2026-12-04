<div align="center">

<img src="docs/media/faber-demo.gif" alt="Faber in 30 seconds, from real screenshots: Claude Code, Codex and Antigravity in one app; Auto picks the model and says why; the AI says done and Faber checks; another AI reviews the code; you see every line that changed. Free and open source, on your own AI plans." width="100%" />

[![Status: beta](https://img.shields.io/badge/status-beta-e8a33d?style=flat-square&labelColor=141a11)](#faber-is-in-beta)
[![Latest release](https://img.shields.io/github/v/release/startRED/faber?style=flat-square&color=d6dc48&labelColor=141a11)](https://github.com/startRED/faber/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/startRED/faber/ci.yml?branch=main&style=flat-square&label=CI&labelColor=141a11)](https://github.com/startRED/faber/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-f3f0e8?style=flat-square&labelColor=141a11)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/startRED/faber/total?style=flat-square&label=downloads&labelColor=141a11)](https://github.com/startRED/faber/releases)
[![Discord](https://img.shields.io/discord/1576416130543788062?style=flat-square&label=discord&logo=discord&logoColor=white&color=5865f2&labelColor=141a11)](https://discord.gg/upP7DSKYp9)

<h1>Faber is the expert who uses the AI for you.</h1>

Claude Code, Codex and Antigravity in one meta-harness, on the plans you already pay for.<br />
Say what you want and judge the result. Faber picks the model and effort, plans big work, starts fresh on new topics,
checks every "done" against what really ran, and calls another AI to review risky changes.

**[Download for Windows, macOS or Linux](#install)** · free · open source (MIT) · no API keys · no Faber account · [Discord](https://discord.gg/upP7DSKYp9)

</div>

## Faber is in beta

Faber is built by one person with AI agents. It works, and it will still do wrong things, or say things that are not
true, that nobody has found yet. Keep a backup of your projects (git, or a copy), and when something looks wrong,
[send a one-minute bug report](https://github.com/startRED/faber/issues/new?template=bug_report.yml): it is the most
useful help there is. Windows is the best tested system and the only one tried on a clean install; macOS and Linux
have seen less use. Preview builds land most days, and a stable one follows about each week.

Faber has two areas: **Chat**, for asking, writing and thinking something through, and **Projects**, where the AI
works in a folder on your computer.

## What Faber does for you

Everyone is writing loops, harnesses and agent teams by hand this year. Faber ships them for Claude Code, Codex and
Antigravity (which reads and reviews, and does not build for the team yet), and with limits in code instead of hopes in a prompt. All of it runs
in Projects, where the AI works in a folder on your computer.

<img src="docs/media/hero.png" alt="A project conversation in Faber's default look, Dark Room: the request, the line saying which model Auto chose and why, the team that worked on it, the answer, its cost, and Faber's own line: Faber confirmed 3 of 3 things asked" width="100%" />

### Loop engineering, built in

Agents say "done" too early. In Projects, Faber does not take their word for it:

```mermaid
flowchart LR
  ask([Your request]) --> build[The AI builds]
  build --> proof{"Is 'done' proven<br/>by what really ran?"}
  proof -- "no: sent back, up to twice" --> build
  proof -- yes --> review["Two reviewers that did not<br/>write it score it out of 25"]
  review -- "a problem, with evidence" --> build
  review -- "21 of 25, or three rounds" --> done(["Delivered: what was and<br/>was not confirmed, in plain words"])
```

- **Proof, not a summary.** "Faber confirmed 3 of 4 things asked." A switched-off test, a placeholder or a file
  changed outside the plan is flagged. An unproven "done" ends as "Done, but not confirmed", never as done.
- **Cross-vendor review.** With a second maker's tool connected and quota left (Claude Code, Codex or Antigravity),
  the first reviewer is that other maker's AI. A problem goes back only with evidence, and only if both reviewers found it when both answered.
- **A loop that knows when it is stuck.** A helper repeating the same step six times (ten for the lead), the same
  check failing three times, or ten quiet minutes (thirty while a command runs), and Faber says so, with Stop beside
  it.

### A cross-vendor agent team

<img src="docs/media/team.png" alt="How a Faber team talks: the lead keeps your conversation, sends each helper a brief of its own, is sent back a short report, and exchanges a few short questions and notes" width="100%" />

- **Claude Code and Codex on the same team.** The lead keeps your conversation; up to three helpers at a time take
  pieces, 30 minutes each, and with both connected and quota on both, the first piece goes to the other maker.
  Antigravity joins as a reader and a reviewer, from an empty folder where Faber lets it read the project and nothing
  else; building stays with Claude Code and Codex.
- **Small context by design.** A helper starts from a brief of its own, never your chat history (a reviewer also gets
  your request), and answers in a report of about 1,200 characters. Each helper sends at most six short questions or
  notes per reply. Your conversation gets a brief and a report, never a second transcript.
- **You watch the team work.** Each helper is a live card with its model and state. Write to one mid-task, or stop
  them all.

### Model routing by your quota

- **Auto** picks the model for each conversation and the effort for each message, and says why in the first answer.
- **The week lasts.** On Claude and ChatGPT, Auto paces you to about a seventh of the weekly quota a day.
- **Out of quota is not the end.** The conversation hands off to another tool you have connected and goes on there.
  Paid credit is never spent without your two clicks.
- **Cache-aware.** One model per conversation keeps the makers' cheaper rate for continuing it; the effort can change
  freely.

### Long-running work, with stops built in

- **Keep going.** Leave a job running: it stops by itself after 200 working turns or six failures in a row, and you
  come back to a "While you were away" summary.
- **Your pull requests, followed.** When the CI of a pull request the AI opened fails or conflicts, Faber wakes the
  conversation to fix it when quota allows, through your GitHub CLI. Nothing is spent while it is green.
- **Standing goals.** "Every check passes", tied to one of your checks and off until you switch it on: Faber looks
  every six hours, and after two failures in a row opens a fix in a separate copy for you to approve. At most two
  fixes a day per project, and none once the day's cost reaches US$2 at API prices.

### Parallel work, rules that hold

- **A separate copy per conversation.** In a Git repository each project conversation works on its own branch by default (a
  switch in Settings), so two conversations and your own folder never overwrite each other. Faber never merges by itself.
- **Harness rules, not prompt rules.** Write and keep a rule like "never touch this folder" and Claude Code's file
  edits are denied there in every mode; Codex keeps it read-only in its guarded modes. A prompt can be forgotten in a
  long session; a deny rule cannot. Not yet on Codex in Full access (how a new install starts), on Antigravity, or on
  commands the AI runs.
- **Project memory in plain files.** Decisions live in your project's `.faber/` folder, readable by you and by any AI.
- **Drive Faber from your own agents.** The `faber` command and `faber mcp` let a script or another AI app send work
  to Faber and wait for the answer.

### And the basics, done right

- **You see the work and can take it back:** every changed file and line, and a way back to before any message of
  yours for 30 days. Before and after pictures of your app on Windows.
- **Light and private:** about 110 MB of memory with no AI tool running, no telemetry, and Faber never reads your
  sign-in files.

**Coming next:** scheduled agents, workflows with approval steps, and a usage ledger of what each conversation cost
and delivered, [designed in the open](docs/product/orchestration.md). Every limit and number above is explained in
[Why Faber, in depth](docs/product/why-faber.md).

## A look inside

Real screenshots of the app in its default look, with a made-up bakery project.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/review.png" alt="A review in Faber: round 1 scored 19 of 25 and round 2 scored 24 of 25, with the first round's five scores and its findings by file and line open beside the conversation" />
      <p><b>A review you can read.</b> Scores per round, and each finding with its file and line.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/auto.png" alt="A Faber chat answered by Auto, with the line that says which model was picked and why" />
      <p><b>Auto says why.</b> The first answer names the model it picked and the reason.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/changes.png" alt="The Changes pane beside a project conversation: five changed files, one of them open with the lines added and removed" />
      <p><b>Every change, listed.</b> The files and the exact lines, beside the conversation.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/visual.png" alt="A chat answer with a bar chart drawn inside it: Loaves sold this week" />
      <p><b>Answers you can use.</b> Charts, tables, checklists and small pages drawn inside the answer.</p>
    </td>
  </tr>
</table>

Six looks, your own accent and fonts, and five languages: English, Brazilian Portuguese, Spanish, French and German.

## Faber or something else?

T3 Code is mission control for many agents. Faber is the harness that makes Claude Code and Codex work as one team and
prove their work.

**Pick Faber** if you build with Claude Code, Codex or Antigravity and want the loop, the team and the routing done
for you: the model chosen by the quota you have left, "done" checked, another AI reviewing, in plain words.

**Pick [T3 Code](https://github.com/pingdotgg/t3code)** if you are at home with git and want the most reach: many
coding agents (Cursor, OpenCode and more), agents in parallel copies or on other machines, a phone app, and scheduled
tasks. It is the bigger project, with far more users. Both can run on the same plans, so you can use both.

**Pick something else** for any provider or local models with API keys ([OpenCode](https://opencode.ai)), many
parallel agents on a Mac ([Conductor](https://www.conductor.build)), or voice, cloud sessions and control of your
other apps (each maker's own app). As of November 2026, from each project's own pages.

## The honest numbers

Measured on Faber itself; the method and date of each are in [the numbers](docs/product/why-faber.md#the-numbers-including-the-ones-we-lose).

| What | Result |
| :--- | :--- |
| Memory with no AI tool running | 107 to 114 MB in CI; the test fails above 400 MB |
| Tokens against the plain tools, eight requests, one run each (10 November) | **Not cheaper yet**: at least 29% more than Codex alone; against Claude Code alone, five of eight requests cost more |
| Time against the plain tools, same runs | **Slower**: 615 s against 397 s, and 255 s against 166 s |
| Blind quality against Codex alone, an earlier run | 3 wins, 1 loss, 4 ties, judged by one AI of the same maker |

Faber's goal is the same work for 70% of the plain tools' cost. This table will say "not yet" until it is true.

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
  Google AI Pro or Ultra for Antigravity (its free plan works too, with a smaller weekly limit). If a tool is missing, **Install** downloads the official program and
  checks it is the original; **Sign in** opens that tool's own sign-in. Faber updates itself after that.

Every release carries build provenance: `gh attestation verify <file> --repo startRED/faber`.

## What Faber does not do yet

No voice, no image creation, no scheduled tasks, no phone app, and no Copilot, Cursor, local models or API keys (that
last one on purpose). Faber's browser, before and after pictures and Run my app are Windows only today. Antigravity
answers in Chat and Projects in the Ask and Full access modes, and reads and reviews for the team, but does not build
pieces for it yet. The full list is in
[parity](docs/product/parity.md), the plan in the [roadmap](docs/product/README.md).

## FAQ

**What does it cost?** Nothing. You pay only the plans you already have.

**Does Faber see my login or send my data anywhere?** No. You sign in through each tool's own sign-in, Faber reads
none of their sign-in files, and it has no telemetry. Conversations and projects are files on your computer.

**Is it safe to let the AI change my files?** You choose. A new install starts in Full access, which does not ask
before each change; Ask shows every change for you to allow or deny. In a Git repository each project conversation
works on its own branch by default, Faber never merges by itself, and you can go back to before any message of
yours. In Faber's browser the AI can read, click and type, but sign-ins, captchas and payments stay your turn.

**Is it finished?** No: it is a beta. See [what it does not do yet](#what-faber-does-not-do-yet) and the public
[roadmap](docs/product/README.md).

## Help Faber grow

- **One minute:** when Faber breaks, freezes, loses something or does what you did not ask,
  [open a bug report](https://github.com/startRED/faber/issues/new?template=bug_report.yml). A bug nobody reports is
  a bug nobody fixes.
- **Two minutes:** star the repository so other people find it, and tell us what you expected in
  [Discussions](https://github.com/startRED/faber/discussions).
- **Any time:** [join the Discord](https://discord.gg/upP7DSKYp9) to ask for help, share what you built with Faber and
  follow releases and pull requests as they land.
- **Ten minutes:** try Faber on a Mac or Linux, or correct your own language in the app: both are in
  [help wanted](https://github.com/startRED/faber/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).
- **An evening:** pick a [good first issue](https://github.com/startRED/faber/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
  Contributing with an AI agent is welcome: point it at [AGENTS.md](AGENTS.md).

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems
privately as described in [SECURITY.md](SECURITY.md).

## For developers and AI agents

| Question | Answer |
| :--- | :--- |
| What it is | A desktop app (Rust engine, SolidJS screen, Tauri 2 shell) that drives the official Claude Code, Codex and Antigravity command-line tools, unmodified, never through a shell, on the user's own subscriptions |
| What it is not | An API client, a model host or a fork of those tools. It holds no API key and reads none of their sign-in files |
| Where data lives | JSON files on the user's computer; project memory in the project's `.faber/` folder |
| Drive it from outside | The `faber` command (in the Windows installer today) and `faber mcp`: [command line](docs/product/cli.md) |
| How it fits together | [Architecture](docs/product/architecture.md), with the memory and processor budgets |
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
