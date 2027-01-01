# Windows installer

`npm run build && node scripts/dist.mjs` packs the Electron app and writes `dist-installer/Faber_<version>_x64-setup.exe`.
Run `npm ci --prefix installer` once before: those tools build the package and never ship in it. `installer/windows/faber.nsi`
is the installer, `src/desktop/update.ts` the updater and `src/desktop/legacy_drafts.ts` the move of 2.0's drafts.

## What it shares with 2.0

Faber 2.0's updater runs the new installer over itself, so every place stays the same:

| Place | Value |
|---|---|
| Folder | `HKCU\Software\github\Faber`, else `%LOCALAPPDATA%\Faber` |
| Programs | `faber.exe`, `uninstall.exe`, `bin\faber.exe` |
| Windows' list of apps | `HKCU\...\CurrentVersion\Uninstall\Faber` |
| Start with Windows | `HKCU\...\CurrentVersion\Run`, value `Faber`: `"<folder>\faber.exe" --autostart` |
| Shortcuts | `Faber.lnk` in the Start menu and on the desktop, app id `io.github.startred.faber` |

There are no file associations. 2.0 waits up to 60 seconds for itself to end, then its helper (a copy of 2.0 in the temporary
folder) runs `/S /UPDATE /D=<folder>` and opens `<folder>\faber.exe` again. Exit code 0 with a changed `faber.exe` is a good
install. Anything else is noted in `update.log` (2.0 builds after the public 2.0.0 also leave `update-failed`), puts the old
`faber.exe` back if it changed, and opens 2.0. With an unsent draft in an open box, 2.0 installs only when the person presses
"Update ready, restart".

The new files are written beside the old ones and renamed into place. `bin\faber.exe` is moved out first and its new one comes in
last, right after `faber.exe`: the command line starts the `faber.exe` above it, and a new one beside the 2.0 program opened 2.0
as an app in the middle of its own update. A call made during those seconds finds no command line. A failure puts every old file
back before Faber opens. An install and an uninstall take the same exclusive file lock in the destination, across
Windows sessions. A leftover lock file can be reopened. Both operations recover the journal before checking free space or
staging files. If only cleanup remains and a file is still held or a list is incomplete, the next transaction uses a numbered
sibling of `.faber-transaction`. Cleanup retries in reverse order and never guesses which unlisted files to delete.
The previous manifest names every file to set aside, the new manifest every file to publish. A missing old file needs
no backup. An existing file outside the previous manifest, under a name the new one brings, moves
to a new `set-aside` (or `set-aside-2`, and so on) in the same folder just before the swap. It never enters `old`, which is emptied, so
no recovery can delete it. A failed install puts it back; after a power cut it stays in `set-aside`. An older Electron Faber left such files under some 2.0 installs. For 2.0 the list is the three programs
above. For 1.0 the installer checks the old registration, requires that folder and checks the sidecar after closing the app.

A rename records each phase. During saving, recovery puts back only files moved to `old`. During publication it first
moves the published files back to `new`. A lock that prevents rollback leaves both lists, both trees and the retry
intact. After commit, recovery finishes registration and discards only staged manifest entries. Uninstall commits
only after the entire old list is aside. A personal folder with a similar name is never swept.

Only what runs this `faber.exe` is ended (`close-program.nsh`). Windows' Restart Manager also names whoever just reads it, a
backup or an editor, and would end them too, as 2.0's installer does. A file one of them does not let go of for ten seconds stops
the install or the uninstall whole: the version before still opens, and `update.log` or the window says who has it.
Files the installer did not put there are never deleted.

## This Faber's own updates

The app cannot run from a copy of its one program, so the installer does the helper's work. It is started with
`/AFTER=window|tray /PID=<process> /STATE="<data folder>"`, waits for that process, writes `update-failed` and `update.log`,
and opens Faber again after success or a complete rollback. It ends with 81 for a folder Faber may not use, 82 when Faber stayed open and 83
when another install runs.

## The command line

`bin\faber.exe` is a small starter (`installer/cli/faber.c`) that runs the installed Electron as plain Node on
`resources\cli\src\cli\main.js`. That script must remove `ELECTRON_RUN_AS_NODE` from its environment first. It lives outside
`app.asar` because Electron holds the archive open, and a tool server left open would then stop every update.

An installer that is ended half way, by a power cut or an antivirus, would leave files of two versions. While it swaps them it
names itself in the user's `RunOnce` key, so Windows runs it again at the next sign-in. If recovery stays blocked,
the latest installer switches to the other value name because Windows can remove the first after it exits.
Completed rollback and registration clear both names.

## The data's folder

A first install (no `%APPDATA%\Faber` and no `Faber-place.json`, not an update) has a second folder page, for the data. It
offers `%APPDATA%\Faber` while the program goes to its usual folder, else `<program's folder>-data`, and refuses a folder that
holds other things, overlaps the program, or is on a network or FAT disk. One that holds a Faber's data is taken with it: the way
back after the place file was lost. `/DATA="<folder>"` says it to a silent install. After the swap the installer runs
`src/place_choice.ts` with the installed program as plain Node, which writes [the place file](place.md); exit code 84 is an
install whose data stayed at the usual place. An update never asks: Windows' record and the place file already say where
both are, and the updater downloads into the chosen folder. The uninstaller's box clears the window's folder there too.

