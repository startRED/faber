# Catalog

Stageshow's [optional demos](../product/frontend.md#evidence-and-limits) use More controls. The kit stays external.

Faber's [frontend](../product/frontend.md), [media](../product/media.md) and workflow proof skills travel with its guide.
Discover shows them under Faber's own skills, after the kits: each with what it does in a few words, to read or copy, with nothing to
install or switch. They are light, the AI opens as many as the work needs, and none takes one of the three Always places.
[Roblox pipeline](../product/roblox.md) requests appear there too, in searches and on the Roblox kit's page, and open in a conversation.

The model chooses catalog skills from the session index (R601); servers join a kit when pinned, named or delegated.

Catalog is a place beside Chat and Projects (R344), opened by its own named row in the sidebar. It has no composer, project instructions or AI picker.

## Audio runtimes

An item's page shows licences, size, memory and uv needs. [Runtime contract](audio-runtimes.md): integrity, install,
delivery and recovery.

## Browsing

The screen has two places (R640). **Discover** answers "what can I add, and what is it for?" without knowing the word skill,
plugin or MCP. **Your extras** answers "what do I have, and how does the AI use it?". Create skill stands beside them
([your own skills](own-skills.md)). [Search](catalog-search.md) is one field under both, focused with the shared Ctrl+F
(Command+F on macOS) from `ui/keys.ts`; it searches the place that is open.

Discover opens on the [kits](catalog-kits.md) (R635), then the subjects with their counts. A subject opens as a list with
focus on its heading and the way back beside it. The subjects are code, interface design, planning, data, web
services/payments, mobile apps, notes/research/writing, marketing, building games, game design, 3D and maps, audio and this
computer; legacy job identifiers stay intact and merge into them. One line above the kits says when something of theirs waits,
and leads to it.

