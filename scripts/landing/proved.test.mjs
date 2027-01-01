import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { filesNow, proved, remember } from './proved.mjs';
import { proofsFor, unproven } from '../ship.mjs';

test('what was proven counts for the same files on the same base, committed or not, and for nothing else', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'faber-proved-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (words) => { git('add', '-A'); git('-c', 'user.name=a', '-c', 'user.email=a@b.c', '-c', 'commit.gpgsign=false', 'commit', '-qm', words); };
  git('init', '-q', '-b', 'dev');
  writeFileSync(join(dir, 'a.txt'), 'one');
  commit('base');
  git('branch', 'base');
  writeFileSync(join(dir, 'a.txt'), 'two');
  writeFileSync(join(dir, 'new.txt'), 'new');
  const now = filesNow(dir, 'base');
  assert.equal(git('diff', '--cached', '--name-only'), '', 'the index is not touched');
  assert.equal(proved(dir, now), false);
  remember(dir, now);
  commit('work');
  assert.equal(git('rev-parse', 'HEAD^{tree}'), now.tree, 'a commit of the same files is the same tree');
  assert.equal(proved(dir, filesNow(dir, 'base')), true);
  assert.equal(proved(dir, { ...now, base: git('rev-parse', 'HEAD') }), false, 'another base chooses other tests');
  writeFileSync(join(dir, 'a.txt'), 'three');
  assert.equal(proved(dir, filesNow(dir, 'base')), false);
});

test('a landing of proven files runs only what the proof does not', () => {
  assert.deepEqual(unproven(proofsFor(['ui/a.ts'], true, 'abc')), []);
  assert.deepEqual(unproven(proofsFor(['scripts/a.mjs', 'native/a.rs'], false, 'abc')).map(([cmd, first]) => `${cmd} ${first}`), ['node --test', 'cargo fmt']);
  assert.equal(unproven(proofsFor(['docs/a.md'])).length, 1);
});
