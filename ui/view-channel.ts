// What a drawing's isolated frame may say to the screen, wherever it is shown (in the reply or in the side pane): its
// height and words it offers for the message box. The screen sends it the theme. Nothing here runs a command.
import { closeMenu } from './contextmenu.ts';
// Every surface that draws a page imports this module, so the keyboard guard is in place before any frame.
import './frame-focus.ts';
import { onTheme } from './view-document.ts';

/** Messages a frame may send in any one second; a page past it is let go. */
export const MESSAGES_A_SECOND = 60;

export function viewChannel(frame: () => HTMLIFrameElement | undefined, on: { words: (text: string) => void; flood: () => void; height?: (height: number) => void; /** `ready`: the page stood a moment and this is how it came out; before that, or later, only what went wrong. */ trouble?: (what: string[], ready: boolean) => void }): () => void {
  let from = 0;
  let heard = 0;
  let height: number | undefined;
  let drawing = 0;
  const receive = (event: MessageEvent) => {
    const at = frame();
    if (!at?.isConnected || event.source !== at.contentWindow || event.origin !== 'null') return;
    const now = performance.now();
    if (now - from >= 1000) { from = now; heard = 0; }
    if (++heard > MESSAGES_A_SECOND) return on.flood();
    const data = event.data as { type?: unknown; height?: unknown; text?: unknown; trouble?: unknown; ready?: unknown } | null;
    if (data?.type === 'faber-view-height' && typeof data.height === 'number' && Number.isFinite(data.height)) {
      // One change of the layout per frame of the screen, with the newest height.
      height = data.height;
      drawing ||= requestAnimationFrame(() => { drawing = 0; on.height?.(height!); });
    } else if (data?.type === 'faber-view-prompt' && typeof data.text === 'string') {
      const text = data.text.trim().slice(0, 2000);
      if (text) on.words(text);
    } else if (data?.type === 'faber-view-trouble' && Array.isArray(data.trouble)) {
      on.trouble?.(data.trouble.slice(0, 5).map((each) => String(each).replace(/\s+/g, ' ').slice(0, 240)), data.ready === true);
    } else if (data?.type === 'faber-visual-contextmenu') {
      closeMenu();
    }
  };
  window.addEventListener('message', receive);
  const unthemed = onTheme((css) => frame()?.contentWindow?.postMessage({ type: 'faber-view-theme', css }, '*'));
  return () => {
    cancelAnimationFrame(drawing);
    window.removeEventListener('message', receive);
    unthemed();
  };
}

/** Puts words a view offered into the message box, only ever from the person's click on Faber's own button. */
export const useWords = (conversationId: string, text: string) =>
  document.dispatchEvent(new CustomEvent('faber:piece-fill', { detail: { conversationId, text } }));
