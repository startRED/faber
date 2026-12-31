// Saving chosen files as a commit, over git answered from a script. The real git runs in git.proof.mjs.
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { draftInput, pending, save } from '../../../src/projects/changes.ts';
import { UNSTAGE_TIME } from '../../../src/projects/changes/commit.ts';
import { GitError, invocation, personInvocation } from '../../../src/projects/project/git.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { temporaryFolder } from '../temp.ts';
import { type Scripted, scripted } from './git_support.ts';

const COPY = { path: 'Z:/does-not-exist/copy', branch: 'faber/x', root: 'Z:/does-not-exist' };
const STATUS = ' M src/a.ts\0?? src/new.ts\0 D gone.ts\0UU conflict.ts\0?? .env\0?? -odd name.txt\0';
interface Answers {
  status: string;
  identity: boolean;
  /** Text is a refusal in git's words. */
  commit: '' | string | GitError;
  add: GitError | null;
  resetWorks: boolean;
  /** Where git says its index lock is; with `makeLock` the commit writes it, as a killed git would leave it. */
  lock: string;
  makeLock: boolean;
  /** What HEAD is at each read; the last one repeats, and an empty one is a read that failed. */
  heads: string[];
  /** The files of the newest commit; null when git cannot say. */
  shown: string | null;
  staged: string | null;
  /** What HEAD names; empty when it is on no branch. */
  branch: string;
  /** The filter each file asks for, and the settings of the repository by name; null when git cannot say. */
  filters: Readonly<Record<string, string>>;
  settings: string | null;
  everywhere: string | false;
}
/** The person's attributes for every repository, as git names them: from the folder it runs in. */
const EVERYWHERE = '../lists/attributes';
type Fake = Scripted & { ran(word: string): (readonly string[])[] };
const refusal = (text: string) => ({ success: false, stdout: Buffer.from(text) });

const fake = (answers: Partial<Answers> = {}): Fake => {
  const set: Answers = { status: STATUS, identity: true, commit: '', add: null, resetWorks: true, lock: '', makeLock: false, heads: ['h0'], shown: '', staged: '', branch: 'refs/heads/faber/x', filters: {}, settings: '', everywhere: `${EVERYWHERE}\0`, ...answers };
  let reads = 0;
  const git = scripted((args) => {
    switch (args[0]) {
      case 'status': return set.status;
      case 'config': if (args.includes('core.attributesFile')) return set.everywhere; return args.includes('--list') ? set.settings : set.identity && 'someone\n';
      case 'symbolic-ref': return set.branch !== '' && set.branch;
      case 'check-attr': return args.slice(4).map((path) => `${path}\0filter\0${set.filters[path] ?? 'unspecified'}\0`).join('');
      case 'add':
        if (set.add) throw set.add;
        return '';
      case 'reset': return set.resetWorks && '';
      case 'show': return set.shown;
      case 'diff': return args.includes('--cached') ? set.staged ?? false : '';
      case 'rev-parse':
        if (args.includes('--git-path')) return set.lock;
        if (args.includes('--short')) return 'abc1234\n';
        return set.heads[Math.min(reads++, set.heads.length - 1)] || false;
      default: return '';
    }
  });
  // A refused commit still says why, which `scripted` has no word for.
  const executePerson: Fake['executePerson'] = async (call) => {
    const out = await git.executePerson(call);
    if (!call.args.includes('commit')) return out;
    if (set.makeLock) {
      await sleep(20);
      writeFileSync(set.lock, '');
    }
    if (set.commit instanceof GitError) throw set.commit;
    return set.commit === '' ? out : refusal(set.commit);
  };
  return { ...git, executePerson, ran: (word) => git.calls.map(({ args }) => args).filter((args) => args[0] === word) };
};
/** The key and the detail a save was refused with. */
const refused = async (git: Fake, paths: readonly string[], message = 'feat: x'): Promise<[key: string, detail: string]> => {
  try {
    await save(git, COPY, paths, message);
  } catch (e) {
    assert.ok(e instanceof Fail, String(e));
    return [e.key, String(e.detail)];
  }
  return assert.fail('it was saved');
};
const limitOf = (git: Fake, word: string): number => git.calls.find(({ args }) => args[0] === word)?.whole.deadline ?? assert.fail(`no limit for ${word}`);
const RESET = [['reset', '--quiet', '--', ':(top,literal)src/a.ts']];

