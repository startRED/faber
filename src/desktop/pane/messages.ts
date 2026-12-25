// `alert`, `confirm` and `prompt` of the page the person looks at, drawn by Faber: they name the site, so no page speaks as
// Faber does, and one that repeats itself can be silenced. A page nobody sees is answered at once, as if it was closed.
import type { WebContents, WebFrameMain } from 'electron';
import type { Questions } from './questions.ts';
import { messageQuestion, siteName, type Words } from './question-rules.ts';

type Asked = { dialogType: string; messageText: string; defaultPromptText: string; frame: WebFrameMain | null };

/** Electron replaces `prompt` in every page by one that throws. The browser's own is still in a frame the page makes, and
 * called for this window it asks as any page of Chromium does. That frame, known by its name, keeps its own. */
export const PROMPT = `if (window.name !== 'faber-prompt') window.prompt = function prompt(message = '', value = '') {
  const frame = document.createElement('iframe');
  frame.name = 'faber-prompt';
  frame.style.display = 'none';
  (document.documentElement ?? document).append(frame);
  try {
    return frame.contentWindow.prompt.call(window, message, value);
  } finally {
    frame.remove();
  }
};`;

/** Electron tells a page that nobody answered yet that it was refused, and the page then never asks. */
export const NOTICES = `(() => {
  const own = globalThis.Notification && Object.getOwnPropertyDescriptor(Notification, 'permission');
  if (own?.get) Object.defineProperty(Notification, 'permission', { ...own, get: () => (own.get.call(Notification) === 'denied' ? 'default' : own.get.call(Notification)) });
})();`;

/** Takes these messages over from Electron, which shows them as its own, with no site's name. The two events are Electron's
 * inner ones: pane.proof.mjs shows they still come. */
export function openMessages(contents: WebContents, questions: Questions, words: () => Words): void {
  /** How many messages each site showed; Infinity once the person silenced it. */
  const shown = new Map<string, number>();
  const inner = contents as unknown as NodeJS.EventEmitter;
  inner.removeAllListeners('-run-dialog');
  inner.on('-run-dialog', (asked: Asked, answer: (accepted: boolean, text: string) => void) => {
    const site = siteName(asked.frame?.url ?? '', words());
    const before = shown.get(site) ?? 0;
    if (before === Infinity) return answer(false, '');
    shown.set(site, before + 1);
    const question = messageQuestion(words(), { kind: asked.dialogType, site, text: asked.messageText, value: asked.defaultPromptText, again: before > 0 });
    void questions.ask(question).then((said) => {
      if (said?.checked) shown.set(site, Infinity);
      answer(said?.id === 'ok', said?.values[0] ?? '');
    });
  });
  inner.on('-cancel-dialogs', () => questions.drop());
}
