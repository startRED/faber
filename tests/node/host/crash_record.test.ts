import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Host, startHost } from '../../../src/host/run.ts';
import { prepareReport } from '../../../src/host/report.ts';
import { endRun, startRun } from '../../../src/projects/crash.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('crash-record');
mkdirSync(join(root, 'home'));
// No CLI of this PC is found or started, and nothing of the person's is read.
for (const name of ['USERPROFILE', 'APPDATA', 'HOME', 'LOCALAPPDATA']) process.env[name] = join(root, 'home');
process.env['PATH'] = '';

/** What the screen was told, in every run of this file. */
const told: { readonly type: string }[] = [];
const opened = (dataDir: string, isTest = false): Promise<Host> =>
  startHost({ dataDir, test: isTest, version: '3.1.0', commit: 'abc123', installedDataDir: null }, { claude: { definitions: () => [], shorten: async () => undefined } }, { shell: (async () => false) as never, tell: (event) => void told.push(event), show: () => {} });
const asked = (host: Host, command: string, args: object = {}): Promise<unknown> => host.dispatch({ kind: 'screen' }, command, args as never);
const exitOf = async (host: Host): Promise<unknown> => ((await asked(host, 'state')) as { uncleanExit?: unknown }).uncleanExit;

test('the report uses the newest valid crash time', async () => {
  const dataDir = temporaryFolder('report');
  const lines = [200, 100, Date.now() + 600_000, 'invalid'].map((at) => JSON.stringify({ at, kind: 'panic', location: `app.ts:${at}:1` }));
  writeFileSync(join(dataDir, 'crashes.jsonl'), lines.join('\n'));
  assert.match((await prepareReport(dataDir, '3', 'abc', 'en', true)).environment, /Crash line: 200\b/);
});

test('a run that did not close is told at the next start until dismissed, and one that closed is not', async () => {
  const dataDir = join(root, 'ends');
  const marker = join(dataDir, 'running.marker');
  mkdirSync(dataDir);
  await startRun(dataDir, '3.0.0', 'before', 1000);
  // Another process ended there: this one no longer knows of it.
  const left = readFileSync(marker);
  endRun(dataDir);
  writeFileSync(marker, left);
  let host = await opened(dataDir);
  try {
    assert.equal(((await exitOf(host)) as { started: number }).started, 1000);
    assert.equal(JSON.parse(readFileSync(marker, 'utf8')).commit, 'abc123', 'this run has a marker of its own');
    told.length = 0;
    await asked(host, 'dismiss_unclean_exit');
    await asked(host, 'dismiss_unclean_exit');
    assert.equal(told.filter(({ type }) => type === 'list').length, 1, 'the screen hears that the note is gone, once');
    assert.equal(await exitOf(host), undefined);
    const report = (await asked(host, 'problem_report', { language: 'en', crash: true })) as { environment: string };
    assert.match(report.environment, /Build commit: abc123/);
  } finally {
    await host.stop();
  }
  assert.ok(!existsSync(marker), 'closing ends the run');
  host = await opened(dataDir);
  try {
    assert.equal(await exitOf(host), undefined);
  } finally {
    await host.stop();
  }
});

test('an error nobody caught leaves its line, and the run it did not end keeps its marker', async () => {
  const dataDir = join(root, 'errors');
  const handled = (): void => {};
  process.on('uncaughtException', handled).on('unhandledRejection', handled);
  try {
    const host = await opened(dataDir);
    try {
      process.emit('uncaughtExceptionMonitor', new Error('a defect'), 'uncaughtException');
      // The test runner fails over one it hears of: only the record is told.
      process.listeners('unhandledRejection').at(-1)?.(new Error('nobody waited'), Promise.resolve());
      assert.ok(existsSync(join(dataDir, 'running.marker')));
    } finally {
      await host.stop();
    }
    process.emit('uncaughtExceptionMonitor', new Error('after the end'), 'uncaughtException');
  } finally {
    process.off('uncaughtException', handled).off('unhandledRejection', handled);
  }
  const lines = readFileSync(join(dataDir, 'crashes.jsonl'), 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as { message: string; version: string; commit: string });
  assert.deepEqual(lines.map(({ message, version, commit }) => [message, version, commit]), [['Error: a defect', '3.1.0', 'abc123'], ['Error: nobody waited', '3.1.0', 'abc123']]);
});

test('a test run leaves no marker', async () => {
  const dataDir = join(root, 'test');
  const host = await opened(dataDir, true);
  try {
    assert.ok(!existsSync(join(dataDir, 'running.marker')));
  } finally {
    await host.stop();
  }
});
