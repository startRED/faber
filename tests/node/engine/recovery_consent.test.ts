// The yes to paid credits while the turn is still getting ready, as while its copy is made.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routingDesk, settle } from './support/routing_desk.ts';

test('the yes lasts until the turn really starts, and a Stop before that takes it back', async () => {
  for (const stopped of [false, true]) {
    const d = await routingDesk();
    d.subscribe('claude');
    d.sent('c', 'x', { area: 'chat' });
    await d.out('c', 'claude', { reason: 'reason.chosen' });
    d.port.signals('claude', { billing: 'subscription', paidFallback: true, reach: { out: null } });
    // The turn is handed over and not started yet.
    const ready = Promise.withResolvers<void>();
    d.answers.start = () => ready.promise;
    const reply = { conversation: 'c', reply: d.last('c').id };
    const approving = d.module.handlers.approve_credits!({ id: 'c', turnId: reply.reply, vendor: 'claude' }, { outside: false, checkRevoked: () => {} });
    await settle();
    assert.equal(d.port.whyNot('claude', 'm', true, 'turn', reply), null, 'still good while it gets ready');
    if (stopped) {
      d.s.news.say('turnEnded', { ...reply, sid: 1, ok: false, stopped: true } as never);
      assert.equal(d.port.whyNot('claude', 'm', true, 'turn', reply), 'error.quotaOut', 'Stop takes it back');
    }
    ready.resolve();
    await approving;
  }
});
