# Desktop, install and data

The Windows program: one window, a tray icon, the installer, updates by themselves, the folder with the person's data, and the `faber` command line that talks to the running app.

## Code

- `src/desktop/start.ts`, `src/desktop/main.ts`, `src/desktop/window.ts`, `src/desktop/tray.ts`: what Electron runs first, the shell, the window and the tray.
- `src/desktop/engine.ts`, `src/desktop/link.ts`: the engine in its own process.
- `src/desktop/update.ts`, `src/engine/install_gate.ts`, `ui/UpdateStage.tsx`: updates, and what holds one back while work runs.
- `src/lib/place.ts`, `src/engine/place.ts`, `src/host/place/move.ts`, `ui/Place.tsx`: which disk Faber lives on, and moving it.
- `src/engine/storage.ts`, `src/store/storage.ts`, `ui/StorageUse.tsx`: how much room it takes.
- `src/store/store.ts`, `src/lib/files.ts`: files that survive a crash. Each has one writer.
- `src/engine/shell.ts`, `src/engine/picked.ts`, `ui/WindowControls.tsx`: files and the window, as the screen asks for them.
- `src/channel/server.ts`, `src/cli/main.ts`: the local channel and the command line.
- `src/projects/crash.ts`, `src/desktop/crashes.ts`: a local line for each crash.
- `installer/windows/`, `scripts/dist.mjs`: how it is packed.

## Depends on

- [engine](engine.md): the process this one starts and stops.
- [projects](projects.md): a running app or terminal holds an update back.
- development: how a version is built, proved and published.

## Careful

- An older Faber may open the same data folder. A stored field keeps its shape, and a new one must be safe to ignore.
- Faber may live on any disk: take a folder from `src/lib/place.ts`, never from `%APPDATA%` directly.

## Pages

| Page | Read it when |
| :-- | :-- |
| [distribution](../../docs/product/distribution.md) | License, provider terms, distribution |
| [cli](../../docs/product/cli.md) | The `faber` command line: the local channel, the five reaches, conversation states, verbs, JSON and exit codes, `watch` and `wait` |
| [windows-installer](../../docs/dev/windows-installer.md) | Before changing how Faber is packed, set up, updated or removed on Windows, or takes over from 2.0 |
| [update-proof](../../docs/dev/update-proof.md) | The real install on a throwaway Windows runner that updates itself and must come back, and its reopen scenarios |
| [place](../../docs/dev/place.md) | Before changing where Faber keeps its data or program, the file that says it, or how it moves to another disk |

## Checks

`tests/node/desktop/package.test.ts`, `tests/node/engine/install_gate.test.ts`, `tests/ui/update.check.ts`, `tests/screen/scenarios/place.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R106: clean up after itself, guard disk space.
- R421: local crash file that nothing ever sends.
- R551: never hold opening screen for an update.
- R558: Check now button; tray note on close.
- R649: person chooses where Faber lives on disk.
