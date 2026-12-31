// One DevTools connection to the app's screen, over FABER_CDP_PORT (testkit/src/cdp.rs).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const CALL_LIMIT = 30_000;
export const DEFAULT_WAIT = 15_000;

type Answer = { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void };

const KEYS: Record<string, [code: string, virtual: number, text?: string]> = {
  Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], Tab: ['Tab', 9], Backspace: ['Backspace', 8], Delete: ['Delete', 46],
  ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
  Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], ' ': ['Space', 32, ' '],
  ';': ['Semicolon', 186, ';'], ',': ['Comma', 188, ','], '.': ['Period', 190, '.'], '/': ['Slash', 191, '/'], '+': ['Equal', 187, '+'], '-': ['Minus', 189, '-'],
};

function keyInfo(key: string): { key: string; code: string; virtual: number; text: string | undefined } {
  if (key === 'Space') return keyInfo(' ');
  const known = KEYS[key];
  if (known) return { key, code: known[0], virtual: known[1], text: known[2] };
  if (/^[a-z]$/i.test(key)) return { key, code: `Key${key.toUpperCase()}`, virtual: key.toUpperCase().charCodeAt(0), text: key };
  if (/^[0-9]$/.test(key)) return { key, code: `Digit${key}`, virtual: key.charCodeAt(0), text: key };
  const f = /^F([1-9]|1[0-2])$/.exec(key);
  if (f) return { key, code: key, virtual: 111 + Number(f[1]), text: undefined };
  throw new Error(`unknown key ${key}`);
}

/** Runs in the page: reads `expression` again at every change of the document, for up to `budget` ms. */
function waiter(expression: string, budget: number, acceptNoWhy: boolean): string {
  const accepted = acceptNoWhy ? '(v) => !v || !v.why' : '(v) => Boolean(v)';
  return `new Promise((resolve) => {
    const read = () => (${expression});
    const accept = ${accepted};
    let value, busy = false, watch, timer, tick;
    const end = (answer) => { watch.disconnect(); clearTimeout(timer); clearInterval(tick); resolve(answer); };
    const look = async () => {
      if (busy) return;
      busy = true;
      try { value = await read(); if (accept(value)) end({ done: true, value }); } catch (error) { end({ error: String(error) }); }
      busy = false;
    };
    watch = new MutationObserver(() => setTimeout(look, 16));
    watch.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    tick = setInterval(look, 50);
    timer = setTimeout(() => end({ done: false, value }), ${budget});
    look();
  })`;
}

