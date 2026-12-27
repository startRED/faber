# Workflow

How work is organised and lands: the lanes, lane claims, the fast lane and merge on green, the task queue, the process freeze, the direction check, the red base and the numbers given at landing.

## Lanes

Since 2026-11-06 (lean plan, D4) work runs in few lanes that finish:

- At most three lanes at a time, one per area (a row or heading of [product-map.md](../product-map.md)). No manager of
  leads and no conversations sending each other work: the owner, or the one session he names, writes the task list; a lane
  that finds a follow-up tells that session instead of writing a task.
- A lane ships each piece of its task as soon as it works ([land early](#land-early)) with `node scripts/ship.mjs`
  ([fast lane](landing.md#fast-lane)), checks it working in the app built from the base, and takes the next task
  (`node scripts/tasks.mjs next`) once the last piece landed. A lane blocked on another lane ships what it has, hands
  the rest over in a note and stops; it never sits waiting.
- Reviews follow the risk. A change to engine state, stored data, permissions, processes or security gets a review from a
  fresh session that did not write it: the other vendor when it is available, the same vendor in a new read-only session
  when its quota is poor (R146); security changes get two. Words, docs, tests and screen-only changes ship on their proofs.
  A change a person sees is also walked as a newcomer and a heavy user, and checked against the taste cards
  ([product-rules.md](../product-rules.md)).

## Land early

Since 2026-12-26 (R631) work reaches `dev` the moment it is ready. `ship.mjs` takes about a minute and a quarter; what kept work out
was waiting. An update fix of 170 lines stood finished for 20 minutes behind a hosted installer proof that guards the release.

- **A piece** is the smallest change that leaves the app whole and has its test: a fix, one function with its caller, one control, a
  move without a change in behaviour. Most have under 200 changed lines. No number is a goal: a change that cannot be cut stays whole.
- **A big change** lands as a row of pieces: first what others build on, last the control a person sees. Until then the new path is
  reached by its tests alone, and nothing on screen speaks of it. Never collect days of work on a branch to land it at once.
- **What it waits for:** the proofs `ship.mjs` runs and, when the risk asks for one, the review of that piece. Ask for the review
  while the proofs run; a small piece is read in minutes.
- **What it does not wait for:** CI, the pieces after it, and the hosted proofs of what people install (`check/installer-<n>`,
  `check/edition-<n>`). Those start with the landing and hold the release, which stays a draft until they pass.
- **No pull request** for our own work: it adds a queue to the same proofs. Pull requests are for people from outside.

## Lane claims

Lanes that run at once (R128) say first what they will change (R154). A worktree on a branch writes `.faber-lane` at its
root before it touches a file; git ignores the file:

```text
area: Settings screen
own: ui/Settings.tsx
own: src/engine/
share: ui/locales/
```

`area` is a row or heading of [product-map.md](../product-map.md), or `none` for work no person sees. `own` is the lane's
alone; `share` is a file several lanes may append to, such as the locales or the decisions. A path claims itself and
everything under it. `npm run proof` (`node scripts/lanes.mjs` alone) stops when a changed file is not claimed, when
an area is not in the map, or when a claim overlaps another worktree's (two `share` claims may). The main checkout (the
lead session, CI) and detached worktrees (Faber's own missions, test workspaces) need no claim. A lane deletes its claim
once its last commit is on `dev`; a claim nobody saved for a day is stale and ignored. Claims live on one PC:
a lane on another machine is not seen.

## Merge on green

The [fast lane](landing.md#fast-lane) is how work lands; [merge on green](landing.md#merge-on-green) explains the queue
that finishes the pull requests queued before it.

## Task queue

A session that shipped a task and saw it working takes the next one by itself, without asking, the way it does when the owner says "I am
going to sleep, keep going" (R185). The list is `docs/tasks/`: one file per task, `<order>-<name>.md`, lowest order
first, with a `# Title` line and the brief a fresh session needs. One file each means adding, reordering or finishing a
task never touches another's lines. The owner decides what goes there, directly or through the session he names; the list holds
at most 15 tasks (R489), and a session that finds a follow-up tells that session instead of writing a task file.

`node scripts/tasks.mjs next` reads the list on `origin/dev` and claims the first free task by creating the
branch `claim/<name>` on GitHub. A push without force fails when that branch is already there, so two sessions never
get the same task, whatever PC they run on. The claim is a commit of its own whose message says who holds it and since
when; one older than a day is stale, and the next session takes it over (the same day as lane claims). The session
works on a branch named after the task, and its pull request deletes the task's file, so the task is gone once it lands;
the next `next` deletes the claims of tasks that left the list. A task whose `Depends:` line names a task still on
the list waits: `next` skips it. `list` shows who holds what and what waits, `release <name>` gives a task back. CI never runs on `claim/` branches. `node scripts/pace.mjs` prints, for the last day and week, the pull requests landed with their size and time to land, the queue rounds green, red and cancelled with the three checks that failed most by chance (`flaky: <check> ×<n>`, a check that failed and later passed on the same pull request head), and the free tasks.

A task is one feature or fix with its tests. Its file names the area, the files, what done looks like and the tasks it
depends on. A task that needs much more than 1,000 changed lines is split into tasks that land one after another.

New task files go in through a pull request and `land.mjs`, which batches them on top of the pull requests already queued,
never as a plain push to `queue/<name>`: each landing moves the base, and today every queued commit is then checked
again from the start (task 000 changes that for moves of words only).

A session asks the owner only what is the owner's to decide (direction, taste, money), in one short card, and takes the
next task while the question waits. It stops when `next` says no task is free.

## Process freeze

Until 2026-11-14 (R489) the process machinery changes only to fix a red base or a landing that is blocked:
`scripts/land.mjs`, `scripts/tasks.mjs`, `scripts/pace.mjs` and `.github/`. The W9 audit
(`reports/reforma/workflow-audit.md` outside the repository) found 38% of the commits since 10-24 spent on that machinery,
task files and CI, and 124 task files written in one day while 122 waited. A change it does need names the red run or the
blocked pull request in its body. On 2026-11-05 the owner let the lean plan
(`docs/superpowers/plans/2026-11-05-lean-faber.md`) change it, since that plan removes machinery; the fast lane is its first step.
On 2026-11-07 the owner explicitly authorized Git-efficiency improvements to Faber's own delivery and CI, as well as
the portable project workflow Faber runs on other people's computers. This permits the shared-object delivery and
independent shared-base proofs documented in [landing](landing.md#fast-lane); unrelated process changes remain frozen.

## Board

[BOARD.md on the branch `board`](https://github.com/startRED/faber/blob/board/BOARD.md) shows in one page what is being
done (fresh claims, with who and for how long), what is landing (queue branches), what comes next (free tasks, in
order), what waits on another task and the last ten landings. `node scripts/tasks.mjs board` builds it from the same
state `next` reads, and nobody writes it by hand. `next` and `release` publish it after a claim or a release, and
the land job publishes it after each landing of a pull request (`land.mjs --land`). A landing by
[`ship.mjs`](landing.md#fast-lane), how work lands today, does not publish it, so the page can be far out of date; nothing
public links to it. Each list stops at ten rows, so the page stays a few KB long however long
the queue grows. It is the only file of a branch that holds one commit with no parent: publishing replaces it whole and
never conflicts with anything, and CI never runs on that branch. Sessions read `next` and `list`, not the board.

## Direction check

Rules become tests and the queue keeps sessions busy, but nothing else asks whether the work still heads where
[docs/product/](../product/README.md) says (R243). `node scripts/direction.mjs` asks a fresh read-only Codex session
(`gpt-6.1-sol`, `codex exec -s read-only`, nothing kept) to read the product pages, the product map with its "Known
incoherences", the decisions and every queued task, and answer three questions: which goals have no feature yet, which
features drift from their goal, and which queued tasks no longer serve one. Every finding names the page or decision it
rests on, and the report says what it could not judge.

It writes `docs/tasks/proposed/REPORT.md` and one proposed task per gap in the task format, each marked as a proposal;
git ignores the folder, and the queue never reads it. It queues nothing: the owner or the lead session picks a proposal
by giving it an order and moving it into `docs/tasks/`, and drops a task the report flags only after checking it. A new
run replaces its own proposals and keeps any other draft there. `--prompt` prints the question without running Codex.

The lead session runs it once a week, and any session runs it before stopping when `tasks.mjs next` says no task is
free. A run reads about 300 KB of pages, so it costs one long Codex turn of quota and nothing on the PC.

## Red base

A commit pushed onto a red `dev` waits behind the failure, and `main` cannot follow it (R127); on 2026-10-16 a
macOS-only check kept it red for three hours while ten commits landed on top. So the red base shows before a push
(R164). `scripts/base.mjs` asks GitHub through `gh` for the newest finished push or dispatched run of `ci.yml` on `dev`
(cancelled runs say nothing). A red run stops nobody once its `gate` passed (only a job after it failed, such as moving `main`) or
once every red commit since the last pass was reverted: the tree is back to a checked one. A complete, successful queue check on the current base tip also clears an older red run;
an incomplete check or a failed run on that tip does not. When red, it reads the runner's `FAIL` lines and compiler errors from its failed log,
each with its job, or the failed jobs and steps when the log names none. It keeps the answer three minutes in the shared
git folder (`.git/faber-base.json`). `npm run proof` outside CI (through `scripts/lanes.mjs`) prints those lines and
writes the `pre-push` hook unless the person has a hook of their own. The hook refuses a push to
`dev` while it is red, or one that carries a number placeholder; `FABER_PUSH_ON_RED=1 git push` pushes the fix,
and a push to any other branch only prints the warning. Offline, signed out, or without Node or `gh`, it says nothing and
refuses nothing: it is a warning light, not a gate.

Local proofs and CI run on Windows, but the hosted machine is not the PC. A check that measures text or pixels
measures the glyphs (`Range.getBoundingClientRect()`), never the box that holds them, waits for `document.fonts.ready`,
and keeps a margin wide enough for another machine's font rendering; the bound and the worst value seen on the PC go in
its comment.

## Owed work

A lane fixes what it queued before it starts something new (R466). On 2026-10-28 one lane had six pull requests whose
queue runs had failed since 2026-10-25 (a macOS compile error, a broken test, lints) and kept building new work on top
of them for three days, so none of it could land; the red `queue` status had woken it, and nothing held it. Each
`land.mjs` run on a PC records the pull request in the worktree's own git folder (`faber-queued.json`, beside its
`HEAD`). A recorded pull request that is still open is owed while its `queue` status is red, or missing because it was
pushed after queueing and not queued again; one that landed or was closed is forgotten. While one is owed, `npm run proof`
prints it, `node scripts/tasks.mjs next` gives no task, `land.mjs` queues no other pull request, and the `pre-push`
hook refuses a push of any branch but the owed pull requests' own (deleting a branch always goes through).
`FABER_IGNORE_OWED=1` goes past it for work an owed pull request waits on. Like the red base, offline or without `gh`
it refuses nothing (`scripts/owed.mjs`).

## Numbers

Decision numbers (`docs/decisions.md`) and what's-new ids (`notes.<id>.<kind>`) are given when a change lands, never in
a branch (R164, R179): lanes that each took "the next one" collided at every merge, and lanes that each appended to the
end of the decisions table and of the five locales' entries conflicted at every merge. On 2026-10-16 and 17 that loop
(merge the base in, wait for CI, find the base moved again) cost 590 session-minutes, more than any other step.

Since R557 a decision row is only for a direction the owner chose or a rule that changes what a person gets, and
what's-new entries are written once a week ([whats-new](whats-new.md)), so most changes carry neither.

So a branch never touches those shared lines. Its entry and its decision rows go in a file of its own,
`docs/next/<branch>.json` (a branch named `a/b` writes `a-b.json`):

```json
{
  "notes": { "better": { "en": "…", "pt-BR": "…", "es": "…", "fr": "…", "de": "…" } },
  "decisions": ["| <placeholder> | 2026-10-17 | The decision. | AI |"]
}
```

`notes` holds an entry per kind it names, each with an id of its own and a text in every language of `ui/locales/`,
each written by hand. A row of `decisions` is written like the table's, with `R-next` for its number. Elsewhere the
branch writes `R-next` for its decision (`R-next` for a second) in every place that refers to it, the pull request
title included. Quoted in backticks the placeholders are only words, as here. Two branches then conflict only where they
change the same lines for real.

`node scripts/land.mjs <pull request>` lands it: it squashes the pull request onto the newest `dev` with
`git merge-tree` (the working tree is never touched) and names the commit after the title and number. In a throwaway
worktree, `node scripts/numbers.mjs assign --amend` folds the fragment in after the last entry of each locale and the
last row of the table, and every placeholder, the commit message's too, takes the next free number after that base. The
numbered commit goes to `queue/pr-<number>`, where the queue checks that very commit (R162), so the base and the
required `gate` (R173) only ever see checked commits. Its land job, one landing at a time, moves the pull
request's branch to the landed commit, from the head that was squashed only (the commit's `Pull-request-head` line),
and then `dev`, so GitHub shows the pull request merged (one atomic push of both closed #64 instead); a base
that refuses puts the branch back; a later push, a close or another target stops the
landing, and `land.mjs` replaces a queued commit only when nothing newer was queued meanwhile. Two decision rows that
share a placeholder stop the numbering. When `dev` moved during the checks, the land job runs
`land.mjs --head` again on the new base instead of a rebase, whose numbers would collide, and the queue checks it again.
A green check is not thrown away when the base moved elsewhere (W9 audit, 2026-10-31: 43% of queue runs were green
checks cancelled by their own re-queue, and `queue/pr-470` looped 23 times in 11 hours). When no file the batch changes
was changed on the base meanwhile, its squash applies cleanly on the new base, its own files come out byte for byte as
checked, no workflow is involved, and numbers taken on the base meet none the batch took, the land job puts it on the
base as it is, then starts one full check of `dev` (`workflow_dispatch`) instead of moving `main`; the `main`
job moves `main` once that check is green. The daily preview reads from `main` (R591). While `main` waits behind the base for
such a check, every landing starts one too instead of moving `main`, since a later batch's own check may not cover the
whole tree. Pending checks of the base replace each
other, so one run covers every landing made meanwhile. Two changes that are each green but break together show as a red
base (`scripts/base.mjs` reads these runs too) and never reach `main`. Another exception: when the base moved by words only (no suite reads them, the rule CI skips every suite by;
`docs/decisions.md` and `docs/next/` left out, since numbers are taken there), the green batch is put on the new base as it
is and lands at once, provided every file that then differs from the tree CI checked is words too and the docs check
passes. A task file landing meanwhile no longer sends every queued pull request back to the start.
GitHub refuses the workflow's own token any push of a commit that changes a file in `.github/workflows`, so such a
landing ends on the PC: once its gate is green, the land job fails with that reason, and `land.mjs <number> --finish`
makes the same atomic push with the person's own sign-in, after checking the gate passed and the pull request is still
at the squashed head; a base that moved by words or files it does not touch takes it as checked, as in the land job. `--dry-run` shows the commit it would queue and pushes nothing. A fragment that cannot fold stops `land.mjs` with its
reasons, and `scripts/numbers.test.mjs` checks every waiting fragment wherever the lints run.
It also fails on a decision number used twice, and on any placeholder or fragment left when CI runs on `dev` or
`main`; the `pre-push` hook refuses the same before it leaves the PC. The older form, `notes.next.<kind>` written
straight into the locales and `node scripts/numbers.mjs assign` run on the branch, still works.

A pull request never lands with `gh pr merge` (R173 is amended): GitHub would squash the placeholders onto
`dev` unnumbered, and the base's check would fail.

The shared docs merge themselves too (R184). Two lanes that each add a row, a line or a paragraph at the same place of
`docs/product-map.md`, a `docs/design/` page or any other `.md` file conflict in plain git, though both additions belong. So
`land.mjs` squashes with `merge.conflictStyle=diff3` and settles each conflict in which neither side changed a line the
base had: the base's new lines first, then the pull request's (`insertions` in `scripts/land.mjs`). When one complete
added block is already contained in the other's whole lines, it is kept once with the surrounding additions intact.
Anything else stops
the landing with its files: a conflict in code, a file one side deleted, or a line both sides changed, which is a real
disagreement for the lane to settle. The squash is checked like any other, the product-map check of `tests/node/projects/guide.test.ts` included. A
conflict that GitHub shows on a pull request in those files alone needs nothing: the landing settles it.

## Real-use check

`node scripts/real-use.mjs` (`--days`, `--data`) reads the conversations Faber saved on this PC, with no token, no CLI
and nothing written: Auto starts nobody judged, each sentence Faber refused a call or stopped a helper with (ids masked),
and failed steps by tool name. `--check` exits 1 when most project starts were unjudged or a refusal listed in `FIXED`
comes back after its fix date. Run it after a week of use; a fixed bug adds its sentence to `FIXED`.