## The window's profile

2.0 keeps unsent text, its attachments and the layout only in its WebView2 profile. The first start copies them before the
window opens, and only reads the old profile. A later start does it again only when that profile changed, so what a person types
after going back to 2.0 comes along at the next update. A draft 2.0 did not touch since the last move is left alone: one sent
here does not come back. When both sides changed the same draft, both texts stay in the box, and this Faber's attachments win.
`node tests/node/desktop/drafts.proof.mjs` walks these steps with a real Electron. The new profile must not be `<data folder>\webview`: a 2.0 that comes back
takes that name for an older Faber's and opens an empty profile. `%LOCALAPPDATA%\io.github.startred.faber\window` is the
place the README and the uninstaller already cover. The uninstaller removes a link in
there but not what it leads to (`remove-tree.nsh`): NSIS's `RMDir /r` goes through junctions.

Drafts written in the new Faber do not go back to 2.0.

## 2.0 and this Faber at once

Both keep their data in the same folder. A 2.0 that finds `budget.lock` taken only closes Projects and goes on saving
conversations over the other's, so two open at once lose messages. A released 2.0 cannot change, but it looks for an open
Faber before it reads anything: a mutex (`<id>-sim`) and a hidden window (class `<id>-sic`, title `<id>-siw`). This Faber holds
both (`src/desktop/older.ts`, `winproc/src/instance.rs`) before its engine opens the data and until its process ends. A 2.0
opened then sends its arguments to that window and ends. This Faber takes them only as "come to the front".

With 2.0 open first, this Faber waits three seconds for its place, then says another Faber is open and ends without starting
its engine. A 2.0 that quits gives its place back before it saves. Its process holds the data folder against deletion until it
ends, so this Faber goes on only once no `faber.exe` of another folder runs while the folder is held. After a second and a half
it says that the older one is still saving, and it opens by itself.

The engine is another process than the one that holds the place. Windows ends both together when the main process dies, busy
engine or not, with what the last save left. The engine also keeps `chat-workspace.json` open for writing until its last save
(`src/store/workspace/alone.ts`). Every 2.0 opens that file first and lets nobody write there meanwhile, so its engine does not
start and it ends without a word, even when the place is lost or renamed, `FABER_DATA_DIR` names the folder in both, or the same
Windows user is signed in twice. `node tests/node/host/one_engine.proof.mjs` shows it with the first engine. The drafts move only after the engine has the data and 2.0's browser is closed.

A start with Windows that names a 2.0 in another folder is pointed at this Faber.

Not covered, and both could then write: a 2.0 and this Faber started in the same few milliseconds without the place between
them (two sign-ins, or `FABER_DATA_DIR`); and with `FABER_DATA_DIR`, two 2.0 opened on one folder of which the first then
ended. The one left never took `budget.lock` and no longer holds the record, so nothing tells this Faber of it. A Faber run as administrator with a 2.0
that is not: the data is safe, but the click may bring nothing forward. macOS and Linux.

## Proof

`dist.mjs` joins the app's scripts into a few files (`scripts/release/join-scripts.mjs`): read one by one, the engine's 700 modules were
most of the wait for the message box. An entry keeps its path, a script that is started by path too, and the command line's
files stay as they are.

`dist.mjs` reads the packed scripts and fails when a file they import or open is not in the package
(`scripts/release/package-files.mjs`). `node scripts/release/prove-package.mjs --work <empty folder>` opens the unpacked app in folders of its
own and holds a conversation in it.

For a local Windows check after the screen build and installer dependencies above, run
`node scripts/release/probe-install.mjs`. Use `--electron <folder>` to supply another Electron distribution containing
`electron.exe`. The probe builds with FAST, skips shortcuts and never opens the app. It refuses an existing
`dist-probe` folder or FaberProbe registration. It checks repair, collisions, personal files, concurrent operations,
held files during update and uninstall, and process termination during replacement followed by a blocked and then
successful recovery. It removes the probe's keys and `dist-probe` on success or failure. This does not simulate
a physical power loss or Windows running RunOnce at sign-in.

Never run a Faber installer on a PC with a real Faber: both share the keys above. `--product <Name>` builds one with keys of
its own for a sandbox folder. The real proof runs on a hosted Windows when a branch `check/installer-<n>` is pushed
(`.github/workflows/installer-proof.yml`, `scripts/release/prove-install.mjs`), with the real app and stand-ins for two AI CLIs. It
signs with a key made in the run and changes the public key inside its installed copy of the public 2.0.0 and inside the new
packages, so it does not prove the owner's signature on a real release. The report and the machine's health are uploaded every
four minutes (`installer-proof-<nn>`), because a machine that is lost keeps nothing.
