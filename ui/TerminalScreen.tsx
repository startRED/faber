import { FitAddon } from '@xterm/addon-fit';
import { Terminal as Emulator } from '@xterm/xterm';
import { api } from './api.ts';
import { t } from './i18n.ts';
import { attempt } from './refused.ts';
import { allowedLink, PENDING_MAX } from './terminal-flow.ts';
import type { TerminalLink } from './terminal-link.ts';

// The emulator of the person's own terminal (its sheet is `.xterm` in styles.css, written with Faber's tokens). Nothing in this file loads until the person opens the interactive terminal
// (`Terminal.tsx` imports it on demand), and `dispose` takes the emulator, its buffers and every listener away.

export interface ShellOptions {
  link: TerminalLink;
  conversationId: string;
  fontSize: number;
  scrollback: number;
  windows: boolean;
  /** The shell ended; the emulator stays on screen, with its last lines, until the person leaves. */
  onExit: (code?: number | null) => void;
}

export interface ShellView {
  focus(): void;
  /** Text size and scrollback of a terminal that is open: a changed Setting shows in it at once. */
  tune(fontSize: number, scrollback: number): void;
  dispose(): void;
}

/** The most one `terminal_write` carries is 64 KiB; a paste goes in pieces well under it, never cutting a character. */
const PIECE = 16_384;

const token = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

// The colours and the font come from the look's tokens; the sixteen ANSI colours are one readable set per scheme.
const ANSI_DARK = ['#3b3f45', '#f07178', '#7bd88f', '#e6c07b', '#6cb6ff', '#c792ea', '#56d4dd', '#cfd3d8', '#6b7078', '#ff8b92', '#9be8a8', '#f3d38f', '#8cc8ff', '#d9a8f5', '#7fe3ea', '#f4f6f8'];
const ANSI_LIGHT = ['#24292f', '#cf222e', '#116329', '#7d4e00', '#0550ae', '#8250df', '#1b7c83', '#6e7781', '#57606a', '#a40e26', '#1a7f37', '#9a6700', '#0969da', '#a475f9', '#3192aa', '#8c959f'];

function theme() {
  const light = document.documentElement.style.colorScheme === 'light';
  const [black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] = light ? ANSI_LIGHT : ANSI_DARK;
  return {
    background: token('--s1', light ? '#ffffff' : '#0e0f11'),
    foreground: token('--ink', light ? '#1f2328' : '#e8eaed'),
    cursor: token('--accent', '#9be564'),
    cursorAccent: token('--s1', light ? '#ffffff' : '#0e0f11'),
    // Solid: the emulator thins it itself, and reads no color-mix(), the form of --accent-soft.
    selectionBackground: token('--accent', '#9be564'),
    black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
  };
}

