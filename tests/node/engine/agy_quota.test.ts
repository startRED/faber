// Antigravity says that its quota is over only in the reason of a turn's end: its account is out from then on.
import assert from 'node:assert/strict';
import test from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { settled } from './support/desk.ts';
import { quotaDesk } from './support/quota_desk.ts';

test('Antigravity out of quota is marked as out; any other end of a turn marks nothing', async () => {
  const d = await quotaDesk(temporaryFolder('agy-quota'), ['claude', 'gemini'], { vendor: 'gemini', settings: { permissions: 'dontAsk' } });
  const id = d.chat({ choice: { vendor: 'gemini' } });
  const ends = async (key: string): Promise<void> => {
    await d.send(id, 'Fix the page', 'gemini');
    assert.equal(d.lastOf(id).vendor, 'gemini');
    d.says(id, { type: 'reason', key });
    d.done(id, false);
    await settled();
  };
  const refused = (): string | null => d.routing.whyNot('gemini', undefined, true, 'turn');
  await ends('reason.fail.connection');
  assert.equal(refused(), null);
  await ends('reason.fail.limit');
  assert.equal(refused(), 'error.quotaOut');
  assert.equal(d.lastOf(id).error, 'reason.fail.limit');
});
