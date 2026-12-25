// How the updater reaches this desktop: when the window counts as seen, what a draft and the engine hold back, and what a
// failed answer means. The updater's own rules are in tests/node/update.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { UpdateHost, Updater } from '../../../src/desktop/update.ts';
import { desktopUpdates, type UpdateParts } from '../../../src/desktop/updates.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('updates');

function joined(over: Partial<UpdateParts> = {}) {
  let host: UpdateHost | undefined;
  const asked: [string, unknown][] = [];
  const answers: Record<string, () => unknown> = { installAdmit: () => true, installNoteResume: () => null };
  const link = {
    call: async (name: string, args: unknown) => (asked.push([name, args]), answers[name]!()),
    note: (name: string, args: unknown) => void asked.push([name, args]),
  };
  const updates = desktopUpdates({
    version: '3.0.0', exe: 'C:\\x\\faber.exe', dataDir: root, packaged: true, hidden: false, customData: false,
    fetch: () => Promise.reject(new Error('no network in a test')), previews: () => false, shutDown: async () => {}, exit: () => {}, wanted: () => false, relaunch: () => {},
    announce: () => {}, engine: () => link as never, window: () => null, ...over,
  }, (given) => ((host = given), { status: () => ({ phase: 'none' }) } as Updater));
  return { updates, host: host!, asked, answers };
}

test('a window not yet painted counts as seen, one closed to the tray or minimized does not', () => {
  const seen = (window: ReturnType<UpdateParts['window']>) => joined({ window: () => window }).host.windowVisible();
  assert.equal(seen(null), false);
  assert.equal(seen({ revealed: false, visible: false, minimized: false }), true);
  assert.equal(seen({ revealed: true, visible: true, minimized: false }), true);
  assert.equal(seen({ revealed: true, visible: true, minimized: true }), false);
});

test('the draft the screen tells of is the one the updater reads', () => {
  const { updates, host } = joined();
  assert.equal(host.draftDirty(), false);
  updates.draftDirty(true);
  assert.equal(host.draftDirty(), true);
});

test('an install begins only over an engine that said it closed, and opens it again', async () => {
  const { host, asked, answers } = joined();
  const open = await host.closeAdmission(true);
  open!();
  assert.deepEqual(asked, [['installAdmit', { stopping: true }], ['installRelease', null]]);
  answers.installAdmit = () => false;
  assert.equal(await host.closeAdmission(false), null, 'work runs');
  answers.installAdmit = () => { throw new Error('error.host.stopped'); };
  assert.equal(await host.closeAdmission(false), null, 'an engine that failed did not close');
  assert.match(readFileSync(path.join(root, 'update.log'), 'utf8'), /admission-failed.*error\.host\.stopped/);
  assert.equal(await joined({ engine: () => null }).host.closeAdmission(true), null, 'no engine');
});

test("a list of cut work that cannot be written does not stop the person's own restart", async () => {
  const { host, answers } = joined();
  answers.installNoteResume = () => { throw new Error('disk full'); };
  await host.noteResume();
});

test('the desktop starts the real updater, and it looks for updates from the first moment', () => {
  const main = readFileSync('src/desktop/main.ts', 'utf8').replaceAll('\r\n', '\n');
  assert.match(main, /const updates = desktopUpdates\(\{/);
  assert.match(main, /\n {2}updates\.keep\(\);\n/);
  assert.match(main, /packaged: app\.isPackaged/);
});
