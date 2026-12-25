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

const WM_PARENTNOTIFY = 0x210;
/** The left, right and middle button, as that message names them. */
const PRESSES = new Set([0x201, 0x204, 0x207]);

/** Tells the page where each press falls, and the page closes menus on one that falls on its bar (ui/bar.ts). A press on a caption
 * reaches the page's own window inside this one, where Electron hears nothing; what this window gets of it is Windows' notice to
 * the parent. Windows still does all it does with that press: this only listens. */
export function hearBar(window: BrowserWindow): void {
  if (process.platform !== 'win32') return;
  window.hookWindowMessage(WM_PARENTNOTIFY, (what, where) => {
    if (PRESSES.has(what.readUInt16LE(0)) && !window.webContents.isDestroyed()) window.webContents.send('faber:pressed', where.readInt16LE(0), where.readInt16LE(2));
  });
}

/** Keeps a site from passing for the title bar: Electron hears the same style from the page of a view, and a click there would
 * drag Faber's window. The person's own origin wins over whatever the site says. */
export function neverBar(contents: WebContents): void {
  // Selectors cannot enter a closed shadow tree. Electron subtracts a later no-drag box from earlier drag regions.
  const css = '*,::before,::after,::backdrop{-webkit-app-region:initial!important}'
    + 'html:root::after{all:initial!important;content:""!important;position:fixed!important;inset:0!important;pointer-events:none!important;-webkit-app-region:no-drag!important}';
  const protect = () => void contents.insertCSS(css, { cssOrigin: 'user' }).catch(() => {});
  contents.on('did-navigate', protect);
  contents.on('dom-ready', protect);
}