export class Cdp {
  #socket: WebSocket;
  #waiting = new Map<number, Answer>();
  #next = 1;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(String(data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string } };
      const call = id === undefined ? undefined : this.#waiting.get(id);
      if (!call) return;
      this.#waiting.delete(id as number);
      if (error) call.reject(new Error(error.message));
      else call.resolve(result ?? {});
    };
    socket.onclose = () => {
      for (const call of this.#waiting.values()) call.reject(new Error('the app closed the DevTools connection'));
      this.#waiting.clear();
    };
  }

  /** The screen's page, not a frame it draws nor the browser pane; `which`: the page of another address. */
  static async connect(port: number, withinMs = 500, which = /^(faber:\/\/app|https?:\/\/tauri\.localhost|tauri:)/): Promise<Cdp> {
    const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(withinMs) })).json()) as
      Array<{ type: string; url: string; webSocketDebuggerUrl?: string }>;
    const page = list.find((target) => target.type === 'page' && which.test(target.url));
    if (!page?.webSocketDebuggerUrl) throw new Error(`no page among ${list.map((target) => target.url).join(', ')}`);
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error('the DevTools socket refused the connection'));
    });
    return new Cdp(socket);
  }

  /** The number of the process that owns the port. */
  static async owner(port: number): Promise<number> {
    const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).json()) as { webSocketDebuggerUrl: string };
    const socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: () => reject(new Error('the DevTools socket refused the connection')) }));
    const browser = new Cdp(socket);
    const { processInfo } = (await browser.call('SystemInfo.getProcessInfo')) as { processInfo: { type: string; id: number }[] };
    browser.close();
    const own = processInfo.find(({ type }) => type === 'browser');
    if (!own) throw new Error('no browser process');
    return own.id;
  }

  close(): void {
    this.#socket.close();
  }

  call(method: string, params: object = {}): Promise<Record<string, unknown>> {
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new Error(`${method} did not answer in ${CALL_LIMIT / 1000} s`));
      }, CALL_LIMIT);
      this.#waiting.set(id, {
        resolve: (value) => { clearTimeout(late); resolve(value); },
        reject: (error) => { clearTimeout(late); reject(error); },
      });
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const result = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    const thrown = result.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
    if (thrown) throw new Error(`page script failed: ${thrown.exception?.description ?? thrown.text}`);
    return (result.result as { value?: unknown }).value as T;
  }

  /** Waits in the page until the value is truthy (or, with `noWhy`, has no `why`). Returns the last value and whether it was accepted. */
  async settle<T = unknown>(expression: string, deadline: number, noWhy = false): Promise<{ done: boolean; value: T }> {
    for (;;) {
      const budget = Math.max(0, Math.min(2000, deadline - Date.now() - 150));
      const answer = await this.eval<{ done?: boolean; value?: T; error?: string }>(waiter(expression, budget, noWhy));
      if (answer.error !== undefined) throw new Error(`page script failed: ${answer.error}`);
      if (answer.done || Date.now() + 150 >= deadline) return { done: answer.done === true, value: answer.value as T };
    }
  }

  async waitFor(what: string, expression: string, timeout = DEFAULT_WAIT): Promise<void> {
    const { done } = await this.settle(expression, Date.now() + timeout);
    if (!done) throw new Error(`timed out after ${timeout / 1000} s waiting for ${what}`);
  }

  async moveTo(x: number, y: number): Promise<void> {
    await this.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  }

  async clickAt(x: number, y: number, button: 'left' | 'right' = 'left'): Promise<void> {
    await this.moveTo(x, y);
    for (const [type, buttons] of [['mousePressed', button === 'left' ? 1 : 2], ['mouseReleased', 0]] as const) {
      await this.call('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: 1 });
    }
  }

  async insertText(text: string): Promise<void> {
    await this.call('Input.insertText', { text });
  }

  /** A key or a chord such as `Enter`, `Escape` or `Control+,`. */
  async press(chord: string): Promise<void> {
    const parts = chord.endsWith('++') ? [...chord.slice(0, -2).split('+'), '+'] : chord.split('+');
    const info = keyInfo(parts.pop() ?? '');
    const bits: Record<string, number> = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8 };
    let modifiers = 0;
    for (const part of parts) {
      const bit = bits[part];
      if (bit === undefined) throw new Error(`unknown modifier ${part} in ${chord}`);
      modifiers |= bit;
    }
    // Text is only typed when no command key is held.
    const text = (modifiers & 7) === 0 ? info.text : undefined;
    for (const type of ['keyDown', 'keyUp']) {
      await this.call('Input.dispatchKeyEvent', {
        type, key: info.key, code: info.code, windowsVirtualKeyCode: info.virtual, modifiers, ...(text && type === 'keyDown' ? { text } : {}),
      });
    }
  }

  async screenshot(file: string): Promise<void> {
    const shot = await this.call('Page.captureScreenshot', { format: 'png' });
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(String(shot.data), 'base64'));
  }

  /** Waits for a page that has finished loading. */
  async loaded(deadline: number): Promise<void> {
    while ((await this.eval('document.readyState').catch(() => '')) !== 'complete') {
      if (Date.now() >= deadline) throw new Error('the page did not finish loading');
      await sleep(50);
    }
  }
}
