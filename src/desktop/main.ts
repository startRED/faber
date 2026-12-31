// Faber's desktop shell: one window, a tray icon, Faber's browser, and the engine in a process of its own. Nothing here
// decides what a person sees; the commands and their rules are the engine's (`src/host`). This file joins the parts.
import { app, BrowserWindow, dialog, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, MessageChannelMain, Menu, powerSaveBlocker, session, shell } from 'electron';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AUTOSTART_FLAG, createsWindow, fakeAutostart } from '../host/autostart.ts';
import { awakePolicy, keepInStep } from '../host/awake.ts';
import type { PickFilter, ShellCalls } from '../contract/events.ts';
import type { Settings } from '../shared/model.ts';
import { brief } from '../host/tray/decide.ts';
import { gameNow } from '../host/tray/front.ts';
import { adoptAutostart, windowsAutostart } from './autostart.ts';
import { claim, dataOf, homeOf, installedPlaces } from '../edition.ts';
import { hearErrors, recordCrashes } from './crashes.ts';
import { editionWords, firstStart, refuseFolder } from './edition/first.ts';
import { type EngineProcess, startEngine } from './engine.ts';
import { BUNDLE, draftsFrom1, moveFrom2, type Move } from './legacy_drafts.ts';
import { type HandlersOf, refusalOf } from './link.ts';
import { frontReads } from './native.ts';
import { holdPlace, olderGone, sharedWith2 } from './older.ts';
import { isolatedData } from './pane/app-rules.ts';
import { createAppView } from './pane/app-view.ts';
import { guardIdentity } from './pane/identity.ts';
import { createLot } from './pane/lot.ts';
import { createViews } from './pane/views.ts';
import { systemProxy } from './proxy.ts';
import * as refusal from './refusal.ts';
import { opensOutside } from '../shared/opens.ts';
import { defaultData, layoutOf, localFolderOf, roamingFolder, settled } from '../lib/place.ts';
import { ownPlace } from '../lib/priority.ts';
import { answerTo, commitOf, dataFolder, frameColor, isScreen, keptArgs, profileFolder, revealed, startupFailed } from './rules.ts';
import { BLANK, installScreen, registerSchemes, serveScreen } from './screen.ts';
import { hearSessionEnd } from './session-end.ts';
import { keepSpellingHere } from './spelling.ts';
import { openLive } from './live.ts';
import { log } from './startup.ts';
import * as testmode from './testmode.ts';
import { createTray, type FaberTray } from './tray.ts';
import { fetchUpdate } from './update/session.ts';
import { desktopUpdates } from './updates.ts';
import { type AppCsp, createPages } from './visual-page.ts';
import { createFaberWindow } from './window.ts';

/** How long quitting waits for the engine to save and stop before it is ended anyway. */
const ENGINE_STOP_MS = 60_000;
/** Windows ends a program that takes 5 seconds to answer the end of the session. */
const SESSION_END_MS = 4_000;

const root = path.resolve(import.meta.dirname, '..', '..');
const COMMIT = commitOf(root, process.env.FABER_COMMIT);
const args = process.argv.slice(app.isPackaged ? 1 : 2);
// Asking the program what it is never starts the app: no window, no updater, no second Faber.
const said = answerTo(args, app.getVersion());
if (said !== null) {
  console.log(said);
  process.exit(0);
}
// A person's copy is never driven from outside; the test runner asks with a variable of its own.
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address'].some((name) => app.commandLine.hasSwitch(name))) process.exit(1);
const kept = keptArgs(args);
if (app.isPackaged && kept.length < args.length) {
  app.relaunch({ args: kept });
  process.exit(0);
}

