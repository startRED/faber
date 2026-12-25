// Spelling in Faber's own text fields, as 2.0's browser had it: Windows' own speller underlines, in the language of Windows,
// and the page's right-click menu offers what it proposes (ui/contextmenu.ts). The sites of the browser pane have none.
import type { BrowserWindow, Session } from 'electron';

/** The most corrections a menu shows. */
const MOST = 4;

/** Chromium would fetch a dictionary from its maker for a language Windows cannot spell. It is sent to an address that answers
 * nobody, so nothing ever leaves this PC for spelling: such a language has no underline, as it had none in 2.0. */
export const NO_DICTIONARIES = 'http://127.0.0.1:1/';

/** The first session access starts dictionary downloads, even before a page opens. */
export async function keepSpellingHere(ready: Promise<void>, sessions: { readonly defaultSession: Pick<Session, 'setSpellCheckerDictionaryDownloadURL'> }): Promise<void> {
  await ready;
  sessions.defaultSession.setSpellCheckerDictionaryDownloadURL(NO_DICTIONARIES);
}

/** Tells the page, at each right-click it lets through, what the word under it could be. */
export function hearSpelling({ webContents }: BrowserWindow): void {
  webContents.on('context-menu', (_event, { frame, isEditable, misspelledWord, dictionarySuggestions }) => {
    if (frame !== webContents.mainFrame) return;
    const word = isEditable ? misspelledWord : '';
    webContents.send('faber:corrections', word, word ? dictionarySuggestions.slice(0, MOST) : []);
  });
}
