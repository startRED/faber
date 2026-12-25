// Slows one engine command, as a slow disk or a busy engine would. The screen reaches the engine over a MessagePort, so
// the request is held where the page posts it (the Rust scenarios held Tauri's fetch).
import type { Page } from './page.ts';

const patch = (command: string, ms: number, count: number) => `(() => {
  const real = MessagePort.prototype.postMessage;
  let left = ${count};
  MessagePort.prototype.postMessage = function (message, ...rest) {
    if (message?.command === ${JSON.stringify(command)} && left-- > 0) { setTimeout(() => real.call(this, message, ...rest), ${ms}); return; }
    return real.call(this, message, ...rest);
  };
  return true;
})()`;

/** Holds the next `count` requests of `command` for `ms`. */
export async function hold(page: Page, command: string, ms: number, count = 1): Promise<void> {
  await page.eval(patch(command, ms, count));
}

/** Holds every request of `command` in each document loaded from now on, from its first frame. */
export async function holdFromStart(page: Page, command: string, ms: number): Promise<void> {
  await page.cdp.call('Page.enable');
  await page.cdp.call('Page.addScriptToEvaluateOnNewDocument', { source: patch(command, ms, Number.MAX_SAFE_INTEGER) });
}