const { edition } = testmode;
const NAME = edition?.name ?? 'Faber';
if (edition) {
  // Before anything is made: a test edition that would come near the installed Faber's data does not start. From here on all it
  // starts, its engine and the AIs' own programs too, hears the folder it has.
  try {
    process.env.FABER_DATA_DIR = dataOf(edition, process.env, app.getPath('appData'));
    claim(edition, process.env.FABER_DATA_DIR);
  } catch (error) {
    console.error('Faber did not start:', error instanceof Error ? error.message : error);
    if (!testmode.hidden) refuseFolder(NAME, homeOf(edition, app.getPath('appData')), error, app.getPreferredSystemLanguages()[0] ?? '');
    process.exit(1);
  }
}
const configFolder = roamingFolder(process.env, app.getPath('appData')) ?? app.getPath('appData');
const localFolder = localFolderOf(process.env);
const dataDir = dataFolder(process.env, configFolder);
const layout = layoutOf(dataDir, configFolder, localFolder);
mkdirSync(dataDir, { recursive: true });
const profile = profileFolder(process.env, layout);
app.setPath('userData', profile);
app.setPath('sessionData', profile);
// A second launch brings the open window forward. Runs with their own data folder (tests) stay separate. Which Faber is open is
// told by the profile, so the test edition's second launch finds the test edition.
if ((!process.env.FABER_DATA_DIR || edition) && !app.requestSingleInstanceLock()) process.exit(0);
hearErrors();
if (!testmode.sandboxed) recordCrashes(dataDir, app.getVersion(), COMMIT);

app.enableSandbox();
registerSchemes();
// Features Faber does not use stay off: each one costs memory in every page. With the last one Chromium takes the pages that wait
// out of sight (pane/lot.ts) for covered and draws nothing of them, so the agent would read a page before it drew itself.
app.commandLine.appendSwitch('disable-features', ['SpareRendererForSitePerProcess', 'MediaRouter', 'Translate', 'CalculateNativeWinOcclusion'].join(','));
app.commandLine.appendSwitch('dns-prefetch-disable');
app.commandLine.appendSwitch('disable-preconnect');
// The GPU process is ended on purpose whenever the window closes; that must not count as crashes.
app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
testmode.prepare();
// Windows groups notices and the taskbar by this id, the one Faber 2.0 has.
if (process.platform === 'win32') app.setAppUserModelId(edition?.id ?? BUNDLE);
Menu.setApplicationMenu(null);

/** The settings as the file has them, until the engine tells: enough for the first colour and the language. */
function storedSettings(): Partial<Settings> {
  try {
    return (JSON.parse(readFileSync(path.join(dataDir, 'settings.json'), 'utf8')) as Partial<Settings> | null) ?? {};
  } catch {
    return {};
  }
}

let settings = storedSettings();
let engine: EngineProcess | null = null;
let tray: FaberTray | null = null;
let pendingConversation: string | null = null;
let quitting: 'no' | 'stopping' | 'done' = 'no';
/** What keeps a Faber 2.0 from opening this data (older.ts): held before the engine opens it and until this process ends. */
let place: { close(): void } | null = null;
/** Whether the start is over. */
let opened = false;
/** Whether it ended in a refusal. */
let refused: Promise<void> | null = null;
/** Whether the engine opened the data: its first word. */
const engineUp = Promise.withResolvers<boolean>();
/** Somebody asked to see Faber when it could not show itself: still starting, or already closing. */
let wanted = false;
/** While the message of a broken engine is up: opens Faber again, as its button does. */
let startAgain: (() => void) | null = null;
const pages = createPages();
// The start with Windows is one value that the installed Faber owns: a run from the sources on the same data shows it and leaves it.
const autostart = testmode.sandboxed || edition ? fakeAutostart() : { ...windowsAutostart(process.execPath), ...(!app.isPackaged && { set: async () => {} }) };
const holds = new Map<number, () => void>();

let blocker: number | null = null;
const awake = keepInStep(awakePolicy(settings.keepAwake !== false), (on) => {
  if (testmode.sandboxed) return;
  if (on) blocker = powerSaveBlocker.start('prevent-app-suspension');
  else if (blocker !== null) powerSaveBlocker.stop(blocker);
});

const spoken = () => refusal.language(dataDir, app.getPreferredSystemLanguages()[0] ?? '');
const words = () => refusal.words(spoken());
const windowFailure = refusal.oneAtATime();

const window = createFaberWindow({
  root,
  dataDir,
  ...(edition && { edition: edition.name }),
  frame: () => frameColor(settings.appearance),
  seen: () => engine?.link.note('attention', { visible: true, focused: true }),
  left: () => engine?.link.note('mediaClear', null),
  closed: () => {
    appView.close();
    views.windowClosed();
    if (quitting !== 'no') return false;
    // The screen is gone: the quota is read at the slower pace until the window comes back.
    engine?.link.note('attention', { visible: false, focused: false });
    tray?.windowClosed();
    // A test run ends with its window; only the tray keeps Faber.
    if (!testmode.hidden || !createsWindow(args)) return true;
    app.quit();
    return false;
  },
  failed: () => windowFailure(async () => {
    const said = words();
    await dialog.showMessageBox({ type: 'error', title: NAME, message: said.window ?? '', buttons: [said.close ?? ''], noLink: true });
  }),
  quitting: () => quitting !== 'no',
  later: () => comeForward(),
});

