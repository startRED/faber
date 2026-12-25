// Ctrl+F on a page of the browser: a bar over its corner, as the browser of 2.0 had. It goes with the page.
import type { FoundInPageResult, WebContents } from 'electron';
import type { Card, FindBar } from './card.ts';
import type { Box, Words } from './question-rules.ts';

export interface Find {
  /** Opens the bar, or gives it the keys when it is open. */
  open(): Promise<void>;
  /** The next or the last one before, of what the bar has. */
  step(forward: boolean): void;
  place(over: Box | null): void;
  close(): void;
}
type Page = Pick<WebContents, 'findInPage' | 'stopFindInPage' | 'on' | 'removeListener' | 'isDestroyed'>;

export function createFind(contents: Page, words: () => Words, draw: (over: Box, bar: FindBar) => Promise<Card>, after: () => void): Find {
  let box: Box | null = null;
  let card: Card | null = null;
  let drawing = false;
  let text = '';
  const counted = (_event: unknown, found: FoundInPageResult): void => {
    if (found.finalUpdate) card?.count(words()('findCount', { at: String(found.activeMatchOrdinal), all: String(found.matches) }));
  };
  const look = (forward: boolean, fresh: boolean): void => {
    if (contents.isDestroyed()) return;
    if (text) return void contents.findInPage(text, { forward, findNext: fresh });
    contents.stopFindInPage('clearSelection');
    card?.count('');
  };
  const find: Find = {
    async open() {
      if (card) return card.focus();
      if (!box || drawing) return;
      drawing = true;
      try {
        const word = words();
        const made = await draw(box, { label: word('find'), previous: word('findPrevious'), next: word('findNext'), close: word('findClose') });
        if (!box) return made.close();
        card = made;
        card.place(box);
      } finally {
        drawing = false;
      }
      contents.on('found-in-page', counted);
      for (let said = await card.next(); said && said.id !== 'close'; said = (await card?.next()) ?? null) {
        text = said.values[0] ?? '';
        look(said.id !== 'previous', said.id === 'typed');
      }
      const open = card !== null;
      find.close();
      if (open) after();
    },
    step(forward) {
      if (card) look(forward, false);
      else void find.open().catch(() => {});
    },
    place(over) {
      box = over;
      if (over) card?.place(over);
      else find.close();
    },
    close() {
      const was = card;
      card = null;
      text = '';
      was?.close();
      if (contents.isDestroyed()) return;
      contents.removeListener('found-in-page', counted);
      if (was) contents.stopFindInPage('keepSelection');
    },
  };
  return find;
}
