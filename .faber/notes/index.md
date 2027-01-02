# The map of Faber

One note for each part. It names the files of the part, the parts it depends on, its pages, its checks and its decisions. Open the note of what your task touches, then the one or two it points to. Facts stand in the pages; a note only leads there.

| Note | Read it when |
| :-- | :-- |
| [conversations](conversations.md) | Changing what is sent, the queue, a turn, a branch, search or a folder of chats |
| [keep-going](keep-going.md) | Changing what Faber does by itself after a turn: waits, a list, work that was cut |
| [drivers](drivers.md) | Changing how Claude Code, Codex or Antigravity is started, read, signed in or updated |
| [auto](auto.md) | Changing which AI answers, quota readings, usage or cost |
| [local-models](local-models.md) | Changing models that run on the person's PC |
| [permissions](permissions.md) | Changing what an AI may do, a card that asks, or trust in a project |
| [checks](checks.md) | Changing the plan, the project's checks, reviews, proof or the closing box |
| [helpers](helpers.md) | Changing helpers, conversations an agent starts, or the team on screen |
| [projects](projects.md) | Changing the project page, its limits, its card, its terminal or its running app |
| [changes](changes.md) | Changing the Changes tab, commits, pull requests, going back or separate copies |
| [memory](memory.md) | Changing notes, lessons, instructions, guides or the project map |
| [catalog](catalog.md) | Changing skills, tool servers, kits or what a session gets of them |
| [browser](browser.md) | Changing Faber's browser, or control of apps and of the computer |
| [answers](answers.md) | Changing how a reply, its work log, its drawings or its media look |
| [composer](composer.md) | Changing the message box, attachments, voice or drafts |
| [screen](screen.md) | Changing the sidebar, the homes, Settings, the look, the words or the first run |
| [desktop](desktop.md) | Changing the window, the installer, updates, the data folder or the command line |
| [engine](engine.md) | Adding a command, an event, a stored field or a module, or changing processes and memory |
| [development](development.md) | Proving, landing or releasing a change, or changing the tools that do it |
| [product](product.md) | Changing the scope or direction, or looking for what was decided and why |

## Keeping it true

- A change updates the note of its part in the same commit when it adds, moves or removes a file named there, a page or a decision.
- A new screen file, engine module or page has a home in at least one note, and a page has one row in one note. `npm run docs` fails otherwise.
- A note says where things are and what depends on what. How a thing works stands in its page, and the code says the rest.
