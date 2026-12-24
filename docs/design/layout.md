# Layout

The window's widths, titlebar, sidebar, the homes and the running column. An open conversation (answers, work log) is in
[conversation.md](conversation.md); search, the command box and find are in [search.md](search.md).

## Layout

The window [opens whole on screen](chat-workspace.md#the-window-itself).

The window has a 44 px titlebar across the full width, a 264 px sidebar, a stage with a topbar and a centered reading
column, and a running column on the right. The topbar is 52 px outside conversations. In a conversation it is 48 px,
or 40 px at window heights of 540 px and below. The window can be as narrow as 720 px,
so the layout changes with its width:

| Window width | Sidebar | Running column | Reading column |
| :--- | :--- | :--- | :--- |
| About 1,015 px and wider | 264 px, beside the stage; it folds away while a wide view would squeeze the stage under 560 px | Its view's usual width when open, beside the stage | Shrinks with the stage, up to 760 px or 960 px at window widths of 1600 px and up. The stage is never narrower than 440 px |
| 900 px to where the column no longer docks | 264 px, beside the stage | Auto list below; manual views overlay stage | Up to 760 px |
| 720 to 899 px | Hidden. The titlebar toggle opens it as an overlay | Auto list below; manual views overlay stage | Up to 760 px |

In the narrow sidebar overlay, switching Chat and Projects keeps navigation open and the chosen rows reachable. Choosing a project or conversation, opening Catalog, Escape or the scrim closes it. Tab stays inside the modal overlay; Escape returns focus to the titlebar toggle. Wide navigation stays beside the stage. The narrow sidebar remains painted through its full-motion exit, then becomes hidden; reduced and no motion hide it immediately. Closing makes it inert immediately, even while the exit is visible.

The What's New page starts below the 44 px titlebar. Its scrolling viewport never extends behind the brand or window
controls, including when focus scrolls to Continue in a short window (`tests/ui/notes.check.ts`, `notes: scrolling`).

Text size up to 18 px must not push the page past the window width at any of these widths: content wraps or scrolls
inside its own area.

### Arranging the shell

These are the usual widths; the shell keeps the ones the person chooses (R211).

- **Edges.** The sidebar's right edge and the running column's left edge are separators (`role="separator"`, focusable).
  A drag moves them between 200 and 420 px (sidebar, 264 by default) and from 300 px to as wide as the window lets it (column: a docked one leaves the stage 440 px; one over the stage, the work area). While the column is docked beside the stage, the sidebar
  leaves the column and the stage their minimums (360 px at most in a 1,100 px window). A docked column also leaves the stage 440 px:
  the stylesheet clamps it with the same numbers, so a window that shrinks after a drag is right before any script runs.
  Only a short rounded grip appears on hover (after the fast duration, so crossing the edge flashes nothing): on the frame's side of the
  sidebar's edge and just inside the column's, never a line the window's height. It brightens while dragged, is accent when
  focused, and its name is its tooltip. The arrow keys move an edge 16 px (48 with Shift), Home and End go to its limits, a double
  click or Enter glides it back to the usual width. The sidebar has no edge below 900 px, where it is an overlay.
- **Each view of the column has its own usual width** (`paneUsual`, R428). A page in Faber's browser, Changes, a visual answer and a file open at 64% of the work area (the window less the sidebar); the quick question at 420 px; the running list, Commands, Technical details and a helper keep `autoRun`: the window less the sidebar less 800 px, 360 to 560 px (`RUN_USUAL`). A drag is kept for the view's kind only (`faber.layout.panes`: `list`, `browser`, `changes`, `visual`, `file`, `aside`), so widening the browser leaves the running list alone. A drag ending on the usual width, a double click or Enter goes back to following it, for that kind. The width of the old single `run` value becomes every kind's, once. Switching views while the column stays open changes the width in one step and the views cross-fade (`.shell.glide` still marks the switch for the page's placement; no track animates); the glide state is computed before a newly mounted browser page measures layout, including an asynchronous return after the earlier switch settled (`tests/ui/site.check.ts`, saved-page reopening). Opening and closing it slides the column over `transform` and `opacity` while the stage settles in one step.
- **Docking is by room.** The column sits beside the stage whenever the window leaves the sidebar (at most its usual 264 px, it gives way), the column's 300 px minimum and the stage's 440 px, its 9 px gap and the window's 2 px outline (`dockable`, about 1,015 px with the usual sidebar), instead of the fixed 1,100 px; under 900 px the sidebar is an overlay and the column covers the stage. When a wide view (browser, Changes, visual answer, file) would leave the stage under 560 px, the sidebar folds away like focus mode's (`.shell.folded`, the stage keeps the room) and the usual width is then 64% of the whole window; it comes back when the view closes or another kind replaces it. The fold is derived, never stored. A subagent can fill the stage ([subagents.md](subagents.md)).
- **How a drag stays light.** The pointer events of the window (listened to only while dragging) set `--side-w` and `--run-w` on the
  shell once per frame; nothing is measured and no state changes until the drag ends, when the width is stored (`faber.layout`)
  once and the lists that animate layout measure again. `html.sizing` sets the cursor and stops text selection meanwhile.
