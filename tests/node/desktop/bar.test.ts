// What `BAR_STYLE` counts on: whatever opens above the top bar is in the browser's top layer or is the right-click menu.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import { neverBar } from '../../../src/desktop/bar.ts';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ui = path.resolve(import.meta.dirname, '..', '..', '..', 'ui');

test('a site cannot drag by a pseudo-element before DOM ready', () => {
  const styles: string[] = [];
  const page = Object.assign(new EventEmitter(), { insertCSS: async (css: string) => styles.push(css) });
  neverBar(page as unknown as WebContents);
  page.emit('did-navigate');
  assert.match(styles[0] ?? '', /::before,::after,::backdrop\{-webkit-app-region:initial!important/);
});

/** Above the bar and never clicked: the frame's line, the veil of a drop, and the first frame, gone once there is a bar. */
const NO_CLICKS = ['.app::after', '.dropveil', '#first', '.moving-tools'];

test('nothing opens above the top bar that Windows would take for the title bar', () => {
  const sheets = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.css')).map((name) => readFileSync(path.join(ui, name), 'utf8'));
  const layers = sheets.flatMap((css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*?\bz-index:\s*(\d+)[^{}]*)\}/g)].map(([, name = '', , z]) => ({ name: name.trim(), z: Number(z) })));
  const bar = layers.find(({ name }) => name === '.top')?.z;
  assert.ok(bar, 'the bar has a layer');
  const above = layers.filter(({ name, z }) => z >= bar && name !== '.top' && !NO_CLICKS.includes(name)).map(({ name }) => name);
  // A new name here needs its place in BAR_STYLE (src/desktop/bar.ts), or its clicks over the bar drag the window.
  assert.deepEqual(above, ['.cmenu']);
});
