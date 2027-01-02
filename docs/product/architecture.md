# Architecture

How Faber is built and updated, what makes it better over time, and the curated catalog.

## Architecture

Faber's desktop app and engine are TypeScript on Electron (R629). Windows is the primary platform. The native addon is
committed for Windows only, so macOS and Linux have no build yet.

```text
Main process (Electron, src/desktop/): window, tray, updates, the browser pane
 ├─ Screen (ui/, SolidJS + TypeScript, sandboxed) ── a message port of its own to the engine ──┐
 └─ Engine process (utilityProcess, src/host/ and src/engine/) ◄───────────────────────────────┘
     ├─ Lead agent: live CLI session + Faber toolbox (MCP)
     ├─ Drivers: Claude Code (stream-json), Codex (app-server), Antigravity (ACP)
     ├─ Router: quality floor + quota price + what it learns from redone answers
     ├─ Project memory: plain files in the project's .faber/ folder
     ├─ Snapshots and undo · permission policy
     ├─ Curated catalog and store
     └─ Planned, not built yet: a live manifest (compatibility matrix, provider policy switch, driver descriptors)
Command line (src/cli/) ── local channel (src/channel/) ──► the running engine
Native addon (native/ over winproc/): process jobs, process identity and program lookup, user-only pipes, protected files, terminals
```

- **One language for the screen and the engine.** Node runs the sources as they are (types are erased), so a change is
  proven without a build step. `src/shared/` holds the types of everything stored or sent; the [map of `src/`](../../src/README.md)
  says what each folder holds and may import. Before R629 the app was Tauri 2 with a Rust engine; the data folder and its
  files kept their shape, so an older Faber still opens them.
- **The screen reaches the engine directly.** The main process hands the screen a port to the engine, so nothing the screen
  says or hears passes through it. Only the window's own commands go to the main process.
- **The native addon is the one compiled piece.** It holds what Node cannot do on Windows. Its binary is committed in
  `native/prebuilt/`, so only a change to `native/` or `winproc/` needs Rust, and `node scripts/native-build.mjs --check`
  says whether the binary is the one of those sources.
- **The browser pane** is a sandboxed view of the main window with no preload and no Node. Closing the last owned tab
  releases its view.
- **One command table for the screen, the command line and the AI's tools.** `src/contract/commands.ts` lists every
  command and who may send it (`free`, `own`, `ask`, `person`, `screen`); `src/host/dispatch.ts` and `src/host/reach.ts`
  check that before any command runs. The command line reaches the running Faber over a local channel (`src/channel/`: a
  user-only named pipe on Windows or Unix socket, guarded by a per-run secret in `<data>/channel/secret` and
  per-conversation tokens) ([command line](cli.md)).
- **A memory budget.** Faber itself (window open, no CLI running) stays under 625 MB when it is complete, and a screen
  scenario fails above 500 MB, or above 320 MB with a warm CLI (R630). The limit is a safety net: each change still aims at the lightest and most responsive
  result it can reach. Anything that keeps a process or a large DOM alive needs a reason and a measurement. Closing the
  window to the tray destroys it, which frees the screen's memory; the engine keeps running. Only the last messages of a
  long conversation are drawn, a streaming reply sends the screen only what changed (`src/host/feed.ts`), and the engine
  keeps in memory only the conversations something still needs (`src/engine/conversations.ts`).
- **Nothing heavy on the engine's loop.** One JavaScript thread answers every click, CLI event and timer. Work that reads
  or hashes a lot goes to worker threads (`src/lib/workers.ts`, `src/worker/`) or runs in slices, and there is no lock
  around the engine: after an `await`, a module asks again whether what it knew still stands. Only
  removals nobody waits for (old copies, old tool folders) run at Windows' background priority, for the processor and the
  disk (`src/store/removal.ts`): work a person waits for may stand still there while a build keeps every processor busy.
- **What an agent runs gives way.** Every program a CLI starts goes below normal priority within a second or so, never the CLI
  (`src/drivers/native_process.ts`); checks, account readings and the model on this PC start there. Beside 20 busy processes
  on 16 cores, starting one more program took 7.6 s with all of them at normal and 0.2 to 0.5 s with them below (2026-12-31).