test('the list of files to save never looks inside a submodule, whose own settings could name a program to run', async () => {
  const git = fake({ status: ' M src/a.ts\0' });
  await pending(git, COPY);
  assert.ok(git.ran('status').length > 0 && git.ran('status').every((args) => args.includes('--ignore-submodules=dirty')));
});

test('a merge in conflict is said with its files, never offered as nothing left to save', async () => {
  const git = fake({ status: 'UU conflict.ts\0 M src/a.ts\0' });
  await assert.rejects(pending(git, COPY), (e) => e instanceof Fail && e.key === 'error.commit.conflict' && e.detail === 'conflict.ts');
});

test('the choice is only what git listed, never a conflict or a protected file', async () => {
  assert.deepEqual(await pending(fake({ status: STATUS.replace('UU conflict.ts\0', '') }), COPY), ['-odd name.txt', 'gone.ts', 'src/a.ts', 'src/new.ts']);
});

test('a list that cannot be read is an error, not an empty list', async () => {
  const git = scripted(() => false);
  await assert.rejects(pending(git, COPY), (e) => e instanceof Fail && e.key === 'error.commit.read');
});

test('one path not on the list refuses the whole save before anything is staged', async () => {
  for (const bad of ['src/other.ts', '.env', 'conflict.ts', '../outside', ':(glob)**', 'a\\b', '.git/config', '']) {
    const git = fake();
    assert.equal((await refused(git, ['src/a.ts', bad]))[0], 'error.commit.changed', bad);
    assert.deepEqual([...git.ran('add'), ...git.ran('commit')], [], bad);
  }
  const git = fake();
  assert.equal((await refused(git, []))[0], 'error.commit.pick');
  assert.equal(git.calls.length, 0);
});

test('a thousand short paths fit a draft, commit and rollback', async () => {
  const folder = temporaryFolder('commit-many');
  const copy = { ...COPY, path: folder, root: folder };
  const paths = Array.from({ length: 1000 }, (_, i) => 'a' + String(i).padStart(3, '0') + '.ts');
  const git = fake({ status: paths.map((path) => ' D ' + path + '\0').join(''), commit: 'hook refused' });
  assert.ok((await draftInput(git, copy, paths)).stat.includes('a999.ts'));
  await assert.rejects(save(git, copy, paths, 'Remove files'), { key: 'error.commit.hook' });
  const sent = git.calls.filter(({ whole }) => whole.stdin !== undefined);
  assert.deepEqual(sent.map(({ args }) => args[0]), ['add', 'commit', 'reset']);
  for (const { args, whole } of sent) {
    assert.deepEqual(args.slice(-2), ['--pathspec-from-file=-', '--pathspec-file-nul']);
    assert.equal(whole.stdin, paths.map((path) => ':(top,literal)' + path + '\0').join(''));
  }
});

test('a message that is empty, too long or has a NUL never reaches git', async () => {
  for (const message of ['', '  \n ', 'a\0b', 'x'.repeat(8 * 1024 + 1)]) {
    const git = fake();
    assert.equal((await refused(git, ['src/a.ts'], message))[0], 'error.commit.message');
    assert.equal(git.calls.length, 0);
  }
});

