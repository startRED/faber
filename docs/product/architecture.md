# Architecture

How Faber is built and updated, what makes it better over time, and the curated catalog.

## Architecture

Faber's desktop app uses Tauri 2 and an in-process Rust host and engine. Windows is the primary platform.
macOS and Linux are community-supported.

```text
App (Tauri 2: window, tray, notifications, auto-update)
 └─ UI (SolidJS + TypeScript, in the system webview) ── fixed command list ──┐
Host (Rust, `host/`): the command table every front end calls (window, command line, tests) ─┘
Engine (Rust crates inside the app)
 ├─ Lead agent: live CLI session + Faber toolbox (MCP)
 ├─ Drivers: Claude Code (stream-json), Codex (app-server), Antigravity (ACP)
 ├─ Checks of what a CLI update broke
 ├─ Router: quality floor + quota price + what it learns from redone answers
 ├─ Project memory: plain files in the project's .faber/ folder
 ├─ Snapshots and undo · permission policy
 ├─ Curated catalog and store
 └─ Planned, not built yet: a live manifest (compatibility matrix, provider policy switch, driver descriptors)
```

- **The engine is five crates, in layers, so a build redoes little.** `engine-core/` (`faber-engine-core`, ~14,000
  lines): the conversation model and the types it names, processes, routing and events. `engine-store/`
  (`faber-engine-store`, ~14,000): storage, permissions, a project's memory, rules and budget records, search,
  transcripts and the CLI installs. `engine-projects/` (`faber-engine-projects`, ~24,000): projects and their copies, the
  tool catalog, checks (`verify`), rewind and file views. `engine-drivers/` (`faber-engine-drivers`, ~10,000): the Claude
  Code, Codex and Antigravity drivers, the persona, the helper, the agent's own tools and the account readings. `engine/`
  (`faber-engine`, ~37,000): the `Engine` itself and a facade that re-exports the four below whole, so every caller keeps
  `faber_engine::model` and the like. Cargo rebuilds a crate and everything above it, so the crates most edited sit
  highest; a type two layers need lives in the lower one and the upper re-exports it under its old path
  (`sibling::State` is `conversation_state::State`, `project::memory` is `project_memory`). `cargo t` tests only the
  packages a change touches and those built on them; test fixtures the upper crates' tests share sit behind the
  `test-support` feature, never in a shipped build.
- **Rust, Tauri 2 and SolidJS.** Chosen on 2026-10-10, while the app was still small, for weight and memory: Tauri
  uses the system webview (WebView2 on Windows, WebKit on macOS and Linux), and the installed app has no Node runtime.
  SolidJS updates the parts of the screen that changed, including during streamed answers.
- **Tauri browser lifecycle.** Closing the last owned tab releases its native view and keeps its history for reopening.
- **One command table for the screen, the command line and the AI's tools.** The table in `host/src/table.rs` serves the
  window (`Host::dispatch`), the `faber` command line (`cli/`) and the AI's tools (`Host::dispatch_as`). The command line
  reaches the running Faber over a local channel (`channel/`: a user-only named pipe on Windows or Unix socket, guarded by
  a per-run secret in `<data>/channel/secret` and per-conversation tokens). Each command in the table declares its reach
  (`free`, `own`, `ask`, `person`, `screen`), and `Host::dispatch_as` (`host/src/reach.rs`) checks that in Rust before
  any command runs ([command line](cli.md)).
- **A memory budget, enforced by a test.** Faber itself (window open, no CLI running) stays under 500 MB when it is
  complete; the end-to-end test fails above 400 MB (R125). The limit is a safety net: each change still aims at the
  lightest and most responsive result it can reach. Anything that keeps a
  process or a large DOM alive needs a reason and a measurement. Measured on 2026-10-10 as Task Manager counts it
  (private working set): 89 MB idle, 114 MB with a thousand-message conversation open (only the last 40 messages are
  drawn, more on scrolling up), 4 MB closed to the tray (the screen is freed; the engine keeps running and the window
  comes back where it was). For comparison, the Claude desktop app used 2.5 GB that day. A streaming reply reaches the
  screen up to 30 times a second, so an update carries only the steps that changed since the last one
  (`host/src/feed.rs`): sent whole, a long agent reply (thousands of steps, 11 MB) was parsed by the webview at each
  update, and on 2026-10-22 the window grew to 8.3 GB after a few hours of such replies. The engine keeps in memory
  only the conversation on screen and the ones something is still working on (`engine/src/engine/evict.rs`, R461),
  checked again every five minutes. Every conversation used to
  stay until Faber closed: 707 MB in the engine after three hours (2026-10-27). The sidebar's list reads only the files
  that changed since it last read them (`Store::list`), instead of decoding all of them (202 MB) twice a turn. The
  screen check `long session` opens twelve big conversations in turn and fails if the app keeps them.
