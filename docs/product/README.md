# Faber roadmap

What Faber is, its principles and goals, and the order of work. Each part of the plan has its own page in this folder;
[The map](../../.faber/notes/index.md) says which page answers what.

Status: Faber 2.0, the first beta, came out on 2026-12-23. It has the engine and the app (on Rust and Tauri then; TypeScript on Electron since R629), Chat, Projects with the
lead agent, Auto, the [command line](cli.md), five languages and the updater, and the first pieces of later phases:
dictation, models on the person's own PC and, on Windows, computer control. The README's
[table](../../README.md#what-faber-has-and-what-is-missing) says what is missing. What these pages describe beyond 2.0 is
still to be built, in the order of [Phases](#phases).

## What Faber is

**Faber is the expert who uses the AI for you** (R602). It is a desktop meta-harness that runs the official Claude Code,
Codex and Antigravity CLIs on the user's own subscriptions so a layperson writing their own way reaches what an expert
gets from the plain CLI, for the same tokens or fewer.

- The person says what they want and judges the result. Choosing the model and effort, planning big work, loading only matching guides and memory, finding checks, reviewing by risk and keeping lessons is
  Faber's job — each running only when it pays.
- It aims to beat every harness and meta-harness we know, in orchestration, quality, optimization and token economy.
- It does anything AI can do, at commercial quality, so the user never needs another AI app. It has everything Claude
  Code, Codex and Antigravity have.
- It is for anyone. People who use AI every day should find it familiar, and someone who never has should not have to
  know prompting or context techniques. Team and admin features are out until they are asked for.

## Principles

- **Priorities.** Quality always; economy and speed go together (R582, the owner on 2026-11-25, replacing R10): the
  fewest steps and tokens to a correct, checked result, never one bought with the other.
- **Good at everything from day one.** The order of the phases decides which areas get specialized tools and benchmarks
  first. It never limits what Faber does. The floor is the unmodified CLI underneath, with nothing cut.
- **Claude Code and Codex, and Antigravity through its own CLI for Projects (R531).** Sign-in always happens in the
  CLI's own flow. Faber never reads, copies or stores credentials.
- **Every decision has an author.** The decision ledger records each decision as the owner's or the AI's. The owner's
  decisions outrank the AI's proposals. The AI asks the owner only about product direction, taste in visible identity,
  money, license, and anything that contradicts an earlier decision of the owner.
- **Light.** Memory is a feature, with a hard budget (see Architecture).
- **Nothing third-party ships with the app.** Telemetry is off by default.
- **Faber builds itself.** Claude and Codex build Faber together, and whoever writes a part never reviews it. Faber's
  own project conversation does it, and builds the rest of Full Chat (R96;
  [self-development](../dev/self-development.md)).

## Goals

**The bar:** working through Faber must beat talking to a model directly (in Claude Code, Codex, claude.ai or
ChatGPT) at everything. Nothing a direct session can do may be missing or worse in Faber; the goals below measure
where Faber must be better.

Before each version, the benchmark measures it against plain Claude Code and plain Codex on the same ~40 real requests
(organizing a folder, planning an app in conversation, a complete app, a thumbnail, a video, a 3D model, a game mod,
research). The version ships only with the maintainer's OK, and a version that makes any goal worse does not ship.
Creative results are judged blind, shown as "A" and "B", and the answer is revealed after the vote.

| Goal | Measure | Target |
| :--- | :--- | :--- |
| Quality (Projects) | blind judge from another vendor plus executable proof | wins or ties 9 of 10 requests |
| Quality (Chat) | blind judge against the same question asked on claude.ai and ChatGPT; sources checked | wins or ties 8 of 10; zero invented citations |
| Quota and tokens | tokens per approved task, priced at API rates (input, output, cache) | ≤ 70% of the plain CLI's cost for the same task |
| Speed | time to first token with a warm session | ≤ 2 s |
| Precision | corrections the user asks for after "done" | half of the plain CLI |
| Efficiency | idle RAM without a CLI open; installer size; sessions broken by CLI updates | under 625 MB (the test fails above 500 MB, R630); ≤ 120 MB; 0 |

`tests/node/host/first_word.test.ts` caps Faber's own warm-session share at 400 ms for the fastest of 20 sends per
vendor, from the `send` command to the first reply words on the wire, with a stand-in CLI that answers at once, Auto
off and no git on PATH. It prints the cold send and the median without capping them. Model latency still needs a manual
measurement with a live account; screen handling and rendering are outside this engine budget.

### Measuring without burning the user's quota

- Cost is measured in tokens reported by each CLI, priced at API rates, never as a share of the subscription.
- Each version runs a rotating sample of ~8 requests; the full ~40 run only for major versions, starting with the first
  public one.
- Plain-CLI baselines are recorded once per model version and reused.
- The judge is blind: answers arrive anonymized in random order. A cheap model screens; a strong model only breaks
  close calls.
- Each run has a budget in API-equivalent dollars (initially about US$ 3 for the sample and US$ 20 for the full set,
  adjustable in settings). Every model is priced at its own rate, per vendor, model and effort, from a dated price
  table (models.dev and LiteLLM), and the run stops when the budget is reached.
- Runs wait while someone else is using the account (see shared-account mode below).
- Subscriptions limit usage in different shapes (rolling windows, weekly caps, monthly caps, or none). Each CLI
  declares its own shape in its driver descriptor; nothing in Faber assumes a 5-hour window.

### Shared-account mode

Many people share one subscription (family, small teams). Faber watches the quota readout: if it drops faster than
Faber's own usage explains, someone else is using the account, so background work (benchmarks, harvesting expiring
quota, re-runs) pauses until the account is quiet again.

## Phases

The order of the phases says what gets specialized tools and tests first. Faber does everything from the start. Before
each version, the benchmark measures it, and the version ships only with the maintainer's OK.

| Phase | Scope | What comes with it |
| :-- | :--- | :--- |
| 1 | New base | the license and these documents, Faber's own test runner, the design system and themes, the identity, the shell layout and running list, the tray number and notifications, the first run and tutorial, Settings, and the CLI download written straight to disk. A shipping change is a preview minutes after it lands, and a stable goes out when the owner says (R636) |
| 1a (R96) | Self-development | the project conversation that builds Faber ([self-development](../dev/self-development.md)): separate copies, conversations the agent starts, Keep going, following its pull request, the built-in verifier and Faber's own checks; the missions plan it replaced is history |
| 2 | Full Chat | the benchmark, visual answers, asking Faber about Faber (built, a file of Faber's own every session can read), search, moving a chat to a project, Auto learning from approvals (built) and reporting failed writes of conversation and project files (built) |
| 3 | Projects with the lead agent | the lead agent, toolbox, 15 powers, modes, guardrails and big-work rules, the rules for running many workers, the progress view, watching the agent work (living sentences, side chat, Faber's browser and app pane), the decision list, the catalog, learning and the `.faber/` folder, and rules 4 and 7 | |
| 4 | Excellent software | generalize the self-development workflow; risk-sized independent plan review and delivery-to-plan checks, starting with a measured Faber pilot ([implementation proposal](../history/superpowers/specs/2026-10-26-independent-plan-review.md)); nightly CLI version tests and the live manifest, shared project MCP infrastructure, and qualified department writers |
| 5 | First public version | 1.0 on 2026-11-21; 2.0, the first beta with the new design, on 2026-12-23 |
| 6 | Image and design | creative drafts, blind judging and comparison views |
| 7 | Phone and routines | the phone as a remote control, messaging channels and routines |
| 8 | Video | |
| 9 | PC apps | begun in 2.0: the AI uses other Windows apps once the person turns it on ([computer control](../design/computer-control.md)) |
| 10 | Mods and reverse engineering | |

Not planned yet: community themes listed in the catalog, code signing and the Microsoft Store, and animations for the
symbol.

### Proposed work-method extension

The [Faber Flow revision 3 proposal](../history/superpowers/specs/2026-10-22-faber-framework/README.md) researches company and
community practices and extends the approved R435 method without replacing its records or changing the phase order.
Its [capability backlog](../history/superpowers/specs/2026-10-22-faber-framework/features.md) and
[implementation slices](../history/superpowers/specs/2026-10-22-faber-framework/roadmap.md) cover current-input identity,
complete task packets, evidence-linked outcomes, adaptive support for light/frontier models, constrained composition,
recovery, calibrated review, domain checks, readable progress and measured workflow improvement. Reusable work becoming
scheduled routines remains in phase 7. These are proposed capabilities, not approved implementation or measured gains;
existing R435 work retains precedence and each candidate needs normal adoption and program evidence.

### Non-goals

- Vendors other than Claude Code, Codex and Antigravity: no Copilot, Cursor, OpenCode or ACP drivers.
- Faber holding an API key. A model on the person's own PC may lead a conversation when they pick it ([local models](../design/local-models.md), R622).
- Team, admin and permission features.
- Driving a chat website or copying its login session. (Codex's own connected apps are used through Codex itself, R638.)
- Shipping any third-party tool, skill, model or MCP server inside the app or the repo.
- Telemetry that is on by default.
- A phone app that runs work. The phone is only a remote control.
- A separate help page. People ask Faber about Faber.
