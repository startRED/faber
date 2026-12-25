// The tray icon over a stand-in for Electron: only when its picture is drawn again.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';

const system = { scale: 1, drawn: [] as string[], notices: 0 };
(globalThis as { traySystem?: typeof system }).traySystem = system;
const electron = `
const system = globalThis.traySystem;
const picture = (file) => ({ file, getSize: () => ({ width: 16, height: 16 }), toBitmap: () => new Uint8Array(16 * 16 * 4) });
export const nativeImage = { createFromPath: (file) => picture(file), createFromBitmap: () => picture('badged') };
export const screen = { getPrimaryDisplay: () => ({ scaleFactor: system.scale }) };
export class Tray { setToolTip() {} setContextMenu() {} on() {} destroy() {} setImage() { system.drawn.push('drawn'); } }
export const Menu = { buildFromTemplate: () => ({}) };
export const app = {}, dialog = {}, BrowserWindow = class {};
export class Notification { static isSupported() { return true; } on() {} show() { system.notices++; } }
`;
const front = 'export const frontReads = () => ({ notificationState: () => 5, frontWindow: () => ({ own: false, window: {}, monitor: {} }) });';
registerHooks({
  resolve(specifier, context, next) {
    const mock = specifier === 'electron' ? electron : specifier === './native.ts' ? front : null;
    return mock ? { url: `data:text/javascript,${encodeURIComponent(mock)}`, shortCircuit: true } : next(specifier, context);
  },
});

test('tray delivery rereads both switches after an external edit', { timeout: 5000 }, async () => {
  const { createTray } = await import('../../../src/desktop/tray.ts');
  const dataDir = temporaryFolder('tray');
  let chimes = 0;
  const delivered = Promise.withResolvers<void>();
  const window = {
    isFocused: () => { delivered.resolve(); return false; },
    webContents: { isLoading: () => false, executeJavaScriptInIsolatedWorld: async () => { chimes++; } },
  };
  const tray = createTray({ dataDir, icons: dataDir, window: () => window as never, show() {}, showConversation() {}, settings: () => ({}) });
  writeFileSync(join(dataDir, 'settings.json'), '{"notifications":false,"notificationSound":false}');
  tray.halted({ title: 'Test', why: 'goal', vendor: null });
  await delivered.promise;
  assert.deepEqual([system.notices, chimes], [0, 0]);
  tray.destroy();
});

test('the tray picture is drawn again when the counts or the display’s scale change, and not otherwise', async () => {
  const { createTray } = await import('../../../src/desktop/tray.ts');
  const tray = createTray({ dataDir: temporaryFolder('tray'), icons: 'icons', window: () => null, show: () => {}, showConversation: () => {}, settings: () => ({ notifications: false, notificationSound: false }) });
  const working = { conversationId: 'a', turnId: 't', title: 'T', state: 'working' as const, permissions: [], stuck: [], stall: null, held: null, parked: [], parkedMore: 0 };
  let revision = 0;
  const after = (items: (typeof working)[]): number => {
    tray.running(++revision, items);
    return system.drawn.length;
  };
  assert.equal(after([working]), 1);
  assert.equal(after([working]), 1, 'the same counts on the same display');
  assert.equal(after([working, { ...working, conversationId: 'b' }]), 2);
  system.scale = 1.5;
  assert.equal(after([working, { ...working, conversationId: 'b' }]), 3);
  tray.destroy();
});