- **Focus mode (Ctrl+B).** The sidebar and the running column step aside: the sidebar fades and slides out over the stage, which
  takes the window's whole width in one step, the column closes the way it does from its own button. With the sidebar away (focus mode, or folded by a wide view) it can **peek**: a pointer resting 100 ms on the window's left edge, or on the button that leaves focus mode, floats the sidebar over the stage as a layer (the stage keeps its width); it goes 300 ms after the pointer and the focus leave, or on Esc. Its edge still resizes it.
  Ctrl+B again, the sidebar toggle beside the lockup,
  the run button, Ctrl+. or anything that opens the column brings them back; a column that was open comes back open. Focus mode is
  not stored: a window always opens with its sidebar. With reduced motion or none, all of it is instant. At narrow widths toggle and shortcut open or close the sidebar overlay.
- **A file over the window.** Anywhere in the window, a dragged file covers it with a calm veil (78% of the stage colour, a dashed
  accent line 12 px inside the edge) and a pill, "Drop to attach". It fades in and out, takes no click, and shows only where a
  composer is on screen and not behind a modal layer. Letting go hands the files to the composer's own drop, so the box's add path is
  the only one. The window listens to one `dragenter` between drags; the rest only from the first one until the drag ends (a drop,
  leaving the window, or a second without movement).

### Titlebar and topbar

- The titlebar has the lockup, sidebar toggle, breadcrumb and window controls. Settings shows its name there. Dragging and double-click maximize keep working, and macOS keeps
  its native buttons.
- The stage topbar keeps the conversation context, panel actions and run button. A separate copy's branch and folder are
  not in the crumb: they are the first row of Technical details. The model is not shown there: it is
  chosen in the composer and each answer names the one it used (R168). On the two homes the button is a pill and the bar draws no line. With nothing
  running it reads "Nothing running" as quiet second-ink words with no outline or fill (`.run-btn:not(:has(.live, .hold))`);
  the outline returns on hover, focus and while the column is open. Else "{n} running" with the live mark for an AI
  answering now and "{n} waiting" with a hollow breathing mark for work between turns (a quota reset, a Keep going rest, an
  agent waiting for its conversations), so a waiting lead never reads as idle. The newest reply's foot
  says that wait ("waiting for 2 conversations it started · for 1 h") in place of "Done". In an open conversation it is one
  quiet control: the list icon, "Activity" and the number that run or wait; the other words stay for a screen reader. When an
  item needs the user, the sidebar's tray turns amber; the button and the Activity tab tell a screen reader.