/** Moves the keyboard to the control before or after the terminal: a terminal swallows Tab, so Ctrl+Tab and Ctrl+Shift+Tab leave it. */
function leave(from: HTMLElement, backward: boolean) {
  const all = [...document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((el) => el.offsetParent !== null && !from.contains(el));
  const before = all.filter((el) => from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
  const after = all.filter((el) => from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  (backward ? before.at(-1) : after[0])?.focus();
}

export async function mountShell(host: HTMLElement, options: ShellOptions): Promise<ShellView> {
  const { link, conversationId: id } = options;
  // The cell size is measured once, from the font as it is now: wait for the look's own font so the grid is not sized by a fallback.
  // The code font: `--font-data` is the look's font for numbers, a proportional one in most looks, which spreads a terminal's letters.
  const family = token('--font-mono', 'ui-monospace, Consolas, monospace');
  await document.fonts.load(`${options.fontSize}px ${family}`).catch(() => []);
  const emulator = new Emulator({
    fontFamily: family,
    fontSize: options.fontSize,
    scrollback: options.scrollback,
    cursorBlink: false,
    theme: theme(),
    // ConPTY reflows lines itself; telling the emulator keeps wrapped lines whole when the panel is resized.
    windowsPty: options.windows ? { backend: 'conpty' } : undefined,
    allowProposedApi: false,
    // A link in the output (OSC 8) opens only as a web page, through Faber's own link command; the default would open any scheme.
    linkHandler: { activate: (_event, text) => { const url = allowedLink(text); if (url) attempt(() => api.openLink(url)); } },
  });
  const fit = new FitAddon();
  emulator.loadAddon(fit);
  // What a program prints cannot touch the clipboard or ask the window anything: clipboard sequences and every window
  // operation (title reports among them) are swallowed. Titles a program sets change nothing on screen.
  emulator.parser.registerOscHandler(52, () => true);
  emulator.parser.registerCsiHandler({ final: 't' }, () => true);
  emulator.open(host);
  emulator.textarea?.setAttribute('aria-label', t('terminal.inputName'));
  emulator.textarea?.setAttribute('aria-description', t('terminal.leaveHint'));
  let disposed = false;
  let ended = false;

  // Output reaches the emulator once per frame, whatever the number of events.
  let pending: string[] = [];
  let waiting = 0;
  // Output piled up past the cap (a hidden window draws nothing): it is dropped whole and the engine's replay is painted again.
  let stale = false;
  let resyncing = false;
  let frame = 0;
  const resync = async () => {
    stale = false;
    resyncing = true;
    try {
      emulator.reset();
      const again = await link.open(id, emulator.cols, emulator.rows);
      if (!disposed && again.replay) emulator.write(again.replay);
    } catch {
      // The terminal is gone or the engine did not answer: the screen stays as reset, and the shell's end is told by its own event.
    } finally {
      resyncing = false;
    }
  };
  const flush = () => {
    frame = 0;
    if (stale) {
      void resync();
      return;
    }
    if (disposed || !pending.length) return;
    const text = pending.join('');
    pending = [];
    waiting = 0;
    emulator.write(text);
  };
  const print = (text: string) => {
    // While the screen reads the replay, what the engine prints is already in it; past the cap everything waits for the replay.
    if (resyncing || stale) return;
    pending.push(text);
    waiting += text.length;
    if (waiting > PENDING_MAX) {
      pending = [];
      waiting = 0;
      stale = true;
    }
    if (!frame) frame = requestAnimationFrame(flush);
  };

  // What is typed goes one piece after another, in order.
  let sending: Promise<unknown> = Promise.resolve();
  const send = (data: string) => {
    for (let at = 0; at < data.length;) {
      let end = Math.min(data.length, at + PIECE);
      // Never split a surrogate pair.
      if (end < data.length && data.charCodeAt(end - 1) >= 0xd800 && data.charCodeAt(end - 1) <= 0xdbff) end--;
      const piece = data.slice(at, end);
      sending = sending.then(() => (ended ? undefined : link.write(id, piece))).catch(() => {});
      at = end;
    }
  };
  const typed = emulator.onData(send);

  // A paste is plain text: no escape character can reach the shell, so a pasted text cannot end the bracketed paste early.
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const text = event.clipboardData?.getData('text/plain').replaceAll('\u001b', '') ?? '';
    if (text) emulator.paste(text);
  };
  host.addEventListener('paste', onPaste, true);

  const copy = () => {
    const text = emulator.getSelection();
    if (text) void navigator.clipboard?.writeText(text).catch(() => {});
    return !!text;
  };
  emulator.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown') return true;
    // Ctrl+Tab and Ctrl+Shift+Tab leave the terminal.
    if (event.key === 'Tab' && event.ctrlKey && !event.altKey) {
      event.preventDefault();
      leave(host, event.shiftKey);
      return false;
    }
    // Copy as Windows Terminal does: Ctrl+Shift+C always, Ctrl+C only while text is selected (else it interrupts).
    if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'c' && (event.shiftKey || emulator.hasSelection())) {
      copy();
      if (!event.shiftKey) emulator.clearSelection();
      event.preventDefault();
      return false;
    }
    // Paste is the browser's own paste event (Ctrl+V and Ctrl+Shift+V), handled above.
    return !(event.ctrlKey && event.key.toLowerCase() === 'v');
  });

  // Size follows the panel: the fit is debounced, and the shell hears the new size once.
  let size = { cols: 0, rows: 0 };
  let resizing: ReturnType<typeof setTimeout> | undefined;
  const refit = () => {
    resizing = undefined;
    if (disposed || !host.isConnected || host.offsetParent === null) return;
    fit.fit();
    if (emulator.cols !== size.cols || emulator.rows !== size.rows) {
      size = { cols: emulator.cols, rows: emulator.rows };
      if (!ended) void link.resize(id, size.cols, size.rows).catch(() => {});
    }
  };
  const observer = new ResizeObserver(() => {
    clearTimeout(resizing);
    resizing = setTimeout(refit, 30);
  });
  observer.observe(host);
  // A window that was minimised can come back with an empty canvas: paint it again, and keep the keyboard where it was.
  const onFocus = () => {
    if (disposed) return;
    refit();
    emulator.refresh(0, emulator.rows - 1);
  };
  window.addEventListener('focus', onFocus);
  // The look changed (a theme, light or dark): the emulator takes the new tokens.
  let restyle = 0;
  const looks = new MutationObserver(() => {
    cancelAnimationFrame(restyle);
    restyle = requestAnimationFrame(() => { if (!disposed) emulator.options.theme = theme(); });
  });
  looks.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-base'] });

  let unlisten: (() => void) | undefined;
  let attached = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearTimeout(resizing);
    cancelAnimationFrame(frame);
    cancelAnimationFrame(restyle);
    observer.disconnect();
    looks.disconnect();
    window.removeEventListener('focus', onFocus);
    host.removeEventListener('paste', onPaste, true);
    typed.dispose();
    unlisten?.();
    pending = [];
    // The shell goes on; the screen only stops listening, and what it prints meanwhile fills the engine's replay.
    if (attached) void link.detach(id).catch(() => {});
    emulator.dispose();
    host.replaceChildren();
  };
  try {
    unlisten = await link.hear((heard) => {
      if (heard.id !== id || disposed) return;
      if (heard.type === 'data') print(heard.data);
      else {
        ended = true;
        print(`\r\n\u001b[2m${t('terminal.ended', { code: heard.code ?? '?' })}\u001b[0m\r\n`);
        options.onExit(heard.code);
      }
    });
    fit.fit();
    size = { cols: emulator.cols, rows: emulator.rows };
    const opened = await link.open(id, size.cols, size.rows);
    attached = true;
    if (opened.replay) emulator.write(opened.replay);
    emulator.focus();
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    focus: () => emulator.focus(),
    tune: (fontSize, scrollback) => {
      emulator.options.fontSize = fontSize;
      emulator.options.scrollback = scrollback;
      refit();
    },
    dispose,
  };
}
