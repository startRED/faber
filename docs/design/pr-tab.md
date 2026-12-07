# The PR tab

The first piece of board `5-17` ("F16"): a tab of a project conversation's work panel, between Changes and Terminal, shown
only while the conversation follows or followed a pull request (R200, [following](../product/following.md)). The tab
counts every check that failed on the commit following last read.

- Head: the repository (`owner/name`), "#412", its state ("open", "draft", "merged", "closed"), the title, and
  "head → base · n commits · n files".
- "Checks", with the count of failed ones: one row per check with its state and how long it ran. A failed one shows its
  own short words and "Prepare a fix", which adds a request to the conversation's box (the check's name, its words and
  its page) after anything the person already wrote there, for them to read and send. Nothing is sent by itself.
- "Comments": the pull request's comments and the reviews that have words, oldest first, at most 20: author, "review"
  when it is one, how long ago, the text, and "Reply", which adds the comment, quoted, to the box the same way, asking
  the AI to explain what it asks and whether to do it, and to change nothing yet: a stranger's comment is never an
  instruction. `gh pr view` gives no file and line for review comments, so none is shown yet.
- "Description", then the file count with "+120 −34", "View changes" (the Changes tab, when the copy has changes) and
  "Open on GitHub" (the address following holds, through `open_link`).
- "Merge into <base>": off unless checks ran and every one passed, GitHub says the pull request merges cleanly (`CLEAN`
  or `HAS_HOOKS`) and the repository allows a way of merging. When off, one line says why, in the order a person fixes
  it: no longer open, a draft, the failed checks by name, checks still running, no check has run yet (right after a
  push), a conflict, behind the base, held by a review or a branch rule, GitHub has not said yet, no way of merging
  allowed, or gh could not read how the repository merges (the rest of the tab still shows). With no checks at all,
  as in a repository without CI, it stays off and says so: Faber merges only tested commits, and the person can merge on
  GitHub. A second click on the same fix or reply does not add it to the box twice. A click asks once more, naming the repository, the base and the way ("a merge commit", "its commits squashed
  into one", "its commits rebased"; the first the repository allows, in that order), with the focus on the confirm
  button; Cancel and the end of a merge put the focus back on "Merge".

How it reads and merges:

- Every text is GitHub's, so untrusted: control marks are dropped, the title is one line of 300 characters, a comment
  2,000, the description 8,000, at most 50 checks; the screen shows them as text, never HTML.
- `pr_view` (person reach) answers the view kept in memory per pull request, or reads it now (`fresh`): when the tab
  opens, each minute while the window is shown and the tab open, when the follow line moves, and once 5 s after a read
  where GitHub had not yet said whether it merges. A read is one hidden, short-lived `gh pr view --json …` from Faber's
  neutral folder with the person's own gh login (no token passed), plus `gh repo view --json
  mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed` only when nothing else holds the merge back. Following's
  polls keep their own small field set and never fill the tab's view. Nothing is written to disk.
- `pr_merge` (person reach, no agent finds or sends it) reads the pull request again and refuses when the gate is closed,
  the commit is not the one the person saw or the way is not the one they confirmed, and then runs `gh pr merge <n>
  --repo <owner/name> --merge|--squash|--rebase --match-head-commit <commit>`: never `--delete-branch`, `--admin` or
  `--auto`. gh's own words come back on a refusal. Following then reads the pull request after 5 s, so its line ends as
  merged.
- Git modes (R83) are not built yet, so no mode forbids the person's merge; when they are, Safe is expected to keep this
  click as the person's ask.

Out of this piece: "Teste manual pendente" with "Abrir prévia", the "Suggestion · does not block" badges, check
annotations (GitHub does not give them reliably), and file and line of review comments.

Cost: no process while the tab is closed; open, one or two gh reads when it opens and each minute while the window is
shown. The kept views are a few KB per followed pull request, at most 32.
