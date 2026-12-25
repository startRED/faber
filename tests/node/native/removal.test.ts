// Removing a folder an AI worked in, against what only a real Windows does: a program that is still inside it, and a link it
// refuses to delete.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { antigravityDriver } from '../../../src/drivers/agy/open.ts';
import { agyFolder } from '../../../src/drivers/agy/folders.ts';
import type { Session } from '../../../src/drivers/contract.ts';
import { connectStoreRoots } from '../../../src/store/permissions.ts';
import { removeFolder } from '../../../src/store/removal.ts';
import { folder, server } from '../drivers/agy_support.ts';
import { identityOf, launcherOf, launchOf } from '../drivers/open_support.ts';
import { FakeProcess, Heard } from '../drivers/replay.ts';
import { node, until, windows } from './helpers.ts';

connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] });
const run = promisify(execFile);
const file = (...names: string[]): string => {
  const path = join(...names);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, 'words');
  return path;
};
/** A program that works in `path`, so Windows does not let the folder go. The returned function ends it. */
const inside = async (t: TestContext, path: string): Promise<() => Promise<void>> => {
  const program = await node(t, "console.log('here'); setInterval(() => {}, 1000)", { cwd: path });
  await until(program.stdout, 'here');
  return async () => {
    program.kill();
    await program.exited;
  };
};
const took = async (work: Promise<unknown>): Promise<number> => {
  const from = performance.now();
  await work;
  return performance.now() - from;
};
const eventually = async (what: () => boolean, ms: number, why: string): Promise<void> => {
  for (const until = performance.now() + ms; !what(); await new Promise((resolve) => setTimeout(resolve, 20))) assert.ok(performance.now() < until, why);
};

test('one folder in use holds the removal for one limit, and all the rest goes', { skip: !windows }, async (t) => {
  const tree = join(folder(t), 'tree');
  const busy = join(tree, 'm', 'one', 'two', 'three');
  mkdirSync(busy, { recursive: true });
  const words = [file(tree, 'a.txt'), file(tree, 'm', 'b.txt'), file(tree, 'm', 'one', 'two', 'z.db'), file(tree, 'm', 'one', 'two', 'three', 'in.txt'), file(tree, 'z', 'c.txt')];
  const leave = await inside(t, busy);
  const spent = await took(assert.rejects(removeFolder(tree, 1_000)));
  assert.ok(spent < 2_500, `${spent} ms`);
  assert.deepEqual(words.filter((one) => existsSync(one)), []);
  const again = removeFolder(tree, 5_000);
  await leave();
  await again;
  assert.ok(!existsSync(tree), 'it goes once the program is gone');
  await removeFolder(tree);
  await removeFolder(join(tree, 'never', 'there'));
});

test('a link Windows does not let go is never gone through', { skip: !windows }, async (t) => {
  const [outer, elsewhere] = [folder(t), folder(t)];
  const tree = join(outer, 'tree');
  const theirs = file(elsewhere, 'deep', 'work.txt');
  const words = file(tree, 'sub', 'z.txt');
  const link = join(tree, 'sub', 'link');
  symlinkSync(elsewhere, link, 'junction');
  symlinkSync(elsewhere, join(outer, 'root-link'), 'junction');
  // Everyone may delete neither the link nor anything by right of its folder.
  const rule = async (on: string, ...what: string[]): Promise<void> => void (await run('icacls.exe', [on, ...what, '/L'], { windowsHide: true }));
  await rule(link, '/deny', '*S-1-1-0:(DE)');
  await rule(join(tree, 'sub'), '/deny', '*S-1-1-0:(DC)');
  try {
    await assert.rejects(removeFolder(tree, 300));
    assert.equal(readFileSync(theirs, 'utf8'), 'words', 'what it leads to stays');
    assert.ok(!existsSync(words), 'what is beside it goes');
  } finally {
    await rule(join(tree, 'sub'), '/remove:d', '*S-1-1-0');
    await rule(link, '/remove:d', '*S-1-1-0');
  }
  await removeFolder(tree);
  await removeFolder(join(outer, 'root-link'));
  assert.ok(!existsSync(tree) && !existsSync(join(outer, 'root-link')));
  assert.equal(readFileSync(theirs, 'utf8'), 'words');
});

/** A temporary chat of Antigravity whose played process has started, and the two folders it was given. */
const chat = async (t: TestContext, data: string) => {
  const [process, heard] = [new FakeProcess(), new Heard()];
  const launcher = launcherOf(() => process);
  const driver = antigravityDriver({ launcher, server, dataDir: data, bringsOwnConfig: async () => false });
  const session: Session = driver.open({ launch: launchOf({ area: 'chat', helper: 'off', temporary: true }), sink: heard.sink, identity: identityOf() });
  t.after(() => session.close());
  assert.equal((await process.read()).method, 'initialize');
  const [start] = launcher.starts;
  assert.ok(start);
  return { driver, session, profile: start.args.at(-1) ?? '', tmp: String(start.env?.['TEMP']) };
};

test('a chat starts though a folder left behind is in use, and the other ones go', { skip: !windows, timeout: 30_000 }, async (t) => {
  const data = folder(t);
  const root = await agyFolder(data);
  const left = (kind: string, n: number): string => join(root, kind, `7-00000000-0000-4000-8000-00000000000${n}`);
  const busy = join(left('temporary', 1), 'antigravity-cli', 'conversations');
  const words = [file(busy, 'one.db'), file(left('temporary', 2), 'antigravity-cli', 'conversations', 'two.db'), file(left('tmp', 3), 'three.txt')];
  const leave = await inside(t, busy);
  let made: Awaited<ReturnType<typeof chat>> | undefined;
  const spent = await took(chat(t, data).then((one) => (made = one)));
  assert.ok(spent < 2_000, `${spent} ms`);
  await eventually(() => !words.some((one) => existsSync(one)), 8_000, 'the words of the others are still there');
  assert.ok(made && existsSync(made.profile) && existsSync(made.tmp), 'its own folders are not among them');
  await leave();
  made.session.close();
  await made.driver.close();
});

test('the words of a closed temporary chat go though its temp folder is in use', { skip: !windows, timeout: 30_000 }, async (t) => {
  const { driver, session, profile, tmp } = await chat(t, folder(t));
  file(profile, 'antigravity-cli', 'conversations', 'chat.db');
  const leave = await inside(t, tmp);
  session.close();
  await eventually(() => !existsSync(profile), 1_500, 'the chat is still there');
  assert.ok(existsSync(tmp));
  assert.ok((await took(driver.close())) < 4_000);
  await leave();
});