const live = testmode.liveHome ? openLive(testmode.liveHome, root, (dist) => {
  serveScreen(session.defaultSession, dist);
  window.current()?.webContents.reloadIgnoringCache();
}) : null;
const updates = desktopUpdates({
  version: app.getVersion(),
  exe: process.execPath,
  dataDir,
  downloads: layout.updates,
  packaged: app.isPackaged,
  hidden: testmode.hidden,
  customData: !!(process.env.FABER_DATA_DIR || process.env.FABER_PLACE_DIR),
  fetch: fetchUpdate,
  previews: () => settings.previews === true,
  engine: () => engine?.link ?? null,
  window: () => {
    const own = window.current();
    return own && { revealed: window.revealed(), visible: own.isVisible(), minimized: own.isMinimized() };
  },
  shutDown: windDown,
  exit: () => endNow(),
  wanted: () => wanted,
  relaunch: (inTray) => {
    app.relaunch(again(inTray ? [AUTOSTART_FLAG] : []));
    endNow();
  },
  announce: (shown) => window.current()?.webContents.send('faber:update', shown),
}, live?.updater);

const screenFolder = testmode.screenFolder(path.join(root, 'dist'));
const lot = createLot();
const appView = createAppView({
  lot,
  window: () => window.current(),
  screen: screenFolder,
  testing: testmode.testing,
  refused: () => {
    const apart = !testmode.hidden || (path.isAbsolute(process.env.FABER_DATA_DIR ?? '') && isolatedData(dataDir, dataFolder({}, app.getPath('appData'))));
    return apart ? null : 'test app requires its own explicit data directory and browser profile';
  },
  command: (conversation, command, args) => engine?.link.call('agentCommand', { conversation, command, args }) ?? Promise.reject(new Error('error.host.stopped')),
  watch: (port) => engine?.watch(port),
});
const views = createViews({
  lot,
  window: () => window.current(),
  dataDir,
  frame: () => frameColor(settings.appearance),
  language: spoken,
  news: (news) => engine?.link.note('paneNews', news),
  appControl: (params) => appView.act(params),
  menu: (items) => {
    const own = window.current();
    if (own && !testmode.hidden) Menu.buildFromTemplate(items).popup({ window: own });
  },
  leave: ({ title, text, go, stay }) => {
    const own = window.current();
    return quitting === 'no' && !!own && dialog.showMessageBoxSync(own, { type: 'question', title: NAME, message: title, detail: text, buttons: [go, stay], defaultId: 1, cancelId: 1, noLink: true }) === 0;
  },
  attended: () => quitting === 'no' && window.current()?.isFocused() === true,
  testing: testmode.testing,
});

guardIdentity(views);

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
  if (mode === 'folder' && testmode.pickedFolder) return { path: testmode.pickedFolder };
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

/** Another start asks to see Faber. */
function comeForward(): void {
  if (startAgain) startAgain();
  else if (opened && quitting === 'no') void window.show();
  else wanted = true;
}

/** Waits until a 2.0 that is closing has saved, saying so when it takes long. Closing the message gives the start up. */
async function waitForOlder(): Promise<void> {
  const over = new AbortController();
  const waiting = async () => {
    log(dataDir, 'waiting', 'an older Faber is still closing');
    if (testmode.hidden) return;
    await app.whenReady();
    const said = words();
    void dialog.showMessageBox({ type: 'info', title: NAME, message: said.closing ?? '', buttons: [said.close ?? ''], noLink: true, signal: over.signal })
      .then(() => over.signal.aborted || app.exit(1));
  };
  await olderGone({ dataDir, exe: process.execPath, waiting });
  over.abort();
}

