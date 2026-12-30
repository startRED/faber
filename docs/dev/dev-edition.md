# Faber Dev

The owner's own copy of Faber for trying what landed, next to the installed Faber, and, live, what an AI is still working on
(`scripts/dev-edition.mjs`).

## What it is

- **A separate program.** It is built from the newest `dev` commit, which CI lets in only when every system is
  green, in its own clone of the repository (never the working checkout). A build that fails keeps the last working
  version. It runs from that clone with its own Electron.
- **A new person at every start.** Each start gets a new, empty session folder for both Faber's data (`FABER_DATA_DIR`)
  and the page's browser profile, which lives in it, so it opens on the first-run screen with no
  conversation, project or local storage from before; older sessions are deleted. As in tests, it never updates itself,
  never registers to start with Windows and never holds the single-instance lock, so it runs next to the installed
  Faber. The AIs are the real CLIs with their own sign-in; nothing reads or copies it.
- **A hub page.** Changes by day (the what's-new lines in Portuguese, then the `feat`, `fix` and `perf` commits, then the
  rest folded), and the main screens of the built version, photographed by `scripts/shots.mjs`.

## Commands

All in `FABER_DEV_HOME` (default `F:\Apps\FaberDev`): `src` (the clone and its build), `data`, `hub`, `live`.

```bash
node scripts/dev-edition.mjs install
```

builds it, writes the hub page and puts four shortcuts on the desktop:

- **Faber ao vivo** (`live`): [on the real data](#live-on-the-real-data).
- **Faber Dev** (`start`): opens it as a new person, then looks for a newer green build in the background at idle
  priority; that build is used from the next start.
- **Faber Dev continuar** (`start --keep`): reopens the newest session instead.
- **Faber Dev novidades** (`hub`): refreshes and opens the hub page.

`update --force` builds again even when nothing new landed. The shortcuts run the copy in `FABER_DEV_HOME`, which each
update replaces with the one from the clone.

## Live, on the real data

```bash
node scripts/dev-edition.mjs live            # shortcut "Faber ao vivo"
node scripts/dev-edition.mjs show [folder]   # the AI's part: this checkout by default
node scripts/dev-edition.mjs show --base     # back to the landed screen
```

`live` opens the newest landed Faber on the person's own data folder: their conversations, projects and settings, for daily
use in place of the installed one. Both may not have that data open, so it builds first, asks the person to quit the installed
Faber and opens once they did. Going back is quitting it and opening the installed one. It never updates itself while open
(each start does) and leaves the start with Windows as it is.

`show` builds the screen of a checkout nobody landed and puts it in that open window, again after each change, while answers
keep running: only the page reloads. A state that does not build leaves the last screen up. It runs until `--base`, another
`show` or the app's end, so an AI starts it in the background. Opening the shortcut again also goes back to the landed
screen, the way out of one that is broken.

- **Only the screen is live.** The engine and the window stay the landed ones, so a change in `src/` that the screen does not
  import is not in it, and a screen that needs a new command fails there. Unlanded engine code never opens the person's data:
  try it in the [mirror](mirror.md) or the test edition.
- **The screen shown can do what the person can**, so show only work the person asked to see.
- A packaged Faber does not hear `FABER_LIVE` ([src/desktop/live.ts](../../src/desktop/live.ts)).

## The test edition

```bash
node scripts/dev-edition.mjs package
```

builds one Windows installer of this checkout, as it is, for trying a whole new Faber beside the installed one before it
lands: `dist-installer/FaberTest_<version>_x64-setup.exe`. Run it with `npm ci` done; the file is not signed, so Windows asks
once. What makes it an edition is the `edition` field in the packed `package.json` ([src/edition.ts](../../src/edition.ts)), which
no variable or switch takes away.

- **Its own everything.** Program in `%LOCALAPPDATA%\FaberTest` (the installer asks for no folder: another could be the
  installed Faber's), data in `%APPDATA%\FaberTest`, and an app id, a
  single-instance lock, a start-menu and an uninstall entry, and a command line (`fabertest`) of its own. It never updates
  itself, never starts with Windows, and the top bar and Settings say it is the test edition.
- **It refuses the installed Faber's data.** The window, the engine and the command line each stop before they make
  anything when their data folder is, holds, lies in or links to `%APPDATA%\Faber`, `Faber-chat-work`, the storage folders
  chosen on other drives or the installed window's profile. Those are also closed to its AIs.
- **It uses only a folder it made.** The first start marks its data folder (`test-edition.json`) before anything else is
  written there, with the folder's real path, so a copied mark says nothing. A folder with files and no mark of its own is
  refused as it is, and the message says to rename it. The copy, the engine and the uninstaller each look for the mark before
  they change or remove anything. `FABER_DATA_DIR` counts for nothing in it: a 2.0 may hear the same variable.
- **A copy, by the person's click.** The first start offers a copy of the installed Faber's conversations, only while that
  one is closed: Faber saves by renaming a new file over the old one, and Windows refuses that while somebody reads the old
  one, so copying beside an open Faber could cost it a save. During the copy the edition holds the place Faber 2.0 looks for
  before it opens its data, so none can start. The original is only read; the copy is whole or not there at all.
- **Nothing goes on twice.** In the copy the AIs' native sessions, queues, goals, permissions given and work copies are gone,
  and every project starts paused. The "never touch" rules the person kept come along. Its branches are `faber/fabertest-…`,
  since both have the same conversations and git keeps a branch in one copy only. Taste, memory, schedules, goals, unsent drafts, tools, local models and budget limits do not come along.
- **Removing it** (Windows' list of apps) takes its program and its data, with project changes not brought over yet; it says so
  first. A project's repository that got a work copy from
  the edition keeps the branch, and `git worktree prune` clears the entry.

Its program is still called `faber.exe`, so an installer that closes Faber by that name may close the edition too.

The whole path is proven on a hosted Windows beside the public 2.0.0 (`scripts/prove-edition.mjs`,
`.github/workflows/edition-proof.yml`, on a `check/edition-*` branch).