Your extras opens on the three places of Always, a skill in each or a free place that lists the ones to choose from: how many
there are is seen, not told. Below, it groups the others: what needs the person first, then what they wrote, then each subject. Four filters
(All, and Yours, Needs you and Off with their counts) stand above, over the column of names; Check for updates is in the head. "Needs you" holds [updates](catalog-updates.md), copies to
repair, versions of theirs whose original changed and proposals AIs left. "In effect in" shows and changes the choices of one
project. Two folded lines end the list: tools the person connected ([own servers](own-servers.md)) and what each AI already
has ([sources](#installed-sources-and-limits)); neither is read before it is opened.

Discover can narrow a search to a repository owner, personal skills (including versions), or Made by Faber.
The latter lists the built-in work guides by task. Expanding one loads its bundled text on demand. Edit a copy
opens an independent new skill in the existing editor, without replacing an unfinished draft or changing the guide.
The suggested name credits the guide. A copy has no effect until saved and stays a personal skill if renamed.
A source limits the local results and hides unrelated kits and public directory results.

A row is a drawing for its job (`ui/Glyphs.tsx`), the name, kind and source, one sentence on what it does, a tag only for a skill of the
person's, and the one thing to do with it: Install, the on/off switch, or how the AI uses a skill (AI chooses, Always, Off).
Kit previews and personal versions also identify the original repository. Its link, licence, version and access are on the item's page. A state shows on the row only when it needs something (Node missing,
a repair). The select box shows on hover, keyboard focus, every row once anything is selected, and always without hover. A
selection survives places, search and pages; Select all shown adds or removes the rows of a list. While anything is selected a
bar floats at the bottom with the count and only the actions that fit (Install, Turn on, Turn off, Remove, Update, each
with its count), run in turn with "Working on 2 of 5". Removing several asks first and says they can be installed again (Undo
keeps one removal). Items that fail stay selected and the notice offers Try again. Escape leaves the question, then clears the
selection.

A list pages at 48 rows. Empty searches and first-run installs have calm plain words. Download failures keep a retry beside
the error; browsing uses the local catalog even offline. The sidebar keeps its buttons and conversations in place while the
Catalog is open. The command box includes Go to Catalog and calls the same navigation as the sidebar. Its running action
returns to the previous work area and shows the column, including when it was already open behind Catalog. When removal
empties the last page, the list returns to its last remaining page instead of leaving a blank list.

Work goes on when the person leaves the page: [work in the background](catalog-updates.md#work-in-the-background).

The row's switch uses the shared small-control hit area without native margins. Its centre follows the ordinary
quick-action centre using the two height tokens, rather than a fixed offset that shifts when the hit area changes.
`tests/ui/grammar.check.ts` checks the alignment.

Rows use the look's surface, ink, line and radius tokens. Hover changes the surface only, with no travel, scaling or blur.
Reduced/no motion removes the transition. In a narrow window names, sentences and actions wrap and lists become one column. The
ordinary narrow sidebar remains a modal dialog with its existing focus trap and Escape close.

Pages open one from another (an item from a kit, its editor from the item) and Back names the page it returns to. Heading focus
enters a page without the browser scrolling it behind Back; opening or returning focus to a page resets its reading surface to
the top. Back and Escape return focus to the row it was opened from; Escape inside a field never closes a page. Back stays
visible at the top while the page scrolls, in an opaque bar, with the editor's own actions beside it.

## Detail and actions

An item's page opens with its drawing, name, subject, state and its one main action: Install, or Use in a conversation once
it is here (a quiet button on a skill's page, whose own work is reading and changing it). A skill's page is about what the AI reads: a card shows the lines only the person's version has, then the start of the
original, with Customize or Edit by hand and the way to read every file as it reads or as original text (before it is installed, only
when asked, for its files come from the internet). Under it stands the request for a change by an AI, answered in the
[editor](own-skills.md). At the right: how the AI uses it, with the places of Always left, the projects that differ, and its versions
down to the original. The facts, with the kits it is part of, wait folded there; for any other item they are
a quiet column that holds the status and who installed it, what it can reach, how it installs, version, licence, source and
removal. New items with prerequisites name them in the five locales, under usage and before Install;
these are requirements for use, not a second installer. When the pinned SKILL.md name differs from the card id,
one localized “Name in the AI tool” line shows it before installation. Repository and Node download links open through the existing checked system-browser command.
Skills guide the agent's existing file, command, network and browser powers; they create no new sandbox. "When the agent
uses it" and "What it can reach" are the item's own words (`tools.<id>.when`, `tools.<id>.access`): only the two browser
servers speak of Chrome, and Context7 says its questions go online. An item without them gets its kind's words: a server, a
program the agent may run, files (sounds, instruments) or instructions. Without Node.js the page asks for the version that
server needs. The browser server keeps Faber's telemetry/update/file-navigation denies.

A plugin is one checked item containing skills, slash-command prompts, subagent definitions and/or R253-portable
servers. Its detail names delivery limits and lists each part and its access. Commands
guide the project agent within its current permissions; subagents inherit those permissions; servers need Full access.
The Claude Code limit line appears only for a plugin that has a command or subagent, with Claude connected and its flags
already read. A plugin's skills are listed in the index like other skills; naming the plugin (`@plugin`) or pinning it loads its skills and
servers together, within the same six-item budget as other items.
A bundled server requires Node before Install, like a standalone server. Install, On/Off, Remove and Undo apply to the whole plugin through the existing store, lock, ledger and journal;
parts never acquire independent installation rows or switches. A part opens the parent plugin's page.

Projects receives checked commands and agents in Claude Code's existing private session plugin, alongside skills,
when the installed CLI declares its plugin flag. Otherwise the card and detail say that commands and agents are
unavailable and skills use the existing instruction fallback. Codex skills keep their existing delivery; subagents
use checked role TOML files through per-session agent configuration. Codex gets no plugin slash-command prompts,
which the card and detail say plainly. Faber never writes personal command/agent folders or CLI configuration.
Chat receives only pinned or named catalog skill text, including plugin skills; plugin commands and agents stay in Projects.
Bundled servers use the existing project picker and saved preferences with namespaced identities. Turning the parent
off disables their project switches without replacing saved choices. Every plugin source folder and delivered part is
checked again before use; hooks, binaries, shipped scripts, postinstall and unsupported parts keep a candidate out.

Install checks the original source's pinned files and never executes shipped scripts. Install, Remove and installed
on/off are separate actions. Turning off retains checked files outside every CLI skill root. Remove asks in place,
with Cancel, then offers Undo. Undo restores the previous on/off state locally after a pin/digest check. The screen saves
the removed item and its on/off choice together only after successful removal; a failed removal of another item leaves
that Undo unchanged. Retry recognizes when recovery completed that exact restore, even during another store action or
session launch, and updates the screen. A small completed receipt remains until the next successful removal, Catalog
entry or engine restart; it retains no removed files and is checked against the restored copy before acknowledgement. An intent
record precedes the file move; interrupted restores complete before launch pruning or cleanup, and a failed ledger
save leaves the recoverable copy and intent in place. Only the latest manual removal is shown for Undo; opening Catalog or restarting
the engine expires unreachable copies after recovery. An agent removal uses this same Undo notice and retains its prior on/off choice; its receipt survives opening Catalog so the person can reach Undo, then expires at engine restart. Restoring one offers the next pending agent removal through that same notice, without reopening Catalog. Disabled copies are checked by name, ledger and folder type on
launch; their files are hashed when enabling. Future sessions in Chat and Projects follow the saved choice and existing
permission boundaries. The session kit loads verified pinned, named and runtime items and servers; Projects list every
enabled catalog skill in the index for the model to choose. Chat receives only selected catalog instructions,
never personal or external plugin skills; servers there need an explicit file-free, setup-free catalog review and Full access.
Existing conversation kits retain their checked files; these choices apply to new sessions.

Every shipped item has one hand-written `catalog.name.*` name in each of the five locales. Cards, details, installed
catalog rows, removal messages, conversation work logs and the context panel's list of a conversation's tools use that same source; CLI aliases remain a separate detail.
How the AI chooses among them: [choosing](catalog-kits.md#how-the-ai-chooses).

A helper or child conversation gets the eligible set its parent may pass on (the leader may narrow it to at most eight
names), intersected with any parent delegated limit, the live verified, enabled scope, current permissions and its role,
and chooses from its own index. Delegating a late MCP need preserves the leader's prompt cache.
Stack gates read cached manifest stacks and a fixed list of file names. This adds no process, timer or persistent DOM.

Updates, the update check and repairs: [Catalog updates](catalog-updates.md).

An installed server's detail offers the project picker and existing per-project MCP preference. It reads/writes the same
projects.json field, reports each connected CLI's last known state, and never treats global availability as a second
project preference. A server must be installed and globally on for its project switch to be available. Off or Remove
shows that switch off and disabled while preserving both its saved project preference and last reported session state;
turning it on or undoing removal shows that same preference again.

"Tools you connected", in Your extras, is in [own-servers.md](own-servers.md).

## Installed sources and limits

"What each AI already has", at the end of Your extras, lists the catalog's items plus each CLI's known personal/project skill folders and plugin installation records,
with source and location. Personal/project installs are read-only. Faber never starts a CLI, opens skill bodies, follows
plugin install paths or reads broad home configuration. A linked personal skill appears by the link's own name and path,
marked Linked, not inspected, without resolving or opening its target. Project links and linked roots remain refused.
Display paths omit Windows verbatim prefixes; plugin rows say Plugin record instead of exposing a manifest filename.
Unknown external enablement is left unknown. A source
that could not be read is named, with Try again; everything else the list cannot show is one line at its end. In particular, Codex plugin state cannot be inferred from
its cache. Project MCP names/statuses still come from the existing live-session snapshot rules (R334 through R337).

The installed Codex 0.162.1 protocol has plugin reports, but they are not passive: even a local-only `plugin/list`
can start catalog refresh tasks, while `plugin/installed` starts bundle synchronization. Opening this list must not
update tools (R50), so Faber leaves this state explicitly unreported instead of calling either method or reading broad
home configuration. Evidence:
[versioned plugin request processor](https://github.com/openai/codex/blob/rust-v0.162.1/codex-rs/app-server/src/request_processors/plugins.rs#L733).

The tab and its resources unmount on close. There is no interval, background process, network on browse, kept card DOM
or per-frame work. Catalog lists draw at most 48 rows; inventory pages draw at most 48 rows per CLI. Discovery bounds
folder entries/depth and manifest bytes before building its snapshot. CPU work is finite filtering and one snapshot per
open/project/action. Filesystem commands run on blocking workers rather than the window's command thread. Inventory
returns an unavailable state within two seconds; one scanner owns its permit until it actually finishes, even after
timeout, so retries cannot accumulate stalled readers. Disk cost includes disabled items, manual and pending agent Undo copies and leased snapshots.
Metadata is capped at 128 KiB; stored job limits are 48 for building games, 14 for marketing, 23 for game design
and 14 for any remaining job, checked in engine tests. Only metadata and localized words ship.

Checks: `tests/ui/catalog.check.ts`, `tests/ui/plugins.check.ts`, `tests/node/projects/tools_delivery.test.ts`, `plugin_check.test.ts`,
`src/projects/tools/plugins.ts` and `plugin_delivery.ts`, `tests/ui/kits.check.ts`, `tests/ui/own-skills.check.ts`, `tool_catalog.test.ts` (names, locales),
`src/engine/kits.ts` (resume, oversize discovery), `tests/node/engine/tools.test.ts`, `tool_inventory.test.ts`, and existing MCP checks.
Reference cards checked in code review: C007 (localized UTF-8), C009 (shared context menu policy), C011 (management placement).
Catalog is not a C005 work home; no composer is added to satisfy that card.

## Cost statement for the pull request

No new process, background timer or persistent catalog DOM. While open, render at most 48 tool rows, five matching
pipeline rows and 48 inventory rows per AI page; keep one bounded metadata snapshot and at most one inventory worker. A timed-out filesystem call may
retain that one worker until the OS returns, without polling or queuing retries. Closed, the tab releases its nodes and
listeners. Disabled tools are hashed on activation. Snapshot preparation and cleanup use one store worker; ready sessions
rehash the whole folders they may use before launch, outside the engine lock, including supporting files and server code.
One launch check runs at a time per engine, so simultaneous conversations cannot multiply its file buffers.
Transient preparation failures back off from one to sixty seconds; a catalog change allows an immediate retry. A snapshot shares
verified files through hardlinks where supported, with streamed-copy fallback and a 256 MiB aggregate cap. Leases keep old
states alive while needed; startup cleanup expires all Undo files; entry cleanup expires only manual Undo files from the previous visit. No measured saving is claimed.
Undo metadata is one item id and its prior on/off choice; a restore attempt adds a bounded receipt read before the
existing checks. Completed receipts add no per-session hashing or writes. No background work or process is added.

## Agent requests

Agent search shows up to eight hits per shelf: Faber Kit, mine, then open world by installs. Words of a kit's
work (`GOALS` in `src/projects/toolbox/search.ts`) put that kit first, the most particular one. Mine: the ledger, the CLI's skills and plugins, known servers.
Live search sends at most eight plain words (no paths, emails, URLs, domains, file names, IDs or numbers). The inventory and
both directories run in parallel, each with a 4 s deadline and a 512 KiB body cap; a failed one leaves the other shelves.
Up to 16 queries are cached: full answers 10 min, partial ones 1 min. Look-alikes of checked tools are dropped.
Neither Faber nor the AI installs a directory hit yet (the AI is told not to); R33 will ask once when it can. Checked installs
in live Full access skip the card (R584), verify digests and log `conv` and `full_access`.

Removal has separate consent. Its card says Catalog Undo lasts until restart and current tools stay available.

Replacement streams hashes in 64 KiB chunks under the 64 MiB file cap. Catalog search starts no process; the cache keeps only
result IDs, sources and ranks.

Pinned server descriptions disclose Chrome or Node.js 24 requirements. Rejections use the localized retry notice.
Context7 and step-by-step thinking share the Full access boundary in Chat and Projects. Browser servers are Projects-only.
