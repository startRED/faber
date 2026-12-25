// The windows of the desktop while Faber ends, on an Electron of this file: what comes back and what does not.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { FaberWindow, WindowHost } from '../../../src/desktop/window.ts';
import { temporaryFolder } from '../temp.ts';

/** The windows made so far, in order. */
const made: FakeWindow[] = [];
class FakeWindow extends EventEmitter {
  gone = false;
  webContents = Object.assign(new EventEmitter(), {
    insertCSS: async () => {}, send() {}, setWindowOpenHandler() {}, setWebRTCIPHandlingPolicy() {}, session: { flushStorageData() {} },
  });
  constructor() {
    super();
    made.push(this);
  }
  static getAllWindows = () => made.filter((one) => !one.gone);
  isDestroyed = () => this.gone;
  destroy(): void {
    this.gone = true;
    this.emit('closed');
  }
  loadURL = async () => {};
  isMinimized = () => false;
  hookWindowMessage(): void {}
  show(): void {}
  focus(): void {}
}
Object.assign(globalThis, { fakeWindow: FakeWindow });
const electron = `export const BrowserWindow = fakeWindow, BaseWindow = fakeWindow;
export const app = { isPackaged: true, getAppMetrics: () => [] }, screen = { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) };
export const net = {}, protocol = {}, session = {}, shell = {};`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'electron' ? { url: `data:text/javascript,${encodeURIComponent(electron)}`, shortCircuit: true } : next(specifier, context)),
});
const { hearSessionEnd } = await import('../../../src/desktop/session-end.ts');
const { createFaberWindow } = await import('../../../src/desktop/window.ts');
const turn = () => new Promise((done) => setImmediate(done));

test('Faber still hears the end of Windows after another program closed what hears it', { skip: process.platform !== 'win32' }, async () => {
  let ended = 0;
  let quitting = false;
  const from = made.length;
  hearSessionEnd(() => (ended += 1), () => quitting);
  for (let times = 1; times <= 2; times += 1) {
    made.at(-1)?.destroy();
    await turn();
    made.at(-1)?.emit('session-end');
    assert.equal(ended, times);
  }
  quitting = true;
  made.at(-1)?.destroy();
  await turn();
  assert.equal(made.length - from, 3, 'none comes back while Faber ends');
});

function windowOf(t: { after: (done: () => void) => void }): { window: FaberWindow; now: { quitting: boolean; later: number; failed: number } } {
  const now = { quitting: false, later: 0, failed: 0 };
  const host: WindowHost = {
    root: '.', dataDir: temporaryFolder('window-ends'), frame: () => '#000', seen() {}, left() {}, closed: () => false, made() {},
    failed: () => (now.failed += 1), quitting: () => now.quitting, later: () => (now.later += 1),
  };
  const window = createFaberWindow(host);
  t.after(() => (window.current() as unknown as FakeWindow | null)?.destroy());
  return { window, now };
}

test('nothing brings the window back while Faber ends, and who asked is remembered', async (t) => {
  const { window, now } = windowOf(t);
  await window.show();
  const first = window.current() as unknown as FakeWindow;
  now.quitting = true;
  first.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  await turn();
  assert.deepEqual([window.current(), now.later, now.failed], [null, 0, 0], 'a screen that broke is not made again');
  await window.show();
  assert.deepEqual([window.current(), now.later], [null, 1]);
});

test('neither paint nor the failsafe reveals a window while Faber ends', async (t) => {
  const { window, now } = windowOf(t);
  await window.show();
  now.quitting = true;
  window.reveal('paint');
  window.reveal('failsafe');
  assert.equal(window.revealed(), false);
});

test('a screen that broke comes back while Faber stays', async (t) => {
  const { window } = windowOf(t);
  await window.show();
  const first = window.current();
  (first as unknown as FakeWindow).webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  await turn();
  assert.ok(window.current() && window.current() !== first);
});
