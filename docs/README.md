# Faber's documents

Which page answers which question; dated pages live in history/. When a living page and a dated one disagree, the living
page wins; when two living pages disagree, one of them is wrong: fix it in the same commit or name it in the commit body.

## Living pages

They describe Faber as it is now, so a change updates them in its own commit. Each page answers one kind of question
and stays small enough to read whole: read the pages your task names, never a whole folder. `npm run docs` fails when a
page grows past 240 lines or 20,000 bytes, when a page is missing from this table, or when a link or `#anchor` to a page
points nowhere; a page that grows past the limit splits by topic, and its row here says what each part answers.

| Page | Read it when |
| :--- | :--- |
| [../AGENTS.md](../AGENTS.md) | Always: rules for every agent, the order of work, proof commands, commits |
| [product-rules.md](product-rules.md) | Before a change a person sees: where a new thing goes, the taste cards it must not break |
| [product-map.md](product-map.md) | Before a visible change: words, screens, settings, stored state, shell commands, features and their checks, known incoherences. Read whole on purpose, to find a second way to do a thing |
| [decisions.md](decisions.md) | To check a change against the decisions in force (R-numbers; the rest are in [history/decisions.md](history/decisions.md)). Search it for the words of your change |
| [product/README.md](product/README.md) | Before changing scope: what Faber is, principles, goals, phases and non-goals |
| [product/models.md](product/models.md) | Auto, model choice, or how the CLIs are driven |
| [product/auto-task-guide.md](product/auto-task-guide.md) | Auto's router: the task guide, well-defined against open work, the makers' guidance it follows |
| [product/areas.md](product/areas.md) | Chat and Projects, the toolbox, guardrails |
| [product/lead-agent.md](product/lead-agent.md) | The lead agent, universal by design: aiming higher, normal and autonomous modes |
| [product/building.md](product/building.md) | How Projects builds software: team, workers, self-development, coherence |
| [product/orchestration.md](product/orchestration.md) | Delegation, schedules, workflows and usage: design, reach, recovery and implementation order |
| [product/git-workflow.md](product/git-workflow.md) | Portable Git housekeeping, separate-copy reuse, dependency caches and project checks |
| [product/frontend.md](product/frontend.md) | Original frontend design/proof skills, how both AIs receive them, what delivery checks do and do not prove |
| [product/roblox.md](product/roblox.md) | Roblox concept, playable slices, Studio and Rojo, Blender and Figma, playtests and launch |
| [product/media.md](product/media.md) | Original media craft/proof skills for narration, music and sound effects, how a session gets them, what they prove |
| [research/audio-runtimes.md](research/audio-runtimes.md) | Building the catalog's audio runtimes: item fields, install path, VRAM gate, licence warnings, checks |
| [product/following.md](product/following.md) | Following and watching the agent work, visual answers |
| [product/learning.md](product/learning.md) | Learning and memory: where memory lives, and what a project keeps by itself, asks about or refuses (R607) |
| [product/cli.md](product/cli.md) | The `faber` command line: the local channel, the five reaches, conversation states, verbs, JSON and exit codes, `watch` and `wait` |
| [product/cli-conversations.md](product/cli-conversations.md) | Conversation states, numbered messages and their tool steps |
| [product/architecture.md](product/architecture.md) | Processes, memory and CPU budgets, updates, the curated catalog |
| [product/distribution.md](product/distribution.md) | License, provider terms, distribution |
| [product/quota-pacing.md](product/quota-pacing.md) | Auto's quota pacing, quota readings and their measurements |
| [product/cache-router.md](product/cache-router.md) | The prompt cache and the routers, measured on the real CLIs |
| [product/why-faber.md](product/why-faber.md) | What each README promise means, how it works, where it stops, and the measured numbers, losses included |
| [product/parity.md](product/parity.md) | What Claude Code, Codex, claude.ai and ChatGPT have that Faber still lacks, how each gap closes, and what is never closed |
| [product/growth.md](product/growth.md) | How Faber gets seen: why the first launch flopped, what spread in late 2026, the posts that fit Faber and what the product must make true first |
| [design/app-control.md](design/app-control.md) | Named app targets, stable refs, hidden screens and preserved agent permissions |
| [design/README.md](design/README.md) | Before any screen change: the design in short, rules for every screen, the first frame, the screen cards |
| [design/makers-tools.md](design/makers-tools.md) | What Faber turns on of Claude Code's and Codex's own tools (private pages, pictures, connected apps), when a card shows, and the panel that says what was used and why |
| [design/mcp-apps.md](design/mcp-apps.md) | The interactive apps of MCP tool servers in a reply: who is told, what is kept, the frame and its policy, the bridge and what it asks the person |
| [design/computer-control.md](design/computer-control.md) | Computer control: the card, where it works, what is pinned, what it is not |
| [design/local-speed.md](design/local-speed.md) | What a local model is spared: tools nobody named, a place in line lost, a conversation read twice |
| [design/own-servers.md](design/own-servers.md), [opened-servers.md](design/opened-servers.md) | MCP servers, and how the AI opens one |
| [design/looks.md](design/looks.md) | Themes, presets, colour, type, motion, the one grammar, idle cost, effects |
| [design/scenes.md](design/scenes.md) | Static drawings for empty screens and first run |
| [design/brand.md](design/brand.md) | The mark, the app icon, empty states, brand rules |
| [design/terminal.md](design/terminal.md) | The Terminal tab: the project's runs (server, checks, the AI's commands) read-only, then the person's own interactive shell and its command contract |
| [design/icons.md](design/icons.md) | The drawing of each kind of step and each state, and who is speaking: when a screen needs a picture for one |
| [design/homes.md](design/homes.md) | Chat and project homes, including recent conversations |
| [design/answer-line.md](design/answer-line.md) | The line under an answer: its buttons, hover bar, the reply's state and why it stopped |
| [design/lessons.md](design/lessons.md) | What Faber learned: the line and the card under a project reply, "Do it this way next time", the list in Memory |
| [design/conversation.md](design/conversation.md) | An open conversation: the answers and their bar, your messages, the viewer and linked research reports |
| [design/answer-review.md](design/answer-review.md) | Per-answer saved file comparisons, paging, loading and read failures; shared restore history |
| [design/chat-workspace.md](design/chat-workspace.md) | Private Chat files, Windows startup recovery, what a refused start tells the person, and ownership of selected folders |
| [design/work-log.md](design/work-log.md) | The work log above an answer: its steps, folds and Technical details line |
| [design/reply-html.md](design/reply-html.md) | What HTML in a reply may draw, and how a link says where it goes |
| [design/reading.md](design/reading.md) | Reading width, selections, durable scroll position and the latest-message control |
| [design/visual-answers.md](design/visual-answers.md) | Native inline pieces, saved choices, generated HTML/SVG cards and their web-access rules |
| [design/layers.md](design/layers.md) | How the shell moves: the sidebar, the running column, Settings and Catalog as layers; peek |
| [design/layout.md](design/layout.md) | Window widths, titlebar, the homes, the running column |
| [design/chat-groups.md](design/chat-groups.md) | Chat groups, shared instructions and knowledge files |
| [design/sidebar.md](design/sidebar.md) | Sidebar area lists, pinning, export, archive and footer |
| [design/instant-feedback.md](design/instant-feedback.md) | Immediate acknowledgement during sends, saves and navigation |
| [design/composer.md](design/composer.md) | The shared message box: file mentions, commands, earlier messages and their search |
| [design/voice.md](design/voice.md) | Voice input in the message box: capture, local speech model, command contract, worker protocol, settings |
| [design/branch.md](design/branch.md) | "New conversation from here" and the arrows between the versions of a message |
| [design/queue.md](design/queue.md) | Queued messages, in-place editing, keyboard controls and drafts when a message leaves the queue |
| [design/rewind.md](design/rewind.md) | The message menu's Go back, Redo and recovery confirmation, file preview and saved-message notice |
| [design/visual-answers.md](design/visual-answers.md) | Reply pages, captured file versions, Mermaid, isolation and measured bounds |
| [design/commit.md](design/commit.md) | Changes tab: tick files, compare "This request" with "Everything since", comment on a block, save a local commit |
| [design/pr-tab.md](design/pr-tab.md) | PR tab: the followed pull request's checks, comments and description, a fix or reply as a request, and the person's gated merge |
| [design/running.md](design/running.md), [side chat](design/side-chat.md) | The running column: rows, question cards, done cards, when it opens by itself |
| [design/keep-going.md](design/keep-going.md) | Keep going: the chip, the quiet lines, the quota warning, the running row and the summary on coming back |
| [design/search.md](design/search.md) | Sidebar message search, the command box (Ctrl+K) and find in a conversation (Ctrl+F) |
| [design/helper-team.md](design/helper-team.md) | Helpers asking the lead, teammate notes, limits, saved records and the quiet message lines |
| [design/subagents.md](design/subagents.md) | A reply's subagent and helper rows, their running-column view, the stuck signs and the pages opened in Faber's browser |
| [Team in the reply](design/team-screen.md) | Helper cards, live states, team wire and the ended fold |
| [design/catalog.md](design/catalog.md) | Catalog browsing, installation, on/off, Undo and per-source inventory |
| [design/catalog-kits.md](design/catalog-kits.md) | Catalog kits, what left the catalog, and how the AI chooses among installed skills |
| [design/catalog-updates.md](design/catalog-updates.md) | Catalog updates: moved pins, Check for updates, Update all, the repair card and installs that go on in the background |
| [design/outside-tools.md](design/outside-tools.md) | What stays out, and bringing it |
| [design/catalog-search.md](design/catalog-search.md) | Catalog's search in its two places, public sites and who installed each item |
| [design/own-skills.md](design/own-skills.md) | The person's own skills: writing, versions, how the AI uses each skill, and what an AI may propose |
| [design/audio-runtimes.md](design/audio-runtimes.md) | Pinned audio downloads, offline Python environments, GPU matching, licences and runtime recovery |
| [design/settings.md](design/settings.md) | The Settings screen |
| [design/instructions.md](design/instructions.md) | What the person writes for the models they pick: the page, the editor, the switches and what the AI gets |
| [design/local-models.md](design/local-models.md) | A model file on the person's PC: what runs, its settings, what it may hand to another AI, its costs and limits |
| [design/permissions.md](design/permissions.md) | Permission choices and safeguards |
| [design/access.md](design/access.md) | Each conversation's own access level: the chip, the default and how grants follow it |
| [design/copy-access.md](design/copy-access.md) | What a session may edit and run inside a conversation's separate copy |
| [design/first-run.md](design/first-run.md) | The first run and the tutorial |
| [design/project-controls.md](design/project-controls.md) | Pausing and resuming a project, and its rules in Settings |
| [design/project-skills.md](design/project-skills.md) | A project's own skills: what each AI's session gets, the trust record, the listing budget, what is not confirmed |
| [design/tool-updates.md](design/tool-updates.md) | What a tool update broke: the line on its account card, the rows read from each tool's start report, when they run |
| [design/projects.md](design/projects.md) | The Projects screens, what a project stores, and how its checks run |
| [design/meta-harness.md](design/meta-harness.md) | Declarative plan of action, risk-sized review, auto-discovered checks, project map and global preferences (R602–R605) |
| [design/request-map.md](design/request-map.md) | The map below a project reply, its proof, and how saved captures compare |
| [design/show-view.md](design/show-view.md) | The views the AI draws in a reply: the `show_view` and `view_guide` tools, where they show, the isolated frame, the three-frame cap |
| [design/test-runs.md](design/test-runs.md) | What the AI reads after a test run, and which AI can get the short form of its own runs |
| [dev/testing.md](dev/testing.md) | How a change is proven: the test commands, what each kind of test covers and CI |
| [dev/mirror.md](dev/mirror.md) | The real app in a browser: seeds, the loopback API and board comparison |
| [dev/update-proof.md](dev/update-proof.md) | The real install on a throwaway Windows runner that updates itself and must come back, and its reopen scenarios |
| [dev/windows-installer.md](dev/windows-installer.md) | Before changing how the Electron Faber is packed, installed, updated or removed on Windows, or how it takes over from 2.0 |
| [dev/place.md](dev/place.md) | Before changing where Faber keeps its data or program, the file that says it, or how it moves to another disk |
| [dev/eyes-proof.md](dev/eyes-proof.md) | Running the hidden desktop window capture and UI Automation experiment |
| [dev/autonomy.md](dev/autonomy.md) | Delivered wait repairs, real and controlled proofs, installed-app status and remaining recovery work |
| [dev/shared-codex-service.md](dev/shared-codex-service.md) | Controlled shared-service recovery, Windows resource samples and memory budget |
| [dev/evals.md](dev/evals.md) | Opt-in evaluations of what the AI writes with the real CLIs: the router, the persona, and whether each guide still helps |
| [dev/cli-qualification.md](dev/cli-qualification.md) | Nightly unauthenticated CLI candidate contracts, bounded metadata receipts and missing compatibility evidence |
| [dev/plan-boundary-qualification.md](dev/plan-boundary-qualification.md) | Task 500 approval-layer size admission, recorded coverage and ungated observations |
| [dev/antigravity-cli.md](dev/antigravity-cli.md) | How the Antigravity CLI behaves, recorded: output events, approval, resume, isolation, MCP, quota |
| [dev/antigravity-folders.md](dev/antigravity-folders.md) | What the Antigravity CLI lets Faber refuse before it happens, and what stays unprotected |
| [dev/antigravity-session.md](dev/antigravity-session.md) | How Faber runs an Antigravity conversation: start, modes, stop, resume, tools and what it cannot do |
| [dev/antigravity-install.md](dev/antigravity-install.md) | How Antigravity installs its CLI, read from its own installer, and how Faber does the same |
| [dev/release-1.0.md](dev/release-1.0.md) | Before cutting 1.0: the release checklist |
| [research/adaptive-workflow-pilots.md](research/adaptive-workflow-pilots.md) | Proposed adaptable workflows, evidence and low-cost comparisons |
| [dev/benchmark.md](dev/benchmark.md) | Running the light benchmark: the one command, what a run measures, what it leaves out |
| [dev/done-gate-eval.md](dev/done-gate-eval.md) | The 20-task real-session false-"done" suite, the 10-case contract suite, offline proof validation and live runner |
| [dev/bench-messages.md](dev/bench-messages.md) | Benchmark requests with a second message, runs that go on without a side call's price, and the tables per message |
| [dev/week-test.md](dev/week-test.md) | The 12-request multi-day week test across layperson-direct, expert-direct and layperson-faber arms |
| [research/aside-study.md](research/aside-study.md) | A static study of another app's browser and desk, and the build order the browser lane follows |
| [research/harness-study-2026-11.md](research/harness-study-2026-11.md) | Before changing how the lead agent reviews, verifies, hands off or asks: what measured studies and user complaints say raises quality and cuts cost, and which figures are still unverified |
| [research/harness-rivals-and-build-order-2026-11.md](research/harness-rivals-and-build-order-2026-11.md) | Before borrowing an idea from another harness: what each rival does best, its weakness, and the proposed build order |
| [research/t3code-comparison.md](research/t3code-comparison.md) | Before changing how a conversation shows work, helpers or Faber's own acts: what T3 Code does cleaner, where Faber is ahead, what changed |
| [dev/workflow.md](dev/workflow.md) | The lanes (how many, how big, how reviewed), lane claims, the task queue, a red base and the numbers given at landing |
| [dev/found-bugs.md](dev/found-bugs.md) | A bug found along the way: where it is saved and how it holds the next release |
| [dev/landing.md](dev/landing.md) | Merge on green: the queue, batches and local checks before landing |
| [dev/whats-new.md](dev/whats-new.md) | Writing a what's-new entry: the words, the kinds, numbers for speed and memory |
| [dev/sentinel.md](dev/sentinel.md) | The UX sentinel, the visual critique and the first-user review |
| [dev/dev-edition.md](dev/dev-edition.md) | Faber Dev: the owner's separate copy that follows the green base and opens as a new person every time, or live on the real data with the finished pieces that have not landed yet |
| [dev/self-development.md](dev/self-development.md) | Faber building Faber from its own project conversation: how to start it and which part does what |
| [security-r97-review.md](security-r97-review.md) | The verified security review; its R121/R124 section is kept current |
| [tasks/README.md](tasks/README.md) | What a session does next, in order, one file per task (`node scripts/tasks.mjs next`) |
| [ideas/README.md](ideas/README.md) | Chosen next-step ideas and the meta-harness plan (`docs/ideas/meta-harness.md`), one line per idea |
| [Antigravity driver](tasks/later/010-antigravity-driver.md), [Antigravity in the app](tasks/later/020-antigravity-in-the-app.md), [several models at once](tasks/later/060-several-models-at-once.md), [switch vendor mid-conversation](tasks/later/070-switch-vendor-mid-conversation.md) | The T3 Code study tasks, waiting until after 1.0; its needs-you-first list, readable turns and palette ideas went to the rework of the thread, endings and command layer |
| [brand/](brand/) | Logo sources |

## In progress and history

| Page | Status |
| :--- | :--- |
| [superpowers/plans/2026-11-05-lean-faber.md](superpowers/plans/2026-11-05-lean-faber.md) | In progress: the lean plan. D1 fast lane (R556), D2 paperwork (R557), D3 documentation diet and D4 fewer lanes landed; the rest is proposed |

[history/](history/): history, never a source for how Faber works today. Dated specs, plans, research and helper reports (under
`history/superpowers/`, `history/research/` and `history/reports/`) and the decisions no longer in force ([history/decisions.md](history/decisions.md)).
A search skips it (`.ignore`); name the path to read it. A new spec or plan goes to `superpowers/specs` or
`superpowers/plans` with the date in its name and a `Status:` line at the top; once it ships or is dropped it moves to
`history/` with `git mv`, its behaviour already in product-map.md and the design/ or product/ page it belongs to.
