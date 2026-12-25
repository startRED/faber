// Faber's desktop shell: one window, a tray icon, Faber's browser, and the engine in a process of its own. Nothing here
// decides what a person sees; the commands and their rules are the engine's (`src/host`). This file joins the parts.
import { app, dialog, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, MessageChannelMain, Menu, powerSaveBlocker, session, shell } from 'electron';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AUTOSTART_FLAG, createsWindow, fakeAutostart } from '../host/autostart.ts';
import { awakePolicy, keepInStep } from '../host/awake.ts';
import { gameNow } from '../host/tray/front.ts';
import { windowsAutostart } from './autostart.ts';
import { type EngineProcess, startEngine } from './engine.ts';
import { importOldProfile, legacyDrafts } from './legacy-profile.ts';
import { refusalOf } from './link.ts';
import { frontReads } from './native.ts';
import * as refusal from './refusal.ts';
import { answerTo, dataFolder, frameColor, isScreen, PROFILE } from './rules.ts';
import { installScreen, registerSchemes } from './screen.ts';
import { log } from './startup.ts';
import * as testmode from './testmode.ts';
import { createTray, type FaberTray } from './tray.ts';
import { noUpdater, type Updater } from './updates.ts';
import { type AppCsp, createPages } from './visual-page.ts';
import { createFaberWindow } from './window.ts';
import type { PickFilter, RunningBrief, ShellSettings } from './wire.ts';

/** How long quitting waits for the engine to save and stop before it is ended anyway. */
const ENGINE_STOP_MS = 60_000;
const COMMIT = process.env.FABER_COMMIT ?? 'unknown';

const root = path.resolve(import.meta.dirname, '..', '..');
const args = process.argv.slice(app.isPackaged ? 1 : 2);
// Asking the program what it is never starts the app: no window, no updater, no second Faber.
const said = answerTo(args, app.getVersion());
if (said !== null) {
  console.log(said);
  process.exit(0);
}
// A person's copy is never driven from outside; the test runner asks with a variable of its own.
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address'].some((name) => app.commandLine.hasSwitch(name))) process.exit(1);

const dataDir = dataFolder(process.env, app.getPath('appData'));
mkdirSync(dataDir, { recursive: true });
app.setPath('userData', path.join(dataDir, PROFILE));
app.setPath('sessionData', path.join(dataDir, PROFILE));
// A second launch brings the open window forward. Runs with their own data folder (tests) stay separate.
if (!process.env.FABER_DATA_DIR && !app.requestSingleInstanceLock()) process.exit(0);

app.enableSandbox();
registerSchemes();
// Features Faber does not use stay off: each one costs memory in every page.
app.commandLine.appendSwitch('disable-features', ['SpareRendererForSitePerProcess', 'MediaRouter', 'Translate', ...testmode.disabledFeatures].join(','));
app.commandLine.appendSwitch('disable-spell-checking');
app.commandLine.appendSwitch('dns-prefetch-disable');
app.commandLine.appendSwitch('disable-preconnect');
// The screen fetches nothing from the network, so the network service runs inside this process instead of one of its own.
app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2');
// The GPU process is ended on purpose whenever the window closes; that must not count as crashes.
app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
testmode.prepare();
// Windows groups notices and the taskbar by this id, the one Faber 2.0 has.
if (process.platform === 'win32') app.setAppUserModelId('io.github.startred.faber');
Menu.setApplicationMenu(null);

/** The settings as the file has them, until the engine tells: enough for the first colour and the language. */
function storedSettings(): ShellSettings {
  try {
    return (JSON.parse(readFileSync(path.join(dataDir, 'settings.json'), 'utf8')) as ShellSettings | null) ?? {};
  } catch {
    return {};
  }
}

let settings = storedSettings();
let engine: EngineProcess | null = null;
let tray: FaberTray | null = null;
let pendingConversation: string | null = null;
let quitting: 'no' | 'stopping' | 'done' = 'no';
const updater: Updater = noUpdater;
const pages = createPages();
const autostart = testmode.sandboxed ? fakeAutostart() : windowsAutostart(process.execPath);
const holds = new Map<number, () => void>();

