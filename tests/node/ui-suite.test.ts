// The runner of the screen's checks (scripts/ui-suite.mjs): what it refuses to call a pass, and how it splits the checks.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { judge, options, pageFilter, parseReport, quarantine, tolerated } from '../../scripts/ui-suite.mjs';
import { readFilter, shardOf } from '../ui/shard.ts';

const ran = (name: string, ok: boolean) => ({ name, ok, message: ok ? '' : 'broke', ms: 1 });

test('every check is in exactly one part, in its order', () => {
  const all = Array.from({ length: 11 }, (_, i) => i);
  assert.deepEqual([1, 2, 3, 4].flatMap((part) => shardOf(all, part, 4)), all);
});

test('a part travels in the filter beside the words, and a filter without one is left alone', () => {
  assert.deepEqual(readFilter(pageFilter(undefined, 2, 4)), { words: undefined, files: undefined, part: [2, 4] });
  assert.deepEqual(readFilter(pageFilter('mcp apps', 1, 2)), { words: 'mcp apps', files: undefined, part: [1, 2] });
  assert.deepEqual(readFilter(pageFilter('mcp apps', 1, 1)), { words: 'mcp apps', files: undefined, part: undefined });
});

test('one failed check, no check at all and a check outside the filter each fail the run', () => {
  const listed = new Set<string>();
  assert.equal(judge([ran('a', true)], { filter: undefined, listed }).code, 0);
  assert.equal(judge([ran('a', true), ran('b', false)], { filter: undefined, listed }).code, 1);
  assert.equal(judge([], { filter: undefined, listed }).code, 1);
  assert.equal(judge([ran('a', true), ran('b', true)], { filter: 'a', listed }).code, 1);
  assert.equal(judge([ran('page error', false)], { filter: 'a', listed }).code, 1);
});

test('a quarantined failure is shown without failing the run, only in Actions outside the nightly run', () => {
  const listed = quarantine('# note\n\nflaky one # a reason\n');
  const verdict = judge([ran('flaky one', false), ran('a', true)], { filter: undefined, listed });
  assert.deepEqual([verdict.code, verdict.held.length], [0, 1]);
  assert.match(verdict.lines[0] ?? '', /^QUARANTINED flaky one: broke/);
  assert.equal(tolerated({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push' }), true);
  assert.equal(tolerated({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'schedule' }), false);
  assert.equal(tolerated({}), false);
});

test('a report that is not a list of verdicts is never a pass', () => {
  for (const bad of ['', 'not json', '{}', '[{"ok":true}]', '[{"name":"a"}]']) assert.throws(() => parseReport(bad), bad);
});

test('a CI job asks for one part of many', () => {
  const run = options(['--shard', '3/4', '--jobs', '1']);
  assert.deepEqual([run.shards, run.parts, run.jobs], [4, [3], 1]);
  assert.throws(() => options(['--shard', '5/4']));
});

test('a run asked for some check files says them beside the words and the part', () => {
  assert.deepEqual(readFilter(pageFilter(undefined, 1, 2, 'pin,commit')), { words: undefined, files: ['pin', 'commit'], part: [1, 2] });
  assert.deepEqual(readFilter(pageFilter('mcp apps', 1, 1, 'pin')), { words: 'mcp apps', files: ['pin'], part: undefined });
});

test('every file of checks is in the list the page runs: one that is not would never say so', () => {
  const folder = join(import.meta.dirname, '../ui');
  const list = readFileSync(join(folder, 'index.ts'), 'utf8');
  assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith('.check.ts') && !list.includes(`'./${name}'`)), []);
});
