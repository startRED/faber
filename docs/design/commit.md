# Saving a commit from Changes

In a short window the files and the diff keep at least 180 px and the whole Changes view scrolls down to the commit box,
so a file row is in sight and both buttons can be reached at the window's minimum, 720x480 (`tests/ui/changes.check.ts`).

The local half of board `5-19`, in the Changes tab of a project conversation with a separate copy (see [running](running.md)).

- Each file Git can commit has a real check box
  named with its path (all start included); a file already saved in a commit has none. Beside the diff's name a segmented control,
  "This request" | "Everything since <base>" (the copy's real base name, `main` when unknown), only changes what the diff
  shows; the list says so under its count; ticks never move with it. The AI review sits in the diff's more menu ("Ask the AI to review",
  "Ask the AI for a security review"), never beside the list. "This request" reads the last reply's saved changes
  (`answer_changes`, `answer_change_patch`, a page of lines at a time); "Everything since" is the view above. In a diff
  each block's bar says its lines ("Lines 41–43", the function Git prints) and offers "Comment on this block", which puts the block
  (file, lines, its diff, at most 200 lines) in the message field the way a part picked in the browser comes in, and says
  when no message field took it. The footer counts the included files with their totals. The box shows with the list and asks the cheapest allowed model when it first shows (counted as a title in the ledger) for a draft from the
  chosen files' counts, a 6 KiB piece of their diff and the repository's last subjects, in their language; it is a
  draft the person edits (the "written by the AI" tag goes with the first edit), "Write again" asks again, and with no
  AI the box is empty and says so. What is in the box (the message, the draft's tag, a draft still being written and the unticked
  files) is kept per conversation while the app runs, in memory only (the last 50), so leaving the tab loses nothing; on return
  the AI is asked again only where there is no message of the person's and no draft for what is there now: the files
  ticked, their counts and the last reply. An untouched draft from before that is taken out while the new one is written. A save clears it,
  and a path that leaves the changed list is forgotten. Words in either field are a message; with only the details, their first line is the title. "Save local commit" stages exactly the
  ticked files and commits them on the conversation's own branch with the person's git identity, the repository's own
  hooks and a 3 minute limit; it never uses `--no-verify` or `--amend` and never pushes ("Only on this computer."). A
  failed hook, a missing identity, a changed list or a running reply are said in the person's words and the box keeps
  its text. A save that a check, Git or the time limit stopped says that nothing was saved and Git is as it was, and to ask the AI. After a save the list is read again, saved files lose their boxes, and the conversation's work log gets one
  quiet line. The commands are `commit_files`, `commit_message` and `commit_local`, reach `person`: an agent neither finds
  nor sends them, and the engine checks every path against the changed list it computes itself (`src/projects/changes/commit.ts`).
  Only when the copy has a remote on GitHub (`commit_github`: a GitHub host or an SSH alias), "Review the send to GitHub" (Ctrl+Enter in the title or the details too) asks the conversation's AI to prepare the pull request for the branch and to wait for the person's go-ahead; the commit box itself never pushes. Out of this: undoing one block.

- **Bring the work to the project's folder** (R645). Without a GitHub to send to, and with nothing left to save, the foot of the tab says
  how many saved commits the branch open in the project's folder lacks (`commit_waiting`) and offers "Bring to the project's
  folder" (`commit_bring`, `src/projects/changes/bring.ts`, both reach `person`). It is a `git merge` as the person would do it: moved on when the branch can just
  move on, else a merge commit in their name, their hooks on, no push. Whether the two fit is known first (`git merge-tree`),
  so a conflict names its files with nothing touched. Files not saved in the copy, a merge under way, a lock, a `filter.*` of the repository's own settings,
  their unsaved change to a file it would write, a file git ignores that it would replace, or another branch open there than the one shown refuse it too. A `merge.*.driver` of those settings never starts: its files count as a conflict. A
  merge a hook or the time limit stops is taken back with `merge --abort`; if that fails the message says the folder needs a look.
  Outside Full access the AI cannot write that Git data, so its start card names both buttons as the person's last step (`COPY_GIT` in `src/store/project_rules.ts`).

How a save stays safe:

- A file with staged and unstaged changes at once is refused, by name, before anything is staged: `git add` would overwrite what the
  person staged. Files staged whole are committed as they are; the person's other staged files stay out (`--only`).
- When a save fails (a hook, a time out, a git that would not start) what it staged is put back with a limit of its own (20 s), so
  a spent save limit cannot stop the reset. If that fails too, the message says some files may still be staged. After a time
  out the whole git process tree is stopped (job object; releasing a live child is never done, so the stop is retried). A lock file (`index.lock`) is never removed: it may be
  the person's own live git. One present before the save, or after a kill, is named in the message and the person decides.
- A commit that ran out of time is a saved commit when `HEAD` moved and `git show --name-only HEAD` holds exactly the chosen files
  (a slow post-commit hook): the save compares `HEAD` with what it was before. When git cannot say, the message is "it may have
  been saved" (`error.commit.unsure`) and nothing is put back. Only the deadline says "took too long" (`GitError::Timeout`); any other git failure says what git said.
- Trade-off, on purpose: the repository's hooks (`.git/hooks`) run as they do for the person, because a commit that skips them is
  not the commit they know. What the repository's own `.git/config` declares is off for this click, as for every other git call
  Faber makes: `hook.*` hooks and `filter.*` drivers (an agent can write that file). Global and system config is not read by
  that rule, so a filter the person installed for themselves (git-lfs through `git lfs install`) keeps working. A filter
  written in the repository's own config (`git lfs install --local`) is off, and its files are committed as they are.
- A save starts only when no answer, check or helper works in the conversation (a dev server the AI left running does not count).
  While it runs the conversation counts as busy (`committing`): a message sent meanwhile waits in the queue and goes out when the
  save returns (also when it fails), and a rewind is refused. So an answer cannot edit the ticked files under it. Clearing the
  mark on a panic holds in dev and test builds only; a release build aborts on panic.
- A failed read of the committable files (git did not answer in time, or too many to list) is an error the box shows
  (`error.commit.read`), never "nothing to commit".
  The "Saved commit" line stays on screen when the save empties the list.