let blocker: number | null = null;
const awake = keepInStep(awakePolicy(settings.keepAwake !== false), (on) => {
  if (testmode.sandboxed) return;
  if (on) blocker = powerSaveBlocker.start('prevent-app-suspension');
  else if (blocker !== null) powerSaveBlocker.stop(blocker);
});

const words = () => refusal.words(refusal.language(dataDir, app.getPreferredSystemLanguages()[0] ?? ''));
const windowFailure = refusal.oneAtATime();

const window = createFaberWindow({
  root,
  dataDir,
  frame: () => frameColor(settings.appearance),
  seen: () => engine?.link.note('attention', { visible: true, focused: true }),
  left: () => engine?.link.note('mediaClear', null),
  closed: () => {
    if (quitting !== 'no') return;
    // The screen is gone: the quota is read at the slower pace until the window comes back.
    engine?.link.note('attention', { visible: false, focused: false });
    tray?.windowClosed();
    // A test run ends with its window; only the tray keeps Faber.
    if (testmode.hidden && createsWindow(args)) app.quit();
  },
  failed: () => windowFailure(async () => {
    const said = words();
    await dialog.showMessageBox({ type: 'error', title: 'Faber', message: said.window ?? '', buttons: [said.close ?? ''], noLink: true });
  }),
  made: () => {},
});

/** Only the screen itself speaks to the shell: its window, its top frame, its own address. */
function fromScreen(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const own = window.current()?.webContents;
  const frame = event.senderFrame;
  if (!own || !frame || event.sender !== own) return false;
  return frame.processId === own.mainFrame.processId && frame.routingId === own.mainFrame.routingId && isScreen(frame.url);
}

async function showConversation(id: string): Promise<void> {
  if (testmode.hidden) throw new Error('error.host.noWindow');
  if (window.current() && window.revealed()) window.current()?.webContents.send('faber:show-conversation', id);
  else pendingConversation = id;
  await window.show();
  if (!window.current()) {
    pendingConversation = null;
    throw new Error('error.host.noWindow');
  }
}

function openLink(url: string): Promise<void> | void {
  const { protocol } = new URL(url);
  if (protocol !== 'https:' && protocol !== 'http:') throw new Error('error.link.web');
  if (testmode.testing) return appendFileSync(path.join(dataDir, 'blocked-opens.jsonl'), `${JSON.stringify(url)}\n`);
  return shell.openExternal(url).catch(() => {
    throw new Error('error.link.open');
  });
}

/** A dialog over the main window. One that could not run counts as cancelled. */
async function pick(mode: 'folder' | 'file' | 'save', filter: PickFilter | null, name?: string): Promise<{ path: string | null }> {
  const parent = window.current();
  if (testmode.hidden) throw new Error('error.host.noWindow');
  const filters = filter ? [filter] : [];
  try {
    if (mode === 'save') {
      const options = { filters, ...(name ? { defaultPath: name } : {}) };
      const { canceled, filePath } = await (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options));
      return { path: canceled ? null : filePath || null };
    }
    const options = { filters, properties: [mode === 'folder' ? ('openDirectory' as const) : ('openFile' as const)] };
    const { canceled, filePaths } = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options));
    return { path: canceled ? null : (filePaths[0] ?? null) };
  } catch {
    return { path: null };
  }
}

/** Closes Faber the usual way and opens it again. A start with the system becomes a start with a window. */
function relaunch(): void {
  app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== AUTOSTART_FLAG) });
  app.quit();
}

/** The engine would not open: Faber says why, and stays only until the person closes the message. Opening the folder brings
 * the message back, since it holds the steps to follow there. */
