// Requests an AI made long: they are judged by the same rules, and nothing else in Faber waits for them.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { allows, commandArgv, deniesDataWrite, namesProtected, touchesCredentials, touchesSignIn } from '../../../src/store/permissions.ts';
import { localLinks, target } from '../../../src/store/permissions/links.ts';
import { leadsInto } from '../../../src/store/permissions/lookup.ts';
import { connectStoreRoots } from '../../../src/store/permissions/ports.ts';
import { folder, make, put, stores, windows } from './permissions_support.ts';

const none = (): null => null;
/** What `work` answers, and the longest it kept the main loop to itself, in milliseconds of this thread's own work. */
async function held<T>(work: () => Promise<T>): Promise<{ answer: T; most: number }> {
  const used = (): number => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  let [most, going, since] = [0, true, used()];
  const turns = (async () => {
    while (going) {
      await new Promise((done) => void setImmediate(done));
      const now = used();
      [most, since] = [Math.max(most, now - since), now];
    }
  })();
  const answer = await work().finally(() => void (going = false));
  await turns;
  return { answer, most };
}
const many = (make: (n: number) => string, size: number): string => {
  const list: string[] = [];
  for (let [n, length] = [0, 0]; length < size; n++) length += (list[n] = make(n)).length + 1;
  return list.join(' ');
};
/** Fifty is the aim; a busy PC and the collector get as much again. */
const BRIEF = 100;

test('a long command of an isolated session is judged in small steps, each different place once', windows, async (t) => {
  stores(t);
  const root = folder(t);
  for (let n = 0; n < 2_000; n++) put(path.join(root, 'many', `f${n}`));
  const bash = (command: string): Promise<boolean> => allows(root, 'Bash', { command });
  for (const [name, work, expected] of [
    ['one place many times', () => bash(`rm ${many(() => 'q', 16_000)}`), true],
    ['a folder many times', () => bash(`rm -r ${many(() => 'many', 400)}`), true],
    ['too many places', () => bash(`rm ${many((n) => `q${n}`, 16_000)}`), false],
    ['as many as may be', () => bash(`rm ${Array.from({ length: 256 }, (_, n) => `q${n}`).join(' ')}`), true],
    ['git, one place', () => bash(`git log ${many(() => 'q', 16_000)}`), true],
    ['git, too many places', () => bash(`git log ${many((n) => `q${n}`, 16_000)}`), false],
    ['git, step by step', () => bash(`git ${many(() => '-C .', 15_000)} log`), false],
    ['a deep path', () => allows(root, 'Read', { file_path: 'ab/'.repeat(10_900) + 'x' }), false],
    ['a long path', () => allows(root, 'Read', { file_path: `${'a'.repeat(150)}/`.repeat(200) + 'x' }), true],
  ] as const) {
    const { answer, most } = await held(work);
    if (process.env.FABER_TEST_TIMES) console.log(name, Math.round(most));
    assert.equal(answer, expected, name);
    assert.ok(most < BRIEF, `${name} held the main loop for ${most} ms`);
  }
});

test('one command looks through ten thousand places at most, however it names them', windows, async (t) => {
  stores(t);
  const root = folder(t);
  // Each has fewer; the last one named is looked through first.
  for (let n = 0; n < 9_990; n++) put(path.join(root, 'a', `f${n}`));
  for (let n = 0; n < 20; n++) put(path.join(root, 'b', `f${n}`));
  assert.ok(await allows(root, 'Bash', { command: 'rm -r b' }));
  assert.ok(!(await allows(root, 'Bash', { command: 'rm -r a b' })));
});

test('without a sandbox nothing of a command is looked at', windows, async (t) => {
  t.after(() => void connectStoreRoots(before));
  // Asking for a Store would throw here.
  const before = connectStoreRoots(null);
  const root = folder(t);
  for (const sandbox of [null, { command: 'node', prefix: ['x.js'] }]) assert.equal(await commandArgv({ root, tool: 'Bash', input: { command: 'rm a' }, sandbox, resolve: () => null }), null);
});

test('links that lead to links end, whatever they lead to', windows, () => {
  let asked = 0;
  // Each link leads through two others.
  const probe = (at: string): { ok: true; value: string | null } => {
    asked++;
    const own = /^E:\\l(\d+)$/.exec(at)?.[1] ?? /\\l(\d+)$/.exec(at)?.[1];
    return { ok: true, value: own === undefined || own === '0' ? null : `E:\\l${Number(own) - 1}\\l${Number(own) - 1}` };
  };
  assert.ok(localLinks('E:/l3', probe));
  asked = 0;
  assert.ok(!localLinks('E:/l30', probe));
  assert.ok(asked < 2_000, `${asked} places were asked about`);
});

