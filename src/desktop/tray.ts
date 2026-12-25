// The tray icon: a number on it while an agent needs the person, a tooltip with the words, and one notification per
// question. What to show and when to notify is decided by plain functions in `src/host/tray`; this file hands those answers
// to the system.
import { app, type BrowserWindow, dialog, Menu, nativeImage, type NativeImage, Notification, screen, Tray } from 'electron';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { glyph, traySide, withBadge } from '../host/tray/badge.ts';
import { type Brief, type Counts, createWatch, delivery, ENGLISH, shellTexts, type ShellTexts, type Spoken, spoken, stoppedText, tooltip } from '../host/tray/decide.ts';
import { attention } from '../host/tray/front.ts';
import { chimeWav } from './chime.ts';
import { frontReads } from './native.ts';
import type { ShellSettings } from './wire.ts';

const TEXTS = 'shell-texts.json';

/** The words the screen sent last, so a Faber started with the system speaks the person's language. */
export function loadTexts(dataDir: string): ShellTexts {
  try {
    return shellTexts(JSON.parse(readFileSync(path.join(dataDir, TEXTS), 'utf8'))) ?? ENGLISH;
  } catch {
    return ENGLISH;
  }
}

export function saveTexts(dataDir: string, texts: ShellTexts): void {
  const file = path.join(dataDir, TEXTS);
  const part = `${file}.tmp`;
  try {
    writeFileSync(part, JSON.stringify(texts), { flush: true });
    renameSync(part, file);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
}

export type TrayHost = {
  dataDir: string;
  icons: string;
  window: () => BrowserWindow | null;
  show: () => void;
  showConversation: (id: string) => void;
  settings: () => ShellSettings;
};

export interface FaberTray {
  running(revision: number, items: readonly Brief[]): void;
  halted(title: string, why: string, ai: string | null): void;
  /** The window closed: while something runs, one short note that Faber stays and the work goes on. */
  windowClosed(): void;
  setTexts(value: unknown): void;
  texts(): ShellTexts;
  destroy(): void;
}

export function createTray(host: TrayHost): FaberTray {
  let texts = loadTexts(host.dataDir);
  let now: Counts = { running: 0, needsYou: 0 };
  let drawn = '';
  const watch = createWatch();
  // A notice the system still shows is kept here: one collected by the garbage collector loses its click.
  const shown = new Set<Notification>();

  const side = () => traySide(screen.getPrimaryDisplay().scaleFactor);
  /** The picture for this display; a badge that cannot be drawn leaves the plain one. */
  function picture(px: 16 | 24 | 32, needsYou: number): NativeImage {
    const plain = nativeImage.createFromPath(path.join(host.icons, `tray-${px}.png`));
    const c = glyph(needsYou);
    const { width, height } = plain.getSize();
    if (c === null) return plain;
    // Electron's pixels are blue first, and the shipped pictures are opaque where the badge goes or empty: the drawing
    // rules only need the colours in their own order.
    const swapped = (px: Uint8Array) => {
      const out = Uint8Array.from(px);
      for (let at = 0; at < out.length; at += 4) [out[at], out[at + 2]] = [out[at + 2] ?? 0, out[at] ?? 0];
      return out;
    };
    const badged = withBadge(swapped(plain.toBitmap()), width, height, c);
    return badged ? nativeImage.createFromBitmap(Buffer.from(swapped(badged)), { width, height }) : plain;
  }

  function askThenQuit(): void {
    if (now.running === 0) return app.quit();
    const question = { message: texts.quitAsk, title: 'Faber', type: 'info' as const, buttons: [texts.quit, texts.quitKeep], defaultId: 0, cancelId: 1, noLink: true };
    const parent = host.window();
    void (parent ? dialog.showMessageBox(parent, question) : dialog.showMessageBox(question)).then(({ response }) => {
      if (response === 0) app.quit();
    });
  }

  const icon = new Tray(picture(side(), 0));
  function say(): void {
    icon.setToolTip(tooltip(texts, now));
  }
  function words(): void {
    icon.setContextMenu(Menu.buildFromTemplate([{ label: texts.open, click: host.show }, { label: texts.quit, click: askThenQuit }]));
    say();
  }
  icon.on('click', host.show);
  words();

  async function deliver(notices: readonly Spoken[]): Promise<void> {
    if (notices.length === 0) return;
    const reads = await frontReads();
    for (const { text, conversationId } of notices) {
      // Read again at delivery, in case the person came back meanwhile.
      const send = delivery(host.window()?.isFocused() ?? false, attention(reads, process.pid), host.settings());
      if (send.sound) void playChime(host.window()).catch((error: unknown) => console.error('faber: the attention chime could not play:', error));
      if (!send.toast || !Notification.isSupported()) continue;
      const notice = new Notification({ title: text, silent: true });
      shown.add(notice);
      const done = () => shown.delete(notice);
      notice.on('click', () => {
        done();
        if (conversationId === null) host.show();
        else host.showConversation(conversationId);
      });
      notice.on('close', done);
      notice.on('failed', (_event, error) => {
        done();
        console.error('faber: the notification could not be sent:', error);
      });
      notice.show();
    }
  }

  return {
    running(revision, items) {
      const update = watch.take(revision, items, host.window()?.isFocused() ?? false);
      if (update === null) return;
      const px = side();
      const next = `${update.counts.running} ${update.counts.needsYou} ${px}`;
      now = update.counts;
      if (next !== drawn) {
        drawn = next;
        say();
        icon.setImage(picture(px, now.needsYou));
      }
      void deliver(spoken(texts, update));
    },
    halted: (title, why, ai) => void deliver([{ text: stoppedText(texts, title, why, ai), conversationId: null }]),
    windowClosed: () => void (now.running > 0 && deliver([{ text: texts.closedNote, conversationId: null }])),
    setTexts(value) {
      const sent = shellTexts(value);
      if (sent === null) throw new Error('error.host.badArgs');
      if (JSON.stringify(sent) !== JSON.stringify(texts)) {
        try {
          saveTexts(host.dataDir, sent);
        } catch (error) {
          console.error("faber: the tray's words could not be kept:", error);
        }
        texts = sent;
      }
      words();
    },
    texts: () => texts,
    destroy: () => icon.destroy(),
  };
}

/** Electron has no sound of its own: the screen's page plays the chime, or, with Faber in the tray, a page made for it that
 * goes as soon as it ends. */
async function playChime(open: BrowserWindow | null): Promise<void> {
  const play = `new Promise((done, failed) => { const chime = new Audio(${JSON.stringify(`data:audio/wav;base64,${chimeWav().toString('base64')}`)}); chime.onended = () => done(); chime.onerror = () => failed(new Error('unplayable')); chime.play().catch(failed); })`;
  if (open && !open.webContents.isLoading()) {
    await open.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: play }], true);
    return;
  }
  const { BrowserWindow: Window } = await import('electron');
  const player = new Window({ show: false, width: 1, height: 1, skipTaskbar: true, webPreferences: { sandbox: true, partition: 'chime', autoplayPolicy: 'no-user-gesture-required' } });
  try {
    await player.loadURL('about:blank');
    await player.webContents.executeJavaScript(play, true);
  } finally {
    player.destroy();
  }
}