- Before the run button, the open conversation's Context meter (R221): a 24 px bar and "Chat {pct}% full" in the quiet second ink, with the tokens in its tooltip. It is status (C003): it shows once the CLI has said both numbers, with no motion or setting (C011). A click opens a small panel under it (R274), on the right-click menu's surface and motion and anchored to its right edge: the tokens line, what fills the context (a quiet list of parts and their tokens) when Claude Code counted it; below a hairline, "Catalog tools in this conversation": each tool the agent has now as an accent link with its Catalog name, and under it, in the quiet third ink, why it was picked ("Picked for: Fixing bugs"); a click closes the panel and opens that tool's Catalog detail, and with none one quiet line says so; then below another hairline "Sum up now" with one quiet line (none for Antigravity, which Faber cannot sum up). Nothing in it is a setting; Esc or a click outside closes it. It turns amber only from 85% of the window, near where the CLI compacts by itself (C002), never sooner.
- Between the Context meter and the run button, the open conversation's pane buttons (R303): quiet 32 px icon
  buttons with their names in the tooltip: Changes (only while the project conversation has changed files) and Faber's
  browser (Windows). Quick question (Ctrl+;) and the project map have none here. Each puts its own view in the right column,
  apart from the running list; the one on screen stays lit (`aria-pressed`) and pressing it again closes the column.
  The run button is the way to the running list, so these views have no back arrow. Where the column does not dock (about 1,004 px), a column the person
  opened sits over the stage as a modal dialog and the topbar waits behind it: its close button or Esc closes it.

### Sidebar

The area lists, pinning, archive and footer are in [sidebar.md](sidebar.md); search is in [search.md](search.md).

### The new conversation screen

The homes and their pick-up lists are in [homes.md](homes.md). The greeting (Curioso, the heading, the composer) sits at a fixed
distance from the top of the stage, with a tighter start on the project home, and stays fixed as content below changes: what sits under the composer (results,
goals, memory, terminal sessions) or arrives late scrolls below it and cannot move it (check: `tests/ui/styles.check.ts`,
`home: the greeting stays at the same height`).

### Recent folders and environments

The "Open a project" screen (Projects with none open) and the Chat folder setting list the last five folders used, newest
first, one click each: a short name and the dimmed parent path. The engine judges each one when the list is read
(`recents` command, `engine-store/src/recents.rs`): a folder that is gone or refused by R124 shows dimmed with its reason and
cannot be picked, and a refused folder is never stored. Right-click on a row opens Faber's shared one-line menu, "Remove
from recents", which asks once before it forgets (C009). In the project area a "+" on each row builds a selection that
can be opened at once or saved as a named environment (up to 12 environments, 8 folders each; the same name replaces).
Starting an environment opens the folders that still exist as
projects. Faber has no worktree creation for projects, so an environment has no "own worktree" flag. Both lists live in
`recents.json` next to `settings.json`, written through a temp file and renamed.

### Running column

Its rows, cards, file changes and when it opens by itself: [running.md](running.md). The topbar's pane buttons put
Changes, the quick question or Faber's browser in that same column in place of the running list, each a view of its own
with its title and close; it never adds a second column. Docked (about 1,004 px and wider), the column is a card of its own beside
the stage, the frame between them and every corner as round as the stage's; a look with no inset keeps it flush. Faber's
browser's head is its tab strip: tabs share it from 180 px down to 76 px each (the site's letter in a 16 px square, the
title in one line, close on the tab in front and on hover or focus), the one in front on the raised surface, then New tab,
expand and close. Under it one bar: Back, Forward and Reload (dimmed at 40% when they cannot act; under 300 px Forward
goes first), the address field as a filled pill (site in normal ink, the rest quiet until focus, a 2 px line along its
bottom while the page loads) and More. The page shows in a rounded box under the bar, with nothing repeating the site:
the address names it. A newer submitted address or tab choice supersedes older pending action replies; the earlier
reply cannot reset the visible address, page or opening error after another choice or once the pane starts closing.
A native page navigation preserves an address while the person edits it; a completed tab choice explicitly resets the draft.
An accepted navigation keeps its address before returning, so a quick tab switch or reopen cannot restore a blank page.
Background title and redirect updates keep the latest pane generation across conversation changes; their history reads
and writes serialize with navigation, while the existing two-second coalescing interval remains bounded to one worker.
Closing keeps the real column, its content and its layout slot until it slides fully to the right, without a fade.
Hiding or showing the column clears the view-width glide and its deadline, so a quick reopen cannot move its layout
base in the opposite direction while its real content exits.
It declines input and releases modal focus immediately. Reopening restores input, modal state and focus as a new opening does, even before the exit finishes. Reopening or opening another view cancels the exit; completing
the exit never takes a newer focus choice. Reduced or no motion closes immediately. A bounded fallback releases the
pane even if a hidden window holds its animation timeline; an already departed column gets no second exit copy.
During CSS or Web Animations motion of its ancestors, the native page follows the box each frame for the existing bounded motion window.
Only one placement may be in flight; further positions collapse to the latest measurement. Closing drops a deferred
placement and parks the box. Layers covering the page still take it out of the window. A departing inert column is
hit-tested as painted content synchronously, with its input block restored before returning; the stage behind it
does not hide its native page during an overlay exit either.
The pane is a native rectangle, so the shell draws the box's corners over the page in the card's colour, smooth, and gives
the page the screen's thin scrollbars (`src-tauri/src/pane/round.js`, in a world of its own the page's scripts never see,
`site_round`). With no page yet the box stays, calm, with a globe and what it is for in its middle. Where Firefox keeps a profile, the
More menu has "Sign in with your Firefox": a dialog on the rewind dialog's surface (the page steps aside
for it like for any layer) with one primary action per step, Continue, then Bring over; the site list scrolls inside a
hairline box, sensitive sites marked with an amber pill, never a colour alone. Like the other side views, opening it makes an
automatically opened overlay modal. At most one file's patch stays open, and a partial list offers continuation.