- **One lock, and nothing heavy under it.** Every click, CLI event and timer takes the engine's lock, so whatever holds
  it freezes the screen. A conversation's messages are shared pointers (`engine-core/src/messages.rs`): a snapshot
  copies pointers and a change copies one message. Reading, writing and preparing a conversation for the screen happen
  on a snapshot, after the lock is released (`Engine::preload`, `engine/src/engine/save.rs`). Saves made close together
  become one, about 100 ms later, and a save writes only the part of a long conversation that changed
  (`engine-store/src/records.rs`). A wait or a hold of 200 ms or more is written to `engine-slow.log`. Before
  (2026-12-21), each event of a 101 MB conversation wrote the whole file with the lock held.
- **CLIs that cost almost nothing while idle.** A Claude Code process takes about 120 MB just waiting (more in long
  sessions, and each session starts its own copies of the user's MCP servers), and it has no way to serve two
  conversations. So Faber never starts it when the window opens (a Chat
  with no working folder starts it on the first keystroke, a project waits for the message) and closes it after two idle
  minutes; the next turn resumes the same session. Codex conversations share a warm app-server per area, hooks choice
  and permission mode. Each thread receives its own revocable channel token through its shell environment configuration;
  the process receives no conversation identity. Resumes unsubscribe first so a loaded idle thread applies the new token.
  The first live thread takes over its prepared server without closing it, even when effort or the selected kit changes.
  A replaced thread that still owns commands releases them before the resume, because reloading would stop its terminals.
  On Codex 0.166.0 and later, closing a drained conversation can unsubscribe its thread while peers keep working.
  Faber asks for a two-second idle grace on the threads it opens, so a protected resume does not normally wait for
  the server's one-minute default.
  Faber keeps its resources leased through runtime shutdown and still verifies the process tree afterward.
  Once the old runtime is confirmed unloaded, its saved thread can reopen while the shared tree still holds other
  processes. The old copy's writer lease remains in force until that tree can be checked.
  If the shutdown notice is missing, Faber checks whether that runtime is still loaded.
  An opening already sent for the same thread takes precedence. If a later resume races shutdown and the server
  rejects it as closing, Faber retries that opening once.
  Codex can [unload saved idle threads](../dev/shared-codex-service.md#automatic-idle-release). Only Claude processes
  use the warm-process count. On Windows, automatic helpers and unattended conversation turns also queue while measured
  owned CLI private working sets reach half physical RAM or less than 2 GiB is available for the person. One new
  automatic start is admitted per fresh sample; the nonempty queue samples every two seconds, off the engine lock.
  On Windows versions with per-process private working set counters, each sample reads only the exact owned process
  identities. Older versions and unavailable counters use a system snapshot joined to the same identities.
  Shared processes count once, including their root and owned children, and Stop cancels queued starts. Active work
  is never killed. This is admission headroom, not a hard cap on later process growth or native CLI subagent starts.
  Internal text-comparison judges retain their separate bounded concurrency and do not wait on this admission queue.
  The app measures the same way on macOS and Linux, from each owned process's resident bytes read between two checks of
  its creation time; resident bytes may count a shared page once per process, so the reading errs high. Other Unix
  systems keep the worker-count limits.
- **Languages.** English, Portuguese (Brazil), Spanish, French and German from the start, following the system
  language unless the user picks one in Settings. Every text is written by hand, never machine-translated; a new
  language needs a native speaker to review it.
- **The user's own setup comes along.** Projects use the skills, MCP servers and plugins already configured in each
  CLI. Faber's checked catalog store stays private: its resources reach a session through the existing launch
  inputs, without changing the person's CLI setup or installing into personal command/agent folders.
  The user's hooks are off by default (they can rewrite answers or block steps) and can be turned on in Settings.
- **Use what each CLI has.** Faber works through each CLI's own resume, skills, plugins and MCP servers. When a CLI's
  version changes, Faber reads its start report to see whether Faber's guide, tools, skills and models still reach it,
  and says what stopped working. Under a Claude Code or Codex reply, **Open in terminal** continues the conversation in
  that program's own window.
  - Planned, not built yet: a manifest of what each CLI version supports, and an automatic fallback to the terminal when
    Faber cannot read a CLI's output.
- **Project memory is plain files.** A project's decisions, taste and notes sit in its `.faber/` folder as plain
  text, readable in any editor and by any AI. The conversation history stays private inside Faber.

## Updates

- **Faber itself** checks for signed updates in the background (R551). The sidebar can restart after a download.
  On Windows, idle installation waits until work has stopped and the window is hidden or minimized
  (`src-tauri/src/update.rs`). Its helper reopens Faber, but never while the
  installer may still run. A failed install is written to `update-failed` and shown in the sidebar with a retry; only an
  unattended one leaves that version alone for a day. After a failure Faber keeps looking, so a fix replaces it.
- **The CLIs.** Faber installs the newest release of Claude Code and Codex. Holding one back to a version GitHub tested
  overnight comes with the live manifest, not built yet
  ([spec](../history/superpowers/specs/2026-10-24-cli-tools-live-manifest.md)).
- **Catalog tools** never update on their own. The Catalog's **Check for updates** offers only versions pinned by
  Faber, and replacing an item shows the current and the new version and keeps one previous copy
  ([catalog updates](../design/catalog-updates.md)). Planned, not built yet: suggesting an update at a good moment and
  showing what changed inside it.

[Installed update verification](../dev/update-proof.md) tracks the transition from the previous shell
and the packaged Windows update cases.

## What makes it better

Each point says what exists today, then what is only a plan. None of the plans protects anyone yet.

- **Measured quality.** In Projects, Faber checks a "done" against what really ran and sizes a review by the risk
  ([why Faber](why-faber.md)).
  - Planned, not built yet: a ghost client from another vendor that uses the result like a regular person and records
    the screen; reviewers checked with a planted defect on a copy, adopted only after offline validation; a replay of
    the user's best past work when a new model ships, reporting what improved.
- **Quota as a perishable resource.** For subscriptions whose limits reset, a project with a standing goal switched on
  can get one short read-only check on quota that would otherwise be lost. In a Chat with no working folder the
  CLI starts booting at the first keystroke, a session loads a limited set of catalog tools, and a conversation stays in
  one session while that keeps the prompt cache.
- **Safety for non-programmers.** You choose an access level per conversation; new installs start in Full access, which
  does not ask before commands. In a Git repository with at least one commit, each project conversation works in a
  separate copy by default (a switch in Settings); in any other folder, or without Git installed, the AI changes your own
  files. Going back to before a message restores the files Faber saved, in any project folder, and needs Git installed
  ([why Faber](why-faber.md)).
  - Planned, not built yet: work in external apps on a copy the user promotes with one click; canary tokens that catch
    malicious catalog items; a stateful policy that blocks any command it does not understand.
- **Learned taste.** Faber keeps preferences and lessons from the work, and the person can undo them ([learning](learning.md)).
  - Planned, not built yet: more options shown early on, and fewer questions as Faber learns.

## Curated catalog and live manifest

The Catalog browsing tab is built (R344), separate from the two work areas. It manages 120 pinned skills, 4 tool servers, checked plugin delivery with one approved plugin, and local audio runtimes. Session kits choose installed skills and servers per task; what the list below marks as not built, the live manifest included, is later work. It unmounts on close, never polls or starts a CLI to browse, and pages the DOM at 48 cards and 48 inventory rows per CLI. Off and removed copies stay outside CLI roots; enabling checks disabled files, and local Undo journals the move and recovers it before pruning. The latest removal is retained only until the next Catalog visit or engine restart. Filesystem commands use blocking workers; inventory has a two-second deadline and one outstanding reader. Personal/project discovery reads bounded known skill folders and installation manifests only, showing unsupported overrides instead of guessing live CLI state.

A plugin groups checked skills, slash-command prompts, subagent definitions and R253-portable npm servers under
one catalog id. Commit and whole-folder digest pins cover the original source and every part; server packages retain
their pinned version and digest. The existing store lock, ledger, selection, journal and Undo govern the parent as one
item, including recovery and launch-time checks. Faber runs no shipped plugin scripts. Hooks, binaries, postinstall,
dependencies, unsupported delivery and unchecked parts keep the whole candidate out. The twenty original candidates
remain excluded with individual evidence in [the audit](../history/research/2026-10-21/catalog-list.md).

Claude Projects receives commands and agents alongside skills in its existing private session plugin when supported.
Codex uses its existing skill delivery and per-session agent configuration pointing to checked role TOML files;
custom slash-command prompts cannot be delivered within this boundary, so cards and details disclose their absence.
No personal CLI command/agent folder or configuration is written. Chat takes only selected skill instructions, including
plugin skills, and receives no plugin commands or agents. Servers follow the existing delivery and Full access gate;
plugin resources reuse the kit selector. Native definitions add only task instructions, never a permission or model override.
A Codex role is a Faber-written file holding only instructions (Codex documents no inline role instructions) and is compared
byte for byte at launch; Codex reads it again when a subagent spawns, so a rewrite after the thread started by something
with write access to the shared kit folder is the same integrity limit as for skills Codex reads lazily.
The implementation is `engine-projects/src/tools/plugins.rs` and `engine-projects/src/tools/plugin_delivery.rs`; local-fixture lifecycle
and delivery checks are `engine/tests/plugins.rs` and `tests/ui/plugins.check.ts`. No extra process or idle work is added;
native full-app memory and processor measurements remain the lead's validation.

- **Faber's catalog is a pinned list.** Each item has one source commit, a digest and a license, shown on screen, and
  nothing ships in the installer: an item downloads from its original source when it is installed. The digest is
  checked at install and before a session loads the item. That proves the files are the ones listed, not that they are
  harmless. Non-commercial and attribution licenses get a notice.
  - Planned, not built yet: first-run packs by area of work with "Install all recommended", and asking the person to
    accept a model's license on its hosting site.
- **Curation is by hand.** The list is a file in the repository (`engine-projects/src/tools.json`), changed like any
  code. An item belongs there only if its license allows the use, it is maintained, it is not a weaker duplicate and it
  works with at least one supported CLI. An item is marked recommended only with evidence that it helps.
  - Planned, not built yet: an automated smoke test that installs each item from its source, a security scan, and a
    weekly scout run with license, link health and activity checks.
- **The agent and other tools.** The agent can search the catalog and ask to install from it. Hits from public sites
  are marked Unchecked and Faber cannot install them.
  - Planned, not built yet: the agent installing a tool from outside the catalog, marked "not vetted" and asked first.
- **Voice, music and sound.** Narration comes from a local voice model in the catalog, music from MIDI with a
  SoundFont and effects from recorded CC0 sounds.
  - Planned, not built yet: local models that generate music or footage.
- **Adding your own.** You can add your own tool server, by command or address, under Catalog > Tool servers; it
  reaches Projects in Full access. Faber does not check or scan it, so add only one you trust. A project can
  also hold [its own skills](../design/project-skills.md): one that came with the folder stays off until you turn it on.
  - Planned, not built yet: adding a GitHub link, a folder, a package or a plugin marketplace, pointing Faber at other
    catalogs (a team's or a friend's), and a security scan that warns about what you add.
- Catalog items never update on their own.
  - Planned, not built yet: showing the difference and holding a new version in quarantine before it replaces the old.
- Proposal, not built (R148): a weekly scout also looks for new practices on coherence, review and harness
  quality, judges each against the project's rules, and asks the owner a yes or no before any becomes a rule. It then
  replaces the owner's own weekly scout that does this for Faber today.
- Planned, not built yet: a public repository that publishes signed static files (no backend): the catalog, a nightly
  compatibility matrix built from recorded sessions against the newest CLI versions (users only move to green
  versions), a per-provider policy switch, and declarative driver descriptors so a CLI format change can be fixed
  without an app release. If GitHub is down, Faber keeps the last good manifest.
