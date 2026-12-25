import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScreenRequest } from '../../../src/contract/events.ts';
import { serveDesktop } from '../../../src/host/electron.ts';
import type { HostParts } from '../../../src/host/run.ts';
import { type Port, screens } from '../../../src/host/screens.ts';
import type { Message } from '../../../src/shared/model.ts';
import type { AppEvent } from '../../../src/shared/screen.ts';

type Heard = { event?: string; payload?: { type?: string; message?: { text: string; textFrom?: number } } };
/** One end of a channel: what the engine posted there, and a way to post back. */
const channel = () => {
  const listeners: { message: ((event: { data: unknown; ports: Port[] }) => void)[]; close: (() => void)[] } = { message: [], close: [] };
  const got: unknown[] = [];
  let closed = false;
  const port: Port = {
    postMessage: (message) => void got.push(message),
    on: (name: 'message' | 'close', heard: never) => void listeners[name].push(heard),
    start: () => {},
    close: () => void (closed = true),
  };
  return {
    port,
    got: got as Heard[],
    closed: () => closed,
    listened: () => listeners.message.length,
    post: (data: unknown, ports: Port[] = []) => listeners.message.forEach((heard) => heard({ data, ports })),
    end: () => listeners.close.forEach((heard) => heard()),
  };
};
const settled = () => new Promise((done) => setImmediate(done));
const streaming = (text: string): AppEvent => ({ type: 'message', conversationId: 'c', message: { id: 'r', role: 'assistant', text, at: 1, status: 'streaming' } as Message });
const last = (heard: Heard[]) => heard.at(-1)?.payload?.message;

test('a watcher hears every event and never sends a command or takes the place of the screen', async () => {
  const asked: ScreenRequest[] = [];
  const all = screens(async (request) => (asked.push(request), { ok: 'yes' }));
  const [screen, watcher] = [channel(), channel()];
  all.connect(screen.port);
  all.watch(watcher.port);
  assert.equal(screen.closed(), false);
  watcher.post({ id: 1, command: 'state', args: {} });
  screen.post({ id: 2, command: 'state', args: {} });
  await settled();
  assert.deepEqual(asked.map((request) => request.id), [2]);
  assert.deepEqual(screen.got, [{ id: 2, ok: 'yes' }]);
  assert.deepEqual(watcher.got, [], 'and it never hears what the screen asked');
  all.show({ event: 'faber:site-loading', payload: true });
  assert.deepEqual([screen.got.at(-1), watcher.got.at(-1)], Array(2).fill({ event: 'faber:site-loading', payload: true }));
});

test('a new screen replaces the one before and leaves the watchers, and a watcher that closed hears nothing more', () => {
  const all = screens(async () => ({ ok: null }));
  const [first, second, watcher] = [channel(), channel(), channel()];
  all.connect(first.port);
  all.watch(watcher.port);
  all.connect(second.port);
  assert.deepEqual([first.closed(), watcher.closed()], [true, false]);
  watcher.end();
  all.show({ event: 'faber:site-errors', payload: null });
  assert.deepEqual([first.got.length, second.got.length, watcher.got.length], [0, 1, 0]);
});

test('a watcher that comes in the middle of a reply gets it whole, then only what was added', () => {
  const all = screens(async () => ({ ok: null }));
  const [early, late] = [channel(), channel()];
  all.watch(early.port);
  all.overheard(streaming('one'));
  all.watch(late.port);
  all.overheard(streaming('one two'));
  assert.deepEqual([last(late.got)?.text, last(late.got)?.textFrom], ['one two', undefined]);
  all.overheard(streaming('one two three'));
  assert.deepEqual([last(late.got)?.text, last(late.got)?.textFrom], [' three', 7]);
  all.forget();
  all.overheard(streaming('one two three four'));
  assert.equal(last(late.got)?.text, 'one two three four');
});

test('the desktop engine listens to a port that came as the screen, and not to one that came to watch', async () => {
  const [parent, screen, watcher] = [channel(), channel(), channel()];
  serveDesktop(parent.port, {} as HostParts);
  parent.post({ k: 'screen' }, [screen.port]);
  parent.post({ k: 'watch' }, [watcher.port]);
  assert.deepEqual([screen.listened(), watcher.listened(), screen.closed()], [1, 0, false]);
  watcher.post({ id: 1, command: 'send', args: {} });
  screen.post({ id: 2, command: 'send', args: {} });
  await settled();
  assert.deepEqual([screen.got, watcher.got], [[{ id: 2, err: 'error.host.stopped' }], []]);
});
