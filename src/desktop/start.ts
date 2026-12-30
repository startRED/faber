// What Electron runs first: it lets Node keep the compiled form of the scripts between starts, then loads the app. Without it
// every start reads the types out of, or compiles, some 700 modules again: about 0.6 s of a start of 2.1 s. The engine and its
// threads get the same folder (engine.ts). A kept script is used only while its source is the same, and the folder may be
// deleted at any time.
import { app } from 'electron';
import { enableCompileCache } from 'node:module';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..', '..');
// The test edition keeps nothing outside its own folder, which is not known yet; a run from the sources keeps it beside them.
if (!app.isPackaged) enableCompileCache(path.join(root, 'out', 'compiled'));
else if (app.name === 'Faber' && process.env.LOCALAPPDATA) enableCompileCache(path.join(process.env.LOCALAPPDATA, 'io.github.startred.faber', 'compiled'));

// Awaited: Electron is not ready before it ends, and the app sets things that must come before that.
await import('./main.ts');
