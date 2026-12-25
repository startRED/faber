import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as act from '../../../src/core/act.ts';

test("a command run without asking names its group in Faber's own words", () => {
  const made = act.ranUnasked('settings', true);
  assert.deepEqual([made.kind, made.what, made.why, made.change], ['reach', 'act.reach.settings', 'act.why.fullAccess', 'settings']);
  assert.equal(act.ranUnasked('anything else', true).what, 'act.reach.organize');
  assert.equal(act.ranUnasked('rewind', false).what, 'act.reach.failed.rewind');
});

test('wake reasons are specific and never repeated', () => {
  const why: Record<string, string> = {
    'wake.keepGoing': 'act.why.keepGoing',
    'wake.compacted': 'act.why.compacted',
    'wake.compactFailed': 'act.why.compactFailed',
    'wake.asked': 'act.why.asked',
    'wake.childDone': 'act.why.childDone',
  };
  for (const key of [...Object.keys(why), 'wake.checksFixing', 'wake.cleared', 'wake.unknown', 'constructor']) {
    assert.equal(act.wake({ why: key }, 'sent').why, why[key === 'constructor' ? 'none' : key], key);
  }
});

test('an act is written with the fields and key order Rust writes', () => {
  assert.equal(JSON.stringify(act.committed()), '{"kind":"commit","actor":{"who":"faber"},"what":"act.commit.saved"}');
  const woke = act.wake({ why: 'wake.checksFixing', pr: 7, checks: ['a', 'b'] }, '😀'.repeat(4001));
  assert.equal(JSON.stringify(woke.params), '{"checks":"a, b","pr":"7"}');
  assert.equal(Array.from(woke.sent!).length, 4000);
  assert.equal(woke.change, 'checks');
  const routed = act.route({ vendor: 'codex', model: 'm', effort: 'low', reason: 'reason.chosen', pace: null }, { who: 'ai', vendor: 'claude', role: 'router' });
  assert.deepEqual(Object.keys(routed.params!), ['effort', 'model', 'vendor']);
  assert.equal(routed.why, 'reason.chosen');
  assert.deepEqual(act.kit({ ids: ['x', 'y'], jobs: [], method: 'm' }).params, { ids: 'x, y' });
  assert.equal(act.recovery('k', null).params, undefined);
});