test('exactly the chosen files are staged and saved, with the hooks of the repository on', async () => {
  const git = fake();
  assert.deepEqual(await save(git, COPY, ['src/new.ts', 'src/a.ts', 'src/a.ts', '-odd name.txt'], ' feat(x): do it\n\nWhy.\n'), { commit: 'abc1234', files: 3 });
  const order = ['-odd name.txt', 'src/a.ts', 'src/new.ts'].map((path) => `:(top,literal)${path}`);
  assert.deepEqual(git.ran('add'), [['add', '--', ...order]]);
  assert.deepEqual(git.ran('commit'), [['commit', '--quiet', '--only', '-m', 'feat(x): do it\n\nWhy.', '--', ...order]]);
  for (const { args, whole } of git.calls) {
    if (['add', 'commit', 'config'].includes(args[0] ?? '')) {
      assert.ok(!whole.args.some((arg) => arg.startsWith('core.hooksPath=')), `${args}: the hooks stay on`);
      assert.ok(whole.deadline !== undefined, `${args}: every call has a limit`);
    }
    assert.ok(!args.some((arg) => ['--no-verify', '-n', '--amend', 'push', '--force', '-a', '--all'].includes(arg)) || args[0] === 'log', `${args}`);
  }
});

test('calls for the person keep hooks, signing and their attributes, and every other call turns them off', () => {
  const [reads, person] = [invocation('x', ['status']).args, personInvocation('x', ['commit']).args];
  for (const key of ['core.hooksPath=', 'commit.gpgSign=', 'core.attributesFile=']) {
    assert.ok(reads.some((arg) => arg.startsWith(key)));
    assert.ok(!person.some((arg) => arg.startsWith(key)));
  }
  for (const fixed of ['core.fsmonitor=false', 'core.pager=']) assert.ok(person.includes(fixed), fixed);
  // The hooks of a commit inherit its settings, and may fetch; no other call of the person's needs the network.
  const adds = personInvocation('x', ['add']).args;
  for (const network of ['credential.helper=', 'protocol.allow=never', 'protocol.file.allow=never']) assert.deepEqual([adds.includes(network), person.includes(network)], [true, false], network);
});

test('a deletion or a rename already staged is committed, and not added again, which git refuses', async () => {
  const git = fake({ status: 'D  old name.ts\0A  new name.ts\0 D gone.ts\0' });
  await save(git, COPY, ['old name.ts', 'new name.ts', 'gone.ts'], 'feat: x');
  assert.deepEqual(git.ran('add'), [['add', '--', ':(top,literal)gone.ts', ':(top,literal)new name.ts']]);
  assert.ok(git.ran('commit')[0]!.includes(':(top,literal)old name.ts'));
});

test('a file taken out of git and still on the disk is refused: git would put it back', async () => {
  const path = temporaryFolder('commit-kept');
  writeFileSync(join(path, 'kept.txt'), 'still here');
  const git = fake({ status: 'D  kept.txt\0' });
  await assert.rejects(save(git, { ...COPY, path }, ['kept.txt'], 'feat: x'), (e) => e instanceof Fail && e.key === 'error.commit.partial' && e.detail === 'kept.txt');
  assert.deepEqual([git.ran('add'), git.ran('commit')], [[], []]);
});

test('a save that cannot read what was staged before stops: it could not put that back', async () => {
  const git = fake({ status: ' M src/a.ts\0', staged: null });
  assert.equal((await refused(git, ['src/a.ts']))[0], 'error.commit.read');
  assert.deepEqual(git.ran('add'), []);
});

test('without a git identity nothing is staged', async () => {
  const git = fake({ identity: false });
  assert.equal((await refused(git, ['src/a.ts']))[0], 'error.commit.identity');
  assert.deepEqual(git.ran('add'), []);
});