- **CLIs that cost almost nothing while idle.** A Claude Code process takes about 120 MB just waiting (more in long
  sessions, and each session starts its own copies of the user's MCP servers), and it has no way to serve two
  conversations. So Faber never starts it when the window opens (the
  first keystroke starts it, and only the first message of a project or a chosen folder waits to be sent: a start may
  write there, and undo must know the files as they were) and closes it after two idle
  minutes; the next turn resumes the same session. The person's own tool servers never end by themselves, so they do not
  count as work (`src/drivers/tool_servers.ts`) once open for ten minutes, the longest a hook that looks like one may run. A
  server the agent used stays ten minutes more, and what one started later, a browser or a job, holds the conversation open. The files do not wait those ten minutes: a server at rest holds
  no point of the change history open and stops no Go back, and what it started still does. Until 2026-12-31 they counted, and with four servers each
  finished conversation kept about 1 GB for as long as Faber was open. Codex conversations share a warm app-server per area, hooks choice
  and permission mode. Each thread receives its own revocable channel token through its shell environment configuration;
  the process receives no conversation identity. Resumes unsubscribe first so a loaded idle thread applies the new token.
  Typing opens a thread again that Faber let go of at rest; any other waits for the message, since a goal left in it would go on
  by itself ([shared service](../dev/shared-codex-service.md#automatic-idle-release)).
  The first live thread takes over its prepared server without closing it, even when effort or the selected kit changes.
  A replaced thread that still owns commands releases them before the resume, because reloading would stop its terminals.
  A replaced Claude Code process stays until its commands end and only watches them: a turn the CLI starts there by itself is
  interrupted, so one conversation never works in two processes.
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
  (`src/desktop/update.ts`). Work includes a program in the person's terminal, an app started with Run and a command an AI
  left running; a terminal that only stands open holds nothing (`src/engine/install_gate.ts`). The installer waits until Faber has ended, puts the new files in place whole or not at
  all, and reopens it. A failed install is shown in the sidebar with a retry. After a failure Faber keeps looking, so a
  fix replaces it.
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

The Catalog browsing tab is built (R344), separate from the two work areas. It manages 112 pinned skills, 3 tool servers, checked plugin delivery with one approved plugin, and local audio runtimes. Session kits choose installed skills and servers per task; what the list below marks as not built, the live manifest included, is later work. It unmounts on close, never polls or starts a CLI to browse, and pages the DOM at 48 cards and 48 inventory rows per CLI. Off and removed copies stay outside CLI roots; enabling checks disabled files, and local Undo journals the move and recovers it before pruning. The latest removal is retained only until the next Catalog visit or engine restart. Filesystem commands use blocking workers; inventory has a two-second deadline and one outstanding reader. Personal/project discovery reads bounded known skill folders and installation manifests only, showing unsupported overrides instead of guessing live CLI state.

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
The implementation is `src/projects/tools/plugins.ts` and `src/projects/tools/plugin_delivery.ts`; its tests are in
`tests/node/` and `tests/ui/plugins.check.ts`. No extra process or idle work is added.

- **Faber's catalog is a pinned list.** Each item has one source commit, a digest and a license, shown on screen, and
  nothing ships in the installer: an item downloads from its original source when it is installed. The digest is
  checked at install and before a session loads the item. That proves the files are the ones listed, not that they are
  harmless. Non-commercial and attribution licenses get a notice.
  - Planned, not built yet: first-run packs by area of work with "Install all recommended", and asking the person to
    accept a model's license on its hosting site.
- **Curation is by hand.** The list is a file in the repository (`src/projects/tools/tools.json`), changed like any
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
- **Adding your own.** You can add your own tool server, by command or address, in the Catalog, under Your extras > Tools you connected; it
  reaches Projects in Full access. Faber does not check or scan it, so add only one you trust. You can write skills, change the
  catalog's, or bring a folder with one ([own skills](../design/own-skills.md)). A project can
  also hold [its own skills](../design/project-skills.md): one that came with the folder stays off until you turn it on.
  - Planned, not built yet: adding a GitHub link, a package or a plugin marketplace, pointing Faber at other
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
