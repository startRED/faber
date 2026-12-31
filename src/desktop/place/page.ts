// The small window of a move and of a disk that is away. No engine runs then, so it is a page of its own, with the person's
// colours and language and no script: this process writes in it, and its buttons are links it hears.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import catalog from '../../../ui/locales/place.json' with { type: 'json' };
import type { Words } from '../refusal.ts';
import { tokensOf } from '../rules.ts';
import * as testmode from '../testmode.ts';

export function placeWords(language: string): Words {
  const base = (name: string) => (name.split(/[-_]/)[0] ?? '').toLowerCase();
  const all = catalog as Record<string, Words>;
  return all[Object.keys(all).find((name) => base(name) === base(language)) ?? 'en'] as Words;
}
/** The language and the colours, from a data folder no engine has open. */
export function savedLook(data: string | undefined): { language: string; appearance: unknown } {
  const system = app.getPreferredSystemLanguages()[0] ?? '';
  try {
    const saved = JSON.parse(readFileSync(path.join(data ?? '', 'settings.json'), 'utf8')) as { language?: unknown; appearance?: unknown } | null;
    return { language: typeof saved?.language === 'string' && saved.language ? saved.language : system, appearance: saved?.appearance };
  } catch {
    return { language: system, appearance: undefined };
  }
}

export interface View {
  title: string;
  /** Lines of text; a new line starts another. */
  text?: string;
  note?: string;
  /** 0 to 1; null: how far it is cannot be known. */
  progress?: number | null;
  /** What is said beside the bar. */
  line?: string;
  /** The first is the one to press. */
  buttons: readonly [id: string, label: string][];
}
const escaped = (text: string): string => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
const lines = (text: string): string => text.split('\n').map(escaped).join('<br>');

/** The page's body for a view. */
export function bodyOf({ title, text, note, progress, line, buttons }: View): string {
  const percent = progress === null || progress === undefined ? null : Math.floor(progress * 100);
  const bar = progress === undefined ? '' : `<div class="bar${percent === null ? ' busy' : ''}" role="progressbar" aria-label="${escaped(title)}" aria-valuemin="0" aria-valuemax="100"${percent === null ? '' : ` aria-valuenow="${percent}"`}><i style="width:${percent ?? 30}%"></i></div>
<p class="line"><span>${escaped(line ?? '')}</span>${percent === null ? '' : `<b>${percent}%</b>`}</p>`;
  return `<main><h1>${escaped(title)}</h1>${text ? `<p class="text">${lines(text)}</p>` : ''}${bar}${note ? `<p class="note">${lines(note)}</p>` : ''}</main>
<footer>${buttons.map(([id, label], index) => `<a href="#${id}" role="button" class="${index === 0 && progress === undefined ? 'first' : ''}">${escaped(label)}</a>`).join('')}</footer>`;
}
function pageOf(body: string, look: Record<string, string>, language: string): string {
  const token = (name: string) => look[name] ?? '';
  return `<!DOCTYPE html><html lang="${escaped(language)}"><head><meta charset="utf-8"><title>Faber</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;background:${token('bg')};color:${token('ink')};font:14px/1.5 "Segoe UI",system-ui,sans-serif;user-select:none;cursor:default}
main{flex:1;padding:28px 28px 12px;overflow:auto}h1{margin:0 0 12px;font-size:19px;font-weight:600;line-height:1.3}
p{margin:0 0 12px;overflow-wrap:anywhere}.text{user-select:text}.note{color:${token('ink-2')}}
.bar{height:8px;margin:18px 0 8px;border-radius:4px;background:${token('s3')};overflow:hidden}.bar i{display:block;height:100%;border-radius:4px;background:${token('accent')}}
.busy i{animation:go 1.4s ease-in-out infinite alternate}@keyframes go{from{transform:translateX(0)}to{transform:translateX(233%)}}
@media (prefers-reduced-motion:reduce){.busy i{animation:none;width:100%!important;opacity:.4}}
.line{display:flex;justify-content:space-between;gap:16px;color:${token('ink-2')};font-variant-numeric:tabular-nums}.line b{font-weight:600;color:${token('ink')}}
footer{display:flex;flex-direction:row-reverse;flex-wrap:wrap;gap:8px;padding:12px 28px 24px}
a{padding:7px 14px;border-radius:8px;border:1px solid ${token('line-3')};color:${token('ink')};text-decoration:none}a:hover{background:${token('s2')}}
a.first{background:${token('accent')};border-color:${token('accent')};color:${token('accent-ink')}}a.first:hover{opacity:.9}
a:focus-visible{outline:2px solid ${token('ink')};outline-offset:2px}
</style></head><body>${body}</body></html>`;
}

export interface PlacePage {
  show(view: View): void;
  /** The next button pressed; closing the window counts as `closed`. */
  pressed(): Promise<string>;
  window: BrowserWindow;
  close(): void;
}
export async function openPage(first: View, look: { language: string; appearance: unknown }): Promise<PlacePage> {
  const window = new BrowserWindow({
    title: 'Faber', width: 520, height: 340, useContentSize: true, resizable: false, maximizable: false, fullscreenable: false, show: false,
    backgroundColor: tokensOf(look.appearance).bg ?? '#0e0e10',
    ...(testmode.hidden && { x: -32000, y: -32000, skipTaskbar: true }),
    // Nothing of this page is kept, and it can reach nothing.
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'faber-place' },
  });
  const heard: string[] = [];
  let waiting: ((id: string) => void) | undefined;
  const hear = (id: string): void => {
    if (waiting) waiting(id);
    else heard.push(id);
    waiting = undefined;
  };
  window.on('close', (event) => {
    if (ending) return;
    event.preventDefault();
    hear('closed');
  });
  let ending = false;
  let shown = bodyOf(first);
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pageOf(shown, tokensOf(look.appearance), look.language))}`);
  window.webContents.on('did-navigate-in-page', (_event, url) => {
    const id = new URL(url).hash.slice(1);
    if (id) hear(id);
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (testmode.hidden) window.showInactive();
  else window.show();
  return {
    window,
    show(view) {
      const body = bodyOf(view);
      if (body === shown || window.isDestroyed()) return;
      shown = body;
      // The button in use keeps its focus while the numbers change. The hash is cleared, or the same button would say nothing twice.
      void window.webContents.executeJavaScript(`{const on=document.activeElement?.getAttribute('href');document.body.innerHTML=${JSON.stringify(body)};(document.querySelector('a[href="'+on+'"]')??document.querySelector('a.first'))?.focus();history.replaceState(null,'','#')}`).catch(() => {});
      if (view.progress !== undefined) window.setProgressBar(view.progress ?? 2);
      else window.setProgressBar(-1);
    },
    pressed: () => {
      const id = heard.shift();
      return id === undefined ? new Promise((resolve) => { waiting = resolve; }) : Promise.resolve(id);
    },
    close() {
      ending = true;
      window.destroy();
    },
  };
}
