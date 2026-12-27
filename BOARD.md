# Board

Built by `node scripts/tasks.mjs board` from the task list and git after every claim, release and landing; nobody
edits it. Updated 2026-12-27 19:39 UTC.

**1 doing · 15 landing · 4 next · 1 waiting**

## Doing

- **Search skills and servers beyond the list, with the checked ones first** (`open-search-with-a-seal`), Erick 43536, for 0 min

## Landing

- fix(chat): erase restore history when deleting a conversation ([#708](https://github.com/startRED/faber/pull/708)), queued 52 d ago
- feat(permissions): make native approval details readable ([#674](https://github.com/startRED/faber/pull/674)), queued 52 d ago
- ci: recognize checked script-test changes after a green base, queued 53 d ago
- docs(tasks): a small task for the three French first-run findings of the 1.0 gate, queued 54 d ago
- fix(ui): preserve the reading anchor through late resizes ([#603](https://github.com/startRED/faber/pull/603)), queued 55 d ago
- ci(deps): bump the actions group with 2 updates ([#493](https://github.com/startRED/faber/pull/493)), queued 57 d ago
- chore(scripts): a words-only base move lands a green batch, and the queue batches the ones a landing sends back ([#482](https://github.com/startRED/faber/pull/482)), queued 58 d ago
- fix: Faber opens in 8 s instead of 40 s with a long undo history, and no longer crashes at start (R481), queued 58 d ago
- fix(tooling): free a build cache whose command was killed, instead of holding it for a day ([#441](https://github.com/startRED/faber/pull/441)), queued 58 d ago
- ci: a stuck test job ends after 45 minutes instead of holding the queue for six hours, queued 60 d ago
- and 5 more

## Next

- **Eyes: the AI reads other windows as text, and as a picture only when needed** (`eyes-read-other-windows`), Named app control, claim by Erick 14656 gone stale
- **A finished reply reads as one header line, the answer, and one footer line** (`one-header-and-one-footer-per-reply`), Conversation, the line under an answer
- **Each project lists what needs you first, with one line of what it needs** (`needs-you-first-in-the-sidebar`), Sidebar, running column
- **A project shows one derived line of progress, and each plan step its state** (`project-progress-line`), Agent's plan and closing box

## Waiting on other tasks

- **A finished reply folds its work into one line, and failures stay open** (`fold-a-finished-reply`) waits on `one-header-and-one-footer-per-reply`

## Landed

- 2026-12-27: fix(browser): an agent's first look at the app waits for its screen
- 2026-12-27: fix(agents): reviews, plans and reads between agents stop refusing what is safe, and refusals say what to do
- 2026-12-27: fix(verify): the AI reads the error of a failed check, not the list that follows it
- 2026-12-27: fix(agents): the search of earlier conversations finds what is close
- 2026-12-27: fix(catalog): show recorded tool use and keep named guides in a full index
- 2026-12-27: fix(copies): a new conversation starts from the newest known version of the project
- 2026-12-27: fix(review): a reviewer reads the whole change and is offered no command that is always refused
- 2026-12-27: fix(update): a new version is offered the moment it is out, not when GitHub drops its old copy
- 2026-12-27: feat(settings): the test versions switch says how often they come and how much they download
- 2026-12-27: ci: the checks of a landing end sooner, and a landing does not prove the same files twice
