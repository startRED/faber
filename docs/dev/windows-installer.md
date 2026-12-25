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

The new files are written beside the old ones and renamed into place, `faber.exe` last. A failure puts every old file back.
Files the installer did not put there are never touched.

## This Faber's own updates

The app cannot run from a copy of its one program, so the installer does the helper's work. It is started with
`/AFTER=window|tray /PID=<process> /STATE="<data folder>"`, waits for that process, writes `update-failed` and `update.log`,
and opens Faber again whatever happened. It ends with 81 for a folder Faber may not use, 82 when Faber stayed open and 83
when another install runs.

## The command line

`bin\faber.exe` is a small starter (`installer/cli/faber.c`) that runs the installed Electron as plain Node on
`resources\cli\src\cli\main.js`. That script must remove `ELECTRON_RUN_AS_NODE` from its environment first. It lives outside
`app.asar` because Electron holds the archive open, and a tool server left open would then stop every update.

## The window's profile

2.0 keeps unsent text, its attachments and the layout only in its WebView2 profile. The first start copies them once, before
the window opens, and only reads the old profile. The new profile must not be `<data folder>\webview`: a 2.0 that comes back
takes that name for an older Faber's and opens an empty profile. `%LOCALAPPDATA%\io.github.startred.faber\window` is the
place the README and the uninstaller already cover.

After going back to 2.0, drafts written in the new Faber stay in the new one.

## Proof

Never run a Faber installer on a PC with a real Faber: both share the keys above. `--product <Name>` builds one with keys of
its own for a sandbox folder. The real proof runs on a hosted Windows when a branch `check/ts-installer-<n>` is pushed
(`.github/workflows/installer-proof.yml`, `scripts/prove-install.mjs`). It signs with a key made in the run and changes the
public key inside its installed copy of the public 2.0.0, so it does not prove the owner's signature on a real release.
