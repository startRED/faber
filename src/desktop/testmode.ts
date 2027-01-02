// What the screen test runner asks of the shell (docs/dev/testing.md). An installed Faber ignores these variables
// (`app.isPackaged`), but for the first and `FABER_DATA_DIR`, which it hears as 2.0 does.
//
// - `FABER_HIDDEN=1`: offscreen, out of the taskbar, never focused, no tray. An installed Faber hears this one too.
// - `FABER_PLACE_DIR`: stands in for the two folders Windows has for applications, so that a proof can move a Faber of its own to
//   another disk (lib/place.ts). An installed Faber hears this one too.
// - `FABER_CDP_PORT`: the DevTools port the runner drives the page through.
// - `FABER_SOFTWARE_RENDERING=1`: no GPU, for the motion benchmark.
// - `FABER_TEST_DIST`: the folder to serve in place of `dist/` (the Vite build in test mode).
// - `FABER_PICK_FOLDER`: the folder a hidden run picks.
// - `FABER_CHECKS_OUT` (and `FABER_CHECKS_FILTER`): open the page that runs the screen's checks, and write its report there.
// - `FABER_LIVE`: the folder where new versions of a person's own run from the sources are named (live.ts).
// - `FABER_ENGINE_ENTRY`: another engine to start (a stub, for a test of the window alone).
import { app, type BrowserWindow, type WebContents } from 'electron';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { editionAt } from '../edition.ts';

const env = (name: string): string | undefined => (app.isPackaged ? undefined : process.env[name] || undefined);

export const hidden = process.env.FABER_HIDDEN === '1';
/** The test edition, which has a data folder of its own and is no test run: a person uses it. */
export const edition = editionAt(path.resolve(import.meta.dirname, '..', '..'));
/** A hidden run, or one with its own data folder: nothing asked of the system, no crash record, no other instance. */
export const sandboxed = hidden || (!!process.env.FABER_DATA_DIR && !edition) || !!process.env.FABER_PLACE_DIR;
/** The commands and pages only a test may use are there. */
export const testing = !app.isPackaged && hidden;
export const checksOut = env('FABER_CHECKS_OUT');

/** Where a test run takes programs from. The engine cannot tell an installed Faber with a data folder of its own from a test run,
 * so an installed one takes these out of what the engine inherits. With FABER_DATA_DIR it still looks for the CLIs in that folder's
 * `bin` before the PATH, as 2.0 does. */
const TEST_PROGRAMS = /^FABER_(?:SETUP_SOURCE$|CLI_)/i;

/** Called before the app is ready, while Chromium still takes switches, and before the engine starts. No switch here may change
 * what a page does: a test would then prove what an installed Faber does not do. */
export function prepare(): void {
  if (app.isPackaged) for (const name of Object.keys(process.env)) if (TEST_PROGRAMS.test(name)) delete process.env[name];
  const port = env('FABER_CDP_PORT');
  if (port) app.commandLine.appendSwitch('remote-debugging-port', port);
  if (!testing) return;
  if (env('FABER_SOFTWARE_RENDERING') === '1') app.disableHardwareAcceleration();
}

/** The folder a hidden run answers with where a person would pick one: no window of the system can open there. */
export const pickedFolder = hidden ? env('FABER_PICK_FOLDER') : undefined;
export const screenFolder = (production: string): string => env('FABER_TEST_DIST') ?? production;
export const liveHome = env('FABER_LIVE');
export const engineEntry = (production: string): string => env('FABER_ENGINE_ENTRY') ?? production;
/** The page the window opens: the one that runs the checks when the runner asked for them. */
export const startPage = (): string => (checksOut ? 'index.html?checks' : 'index.html');

/** The page of the screen's checks never sees the system's reduced-motion preference (a CI runner asks for it), and learns
 * which checks to run, before any of its scripts. `blank` is a page of the same origin, so the renderer stays the same. */
export async function beforeLoad(contents: WebContents, root: string, blank: string): Promise<void> {
  if (!checksOut) return;
  const filter = env('FABER_CHECKS_FILTER');
  const source = readFileSync(path.join(root, 'tests', 'ui', 'system-motion.js'), 'utf8')
    + (filter === undefined ? '' : `\nwindow.__faberChecksFilter = ${JSON.stringify(filter)};`);
  await contents.loadURL(blank);
  contents.debugger.attach('1.3');
  await contents.debugger.sendCommand('Page.enable');
  await contents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source });
}

export type WindowCommands = Map<string, (args: Record<string, unknown>) => unknown>;

/** Commands only a test build answers. */
export function commands(window: () => BrowserWindow | null): WindowCommands {
  const own: WindowCommands = new Map();
  if (app.isPackaged) return own;
  // Written whole before the app ends: the runner polls the file. It ends at once: an orderly close of the engine took 5 s of each run.
  own.set('report_checks', ({ json }) => {
    if (!checksOut) throw new Error('FABER_CHECKS_OUT is not set');
    const part = checksOut.replace(/(\.[^./\\]*)?$/, '.part');
    writeFileSync(part, String(json));
    renameSync(part, checksOut);
    setImmediate(() => app.exit());
  });
  if (!testing) return own;
  // Resizes the real hidden window, rather than emulating the page's viewport.
  own.set('test_host_size', ({ width, height }) => {
    if (typeof width !== 'number' || typeof height !== 'number') throw new Error('error.host.badArgs');
    if (width < 720 || width > 1920 || height < 600 || height > 1080) throw new Error('test host size is outside 720–1920 by 600–1080');
    window()?.setContentSize(width, height);
  });
  return own;
}
