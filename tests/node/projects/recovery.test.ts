// What an interrupted copy was in the middle of, over git answered from a script.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { recoverySnapshot } from '../../../src/projects/changes.ts';
import { applying, conflictsIn } from '../../../src/projects/changes/recovery.ts';
import { byteLength } from '../../../src/lib/text.ts';
import { temporaryFolder } from '../temp.ts';
import { type Says, scripted } from './git_support.ts';

const base = temporaryFolder('recovery');
const UNKNOWN = {
  state: 'unknown', mergeInProgress: null, rebaseInProgress: null, mailApplyInProgress: null, cherryPickHead: null, revertHead: null, conflicts: [], conflictsIncomplete: true, scope: '',
};

test('the markers and conflicts come from the records of this very copy', async () => {
  const root = join(base, 'Worktree');
  const source = join(root, 'source');
  const common = join(source, '.git');
  const metadata = join(common, 'worktrees', 'copy');
  mkdirSync(metadata, { recursive: true });
  writeFileSync(join(root, '.git'), 'gitdir: source/.git/worktrees/copy\n');
  writeFileSync(join(metadata, 'gitdir'), '../../../../.git\n');
  writeFileSync(join(metadata, 'commondir'), '../..\n');
  const run = async (status: Says, path = root) => {
    let reads = 0;
    const limits = new Set<number | undefined>();
    const git = scripted((args, _cwd, { deadline }) => {
      limits.add(deadline);
      if (args.at(-1) === '--git-common-dir') return `${common}\n`;
      reads++;
      assert.ok(args[0]?.startsWith('--git-dir=') && args.includes('--no-renames') && args.at(-1) === 'app[1]' && args.at(-2) === '--');
      return status;
    });
    const found = await recoverySnapshot(git, { path, branch: 'faber/test', root: source, sub: 'app[1]' });
    assert.ok(limits.size === 1 && !limits.has(undefined), 'every read shares one deadline');
    return { ...found, reads };
  };
  const clean = await run('');
  assert.deepEqual([clean.state, clean.mergeInProgress, clean.rebaseInProgress], ['clean', false, false]);
  if (process.platform === 'win32') assert.deepEqual(await run('', join(base, 'worktree')), clean, 'the same folder in other letters');

  writeFileSync(join(metadata, 'MERGE_HEAD'), '');
  mkdirSync(join(metadata, 'rebase-merge'));
  const merged = await run('UU app[1]/ação.txt\0?? app[1]/new\0');
  assert.deepEqual([merged.state, merged.conflicts, merged.mergeInProgress, merged.rebaseInProgress, merged.scope], ['changed', ['app[1]/ação.txt'], true, true, 'app[1]']);
  assert.equal(merged.conflictsIncomplete, true, 'one part of the repository cannot speak for all of it');
  const cut = await run(`UU app[1]/seen\0${'x'.repeat(32 * 1024)}`);
  assert.deepEqual([cut.state, cut.conflicts, cut.conflictsIncomplete], ['unknown', ['app[1]/seen'], true]);
  assert.equal((await run(false)).state, 'unknown');

  writeFileSync(join(metadata, 'gitdir'), 'not this worktree\n');
  assert.deepEqual(await run('UU hidden\0'), { ...UNKNOWN, reads: 0 }, 'a broken link shows no status');
  const elsewhere = join(base, 'unregistered');
  mkdirSync(elsewhere);
  writeFileSync(join(root, '.git'), `gitdir: ${elsewhere}\n`);
  assert.deepEqual(await run('UU hidden\0'), { ...UNKNOWN, reads: 0 }, 'a folder the repository does not list is never asked about');
});

test('patches applied from mail are not a rebase', async () => {
  const apply = join(base, 'apply', 'rebase-apply');
  mkdirSync(apply, { recursive: true });
  assert.deepEqual(await applying(join(base, 'apply')), { rebase: true, mail: false });
  writeFileSync(join(apply, 'applying'), '');
  assert.deepEqual(await applying(join(base, 'apply')), { rebase: false, mail: true });
  rmSync(apply, { recursive: true });
  assert.deepEqual(await applying(join(base, 'apply')), { rebase: false, mail: false });
});

test('names are given whole, within a fixed size, and what was left out is said', () => {
  const name = '\n'.repeat(502);
  const found = conflictsIn(Buffer.from(`UU ${name}\0`.repeat(20)), false);
  assert.deepEqual([found.state, found.conflictsIncomplete, found.conflicts], ['changed', true, [name, name]]);
  assert.ok(byteLength(JSON.stringify(found.conflicts)) <= 2048);
  assert.deepEqual(conflictsIn(Buffer.from('UU a\0nonsense\0'), false), { state: 'unknown', conflicts: ['a'], conflictsIncomplete: true });
});