/** Makes sure that no 2.0 has this data or will open it; answers why this Faber cannot. */
async function alone(): Promise<refusal.Refusal | null> {
  if (edition || !sharedWith2(process.platform, dataDir, defaultData(app.getPath('appData')))) return null;
  try {
    place = await holdPlace({ id: BUNDLE, front: comeForward, hears: app.whenReady() });
  } catch (error) {
    return { why: null, path: null, detail: error instanceof Error ? error.message : 'unknown' };
  }
  if (!place) return { why: refusal.RUNNING, path: null, detail: 'another Faber has its place' };
  await waitForOlder();
  return null;
}

/** How this Faber was started, without the flag of a start with the system. */
const startArgs = (): string[] => process.argv.slice(1).filter((arg) => arg !== AUTOSTART_FLAG);

/** How it opens again: as it was started, or the newest version of a live run, with that version's own Electron. */
const again = (more: string[] = []): Electron.RelaunchOptions => {
  if (!live) return { args: [...startArgs(), ...more] };
  const folder = live.newest();
  return { execPath: path.join(folder, 'node_modules', 'electron', 'dist', path.basename(process.execPath)), args: [folder, ...more] };
};

/** Closes Faber the usual way and opens it again. A start with the system becomes a start with a window. */
function relaunch(): void {
  app.relaunch(again());
  app.quit();
}

/** Saves and stops everything behind the window: all that quitting does before the process may end. */
async function windDown(): Promise<void> {
  quitting = 'stopping';
  session.defaultSession.flushStorageData();
  awake.shutdown();
  const wrong = await engine?.stop(ENGINE_STOP_MS);
  if (wrong) log(dataDir, 'quit', wrong);
  quitting = 'done';
}

/** After `windDown`: the installer waits for this process to be gone. An icon left behind would stay in the tray. */
function endNow(): void {
  tray?.destroy();
  app.exit(0);
}

/** Windows can end this process as soon as it is answered, without asking to quit first. */
function endWithWindows(): void {
  if (quitting === 'done') return;
  quitting = 'done';
  session.defaultSession.flushStorageData();
  awake.shutdown();
  const from = performance.now();
  const result = engine?.stopNow(SESSION_END_MS) ?? 'no engine';
  log(dataDir, 'session-end', `${result} after ${Math.round(performance.now() - from)} ms`);
  endNow();
}

/** The engine would not open: Faber says why, and stays only until the person closes the message. Opening the folder brings
 * the message back, since it holds the steps to follow there. */
async function giveUp(why: refusal.Refusal, reopen: boolean): Promise<void> {
  engineUp.resolve(false);
  log(dataDir, reopen ? 'engine' : 'refused', why.why === null || reopen ? why.detail : `${why.why} ${path.basename(why.path ?? '')}`);
  console.error('Faber did not start:', why.detail);
  if (testmode.hidden) return app.exit(1);
  const said = words();
  const message = refusal.message(said, why, dataDir);
  const again = new AbortController();
  // The window stays, with its hold on the words not sent, so a second Faber beside it would open without them and lose its
  // own: this one stays the only one, and opening Faber does what the button does.
  if (reopen) startAgain = () => again.abort();
  await engine?.stop(0);
  if (!reopen) {
    // The one instance goes too: opening Faber again is a new try, not a call to this one. First the engine is gone, so nothing
    // writes once another Faber may open.
    place?.close();
    place = null;
    app.releaseSingleInstanceLock();
    window.current()?.destroy();
  }
  tray?.destroy();
  tray = null;
  // Another Faber is no folder to look at.
  const folder = why.why !== refusal.RUNNING;
  const buttons = reopen ? [said.again ?? '', said.close ?? ''] : [...(folder ? [said.open ?? ''] : []), said.close ?? ''];
  const close = buttons.length - 1;
  for (;;) {
    const { response } = await dialog.showMessageBox({ type: 'error', title: NAME, message, buttons, defaultId: 0, cancelId: close, noLink: true, signal: again.signal });
    if (response === close && !again.signal.aborted) return app.exit(1);
    if (reopen) {
      session.defaultSession.flushStorageData();
      return relaunch();
    }
    shell.showItemInFolder(why.path ?? dataDir);
  }
}

