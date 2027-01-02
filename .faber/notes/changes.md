# Changes and Git

What an answer did to the person's files: see it, take it back, save it as a commit, or follow its pull request. Work that runs at the same time happens in separate copies.

## Code

- `src/engine/changes.ts`, `src/projects/changes.ts`: what a turn or a conversation changed.
- `src/engine/rewind.ts`, `src/projects/rewind.ts`, `ui/Rewind.tsx`: a private point before each turn, and going back to it.
- `src/engine/copies.ts`, `src/projects/project/copy.ts`: the separate copy of a conversation. `src/engine/copies/sweep.ts` removes the ones nobody needs.
- `src/engine/commits.ts`, `src/engine/commit.ts`, `ui/CommitBox.tsx`: a commit from the files the person ticked.
- `src/engine/pulls.ts`, `src/engine/pr_watch.ts`, `src/engine/pr_view.ts`, `src/core/follow.ts`, `ui/PrTab.tsx`: the pull request a conversation follows.
- `src/host/git.ts`, `src/projects/project/git.ts`: the one place that starts Git, and how a project uses it.
- `ui/Changes.tsx`, `ui/AnswerChanges.tsx`, `ui/FileView.tsx`: the Changes tab, the files of one answer and a file at a line.

## Depends on

- [projects](projects.md): each project says how far Git may go by itself.
- [permissions](permissions.md): a force push or a deleted branch is never allowed.
- checks: reads the same list of changed files.

## Careful

- A copy may hold work nobody saved. Look at it before it is removed, and never through a link: other copies share folders by links.

## Pages

| Page | Read it when |
| :-- | :-- |
| [git-workflow](../../docs/product/git-workflow.md) | Portable Git housekeeping, separate-copy reuse, dependency caches and project checks |
| [commit](../../docs/design/commit.md) | Changes tab: tick files, compare "This request" with "Everything since", comment on a block, save a local commit |
| [pr-tab](../../docs/design/pr-tab.md) | PR tab: the followed pull request's checks, comments and description, a fix or reply as a request, and the person's gated merge |
| [rewind](../../docs/design/rewind.md) | The message menu's Go back, Redo and recovery confirmation, file preview and saved-message notice |
| [answer-review](../../docs/design/answer-review.md) | Per-answer saved file comparisons, paging, loading and read failures; shared restore history |

## Checks

`tests/node/engine/rewind.test.ts`, `tests/node/engine/copies.test.ts`, `tests/node/engine/commits.test.ts`, `tests/ui/changes.check.ts`, `tests/ui/pr-tab.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R83: three git modes; destructive git always blocked.
- R560: native worktrees, housekeeping and safe copy cleanup.
- R600: copies share build folders and trim idle ones.
- R637: copies start at newest known branch commit.
- R645: without GitHub, one button merges saved work.