test('a commit that stopped says why in words the screen can explain, and what it staged goes back', async () => {
  for (const [commit, key, detail] of [
    ['husky - pre-commit hook exited with code 1 (error)', 'error.commit.hook', 'husky - pre-commit hook exited with code 1 (error)'],
    ['nothing to commit, working tree clean', 'error.commit.nothing', 'nothing to commit, working tree clean'],
    ['Please tell me who you are.', 'error.commit.identity', 'Please tell me who you are.'], ['fatal: something else', 'error.commit.failed', 'fatal: something else'],
    [new GitError('timeout'), 'error.commit.time', ''], [new GitError('process'), 'error.commit.failed', ''], [new GitError('command'), 'error.commit.failed', ''],
  ] as const) {
    const git = fake({ commit });
    assert.deepEqual(await refused(git, ['src/a.ts']), [key, detail]);
    assert.deepEqual(git.ran('reset'), RESET);
  }
});

test('what a hook printed is cut to its end and has no control characters', async () => {
  const [, detail] = await refused(fake({ commit: `one\ntwo\nthree\n\u001b[31mfour\n${'é'.repeat(500)}\n` }), ['src/a.ts']);
  assert.equal(detail, 'é'.repeat(400));
});

test('after a commit out of time the staging goes back on a limit of its own', async () => {
  const git = fake({ commit: new GitError('timeout') });
  assert.equal((await refused(git, ['src/a.ts']))[0], 'error.commit.time');
  assert.deepEqual(git.ran('reset'), RESET);
  const reset = limitOf(git, 'reset');
  assert.notEqual(reset, limitOf(git, 'commit'));
  assert.ok(reset > performance.now() && reset <= performance.now() + UNSTAGE_TIME);
});

test('an add that failed puts back what it staged, and nothing is saved', async () => {
  for (const [why, key] of [['timeout', 'error.commit.time'], ['process', 'error.commit.failed']] as const) {
    const git = fake({ add: new GitError(why) });
    assert.equal((await refused(git, ['src/a.ts']))[0], key);
    assert.deepEqual([git.ran('reset'), git.ran('commit')], [RESET, []]);
  }
});

test('what the person had staged before stays staged when the save fails', async () => {
  const git = fake({ commit: 'fatal: no', staged: 'src/a.ts\0' });
  await refused(git, ['src/a.ts', 'src/new.ts']);
  assert.deepEqual(git.ran('reset'), [['reset', '--quiet', '--', ':(top,literal)src/new.ts']]);
});

test('when the staging cannot be put back the person is told', async () => {
  const [key, detail] = await refused(fake({ commit: 'pre-commit hook failed', resetWorks: false }), ['src/a.ts']);
  assert.deepEqual([key, detail], ['error.commit.staged', 'pre-commit hook failed']);
});

test('a file staged in part is refused before anything is staged', async () => {
  const status = 'MM src/p.ts\0 M src/a.ts\0M  src/s.ts\0';
  const git = fake({ status });
  assert.deepEqual(await refused(git, ['src/a.ts', 'src/p.ts']), ['error.commit.partial', 'src/p.ts']);
  assert.deepEqual([...git.ran('add'), ...git.ran('commit')], []);
  for (const path of ['src/a.ts', 'src/s.ts']) assert.equal((await save(fake({ status }), COPY, [path], 'feat: x')).files, 1);
});

test('a file taken out of git and left on the disk is staged in part', async () => {
  const git = fake({ status: 'D  kept.txt\0?? kept.txt\0' });
  assert.deepEqual(await refused(git, ['kept.txt']), ['error.commit.partial', 'kept.txt']);
});

test('nothing is saved on no branch', async () => {
  const git = fake({ branch: '' });
  assert.equal((await refused(git, ['src/a.ts']))[0], 'error.commit.branch');
  assert.deepEqual([...git.ran('add'), ...git.ran('commit')], []);
});