/** What the engine asks of this process (`ShellCalls`). */
const shellHandlers: HandlersOf<ShellCalls> = {
  ...views.handlers,
  ready: () => engineUp.resolve(true),
  refused: (why) => {
    quitting = 'done';
    engine?.kill();
    refused = giveUp(why, false);
    void refused.catch(() => app.exit(1));
  },
  running: ({ revision, items }) => {
    awake.syncRuns(items.map((item) => item.turnId));
    tray?.running(revision, items.map(brief));
  },
  halted: (notice) => tray?.halted(notice),
  settings: (now) => {
    settings = now;
    awake.setEnabled(now.keepAwake !== false);
    updates.settingsChanged();
  },
  autostartRegistered: () => autostart.registered(),
  autostartSet: ({ on }) => autostart.set(on),
  pickFolder: () => pick('folder', null),
  pickFile: ({ filter }) => pick('file', filter),
  pickSave: ({ filter, name }) => pick('save', filter, name),
  showConversation: ({ id }) => showConversation(id),
  reveal: ({ path: file }) => {
    if (testmode.hidden) throw new Error('error.host.noWindow');
    return revealed(file, (path) => shell.showItemInFolder(path));
  },
  openFile: async ({ path: file }) => {
    if (testmode.hidden) throw new Error('error.host.noWindow');
    if (!opensOutside(file)) throw new Error('error.file.read');
    if (await shell.openPath(file)) throw new Error('error.file.read');
  },
  openLink: ({ url }) => openLink(url),
  setTexts: ({ texts }) => tray?.setTexts(texts),
  updateStatus: () => updates.status(),
  updateCheck: () => updates.check(),
  updateRestart: () => updates.restart(),
  holdInstall: ({ hold }) => void holds.set(hold, updates.holdInstall()),
  releaseInstall: ({ hold }) => {
    holds.get(hold)?.();
    holds.delete(hold);
  },
  draftDirty: ({ dirty }) => updates.draftDirty(dirty),
  // The test build never waits for a game, as the screen's own reading never changes there.
  gameInFront: async () => !testmode.testing && gameNow(frontReads(), process.pid),
  proxyFor: ({ url }) => systemProxy(session.defaultSession, url),
  relaunch,
};

/** Where an earlier Faber left its drafts, and the screen that gets them. A run with its own data folder looks only there: the
 * installed Faber's profile is not its to read. */
const oldDrafts = (): Move => ({
  electron: { BrowserWindow, session },
  dataDir,
  localAppData: process.env.FABER_DATA_DIR ? dataDir : localFolder,
  profile,
  temp: app.getPath('temp'),
  into: { session: session.defaultSession, page: BLANK },
  log: (stage, detail) => log(dataDir, stage, detail),
});

type Given = Record<string, unknown>;
/** The commands only the window answers. The screen's list of them is in `ui/shell.ts`. */
const windowCommands: testmode.WindowCommands = new Map<string, (given: Given) => unknown>([
  ...testmode.commands(() => window.current()),
  ['screen_ready', () => {
    live?.opened();
    window.reveal('paint');
    const id = pendingConversation;
    pendingConversation = null;
    return id;
  }],
  ['legacy_draft_export', ({ completed }) => draftsFrom1(oldDrafts(), Array.isArray(completed) ? completed.map(String) : [])],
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
    if (appView.owns(event.sender)) return appView.invoke(event, command);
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
    if (appView.owns(event.sender)) return appView.connected(event);
    if (!fromScreen(event) || !engine) return;
    const { port1, port2 } = new MessageChannelMain();
    engine.connect(port1);
    event.sender.postMessage('faber:port', null, [port2]);
  });
  ipcMain.on('faber:window', (event, action: unknown) => {
    const own = window.current();
    if (!own || !fromScreen(event)) return;
    if (action === 'minimize') own.minimize();
    else if (action === 'toggleMaximize') own[own.isMaximized() ? 'unmaximize' : 'maximize']();
    else if (action === 'close') own.close();
    // The page's own words for it come by another way, and can come a moment after this.
    else if (action === 'stored') setTimeout(() => own.isDestroyed() || own.webContents.session.flushStorageData(), 250);
  });
  ipcMain.handle('faber:window-maximized', (event) => fromScreen(event) && window.current()?.isMaximized() === true);
}

