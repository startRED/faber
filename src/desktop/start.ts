// What Electron runs first: it lets Node keep the compiled form of the scripts between starts, then loads the app. Without it
// every start reads the types out of, or compiles, some 700 modules again: about 0.6 s of a start of 2.1 s. The engine and its
// threads get the same folder (engine.ts). A kept script is used only while its source is the same, and the folder may be
// deleted at any time.
//
// It also asks where Faber is (lib/place.ts). A move that waits, or a disk that is away, is a start of its own with no app in it.
import { app } from 'electron';
import { enableCompileCache } from 'node:module';
import path from 'node:path';
import { editionAt } from '../edition.ts';
import { type Found, layoutOf, localFolderOf, modeOf, readPlace, roamingFolder } from '../lib/place.ts';

const root = path.join(import.meta.dirname, '..', '..');
const config = roamingFolder(process.env, app.getPath('appData')) ?? app.getPath('appData');
const local = localFolderOf(process.env);
// The test edition has a folder built in, and a run with a data folder of its own was told where it is.
const placed = process.platform === 'win32' && editionAt(root) === null && !process.env.FABER_DATA_DIR;
const found: Found = placed ? readPlace(config) : { at: 'default' };
const file = found.at === 'saved' ? found.file : undefined;
const mode = modeOf(found, process.execPath);
// Asking the program what it is never moves anything, and neither does a start that main.ts refuses.
const asks = process.argv.slice(1).some((arg) => /^(--version|-v|--help|-h)$/i.test(arg))
  || (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address'].some((name) => app.commandLine.hasSwitch(name)));

if (mode && !asks) {
  // Not awaited: Electron is not ready before this module ends.
  const { runMode } = await import('./place/mode.ts');
  runMode(mode, { config, local });
} else {
  // The test edition keeps nothing outside its own folder, which is not known yet; a run from the sources keeps it beside them.
  if (!app.isPackaged) enableCompileCache(path.join(root, 'out', 'compiled'));
  else if (app.name === 'Faber') enableCompileCache(layoutOf(file?.data ?? path.join(config, 'Faber'), config, local).compiled);
  // The place the installer was told: made private before anything is written there.
  if (file?.fresh) await import('./place/mode.ts').then(({ makeHome }) => makeHome(layoutOf(file.data, config, local))).catch((error: unknown) => console.error('The folder of the data is as its disk made it:', error));
  // Awaited: Electron is not ready before it ends, and the app sets things that must come before that.
  await import('./main.ts');
}
