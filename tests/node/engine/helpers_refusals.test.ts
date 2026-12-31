// Why a helper or a reviewer is not opened: an account that would bill or has no quota is never used in its place, and the
// agent is told what to do without it.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { settled, until } from './support/desk.ts';
import { type CrewDesk, crewDesk } from './support/helpers.ts';

const BILLED = /that AI may be billed per use, so Faber does not call it on its own/;
const OUT = /that AI has no quota left right now/;
const piece = (job: string) => ({ job, title: 'Check', brief: 'Check the change.' });
const answer = async (d: CrewDesk, id: string, call: string, input: unknown): Promise<string> => {
  const before = d.replies().length;
  d.asks(id, call, input);
  await until(() => d.replies().length > before || d.opened.length > 0);
  assert.equal(d.opened.length, 0, 'nothing may open');
  return d.replies()[before]?.[2] ?? '';
};
const out = () => snap({ billing: 'subscription', reach: { out: null } as never });
const billed = () => snap({ billing: 'usageBilled' as never });
const lead = async (t: TestContext, vendor: Vendor = 'codex') => {
  const d = await crewDesk(t, { vendor, on: vendor });
  const { id } = await d.crew(0);
  d.around.vendors = ['claude', 'codex'];
  return { d, id };
};

test('a review is refused, not given to the lead’s own AI, when the other one would bill', async (t) => {
  const { d, id } = await lead(t);
  d.around.snaps.claude = billed();
  assert.match(await answer(d, id, 'h0', piece('review')), BILLED);
});

test('a helper and a review say which of quota or billing keeps them from opening', async (t) => {
  for (const [make, said] of [[out, OUT], [billed, BILLED]] as const) {
    const { d, id } = await lead(t);
    d.around.snaps.claude = make();
    d.around.snaps.codex = make();
    for (const [n, job] of ['review', 'read', 'build'].entries()) assert.match(await answer(d, id, `h${n}`, piece(job)), said, job);
  }
});

test('a review whose reviewers all lack quota stops for that reason', async (t) => {
  const { d, id } = await lead(t);
  d.around.snaps.claude = out();
  d.around.snaps.codex = out();
  d.says(id, { type: 'reviewCall', id: 'rev', input: { request: 'Check it', files: [] } });
  await until(() => d.lastOf(id).review?.stop !== undefined);
  await settled();
  assert.equal(d.lastOf(id).review?.stop, 'review.stop.quota');
  const tools = (d.lastOf(id).tools ?? []).filter((tool) => tool.parent === 'rev');
  assert.deepEqual(tools.map((tool) => tool.output), ['error.review.quota', 'error.review.quota']);
});

test('with only the lead’s own AI connected, its refusal does not speak of another AI', async (t) => {
  for (const [make, said] of [[out, OUT], [billed, BILLED]] as const) {
    const { d, id } = await lead(t);
    d.around.vendors = ['codex'];
    d.around.snaps.codex = make();
    const words = await answer(d, id, 'h0', piece('build'));
    assert.match(words, said);
    assert.doesNotMatch(words, /the other/i);
  }
});

test('with no reviewer connected the agent hears how to close an optional review and a required one', async (t) => {
  const { d, id } = await lead(t);
  d.around.vendors = ['codex'];
  d.s.launcher.cli = (vendor) => (vendor === 'codex' ? { command: 'none', prefix: [] } : undefined) as never;
  d.s.routing.codexModels = () => [];
  const words = await answer(d, id, 'h0', piece('review'));
  for (const part of ['optional review', 'result', 'could_not_reach', 'do not claim done']) assert.ok(words.includes(part), `${part}: ${words}`);
});

const listsLate = async (t: TestContext) => {
  const { d, id } = await lead(t, 'claude');
  const list = d.s.routing.codexModels();
  d.s.routing.codexModels = () => [];
  const { promise, resolve } = Promise.withResolvers<void>();
  d.s.routing.modelsListed = () => promise;
  return { d, id, arrive: () => ((d.s.routing.codexModels = () => list), resolve()) };
};

test('a review asked right after Faber opens waits for the models of the account instead of calling it absent', async (t) => {
  const { d, id, arrive } = await listsLate(t);
  const helper = d.hire(id, 'h0', piece('review'));
  await settled();
  arrive();
  assert.equal((await helper).vendor, 'codex');
});

test('the review before "done" picks its reviewers once the models are listed', async (t) => {
  const { d, id, arrive } = await listsLate(t);
  d.says(id, { type: 'reviewCall', id: 'rev', input: { request: 'Check it', files: [] } });
  await settled();
  assert.equal(d.opened.length, 0);
  arrive();
  await until(() => d.opened.length === 2);
  assert.deepEqual(d.opened.map((one) => one.vendor).sort(), ['claude', 'codex']);
});

test('Stop just before the wait for the models ends the helper too', async (t) => {
  const { d, id } = await listsLate(t);
  d.s.sessions.room = async () => d.s.helpers.stop(id, 'an explicit stop request');
  d.asks(id, 'h0', piece('review'));
  await settled();
  assert.deepEqual(d.s.helpers.running(id), []);
});

test('Stop ends a helper that waits for the models at once', async (t) => {
  const { d, id } = await listsLate(t);
  d.asks(id, 'h0', piece('review'));
  await settled();
  assert.equal(d.s.helpers.running(id).length, 1);
  d.s.helpers.stop(id, 'an explicit stop request');
  await settled();
  assert.deepEqual(d.s.helpers.running(id), []);
});

test('a review that waited for the models starts beside a helper that only reads', async (t) => {
  const { d, id, arrive } = await listsLate(t);
  d.says(id, { type: 'reviewCall', id: 'rev', input: { request: 'Check it', files: [] } });
  await settled();
  d.asks(id, 'h0', piece('read'));
  await settled();
  arrive();
  await until(() => d.opened.length === 3);
});

test('a review that waited for the models does not start beside a helper that writes', async (t) => {
  const { d, id, arrive } = await listsLate(t);
  d.says(id, { type: 'reviewCall', id: 'rev', input: { request: 'Check it', files: [] } });
  await settled();
  d.asks(id, 'h0', piece('build'));
  await settled();
  arrive();
  await until(() => d.replies().length > 0);
  assert.match(d.replies()[0]?.[2] ?? '', /can still change files/);
  await until(() => d.opened.length > 0);
  await settled();
  assert.equal(d.opened.length, 1);
});
