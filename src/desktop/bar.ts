// The page's top bar is the window's title bar. To Windows that strip is a real caption: it drags, snaps, maximizes and has the
// system menu, and the page gets no mouse there, whatever is drawn over it.
import type { BrowserWindow, WebContents } from 'electron';

/** What drags the window. The first rule gives the bar's own buttons their clicks. The second does it for whatever opens above
 * the bar: everything in the top layer (a dialog, a popover) and the right-click menu, which is the only one with a layer of its
 * own up there (tests/node/desktop/bar.test.ts holds ui/ to that). What lies under the bar, a picture seen whole for one, is not
 * named here: it would take the drag away from a bar that is in sight. The third keeps that for the unseen sheet the browser lays
 * over the whole window behind a dialog or a popover, which would inherit theirs. */
export const BAR_STYLE = '[data-tauri-drag-region]{-webkit-app-region:drag}'
  + '[data-tauri-drag-region] :not([data-tauri-drag-region]),dialog,[popover],.cmenu{-webkit-app-region:no-drag}'
  + '::backdrop{-webkit-app-region:initial}';

/** Windows' word for a press on the title bar: the left, right and middle button (WM_NC*BUTTONDOWN). */
const PRESSES = [0xa1, 0xa4, 0xa7];
const HTCAPTION = 2;

/** Tells the page of a press on its bar, which it closes menus on as on any press outside them. Windows still does all it does
 * with that press: this only listens. */
export function hearBar(window: BrowserWindow): void {
  if (process.platform !== 'win32') return;
  for (const press of PRESSES) {
    window.hookWindowMessage(press, (where) => {
      if (where.readUInt32LE(0) === HTCAPTION && !window.webContents.isDestroyed()) window.webContents.send('faber:bar-pressed');
    });
  }
}

/** Keeps a site from passing for the title bar: Electron hears the same style from the page of a view, and a click there would
 * drag Faber's window. The person's own origin wins over whatever the site says. */
export function neverBar(contents: WebContents): void {
  contents.on('dom-ready', () => void contents.insertCSS('*,::backdrop{-webkit-app-region:initial!important}', { cssOrigin: 'user' }).catch(() => {}));
}
