// What a page of the person's browser says when its address did not open. The window has no error page of its own: without
// this it stays blank, and only a count of errors tells that something went wrong.
import type { WebContents } from 'electron';
import type { Words } from './question-rules.ts';

const WHY = {
  ERR_NAME_NOT_RESOLVED: 'unreachableName',
  ERR_CONNECTION_REFUSED: 'unreachableRefused',
  ERR_INTERNET_DISCONNECTED: 'unreachableOffline',
  ERR_CONNECTION_TIMED_OUT: 'unreachableSlow',
  ERR_TIMED_OUT: 'unreachableSlow',
} as const;

/**
 * The script that writes it into the blank page, or `null` when there is nothing to say: the load was stopped or replaced, or
 * Faber itself refused it. It looks where it is first, so a page that came meanwhile is never touched: no site can have
 * that address. The words go in as text, never as markup.
 */
export function unreachableScript(words: Words, code: string, address: string): string | null {
  if (code === '' || code === 'ERR_ABORTED' || code.startsWith('ERR_BLOCKED_BY_')) return null;
  const why = Object.hasOwn(WHY, code) ? words(WHY[code as keyof typeof WHY]) : '';
  const lines = [words('unreachableTitle'), address, why, words('unreachableAgain'), code].map((line) => line.slice(0, 300));
  return `(() => {
  if (location.href !== 'chrome-error://chromewebdata/' || document.body?.childElementCount) return;
  const [title, address, why, again, code] = ${JSON.stringify(lines).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)};
  document.documentElement.style.colorScheme = 'light dark';
  document.body.style.cssText = 'margin:0;min-height:100vh;display:grid;place-content:center;gap:10px;padding:32px;box-sizing:border-box;font:15px/1.5 system-ui,sans-serif;overflow-wrap:anywhere';
  for (const [tag, text, css] of [['h1', title, 'margin:0;font-size:20px;font-weight:600'], ['p', address, 'margin:0;opacity:.75'], ['p', why, 'margin:0;max-width:52ch'], ['p', again, 'margin:0;max-width:52ch'], ['small', code, 'opacity:.6']]) {
    if (!text) continue;
    const line = document.createElement(tag);
    line.textContent = text;
    line.style.cssText = css;
    document.body.append(line);
  }
})()`;
}

/** Writes it once the page rests. A load that begins meanwhile drops it: its own page, blank or not, says what became of it. */
export function tellUnreachable(contents: Pick<WebContents, 'on' | 'isLoading' | 'executeJavaScript'>, words: () => Words): void {
  let unsaid: string | null = null;
  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) unsaid = null;
  });
  contents.on('did-fail-load', (_event, _code, why, url, isMainFrame) => {
    if (isMainFrame) unsaid = unreachableScript(words(), why.replace(/^net::/, ''), url);
  });
  contents.on('did-stop-loading', () => {
    if (unsaid === null || contents.isLoading()) return;
    const script = unsaid;
    unsaid = null;
    void contents.executeJavaScript(script).catch(() => undefined);
  });
}
