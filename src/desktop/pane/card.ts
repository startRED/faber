// A small view of Faber's own over a page of the browser: a question that page raised, or the bar that looks for words in it.
// The page under it cannot draw there, read it or press it. It exists only while it shows.
import { type BrowserWindow, session, WebContentsView } from 'electron';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type Box, cardBox } from './question-rules.ts';

export interface Question {
  title: string;
  text?: string;
  fields?: { label: string; secret?: boolean; value?: string }[];
  /** One of these is picked; the first one is, to begin with. */
  choices?: { title: string; detail?: string }[];
  /** A box to tick. */
  check?: string | null;
  /** The main one answers Enter. */
  buttons: { id: string; label: string; main?: boolean }[];
}
export interface FindBar { label: string; previous: string; next: string; close: string }
export interface Look { dark: boolean; back: string; language: string }
/** What the person did: the button's id, '' for Escape. */
export interface Said { id: string; values: string[]; choice?: number; checked?: boolean }

export interface Card {
  place(over: Box): void;
  /** What the person does next; null once the card is gone. */
  next(): Promise<Said | null>;
  count(text: string): void;
  focus(): void;
  close(): void;
}

const script = () => readFileSync(path.join(import.meta.dirname, 'card-page.cjs'), 'utf8');

export async function openCard(window: BrowserWindow, over: Box, look: Look, drawn: { question: Question } | { find: FindBar }): Promise<Card> {
  const view = new WebContentsView({
    webPreferences: { session: session.fromPartition('faber-cards', { cache: false }), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false },
  });
  const contents = view.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => event.preventDefault());
  const run = (source: string): Promise<unknown> => contents.executeJavaScript(source);
  let closed = false;
  let height = 0;
  const gone = Promise.withResolvers<null>();
  const finding = 'find' in drawn;
  const card: Card = {
    place(box) {
      if (!closed) view.setBounds(cardBox(box, height, finding));
    },
    next: () => Promise.race([run('faberCard.next()').catch(() => null) as Promise<Said | null>, gone.promise]),
    count: (text) => void run(`faberCard.count(${JSON.stringify(text)})`).catch(() => {}),
    focus() {
      // Never the window itself: the person may be in another program.
      if (!closed && window.isFocused()) contents.focus();
    },
    close() {
      if (closed) return;
      closed = true;
      gone.resolve(null);
      if (!window.isDestroyed()) window.contentView.removeChildView(view);
      contents.close();
    },
  };
  window.once('closed', card.close);
  contents.once('destroyed', () => window.removeListener('closed', card.close));
  contents.once('render-process-gone', card.close);
  view.setBackgroundColor(look.back);
  view.setBorderRadius(10);
  try {
    // The page process of the card before may still be ending: Chromium then fails this load once.
    await contents.loadURL('about:blank').catch((error: unknown) => (closed ? Promise.reject(error) : contents.loadURL('about:blank')));
    await run(script());
    // Its width first: the height follows from it.
    height = 1;
    card.place(over);
    window.contentView.addChildView(view);
    height = Number(await run(`faberCard.show(${JSON.stringify({ ...look, ...drawn })})`));
    card.place(over);
    card.focus();
  } catch (error) {
    card.close();
    throw error;
  }
  return card;
}