app.on('second-instance', (_event, argv) => {
  if (createsWindow(argv)) comeForward();
});
// Closing the window frees the screen but keeps Faber in the tray, so running answers finish; only Quit ends it.
app.on('window-all-closed', () => {});
app.on('activate', comeForward);
app.on('before-quit', (event) => {
  if (quitting === 'done') return;
  event.preventDefault();
  if (quitting === 'stopping') return;
  // The window goes first, so quitting is felt at once; the engine saves behind it.
  window.current()?.hide();
  void windDown().finally(() => {
    quitting = 'done';
    tray?.destroy();
    window.current()?.destroy();
    // Opened again while it was closing: that start ended for this one, so this one does it.
    if (wanted) app.relaunch(again());
    app.quit();
  });
});

// Asked while Chromium gets ready: the engine waits for nothing else.
const ready = keepSpellingHere(app.whenReady(), session);
const inTheWay = alone();
void ready.then(async () => {
  hearSessionEnd(endWithWindows, () => quitting !== 'no');
  const why = await inTheWay;
  if (why) {
    refused = giveUp(why, false);
    return refused;
  }
  if (edition) {
    const words = editionWords(app.getPreferredSystemLanguages()[0] ?? '');
    const from = dataFolder({}, configFolder);
    const go = await firstStart({
      edition, data: dataDir, from, installed: installedPlaces(process.env, app.getPath('appData')), words, hidden: testmode.hidden,
      log: (stage, detail) => log(dataDir, stage, detail),
    });
    if (!go) return app.exit(0);
    settings = storedSettings();
  }
  await live?.backup(dataDir).catch((error: unknown) => log(dataDir, 'backup', String(error)));
  // Before the engine, which starts with this process's priority.
  if (!testmode.testing) ownPlace();
  engine = startEngine({
    // The package holds plain scripts: the engine's ends as this one does.
    entry: testmode.engineEntry(path.join(root, 'src', 'host', `main${path.extname(import.meta.filename)}`)),
    start: {
      k: 'start',
      dataDir,
      hidden: testmode.hidden,
      test: testmode.sandboxed,
      version: app.getVersion(),
      commit: COMMIT,
      installedDataDir: testmode.sandboxed || edition ? null : dataFolder({}, configFolder),
      languages: app.getPreferredSystemLanguages(),
      windowsPid: process.pid,
    },
    handlers: shellHandlers,
    ended: (detail) => {
      quitting = 'done';
      refused = giveUp({ why: refusal.STOPPED, path: null, detail }, true);
      void refused.catch(() => app.exit(1));
    },
  });
  installScreen(screenFolder, pages, (token, range) =>
    engine ? engine.link.call('mediaRead', { token, range }) : Promise.resolve({ error: 'error.media.closed', length: null }), window.current);
  session.defaultSession.registerPreloadScript({ type: 'frame', id: 'visual-guard', filePath: path.join(import.meta.dirname, 'visual-guard.cjs') });
  listenToScreen();
  // Before the screen loads for the first time, and once: what it never sent, and its layout.
  await moveFrom2(oldDrafts(), engineUp.promise);
  if (refused) return;
  if (!testmode.hidden) {
    tray = createTray({
      dataDir,
      ...(edition && { name: edition.name }),
      icons: path.join(root, 'assets'),
      window: window.current,
      show: comeForward,
      showConversation: (id) => void showConversation(id).catch(() => {}),
      settings: () => settings,
    });
  }
  opened = true;
  // From its first files on, the place the installer was told is one that may be missed.
  if (!process.env.FABER_DATA_DIR) void engineUp.promise.then((up) => (up ? settled(configFolder) : undefined)).catch((error: unknown) => log(dataDir, 'place', String(error)));
  const asked = wanted;
  wanted = false;
  // In the tray no screen paints: the engine is what tells that this version works.
  if (live && !createsWindow(args) && await engineUp.promise) live.opened();
  if (createsWindow(args) || asked) await window.show();
  else if (testmode.checksOut) (await import('node:fs')).writeFileSync(testmode.checksOut, JSON.stringify({ windowCount: 0 }));
  updates.keep();
  if (process.platform === 'win32' && app.isPackaged && !testmode.sandboxed && !edition) await adoptAutostart(process.execPath).catch(() => {});
}).catch((error: unknown) => {
  return startupFailed(error, windDown, (detail) => giveUp({ why: null, path: null, detail }, false), refused);
}).catch(() => app.exit(1));
