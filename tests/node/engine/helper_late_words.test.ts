// A helper told something while it was saying its last words answers once more, and that answer is what its lead reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewDesk } from './support/helpers.ts';

test("a Claude helper told during its last words answers in a second turn, and that is its report", async (t) => {
  const d = await crewDesk(t, { vendor: 'codex', on: 'claude' });
  const { id, team: [h0] } = await d.crew(1);
  await d.call('tell_helper', { id, callId: 'h0', text: 'Also look at the retries.' });
  h0!.report('The config check found nothing risky.');
  assert.deepEqual(d.atWork(id), ['Piece 0'], 'its end waits for what the message brings');
  h0!.says({ type: 'injected', tag: h0!.notes[0]![0] });
  h0!.report('Retries above 5 are not dangerous in themselves.');
  assert.deepEqual(d.atWork(id), []);
  const [, ok, report] = d.replies()[0]!;
  assert.equal(ok, true);
  assert.ok(report.startsWith('Retries above 5'), report);
  assert.ok(!report.includes('found nothing risky'), report);
  assert.equal(d.tool(id, 'h0')?.told?.[0]?.taken, true);
});
