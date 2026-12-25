// The menu of the right button over a page of the browser: what the browser of 2.0 had there and Faber's browser can do. A page
// opens no window and saves no file, so nothing here offers it.
import type { ContextMenuParams } from 'electron';
import type { Words } from './question-rules.ts';

type Given = Pick<ContextMenuParams, 'linkURL' | 'mediaType' | 'hasImageContents' | 'srcURL' | 'isEditable' | 'selectionText' | 'editFlags' | 'x' | 'y'>;
/** What the menu does to the page. */
export interface MenuActs {
  /** A key of the browser, answered where the keyboard's is. */
  key(key: 'back' | 'forward' | 'reload'): void;
  find(): void;
  print(): void;
  copyText(text: string): void;
  copyImage(x: number, y: number): void;
  edit(what: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'selectAll'): void;
}
export interface MenuItem { label?: string; enabled?: boolean; accelerator?: string; type?: 'separator'; click?: () => void }

const web = (address: string): boolean => /^https?:/i.test(address);

export function menuOf(words: Words, on: Given, goes: { back: boolean; forward: boolean }, acts: MenuActs): MenuItem[] {
  const groups: MenuItem[][] = [];
  const { editFlags: can } = on;
  if (on.linkURL && !/^javascript:/i.test(on.linkURL)) groups.push([{ label: words('menuCopyLink'), click: () => acts.copyText(on.linkURL) }]);
  if (on.mediaType === 'image' && on.hasImageContents) {
    groups.push([
      { label: words('menuCopyImage'), click: () => acts.copyImage(on.x, on.y) },
      ...(web(on.srcURL) ? [{ label: words('menuCopyImageLink'), click: () => acts.copyText(on.srcURL) }] : []),
    ]);
  }
  if (on.isEditable) {
    groups.push([
      { label: words('menuUndo'), accelerator: 'Ctrl+Z', enabled: can.canUndo, click: () => acts.edit('undo') },
      { label: words('menuRedo'), accelerator: 'Ctrl+Y', enabled: can.canRedo, click: () => acts.edit('redo') },
    ], [
      { label: words('menuCut'), accelerator: 'Ctrl+X', enabled: can.canCut, click: () => acts.edit('cut') },
      { label: words('menuCopy'), accelerator: 'Ctrl+C', enabled: can.canCopy, click: () => acts.edit('copy') },
      { label: words('menuPaste'), accelerator: 'Ctrl+V', enabled: can.canPaste, click: () => acts.edit('paste') },
      { label: words('menuPastePlain'), accelerator: 'Ctrl+Shift+V', enabled: can.canPaste, click: () => acts.edit('pasteAndMatchStyle') },
      { label: words('menuSelectAll'), accelerator: 'Ctrl+A', enabled: can.canSelectAll, click: () => acts.edit('selectAll') },
    ]);
  } else if (on.selectionText.trim()) {
    groups.push([{ label: words('menuCopy'), accelerator: 'Ctrl+C', click: () => acts.edit('copy') }]);
  }
  if (groups.length === 0) {
    groups.push([
      { label: words('menuBack'), accelerator: 'Alt+Left', enabled: goes.back, click: () => acts.key('back') },
      { label: words('menuForward'), accelerator: 'Alt+Right', enabled: goes.forward, click: () => acts.key('forward') },
      { label: words('menuReload'), accelerator: 'Ctrl+R', click: () => acts.key('reload') },
    ], [
      { label: words('menuFind'), accelerator: 'Ctrl+F', click: acts.find },
      { label: words('menuPrint'), accelerator: 'Ctrl+P', click: acts.print },
    ]);
  }
  return groups.flatMap((group, at) => (at === 0 ? group : [{ type: 'separator' as const }, ...group]));
}