async function giveUp(why: refusal.Refusal, reopen: boolean): Promise<void> {
  log(dataDir, reopen ? 'engine' : 'refused', why.why === null ? why.detail : `${why.why} ${path.basename(why.path ?? '')}`);
  console.error('Faber did not start:', why.detail);
  if (testmode.hidden) return app.exit(1);
  const said = words();
  const message = refusal.message(said, why, dataDir);
  // The one instance goes too: opening Faber again is a new try, not a call to this one.
  app.releaseSingleInstanceLock();
  if (!reopen) window.current()?.destroy();
  tray?.destroy();
  tray = null;
  const buttons = reopen ? [loadedTexts().open, said.close ?? ''] : [said.open ?? '', said.close ?? ''];
  for (;;) {
    const { response } = await dialog.showMessageBox({ type: 'error', title: 'Faber', message, buttons, defaultId: 0, cancelId: 1, noLink: true });
    if (response === 1) return app.exit(1);
    if (reopen) {
      session.defaultSession.flushStorageData();
      return relaunch();
    }
    shell.showItemInFolder(why.path ?? dataDir);
  }
}

let lastTexts: ReturnType<FaberTray['texts']> | null = null;
function loadedTexts() {
  return lastTexts ?? { open: 'Open Faber' };
}

/** What the engine asks of this process (`ShellCalls`). */
const shellHandlers = {
  ready: () => {},
  refused: (why: refusal.Refusal) => {
    quitting = 'done';
    engine?.kill();
    void giveUp(why, false);
  },
  running: ({ revision, items }: { revision: number; items: RunningBrief[] }) => {
    awake.syncRuns(items.map((item) => item.turnId));
    tray?.running(revision, items);
  },
  halted: ({ title, why, vendor }: { title: string; why: string; vendor: string | null }) => tray?.halted(title, why, vendor),
  settings: (now: ShellSettings) => {
    settings = now;
    awake.setEnabled(now.keepAwake !== false);
    updater.settings(now);
  },
  autostartRegistered: () => autostart.registered(),
  autostartSet: ({ on }: { on: boolean }) => autostart.set(on),
  pickFolder: () => pick('folder', null),
  pickFile: ({ filter }: { filter: PickFilter | null }) => pick('file', filter),
  pickSave: ({ filter, name }: { filter: PickFilter | null; name: string }) => pick('save', filter, name),
  showConversation: ({ id }: { id: string }) => showConversation(id),
  reveal: ({ path: file }: { path: string }) => {
    if (testmode.hidden) throw new Error('error.host.noWindow');
    shell.showItemInFolder(file);
  },
  openLink: ({ url }: { url: string }) => openLink(url),
  setTexts: ({ texts }: { texts: unknown }) => {
    tray?.setTexts(texts);
    lastTexts = tray?.texts() ?? null;
  },
  updateStatus: () => updater.status(),
  updateCheck: () => updater.check(),
  updateRestart: () => updater.restart(),
  holdInstall: ({ hold }: { hold: number }) => void holds.set(hold, updater.holdInstall()),
  releaseInstall: ({ hold }: { hold: number }) => {
    holds.get(hold)?.();
    holds.delete(hold);
  },
  draftDirty: ({ dirty }: { dirty: boolean }) => updater.draftDirty(dirty),
  // The test build never waits for a game, as the screen's own reading never changes there.
  gameInFront: async () => !testmode.testing && gameNow(await frontReads(), process.pid),
  relaunch,
};

type Given = Record<string, unknown>;
/** The commands only the window answers. The screen's list of them is in `ui/shell.ts`. */
const windowCommands: testmode.WindowCommands = new Map<string, (given: Given) => unknown>([
  ...testmode.commands(() => window.current()),
  ['screen_ready', () => {
    window.reveal('paint');
    const id = pendingConversation;
    pendingConversation = null;
    return id;
  }],
  ['legacy_draft_export', ({ completed }) => legacyDrafts(dataDir, Array.isArray(completed) ? completed.map(String) : [])],
  ['visual_open', () => pages.open()],
  ['visual_close', ({ id }) => pages.close(String(id))],
  ['visual_page', async ({ id, revision, document, offline, csp }) => {
    // A view drawn inside a reply never goes to the network, whatever the web setting says.
    const live = offline !== true && ((await engine?.link.call('visualNetwork', null)) ?? false);
    const [page, version, text] = [String(id), Number(revision), String(document)];
    // An app gets only what it declares, and nothing while web search is off.
    return csp ? pages.prepareApp(page, version, text, live ? (csp as AppCsp) : {}) : pages.prepare(page, version, text, live);
  }],
]);
if (testmode.testing) windowCommands.set('visual_policy', () => engine?.link.call('visualNetwork', null) ?? false);

