# Board

Built by `node scripts/tasks.mjs board` from the task list and git after every claim, release and landing; nobody
edits it. Updated 2026-11-29 01:46 UTC.

**1 doing · 15 landing · 4 next · 1 waiting**

## Doing

- **Search skills and servers beyond the list, with the checked ones first** (`open-search-with-a-seal`), Erick 13288, for 19 h

## Landing

- fix(chat): erase restore history when deleting a conversation ([#708](https://github.com/startRED/faber/pull/708)), queued 23 d ago
- feat(permissions): make native approval details readable ([#674](https://github.com/startRED/faber/pull/674)), queued 23 d ago
- ci: recognize checked script-test changes after a green base, queued 24 d ago
- docs(tasks): a small task for the three French first-run findings of the 1.0 gate, queued 25 d ago
- fix(ui): preserve the reading anchor through late resizes ([#603](https://github.com/startRED/faber/pull/603)), queued 26 d ago
- ci(deps): bump the actions group with 2 updates ([#493](https://github.com/startRED/faber/pull/493)), queued 28 d ago
- chore(scripts): a words-only base move lands a green batch, and the queue batches the ones a landing sends back ([#482](https://github.com/startRED/faber/pull/482)), queued 29 d ago
- fix: Faber opens in 8 s instead of 40 s with a long undo history, and no longer crashes at start (R481), queued 29 d ago
- fix(tooling): free a build cache whose command was killed, instead of holding it for a day ([#441](https://github.com/startRED/faber/pull/441)), queued 29 d ago
- ci: a stuck test job ends after 45 minutes instead of holding the queue for six hours, queued 31 d ago
- and 5 more

## Next

- **Eyes: the AI reads other windows as text, and as a picture only when needed** (`eyes-read-other-windows`), Named app control
- **A finished reply reads as one header line, the answer, and one footer line** (`one-header-and-one-footer-per-reply`), Conversation, the line under an answer
- **Each project lists what needs you first, with one line of what it needs** (`needs-you-first-in-the-sidebar`), Sidebar, running column
- **A project shows one derived line of progress, and each plan step its state** (`project-progress-line`), Agent's plan and closing box

## Waiting on other tasks

- **A finished reply folds its work into one line, and failures stay open** (`fold-a-finished-reply`) waits on `one-header-and-one-footer-per-reply`

## Landed

- 2026-11-29: revert: feat(helpers): Antigravity reads, advises and reviews for the team
- 2026-11-28: fix(projects): route delegated work through the shared start command
- 2026-11-28: feat(helpers): Antigravity reads, advises and reviews for the team
- 2026-11-28: fix(storage): gate background_thread on Windows and macOS for Linux builds
- 2026-11-28: fix: limit closing requests for small plans
- 2026-11-28: feat(catalog): on-demand skill selection with frozen usage profiles and turn hints
- 2026-11-28: feat(projects): mark picture changes and select a region
- 2026-11-28: fix(browser): match a picture's exact name on macOS too
- 2026-11-28: docs(tasks): queue readable replies and needs-you-first ([#737](https://github.com/startRED/faber/pull/737))
- 2026-11-28: revert: feat(projects): mark picture changes and select a region
