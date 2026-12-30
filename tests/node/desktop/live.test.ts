import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { openLive } from '../../../src/desktop/live.ts';

function world(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), 'faber-live-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const version = (name: string, engine: string, whole = true): string => {
    const folder = path.join(home, 'v', name);
    mkdirSync(path.join(folder, 'dist'), { recursive: true });
    writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ engine }));
    if (whole) writeFileSync(path.join(folder, 'dist', 'index.html'), '');
    return folder;
  };
  const told: string[] = [];
  const is = { visible: true, dirty: false, busy: false };
  const root = version('one', 'e1');
  const live = openLive(home, root, (dist) => told.push(`screen ${path.basename(path.dirname(dist))}`));
  const updater = live.updater({
    closeAdmission: async (stopping) => (is.busy && !stopping ? null : () => told.push('open again')),
    noteResume: async () => void told.push('resume noted'),
    shutDown: async () => void told.push('shut down'),
    relaunch: (tray) => told.push(`relaunch ${tray ? 'tray' : 'window'} ${path.basename(live.newest())}`),
    wanted: () => false,
    windowVisible: () => is.visible,
    draftDirty: () => is.dirty,
    announce: ({ phase }) => told.push(phase),
  });
  const name = (folder: string) => writeFileSync(path.join(home, 'next'), folder);
  /** One look for an idle moment. */
  const look = async () => {
    const stop = new AbortController();
    const looking = updater.keepUpdated(stop.signal);
    await new Promise((done) => setTimeout(done, 20));
    stop.abort();
    await looking;
    return told.splice(0);
  };
  return { home, root, version, live, updater, is, told, name, look };
}

test('a version that changes the screen alone comes in without a restart, once nothing is being written', async (t) => {
  const { version, updater, is, name, look } = world(t);
  assert.deepEqual(await look(), []);
  name(version('half', 'e1', false));
  assert.equal(updater.status().phase, 'none', 'a version that is not whole is not offered');
  name(version('two', 'e1'));
  is.dirty = true;
  assert.deepEqual(await look(), []);
  assert.equal(updater.status().phase, 'ready');
  is.dirty = false;
  assert.deepEqual(await look(), ['screen two', 'none']);
  await assert.rejects(updater.restartNow(), /error\.update\.none/);
});

test('a version with another engine waits for the person, or for a window out of sight and no work', async (t) => {
  const { version, updater, is, told, name, look } = world(t);
  name(version('two', 'e2'));
  assert.deepEqual(await look(), [], 'the window is on screen');
  [is.visible, is.busy] = [false, true];
  assert.deepEqual(await look(), [], 'an answer runs');
  assert.equal(updater.status().phase, 'ready');
  is.busy = false;
  assert.deepEqual(await look(), ['installing', 'shut down', 'relaunch tray two']);

  const other = world(t);
  other.is.busy = true;
  other.name(other.version('two', 'e2'));
  await other.updater.restartNow();
  assert.deepEqual(other.told, ['installing', 'resume noted', 'shut down', 'relaunch window two']);
  assert.equal(told.length, 0);
});

test('a version is trusted only after it opened, and the conversations are copied once a day', async (t) => {
  const { home, root, live } = world(t);
  assert.equal(readFileSync(path.join(home, 'tried'), 'utf8'), root);
  assert.equal(existsSync(path.join(home, 'good')), false);
  live.opened();
  assert.equal(readFileSync(path.join(home, 'good'), 'utf8'), root);

  const data = path.join(home, 'data');
  mkdirSync(path.join(data, 'conversations'), { recursive: true });
  mkdirSync(path.join(data, 'copies'));
  writeFileSync(path.join(data, 'conversations', 'a.json'), 'first');
  writeFileSync(path.join(data, 'settings.json'), '{}');
  for (const day of ['2020-01-01', '2020-01-02', '2020-01-03']) mkdirSync(path.join(home, 'backup', day), { recursive: true });
  await live.backup(data);
  writeFileSync(path.join(data, 'conversations', 'a.json'), 'second');
  await live.backup(data);
  const days = readdirSync(path.join(home, 'backup')).sort();
  assert.deepEqual(days.slice(0, 2), ['2020-01-02', '2020-01-03']);
  const today = path.join(home, 'backup', days[2] ?? '');
  assert.deepEqual(readdirSync(today).sort(), ['conversations', 'settings.json']);
  assert.equal(readFileSync(path.join(today, 'conversations', 'a.json'), 'utf8'), 'first');
});

test('the folder on screen is told, so nobody removes it', async (t) => {
  const { home, root, version, name, look } = world(t);
  const told = () => readFileSync(path.join(home, 'shown'), 'utf8');
  assert.equal(told(), root);
  const two = version('two', 'e1');
  name(two);
  await look();
  assert.equal(told(), two);
});