A project conversation also opens "Technical details" in this same slot, from one quiet plain line under the thread
or beside its running row. Its head has Back, the title and Close; the existing modal, focus and width rules apply.
It reuses the command rows, check and follow controls, and Changes' file disclosures, with facts newest first within
each history. Only the open view holds DOM and at most one file patch; no extra reader, timer or stored history.
A quiet disclosure shows the exact project start card of the current session, its byte size and omitted counts; no card means no row. Its text is fetched only when this view opens and mounted only when unfolded.

Its background work group is one list: existing shell rows (named by their parsed description when unique),
monitors, helpers, Faber's checks and followed pull requests. Quiet wrapping chips carry one state word each, with no
motion: running, passed, failed, stopped, "waiting for you", "no report yet" (a monitor or shell from an earlier reply
with nothing reported, neutral), or the helper's own words ("seems stuck" with what was seen, R174). Amber only for
failed, stuck or needs the person. Helper chips open the existing helper view; a running shell has Stop on its row and
its output behind a disclosure mounted only while open. Completed tool chips stay until their reply ends, then their
existing histories retain the evidence. A pull request that merged or closed leaves the list and shows under Saved
changes; a pending one reads "checks running". A shell reads the same state word as in Commands, and the last Stop ends every background call before it. Helpers keep their rows in the Projects thread (R161, R174). The thread
line counts the same running rows with the same state rule ("N things still running").

Known pull request numbers and unique observed head-hash prefixes in outputs or the "References in replies" group (its
own group, shown only when a reply has a reference, never under Saved changes) carry the existing follow's newest state.
Unknown or ambiguous references stay literal. Passing checks never claim a landing; merged is shown only when observed.
Closing the pane releases its output and reference elements.

A project turn that ended without a conclusion says "stopped without saying it finished" in its card and sidebar mark; the card keeps the recap and names unfinished plan steps in its detail line.

This plain line uses only the latest reply’s Faber checks and engine needs-you state, shared with the Running row
and done card. Failures, fixing, needed decisions and unfinished closing boxes stay amber with the column closed
at 720 px; the person’s Stop stays neutral. Saved counts include only engine-confirmed commits. When none of those
needs the person, it counts the work still running, not the work waiting or unreported. A followed pull request of an older reply that
fails or conflicts is amber in the list while the line, which reads the latest reply only, stays neutral. It also carries the
wait while Faber looks for changed files to check; full command names and results stay in the pane. Check endings retain their polite live announcement, in plain words in Projects,
with amber text and edge on failure.

When closing interrupts a column's width glide, the exit temporarily fixes its currently painted box in a manual native top layer, with no DOM reparenting. Ongoing parent grid reflow cannot pull the departing real content backwards; cancelling the exit restores ordinary layout without inline geometry.

- The unclean-exit home note includes when the unfinished run was detected and whether a panic was recorded, without its text.

The sidebar and running column use the shared state drawings with their existing words; the project working mark has an accessible label.
