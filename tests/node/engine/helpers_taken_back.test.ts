// What the person takes back ends the helpers that have it, at work or getting ready: a tool server, or a path that somebody may
// touch no more. A helper keeps the lists of its start, also in the turns its CLI begins by itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WithTakenBackFromHelpers } from '../../../src/engine/helpers.ts';
import type { Settings } from '../../../src/shared/model.ts';
import { settled, until } from './support/desk.ts';
import { crewDesk, type CrewDesk } from './support/helpers.ts';

const server = (name: string) => ({ name, command: 'node', args: [], env: {} });
const port = (d: CrewDesk) => d.s.helpers as unknown as WithTakenBackFromHelpers;
/** What nobody may touch is this from now on. `null`: it cannot be read. */
const forbids = (d: CrewDesk, paths: readonly string[] | null): unknown[][] => {
  const asked: unknown[][] = [];
  Object.assign(d.s.projects, { neverTouch: async (...args: unknown[]) => (asked.push(args), paths ?? Promise.reject(new Error('damaged'))) });
  return asked;
};

for (const on of ['claude', 'codex'] as const) {
  test(`a tool server taken back ends the helpers that have it, and no other (${on})`, async (t) => {
    const d = await crewDesk(t, { on, settings: { permissions: 'dontAsk' } as Settings });
    d.tools.delivery = { servers: [server('files')], own: { servers: [server('own-mail')], folder: '' } };
    const { id, team: [h0] } = await d.crew(1);
    port(d).serverGone('other');
    port(d).serverGone('files', 'another-project');
    assert.deepEqual([d.atWork(id), h0!.closed], [['Piece 0'], false]);
    h0!.says({ type: 'text', text: 'Half of it is done.' });
    port(d).serverGone('own-mail');
    assert.deepEqual([d.atWork(id), h0!.closed], [[], true]);
    assert.match(d.replies()[0]?.[2] ?? '', /took back the tool server own-mail/);
    assert.match(d.replies()[0]?.[2] ?? '', /Half of it is done\./, 'its lead still reads what it had');
    d.tools.delivery = { servers: [server('files')] };
    const h1 = await d.hire(id, 'h1', d.piece(1));
    port(d).serverGone('files', 'p');
    assert.equal(h1.closed, true);
  });
}

test('a server that was switched off for it, or that its level does not offer, is nothing to take back', async (t) => {
  const d = await crewDesk(t, { on: 'claude', settings: { permissions: 'dontAsk' } as Settings });
  d.tools.delivery = { servers: [server('files')], disabledServers: ['files'] };
  const { id } = await d.crew(1);
  port(d).serverGone('files');
  assert.deepEqual(d.atWork(id), ['Piece 0']);
});

test('one more path nobody may touch ends the helpers of that project, fewer paths end none', async (t) => {
  const d = await crewDesk(t);
  d.tools.tuning = { protected: ['F:/one', 'F:/two'] };
  const { id, team: [h0] } = await d.crew(1);
  const asked = forbids(d, ['F:/one']);
  await port(d).neverTouch('p');
  assert.deepEqual([d.atWork(id), asked.map(([project, , strict]) => [project, strict])], [['Piece 0'], [['p', true]]]);
  forbids(d, ['F:/one', 'F:/three']);
  await port(d).neverTouch('another-project');
  assert.deepEqual(d.atWork(id), ['Piece 0']);
  await port(d).neverTouch('p');
  assert.deepEqual([d.atWork(id), h0!.closed], [[], true]);
  assert.match(d.replies()[0]?.[2] ?? '', /changed what nobody may touch/);
});

test('rules that cannot be read count as taken back', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.crew(1);
  forbids(d, null);
  await port(d).neverTouch('p');
  assert.deepEqual(d.atWork(id), []);
});

test('a helper that was getting ready starts with the lists of now', async (t) => {
  const d = await crewDesk(t, { on: 'codex' });
  const { id } = await d.working('project');
  d.tools.tuning = { protected: ['F:/one'] };
  let rounds = 0;
  // The change comes after the last look at the disk began: only the count says so.
  const { tuning } = d.s.tools;
  Object.assign(d.s.tools, { tuning: async (...args: Parameters<typeof tuning>) => {
    rounds += 1;
    const read = await tuning(...args);
    if (rounds === 2) {
      d.tools.tuning = { protected: ['F:/one', 'F:/two'] };
      forbids(d, ['F:/one', 'F:/two']);
      void port(d).neverTouch('p');
    }
    return read;
  } });
  const helper = await d.hire(id, 'h0', d.piece(0));
  await settled();
  assert.deepEqual(helper.start.launch.tuning.protected, ['F:/one', 'F:/two']);
  assert.deepEqual([d.opened.length, d.atWork(id)], [1, ['Piece 0']]);
});

test('a helper that was getting ready does not start when the rules cannot be read any more', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.working('project');
  let go = (): void => {};
  const held = new Promise<void>((done) => (go = done));
  d.tools.ready = () => held;
  d.asks(id, 'h0', d.piece(0));
  await until(() => d.tools.asked.length > 0);
  forbids(d, null);
  await port(d).neverTouch('p');
  go();
  await until(() => d.tool(id, 'h0')?.ok !== undefined);
  assert.equal(d.opened.length, 0);
  assert.match(d.tool(id, 'h0')?.output ?? '', /could not be read/);
});