test('no path has more names than a project ever has', windows, (t) => {
  stores(t);
  const root = folder(t);
  const deep = (count: number): string => Array.from({ length: count }, () => 'a').join('/');
  assert.ok(target(root, deep(200), true, true) !== null && target(root, deep(300), true, true) === null);
});

test('a long request gets the answers of a short one, and holds nothing up', windows, async (t) => {
  const root = folder(t);
  const [data, kept] = [make(root, 'Faber'), make(root, 'work/kept')];
  const cwd = path.join(root, 'work');
  stores(t, { profiles: [data] });
  const checks = {
    data: (command: string) => deniesDataWrite('ask', 'Bash', { command }, cwd),
    kept: (command: string) => namesProtected('Bash', { command }, cwd, [kept]),
    credentials: (command: string) => touchesCredentials({ command }, cwd, none),
    signIn: (command: string) => touchesSignIn({ command }, cwd, none),
  };
  const names = { data: '../Faber/x', kept: 'kept/x', credentials: '.ssh/x', signIn: '.codex/auth.json' };
  const filler = many((n) => `word${n}`, 60_000);
  for (const [name, check] of Object.entries(checks)) {
    for (const [text, expected] of [['ls', false], [`cp a ${names[name as keyof typeof names]}`, true]] as const) {
      assert.equal(await check(text), expected, `${name}: ${text}`);
      assert.equal(await check(`${filler} ; ${text}`), expected, `${name}, in a long request: ${text}`);
    }
  }
  const mega = 1_000_000;
  const texts = {
    accents: many((n) => `\u00e9${n}.`, mega), nul: many((n) => `a${n}/nul`, mega), different: many((n) => `w${n}`, mega), auth: many(() => 'auth.json', mega), deep: 'a/'.repeat(mega / 2),
    records: many(() => 'xtaste.md', mega),
  };
  for (const [text, command] of Object.entries(texts)) {
    for (const [name, check] of Object.entries(checks)) {
      const { most } = await held(() => check(command));
      if (process.env.FABER_TEST_TIMES) console.log(text, name, Math.round(most));
      assert.ok(most < BRIEF, `${text}, ${name}: held the main loop for ${most} ms`);
    }
  }
  const full = await held(() => deniesDataWrite('dontAsk', 'Bash', { command: texts.records }, cwd));
  assert.ok(!full.answer && full.most < BRIEF, `Full access: ${full.most} ms`);
});

test('a short request is judged at once, and one that names many places in the worker', windows, async (t) => {
  stores(t);
  const root = folder(t);
  /** Whether anything else had its turn before the answer came. */
  const waited = async (count: number): Promise<boolean> => {
    let others = false;
    setImmediate(() => void (others = true));
    assert.equal(await touchesSignIn({ paths: Array.from({ length: count }, (_, n) => `${root.slice(0, 2)}${n}`) }, root, none), false);
    return others;
  };
  assert.deepEqual([await waited(5), await waited(160)], [false, true]);
});

test('a request nobody can read whole is refused', windows, async (t) => {
  const root = folder(t);
  stores(t, { profiles: [make(root, 'Faber')] });
  const huge = { command: 'a'.repeat(4_000_001) };
  assert.ok((await touchesSignIn(huge, root, none)) && (await touchesCredentials(huge, root, none)) && (await deniesDataWrite('ask', 'Bash', huge, root)) && (await namesProtected('Bash', huge, root, ['F:/x'])));
  assert.ok(!(await touchesSignIn({ file_path: 'a.txt', content: huge.command }, root, none)), 'what it writes is not read');
  const leads = leadsInto(['c:/none']);
  const slashed = root.replaceAll('\\', '/');
  assert.ok(!leads(`${slashed}/a`));
  let refused = false;
  for (let n = 0; n < 25_000 && !refused; n++) refused = leads(`${slashed}/\u00e9${n}`);
  assert.ok(refused, 'the disk is not asked about more places than that');
});

test('a check that does not know the Stores throws, in a long request too', async (t) => {
  t.after(() => void connectStoreRoots(before));
  const before = connectStoreRoots(null);
  for (const command of ['rm a', many((n) => `w${n}`, 20_000)]) await assert.rejects(deniesDataWrite('ask', 'Bash', { command }, 'C:/x'), /do not know where the Stores are/);
});
