// Claude Code's sessions of a folder, read from its history files of that folder only.
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { configDir, folderKey, listClaudeSessions } from '../../../src/store/claude_sessions.ts';
import { temporaryFolder } from '../temp.ts';

type Json = Record<string, unknown>;
const ID = (n: number, first = 'aaaaaaaa'): string => `${first}-0000-4000-8000-00000000000${n}`;
const session = (dir: string, id: string, records: Json[]): void => writeFileSync(join(dir, `${id}.jsonl`), records.map((r) => `${JSON.stringify(r)}\n`).join(''));
const user = (entrypoint: string, cwd: string, content: unknown): Json => ({ type: 'user', entrypoint, cwd, message: { role: 'user', content } });
const history = (config: string, key: string): string => {
  const dir = join(config, 'projects', key);
  mkdirSync(dir, { recursive: true });
  return dir;
};
const APP = '/work/app';

test('the folder key is the one Claude Code uses, and only a whole path moves the config folder', () => {
  assert.equal(folderKey('E:\\Documentos\\ProjetosIA\\faber'), 'E--Documentos-ProjetosIA-faber');
  assert.equal(folderKey('E:\\Adobe\\Adobe Photoshop 2026'), 'E--Adobe-Adobe-Photoshop-2026');
  assert.equal(folderKey('/home/me/my.app'), '-home-me-my-app');
  assert.equal(folderKey('/né😀'), '-n--', 'a character is one dash');
  const elsewhere = temporaryFolder('elsewhere');
  const home = (moved?: string) => configDir((name) => (name === 'CLAUDE_CONFIG_DIR' ? moved : '/home/me'));
  assert.equal(home(` ${elsewhere} `), elsewhere);
  // A relative value would be read against Faber's folder, not the terminal's.
  assert.equal(home('claude-config'), undefined);
  if (process.platform === 'win32') assert.deepEqual([home('\\config'), home('C:config')], [undefined, undefined]);
  assert.equal(home(), join('/home/me', '.claude'));
  assert.equal(home('  '), join('/home/me', '.claude'));
});

test('only the terminal sessions of the folder are listed, with their title or first words', async () => {
  const config = temporaryFolder('claude');
  const dir = history(config, folderKey(APP));
  const reply = (model: string): Json => ({ type: 'assistant', entrypoint: 'cli', cwd: APP, message: { model, content: [] } });
  // A terminal session renamed by the person: its title wins. An error reply's stand-in model is no model.
  session(dir, ID(1), [
    { type: 'queue-operation', sessionId: 'x' },
    user('cli', APP, 'fix the login form'),
    reply('claude-sonnet-5-6'),
    reply('<synthetic>'),
    { type: 'custom-title', customTitle: 'Login  form' },
  ]);
  // Notes Claude Code adds and command echoes are not the person's words; the first real prompt names it.
  session(dir, ID(2), [
    { type: 'user', entrypoint: 'cli', cwd: APP, isMeta: true, message: { content: 'Caveat: ...' } },
    user('cli', APP, [{ type: 'text', text: '<command-name>/clear</command-name>' }]),
    user('cli', APP, [{ type: 'text', text: 'why does\n the build fail' }]),
  ]);
  // Faber's own runs and the desktop app are not terminal sessions; neither is a file that is not a session.
  session(dir, ID(3), [user('sdk-cli', APP, 'from Faber')]);
  session(dir, ID(4), [user('claude-desktop', APP, 'from the app')]);
  // A name that is not a whole session id never reaches `--resume`.
  for (const name of ['notes', '-c']) session(dir, name, [user('cli', APP, 'not a session')]);
  // Another folder's history is never read.
  session(history(config, folderKey('/work/other')), ID(1, 'bbbbbbbb'), [user('cli', '/work/other', 'elsewhere')]);
  utimesSync(join(dir, `${ID(1)}.jsonl`), 20, 20);
  utimesSync(join(dir, `${ID(2)}.jsonl`), 10, 10);

  assert.deepEqual(await listClaudeSessions(config, APP, 30), [
    { vendor: 'claude', id: ID(1), title: 'Login form', model: 'claude-sonnet-5-6', updatedAt: 20_000 },
    { vendor: 'claude', id: ID(2), title: 'why does the build fail', updatedAt: 10_000 },
  ]);
  assert.equal((await listClaudeSessions(config, APP, 1)).length, 1, 'the limit holds');
  assert.deepEqual(await listClaudeSessions(config, '/work/none', 30), [], 'a folder with no history has none');
});

test('a long session shows its latest name, and a pasted log is cut', async () => {
  const config = temporaryFolder('claude');
  const dir = history(config, folderKey(APP));
  const first = user('cli', APP, `read this ${'log '.repeat(3000)}`);
  session(dir, ID(1), [
    first,
    ...Array.from({ length: 400 }, () => ({ type: 'progress', data: 'x'.repeat(1000) })),
    { type: 'custom-title', customTitle: 'Renamed late' },
    { type: 'assistant', message: { model: 'claude-opus-5-6', content: [] } },
  ]);
  session(dir, ID(2), [first]);
  const list = await listClaudeSessions(config, APP, 30);
  const found = (n: number) => list.find((s) => s.id === ID(n))!;
  assert.deepEqual([found(1).title, found(1).model], ['Renamed late', 'claude-opus-5-6']);
  assert.ok(found(2).title.startsWith('read this log') && found(2).title.length <= 200);
});

test('a long folder finds its cut key and checks each session folder', async () => {
  const config = temporaryFolder('claude');
  const folder = `/work/${'deep/'.repeat(50)}`.slice(0, -1);
  const cut = folderKey(folder).slice(0, 200);
  session(history(config, `${cut}-1a2b3c`), ID(1), [user('cli', folder, 'deep work')]);
  // Another long folder sharing the cut key is told apart by its own cwd.
  session(history(config, `${cut}-9f8e7d`), ID(2), [user('cli', '/work/twin', 'twin')]);
  assert.deepEqual((await listClaudeSessions(config, folder, 30)).map((s) => s.title), ['deep work']);
});

test('a history folder that links elsewhere is not read', async () => {
  const [config, outside] = [temporaryFolder('claude'), temporaryFolder('outside')];
  session(outside, ID(1), [user('cli', APP, 'outside')]);
  mkdirSync(join(config, 'projects'));
  symlinkSync(outside, join(config, 'projects', folderKey(APP)), 'junction');
  assert.deepEqual(await listClaudeSessions(config, APP, 30), []);
});

test('a rename that starts right where the end is read still counts', async () => {
  const config = temporaryFolder('claude');
  const line = (v: unknown): string => `${JSON.stringify(v)}\n`;
  // The rename and the last line fill the last 64 KB exactly, so the rename starts at the cut.
  const title = line({ type: 'custom-title', customTitle: 'Right at the cut' });
  const last = line({ type: 'progress', data: 'y'.repeat(64 * 1024 - title.length - line({ type: 'progress', data: '' }).length) });
  const text = line(user('cli', APP, 'first words')) + line({ type: 'progress', data: 'x'.repeat(1000) }).repeat(300) + title + last;
  writeFileSync(join(history(config, folderKey(APP)), `${ID(1)}.jsonl`), text);
  assert.equal((await listClaudeSessions(config, APP, 30))[0]?.title, 'Right at the cut');
});