test('a file a filter of the repository should change first is refused, by name', async () => {
  const path = temporaryFolder('commit-filter');
  for (const name of ['key.txt', 'big.bin', 'plain.txt']) writeFileSync(join(path, name), 'x');
  const at = { ...COPY, path };
  const of = (more: Partial<Answers>): Fake => fake({ status: '?? key.txt\0?? big.bin\0?? plain.txt\0 D gone.txt\0', filters: { 'key.txt': 'my crypt', 'big.bin': 'lfs', 'gone.txt': 'my crypt' }, settings: 'user.name\0filter.my crypt.clean\0', ...more });
  const git = of({});
  await assert.rejects(save(git, at, ['key.txt', 'plain.txt'], 'feat: x'), { key: 'error.commit.filter', detail: 'key.txt' });
  assert.deepEqual([...git.ran('add'), ...git.ran('commit')], []);
  const asked = git.calls.find(({ args }) => args[0] === 'check-attr')?.whole.args.filter((arg) => arg.startsWith('core.attributesFile='));
  assert.equal(asked?.at(-1), `core.attributesFile=${EVERYWHERE}`, 'their list for every repository is asked too');
  await assert.rejects(save(of({ everywhere: false }), at, ['big.bin'], 'feat: x'), { key: 'error.commit.read' }, 'a list git cannot name is not no list');
  assert.equal((await save(of({}), at, ['big.bin', 'gone.txt', 'plain.txt'], 'feat: x')).files, 3, 'a filter of the person’s own runs, and a deleted file has no content');
  await assert.rejects(save(of({ settings: null }), at, ['key.txt'], 'feat: x'), { key: 'error.commit.read' });
});

test('a lock file is named and never removed, before the save and after git was stopped', async () => {
  const lock = join(temporaryFolder('commit'), 'index.lock');
  writeFileSync(lock, '');
  const first = fake({ lock });
  assert.deepEqual(await refused(first, ['src/a.ts']), ['error.commit.lock', lock]);
  assert.deepEqual([...first.ran('config').filter((args) => args.some((arg) => arg.startsWith('user.'))), ...first.ran('add')], [], 'nothing runs under a lock');
  assert.ok(existsSync(lock));
  rmSync(lock);
  const later = fake({ lock, makeLock: true, commit: new GitError('timeout') });
  assert.deepEqual(await refused(later, ['src/a.ts']), ['error.commit.lock', lock]);
  assert.ok(existsSync(lock), 'the lock a stopped git left is for the person to judge');
  assert.deepEqual(later.ran('reset'), []);
});

test('a commit out of time that moved HEAD with these files was saved', async () => {
  const commit = new GitError('timeout');
  const git = fake({ commit, heads: ['h0', 'h1'], shown: 'src/a.ts\0' });
  assert.deepEqual(await save(git, COPY, ['src/a.ts'], 'feat: x'), { commit: 'abc1234', files: 1 }, 'a slow post-commit hook does not undo it');
  assert.deepEqual(git.ran('reset'), []);
  const other = fake({ commit, heads: ['h0', 'h1'], shown: 'other.ts\0' });
  assert.equal((await refused(other, ['src/a.ts']))[0], 'error.commit.time', 'the new commit is somebody else’s');
  assert.deepEqual(other.ran('reset'), RESET);
  const still = fake({ commit, heads: ['h0', 'h0'], shown: 'src/a.ts\0' });
  assert.equal((await refused(still, ['src/a.ts']))[0], 'error.commit.time', 'the last commit had the same file, and HEAD never moved');
  for (const [heads, shown] of [[['h0', ''], ''], [['h0', 'h1'], null]] as const) {
    const unsure = fake({ commit, heads: [...heads], shown });
    assert.equal((await refused(unsure, ['src/a.ts']))[0], 'error.commit.unsure');
    assert.deepEqual(unsure.ran('reset'), [], 'nothing goes back when the commit may exist');
  }
});

test('a draft reads only listed files, and names the new ones', async () => {
  const git = fake();
  await assert.rejects(draftInput(git, COPY, ['.env']), (e) => e instanceof Fail && e.key === 'error.commit.changed');
  assert.deepEqual(git.ran('diff'), []);
  assert.match((await draftInput(git, COPY, ['src/new.ts'])).stat, /\(new or untracked\)\tsrc\/new\.ts/);
  assert.equal(git.ran('diff').length, 2);
});
