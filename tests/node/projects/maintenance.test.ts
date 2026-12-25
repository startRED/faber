import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Sweeps, tidy } from '../../../src/projects/project/maintenance.ts';
import { canonicalize } from '../../../src/store/permissions/disk.ts';
import { temporaryFolder } from '../temp.ts';
import { scripted, type Scripted } from './git_support.ts';

const base = realpathSync.native(temporaryFolder('maintenance'));
const real = (path: string): string => {
  const found = canonicalize(path);
  return found.ok ? found.value : assert.fail(path);
};
const maintained = (git: Scripted): string[] => git.calls.filter(({ args }) => args[0] === 'maintenance').map(({ cwd }) => cwd);
/** Answers where each repository keeps its objects, and does its housekeeping unless `fails`. */
const gitOf = (common: Record<string, string>, fails = false): Scripted => {
  const byRoot = new Map(Object.entries(common).map(([root, at]) => [real(root), at]));
  return scripted((args, cwd, call) => {
    if (args[0] === 'rev-parse') {
      assert.ok(call.deadline, 'repository discovery is time-bounded');
      const at = byRoot.get(cwd);
      return at === undefined ? false : `${at}\n`;
    }
    assert.deepEqual(args, ['maintenance', 'run', '--auto', '--quiet', '--task=loose-objects', '--task=incremental-repack', '--task=commit-graph']);
    for (const pin of ['protocol.allow=never', 'core.fsmonitor=false', 'pack.threads=1', 'pack.windowMemory=16m', 'maintenance.loose-objects.batchSize=5000']) {
      assert.ok(call.args.includes(pin), pin);
    }
    return fails ? false : '';
  });
};
const folder = (...path: string[]): string => {
  const at = join(base, ...path);
  mkdirSync(at, { recursive: true });
  return at;
};

test('every project is visited, but its copies share the work', async () => {
  const [project, copy, other] = [folder('project'), folder('copy'), folder('other')];
  folder('project/.git/objects');
  folder('other/.git/objects');
  const common = { [project]: join(project, '.git'), [copy]: join(project, '.git'), [other]: join(other, '.git') };
  const git = gitOf(common);
  assert.equal(await tidy(git, [project, copy, other, join(base, 'gone')], () => true), 2);
  assert.deepEqual(maintained(git), [real(project), real(other)]);
  assert.equal(await tidy(gitOf(common, true), [project, copy, other], () => true), 0, 'a git without these tasks breaks nothing');
});

test('nothing runs while there is work, even when it begins after git was asked', async () => {
  const root = folder('busy');
  folder('busy/.git/objects');
  const git = gitOf({ [root]: join(root, '.git') });
  assert.equal(await tidy(git, [root], () => false), 0);
  assert.equal(git.calls.length, 0);
  let calls = 0;
  assert.equal(await tidy(git, [root], () => ++calls === 1), 0);
  assert.deepEqual(maintained(git), []);
  assert.equal(await tidy(gitOf({}), [root], () => true), 0, 'git does not answer');
});

test('a relative answer and a link among the object folders are refused', async () => {
  const outside = folder('outside');
  const plain = folder('relative');
  assert.equal(await tidy(gitOf({ [plain]: '../elsewhere' }), [plain], () => true), 0);
  for (const at of ['objects', 'objects/pack', 'objects/info', 'objects/info/commit-graphs']) {
    const root = folder(`links-${at.replaceAll('/', '-')}`);
    mkdirSync(join(root, '.git', at, '..'), { recursive: true });
    symlinkSync(outside, join(root, '.git', at), 'junction');
    const git = gitOf({ [root]: join(root, '.git') });
    assert.equal(await tidy(git, [root], () => true), 0, at);
    assert.deepEqual(maintained(git), [], at);
  }
});

test('a sweep is let in once an hour and never beside another', () => {
  const sweeps = new Sweeps();
  assert.ok(sweeps.begin(5));
  assert.ok(sweeps.running);
  assert.equal(sweeps.begin(5 + 3_600_000), false, 'the first still runs');
  sweeps.finish();
  assert.equal(sweeps.begin(5 + 3_599_999), false);
  assert.ok(sweeps.begin(5 + 3_600_000));
});
