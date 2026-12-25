import assert from 'node:assert/strict';
import test from 'node:test';
import { load, Replay, Threads } from './fake-cli.mjs';

test('a recording that opens by taking a thread up again answers any conversation that takes up its own', () => {
  const entries = load('codex/resume.jsonl');
  const threads = new Threads(entries, new Replay(entries, true));
  const say = (msg) => {
    const its = threads.of(msg);
    const out = its.feed(msg);
    assert.deepEqual(its.mismatches, []);
    return out;
  };
  say({ id: 1, method: 'initialize', params: {} });
  say({ method: 'initialized' });
  // Two conversations of one engine, whose requests have numbers of their own.
  for (const [id, threadId] of [[7, 'mine'], [9, 'another']]) {
    say({ id: `u${id}`, method: 'thread/unsubscribe', params: { threadId } });
    const opened = say({ id, method: 'thread/resume', params: { threadId } });
    assert.equal(opened.find((out) => out.id === id)?.result.thread.id, threadId);
    const told = say({ id: id + 1, method: 'turn/start', params: { threadId, input: [{ type: 'text', text: 'Go on.' }] } });
    assert.ok(told.some((out) => out.method === 'turn/completed' && out.params.threadId === threadId));
  }
});
