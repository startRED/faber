// One engine at a time in a data folder, held by the record of the chats' folder. With the first engine itself:
// one_engine.proof.mjs.
import assert from 'node:assert/strict';
import { chmodSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HostParts, Outside } from '../../../src/host/run.ts';
import { startHost } from '../../../src/host/run.ts';
import { refusedStart } from '../../../src/host/electron.ts';
import { NativeError, openMemoryDirectory } from '../../../src/native/index.ts';
import { openAlone } from '../../../src/store/workspace/alone.ts';
import { RECORD } from '../../../src/store/workspace/relocation.ts';
import { temporaryFolder } from '../temp.ts';

const only = { skip: process.platform !== 'win32' };
/** What every Faber since 2.0 does first with a data folder: it opens the record to read, and lets others only read. */
const older = async (data: string): Promise<string> => {
  const folder = await openMemoryDirectory(data);
  try {
    const file = await folder.file(RECORD, false);
    try {
      return (await file.read(0, 4096)).toString('utf8');
    } finally {
      file.close();
    }
  } finally {
    folder.close();
  }
};
const shut = (data: string): Promise<void> => assert.rejects(older(data), (e: unknown) => e instanceof NativeError && e.osCode === 32);

test('while one engine has the folder, neither a 2.0 nor a second one opens it', only, async () => {
  const root = temporaryFolder('alone');
  const data = join(root, 'data');
  const chat = join(root, 'data-chat-work');
  mkdirSync(data);
  const first = await openAlone(data, chat);
  await shut(data);
  const why = await openAlone(data, chat).then(() => assert.fail('two engines in one folder'), (e: unknown) => e);
  assert.equal(refusedStart(why).why, 'running');
  await shut(data);
  first.held.close();
  assert.match(await older(data), /"version": ?1/);
  // The start that waited while the other closed.
  const second = await openAlone(data, chat);
  const third = openAlone(data, chat);
  setTimeout(() => second.held.close(), 150);
  (await third).held.close();
  // A restart that moves the tools waits longer than that for the engine it follows, and only when asked to.
  const closing = await openAlone(data, chat);
  const follows = openAlone(data, chat, 20_000);
  setTimeout(() => closing.held.close(), 2_000);
  const after = await follows;
  const quit = new AbortController();
  setTimeout(() => quit.abort(), 100);
  assert.equal(refusedStart(await openAlone(data, chat, 60_000, quit.signal).catch((e: unknown) => e)).why, 'running');
  after.held.close();
});

test('a folder refused for a reason of its own keeps that reason', only, async () => {
  const root = temporaryFolder('alone');
  const [data, chat] = [join(root, 'data'), join(root, 'data-chat-work')];
  mkdirSync(data);
  (await openAlone(data, chat)).held.close();
  renameSync(chat, join(root, 'elsewhere'));
  assert.equal(refusedStart(await openAlone(data, chat).catch((e: unknown) => e)).why, 'missing');
  writeFileSync(join(data, RECORD), 'x');
  assert.equal(refusedStart(await openAlone(data, chat).catch((e: unknown) => e)).why, 'damaged');
});

test('a folder another program holds is refused without a record made up for it', only, async () => {
  const root = temporaryFolder('alone');
  const [data, chat] = [join(root, 'data'), join(root, 'data-chat-work')];
  mkdirSync(data);
  // Shared with nobody, as a program that is about to rename it.
  const holder = openSync(data, constants.O_RDONLY | 0x1000_0000);
  const why = await openAlone(data, chat).then(() => 'it opened', (e: unknown) => e).finally(() => closeSync(holder));
  assert.ok(why instanceof NativeError && why.osCode === 32, String(why));
  assert.ok(!existsSync(join(data, RECORD)));
  (await openAlone(data, chat)).held.close();
});

test('a record a restored backup left read-only opens', only, async () => {
  const root = temporaryFolder('alone');
  const [data, chat] = [join(root, 'data'), join(root, 'data-chat-work')];
  mkdirSync(data);
  (await openAlone(data, chat)).held.close();
  const before = readFileSync(join(data, RECORD), 'utf8');
  chmodSync(join(data, RECORD), 0o444);
  const { held } = await openAlone(data, chat);
  await shut(data);
  held.close();
  assert.equal(readFileSync(join(data, RECORD), 'utf8'), before);
});

test('a running engine holds it until its last save, and a start that fails lets it go', only, async () => {
  for (const name of ['CLAUDE', 'CODEX', 'GEMINI']) process.env[`FABER_CLI_${name}`] = '';
  const data = join(temporaryFolder('alone'), 'data');
  const parts: HostParts = { claude: { definitions: () => [], shorten: async () => undefined } };
  const outside = { shell: async () => null, tell: () => {}, show: () => {} } as unknown as Outside;
  const start = { dataDir: data, test: true, version: '0.0.0', commit: '', installedDataDir: null };
  const host = await startHost(start, parts, outside);
  await shut(data);
  await host.dispatch({ kind: 'screen' }, 'save_settings', { patch: { userName: 'Ana' } });
  await shut(data);
  await assert.rejects(startHost(start, parts, outside));
  await shut(data);
  const stopped = host.stop();
  // Looked at all through the closing: once a 2.0 could open the folder, nothing more is written.
  let free = false;
  void stopped.then(() => { free = true; });
  while (!free) {
    if (await older(data).then(() => true, () => false)) break;
  }
  const then = readFileSync(join(data, 'settings.json'), 'utf8');
  await stopped;
  assert.equal(readFileSync(join(data, 'settings.json'), 'utf8'), then);
  assert.match(then, /Ana/);
  await older(data);
});
