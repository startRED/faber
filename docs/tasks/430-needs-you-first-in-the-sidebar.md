# Each project lists what needs you first, with one line of what it needs

Area: Sidebar, running column
Files: ui/Sidebar.tsx, ui/running.ts, ui/Running.tsx, ui/styles.css, ui/locales/, tests/ui/, docs/design/sidebar.md, docs/design/running.md, docs/product-map.md
Depends: none
Size: about 600 changed lines

Why: the owner's ask of 2026-11-28: manage tasks better than Claude Projects, whose thread panel groups work under
"Waiting for you" and "In progress", each with one sentence of what it needs. The owner chose (same day) to do this
inside the existing sidebar and running column, not as a new screen (R521: never a missions screen). T3 Code's sidebar
does the same as an inbox (needs you beats running beats done, unread dot, child threads under their parent). Today a
project's tail says "{m} needs you", but its rows stay in date order with no state, so the person opens rows to find
which one asks and what.

Build:

- Inside an expanded project, after Pinned: a "Needs you" group, then "Working", then the existing date groups. A row
  moves between groups through the existing list motion, keeping its DOM (no jump under the pointer: a row being
  hovered or focused waits until the pointer or focus leaves).
- A row in "Needs you" shows under its title one line of what it needs, from what the engine already has: the open
  question's header, the permission card's action, a plan to approve, a quota stop, or a child's blocked return
  (`waitWords`). One line, cut in the middle, in the third ink; amber stays with words, never alone.
- A row in "Working" shows its state word ("Working", "Waiting on 2") and time, as the running column does.
- A conversation an agent started stays under its starter; the starter takes the loudest state of its family, so a
  child that needs the person lifts its parent into "Needs you" with the child's line.
- The running column uses the same ordering and the same one-line reason, from one shared function in `running.ts`.
- Chat keeps its current list; groups appear only in Projects.

Leave out: a new screen, a project overview page, settle or snooze actions, notifications.

Done: screen checks that fail today: a project with one conversation asking a question, one working and one done
lists them in that order with the question's header on the first row; answering moves it out of "Needs you" without
moving the hovered row; a child's question lifts its parent. 720 px and the longest language fit. Every locale by
hand. Visual critique (R172). No new timer, poll or stored state: the order is derived from the existing summaries.