function listenToScreen(): void {
  // The answer travels as `{ok}` or `{err}`: a failure is an ordinary answer the screen reads, not an error Electron logs.
  ipcMain.handle('faber:invoke', async (event, command: unknown, given: unknown) => {
    if (!fromScreen(event)) return { err: 'error.host.notScreen' };
    const own = typeof command === 'string' ? windowCommands.get(command) : undefined;
    if (!own || typeof given !== 'object' || given === null || Array.isArray(given)) return { err: 'error.host.badRequest' };
    try {
      return { ok: (await own(given as Given)) ?? null };
    } catch (error) {
      return { err: refusalOf(error) };
    }
  });
  ipcMain.on('faber:connect', (event) => {
    if (!fromScreen(event) || !engine) return;
    const { port1, port2 } = new MessageChannelMain();
    engine.connect(port1);
    event.sender.postMessage('faber:port', null, [port2]);
  });
  ipcMain.on('faber:window', (event, action: unknown) => {
    const own = window.current();
    if (!own || !fromScreen(event)) return;
    if (action === 'minimize') own.minimize();
    else if (action === 'toggleMaximize') own.isMaximized() ? own.unmaximize() : own.maximize();
    else if (action === 'close') own.close();
  });
  ipcMain.handle('faber:window-maximized', (event) => fromScreen(event) && window.current()?.isMaximized() === true);
}

app.on('second-instance', (_event, argv) => {
  if (createsWindow(argv)) void window.show();
});
// Closing the window frees the screen but keeps Faber in the tray, so running answers finish; only Quit ends it.
app.on('window-all-closed', () => {});
app.on('activate', () => void window.show());
app.on('before-quit', (event) => {
  if (quitting === 'done') return;
  event.preventDefault();
  if (quitting === 'stopping') return;
  quitting = 'stopping';
  session.defaultSession.flushStorageData();
  awake.shutdown();
  // The window goes first, so quitting is felt at once; the engine saves behind it.
  window.current()?.hide();
  void (engine?.stop(ENGINE_STOP_MS) ?? Promise.resolve()).finally(() => {
    quitting = 'done';
    tray?.destroy();
    window.current()?.destroy();
    app.quit();
  });
});

void app.whenReady().then(async () => {
  installScreen(testmode.screenFolder(path.join(root, 'dist')), pages, (token, range) =>
    engine ? engine.link.call('mediaRead', { token, range }) : Promise.resolve({ error: 'error.media.closed', length: null }), window.current);
  session.defaultSession.registerPreloadScript({ type: 'frame', id: 'visual-guard', filePath: path.join(import.meta.dirname, 'visual-guard.cjs') });
  listenToScreen();
  engine = startEngine({
    entry: testmode.engineEntry(path.join(root, 'src', 'host', 'main.ts')),
    start: {
      k: 'start',
      dataDir,
      hidden: testmode.hidden,
      test: testmode.sandboxed,
      version: app.getVersion(),
      commit: COMMIT,
      installedDataDir: testmode.sandboxed ? null : path.join(app.getPath('appData'), 'Faber'),
    },
    handlers: shellHandlers,
    ended: (detail) => {
      quitting = 'done';
      void giveUp({ why: null, path: null, detail }, true);
    },
  });
  try {
    const brought = await importOldProfile(dataDir, process.env.FABER_DATA_DIR ? null : (process.env.LOCALAPPDATA ?? null));
    if (brought !== null) log(dataDir, 'imported', brought);
  } catch (error) {
    // The old profile is untouched, and the next start tries again.
    log(dataDir, 'import', String(error));
  }
  if (!testmode.hidden) {
    tray = createTray({
      dataDir,
      icons: path.join(root, 'src-tauri', 'icons'),
      window: window.current,
      show: () => void window.show(),
      showConversation: (id) => void showConversation(id).catch(() => {}),
      settings: () => settings,
    });
    lastTexts = tray.texts();
  }
  if (createsWindow(args)) await window.show();
  else if (testmode.checksOut) (await import('node:fs')).writeFileSync(testmode.checksOut, JSON.stringify({ windowCount: 0 }));
});
