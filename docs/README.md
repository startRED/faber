# Faber's documents

Start at [the map of Faber](../.faber/notes/index.md): one note for each part of the app, with its files, the parts it depends on, its
pages, its checks and its decisions. Open the note of what your task touches, then only the pages it names. Faber draws the same
map on screen (the project's ⋯ menu), and Obsidian or any editor opens it as it is.

## Where a fact lives

One fact stands in one place, and the rest link to it. When two places disagree, the one higher in this table wins; fix the other in the
same commit or name it in the commit body.

| Place | Holds |
| :-- | :-- |
| [AGENTS.md](../AGENTS.md) | The rules of every session: order of work, proof commands, commits |
| [decisions.md](decisions.md) | The directions the owner chose, by R-number. Search it, never read it whole |
| [product/](product/README.md) | What Faber is and how each part is meant to work |
| [design/](design/README.md) | What a person sees, one page for each screen or behaviour |
| [dev/](dev/workflow.md) | How a change is made, proved and released |
| [product-map.md](product-map.md) | Every word, screen, setting, stored value and command that exists. Search it before adding one |
| [src/README.md](../src/README.md) | How the engine's code is laid out, and how to add to it |
| [.faber/notes/](../.faber/notes/index.md) | Which files, pages, checks and decisions belong to each part, and how the parts depend on each other |
| [ideas/](ideas/README.md), [tasks/](tasks/README.md) | What may come next, and what was picked |
| `.faber/decisions.md` | Choices an AI made in its own work, kept for the next session. Never above the rows here |

## Rules for a page

- A page describes Faber as it is now: a change updates its page, and the note when a file, page or decision came or went, in its own commit.
- It answers one kind of question and is read whole. Past 240 lines or 20,000 bytes it splits by topic.
- It has one row in one note, which says when to read it.
- `npm run docs` checks all of this: size, rows, links and `#anchors`, files a note names, and that every screen file and engine module has a note.

## History

[history/](history/) is never a source for how Faber works today: dated specs, plans, research and reports, and the decisions no longer in
force ([history/decisions.md](history/decisions.md)). Only what a page or a task still cites stays there; the other 208 files left on
2027-01-02 and are read with `git show a6aa5dd95:docs/history/<path>`. A search skips it (`.ignore`); name the path to read it. A new spec or plan goes to
`superpowers/specs` or `superpowers/plans` with the date in its name and a `Status:` line at the top. Once it ships or is dropped it moves
to `history/` with `git mv`, its behaviour already in the page it belongs to.
