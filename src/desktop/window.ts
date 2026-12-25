// The one window: made hidden, shown once its first frame is painted, gone when the person closes it (Faber stays in the
// tray and its screen's memory is freed), made again when they call it back.
import { app, BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { log, setBuilt, shownOnce } from './startup.ts';
import { builtOrTold, openingSize, remakes, SCREEN_ORIGIN } from './rules.ts';
import { BLANK, guardNavigation } from './screen.ts';
import * as testmode from './testmode.ts';

/** A screen that never reports its first paint still shows up after this long. */
const REVEAL_FAILSAFE_MS = 3000;

export type WindowHost = {
  root: string;
  dataDir: string;
  /** The test edition's name, which its window has and its screen says. */
  edition?: string;
  frame: () => string;
  /** The window shows, or came forward: the person looks at Faber. */
  seen: () => void;
  /** The page is going (closed, reloaded, crashed): what was granted to it ends. */
  left: () => void;
  /** Answers whether Faber stays, in the tray, with no window. */
  closed: () => boolean;
  failed: () => void;
  /** Faber is ending: no window comes back, and `later` hears that somebody asked for it. */
  quitting: () => boolean;
  later: () => void;
  made: (window: BrowserWindow) => void;
};

export interface FaberWindow {
  current(): BrowserWindow | null;
  /** Brings the window back, building the screen again if it was closed to the tray. */
  show(): Promise<void>;
  /** The screen painted its first frame, or the failsafe says so. */
  reveal(by: 'paint' | 'failsafe'): void;
  revealed(): boolean;
}

export function createFaberWindow(host: WindowHost): FaberWindow {
  let current: BrowserWindow | null = null;
  let revealed = false;
  let opening: Promise<void> | null = null;
  const broke: number[] = [];

  function build(): BrowserWindow {
    const { width, height } = testmode.hidden ? { width: 1280, height: 800 } : openingSize(screen.getPrimaryDisplay().workAreaSize);
    const window = new BrowserWindow({
      title: host.edition ?? 'Faber',
      width,
      height,
      // A screen smaller than the usual minimum still holds the whole window.
      minWidth: Math.min(width, 720),
      minHeight: Math.min(height, 480),
      show: false,
      // The top bar of the page is the title bar (ui/WindowControls.tsx); macOS keeps its traffic lights over it.
      frame: process.platform === 'darwin',
      ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' as const } : {}),
      // The first paint already has the theme's own colour.
      backgroundColor: host.frame(),
      // Nobody drags a test's window by its edge, and with that edge Electron makes it 16 px wider than a test asks.
      ...(testmode.hidden ? { x: -32000, y: -32000, skipTaskbar: true, thickFrame: false } : { center: true }),
      webPreferences: {
        preload: path.join(import.meta.dirname, 'preload.cjs'),
        // The preloads also run in the frames the screen draws, where the guard of drawn pages is all they do.
        nodeIntegrationInSubFrames: true,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        ...(host.edition && { additionalArguments: [`--faber-edition=${host.edition}`] }),
        spellcheck: false,
        v8CacheOptions: 'code',
      },
    });
    const { webContents } = window;
    // The page calls itself Faber.
    if (host.edition) window.on('page-title-updated', (event) => event.preventDefault());
    guardNavigation(webContents);
    // The top bar moves the window, and what sits on it stays clickable.
    webContents.on('dom-ready', () => void webContents.insertCSS(
      '[data-tauri-drag-region]{-webkit-app-region:drag}[data-tauri-drag-region] :not([data-tauri-drag-region]){-webkit-app-region:no-drag}',
    ).catch(() => {}));
    const resized = () => webContents.send('faber:window-resized');
    for (const event of ['maximize', 'unmaximize', 'resize'] as const) window.on(event as 'resize', resized);
    webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) host.left();
    });
    webContents.on('render-process-gone', (_event, { reason }) => {
      host.left();
      if (reason === 'clean-exit') return;
      log(host.dataDir, 'screen', reason);
      // The engine goes on; a screen that broke is made again, as a closed one is.
      if (!window.isDestroyed()) window.destroy();
      if (testmode.hidden || host.quitting()) return;
      if (remakes(broke, performance.now())) void api.show();
      else host.failed();
    });
    // Chromium writes the page's storage on a timer: words typed just before closing go to the disk now.
    window.on('close', () => webContents.session.flushStorageData());
    window.on('closed', () => {
      if (current === window) current = null;
      host.left();
      // The browser's views go first: Chromium waits seconds for a GPU process that ended under a page still drawn.
      if (host.closed()) releaseGpu();
    });
    host.made(window);
    setBuilt();
    return window;
  }

  async function open(): Promise<void> {
    revealed = testmode.hidden;
    const window = await builtOrTold(build, () => new Promise((wait) => setTimeout(wait, 1000)), (error) => {
      log(host.dataDir, 'window', String(error));
      if (!testmode.hidden) host.failed();
    });
    if (window === null) return;
    current = window;
    // Offscreen and unfocused, but shown: Chromium can leave a window that never shows unpainted.
    if (testmode.hidden) window.showInactive();
    else setTimeout(() => current === window && api.reveal('failsafe'), REVEAL_FAILSAFE_MS);
    if (testmode.checksOut) await testmode.beforeLoad(window.webContents, host.root, BLANK);
    await window.loadURL(`${SCREEN_ORIGIN}/${testmode.startPage()}`).catch((error: unknown) => {
      if (!window.isDestroyed()) log(host.dataDir, 'window', String(error));
    });
  }

  function forward(window: BrowserWindow): void {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    host.seen();
  }

  const api: FaberWindow = {
    current: () => current,
    async show() {
      if (host.quitting()) return host.later();
      if (!current) {
        // Two clicks while it opens are one window; it shows through `reveal`.
        opening ??= open().finally(() => {
          opening = null;
        });
        // Its page loads on its own time: a call that needs the window needs only its making.
        await Promise.race([opening, new Promise((made) => setImmediate(made))]);
        return;
      }
      if (revealed && !testmode.hidden) forward(current);
    },
    reveal(by) {
      if (revealed) return;
      revealed = true;
      if (current) forward(current);
      shownOnce(host.dataDir, by);
    },
    revealed: () => revealed,
  };
  return api;
}

/** With no window open nothing is drawn, yet Chromium keeps its GPU process and the buffers it holds. It is ended here, and
 * Chromium starts a fresh one when a window opens again. */
function releaseGpu(): void {
  if (BrowserWindow.getAllWindows().length > 0) return;
  for (const { type, pid } of app.getAppMetrics()) {
    if (type !== 'GPU') continue;
    try {
      process.kill(pid);
    } catch {
      // It went by itself.
    }
  }
}
