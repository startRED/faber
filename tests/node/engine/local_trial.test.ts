// The test of a model and the look at what it uses, over an engine that answers as a script says.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { askServer, type Asked } from '../../../src/engine/local/ask.ts';
import { cardTotal, share } from '../../../src/engine/local/usage.ts';
import type { LocalDesk, Start } from './support/local_desk.ts';
import { gguf, keyOf, localDesk, until, withDesk } from './support/local_desk.ts';

/** What the scripted model does. */
interface Script {
  /** The largest context that fits. */
  most?: number;
  /** Tokens a second it writes with its experts kept apart; 20 the other way. */
  cached?: number;
  noTools?: boolean;
  /** It uses the tool and stops at its thoughts. */
  thinks?: boolean;
  silent?: boolean;
  /** Its file comes without the part that guesses ahead. */
  noHeads?: boolean;
  /** Other programs hold the memory. */
  crowded?: boolean;
}
const EXPERTS = gguf({ 'big.expert_count': 64 });
const scripted = async (script: Script): Promise<LocalDesk & { play: Script }> => {
  const play = { ...script };
  let args: readonly string[] = [];
  const starts = (start: Start): void => {
    args = start.args;
    if (play.crowded) start.log('[server] error: big did not load: RAM ran out loading (914 MiB free)');
    const fits = !play.crowded && Number(args[args.indexOf('--ctx-size') + 1]) <= (play.most ?? Infinity);
    if (fits && !(play.noHeads && args.includes('draft-mtp'))) start.log('main: model loaded');
    // It says why and ends.
    else start.dies();
  };
  const answerOf = ({ path, body }: Asked): unknown => {
    if (path === '/v1/chat/completions') return play.silent ? {} : { timings: { prompt_per_second: 100, predicted_per_second: args.includes('--moe-cache-fit') ? (play.cached ?? 0.1) : 20 } };
    if (play.noTools) return { content: [{ type: 'text', text: 'I think there are 12.' }] };
    if (!JSON.stringify(body).includes('tool_result')) return { content: [{ type: 'tool_use', id: 'a', name: 'read_file', input: { path: 'stock.txt' } }] };
    return { content: [play.thinks ? { type: 'thinking', thinking: 'The file says 4817.', signature: '' } : { type: 'text', text: 'There are 4,817 boxes.' }] };
  };
  const desk = await localDesk({ starts, parts: { ask: async (asked) => ({ status: 200, text: JSON.stringify(answerOf(asked)) }) } });
  return Object.assign(desk, { play });
};
const failing = (work: unknown): Promise<string> => keyOf(Promise.resolve(work));

test("the test measures the model, and keeps the person's way unless another is clearly faster", async () => {
  for (const [cached, faster] of [[60, true], [21, false]] as const) {
    const desk = await scripted({ cached });
    const model = desk.model('first', { threads: 6 }, EXPERTS);
    const tested = await desk.call('test_local_model', { id: model.id });
    assert.deepEqual([tested.faster, tested.smaller, tested.plain], [faster, false, false]);
    const view = await desk.call('local_models', {});
    const [kept] = view.models;
    assert.deepEqual([kept!.expertCache ?? false, kept!.threads], [faster, 6], "the other settings are the person's");
    assert.deepEqual(kept!.measured, { read: 100, write: faster ? 60 : 20, tools: true });
    assert.deepEqual([view.testing, desk.starts.length], [null, 2]);

    const { measured: _, ...bare } = kept!;
    await desk.call('save_local_model', { model: { ...bare, name: 'Another name' } });
    assert.ok(desk.saved().models[0]!.measured, 'a name changes no speed');
    const again = desk.call('test_local_model', { id: kept!.id });
    await desk.call('save_local_model', { model: { ...kept!, briefOnly: true, effort: 'xhigh' } });
    await again;
    const chosen = desk.saved().models[0]!;
    assert.deepEqual([chosen.briefOnly, chosen.effort], [true, 'xhigh'], 'what the person chose while the test ran stays');
    await desk.call('save_local_model', { model: { ...kept!, context: 16_384 } });
    assert.equal(desk.saved().models[0]!.measured, undefined, 'measured with other settings');
    await desk.over();
  }
});

test('a model without experts is measured once: there is no other way to run it', async () => {
  const desk = await scripted({ cached: 60 });
  const tested = await desk.call('test_local_model', { id: desk.model('first').id });
  assert.deepEqual([tested.faster, desk.starts.length], [false, 1]);
  await desk.over();
});

test('a model that does not fit gets a smaller context, and one that cannot use tools says so', async () => {
  const desk = await scripted({ most: 16_384, noTools: true });
  const model = desk.model('first', { context: 65_536 }, EXPERTS);
  const tested = await desk.call('test_local_model', { id: model.id });
  assert.deepEqual([tested.smaller, tested.model.context, tested.model.measured?.tools], [true, 16_384, false]);

  desk.play.most = 1;
  await desk.call('stop_local_model', {});
  assert.equal(await failing(desk.call('test_local_model', { id: model.id })), 'error.localModel.testLoad');
  assert.equal(desk.saved().models[0]!.context, 16_384, 'a test without a result changes nothing');
  assert.equal(desk.port.status()?.state, 'failed', 'its last words stay for the page');
  delete desk.play.most;
  desk.play.silent = true;
  assert.equal(await failing(desk.call('test_local_model', { id: model.id })), 'error.localModel.testAnswer');
  assert.ok(desk.starts.every((s) => s.ended), 'a server only the test used goes with it');
  await desk.over();
});

test('a test while other programs hold the memory says so and leaves the settings alone', async () => {
  const desk = await scripted({ crowded: true });
  const model = desk.model('first', { context: 65_536 }, EXPERTS);
  assert.equal(await failing(desk.call('test_local_model', { id: model.id })), 'error.localModel.memory');
  assert.deepEqual([desk.starts.length, desk.saved().models[0]!.context], [1, 65_536]);
  await desk.over();
});

test('a model that only says it guesses ahead runs without it', async () => {
  const desk = await scripted({ noHeads: true, thinks: true });
  const model = desk.model('first', { context: 32_768, draft: 3 }, EXPERTS);
  const tested = await desk.call('test_local_model', { id: model.id });
  assert.deepEqual([tested.model.draft, tested.model.context, tested.smaller, tested.plain], [null, 32_768, false, true]);
  assert.ok(tested.model.measured?.tools, 'the number it read is in its thoughts');
  await desk.over();
});

test('what the person changed while the test ran stays theirs', async () => {
  const desk = await scripted({});
  const model = desk.model('first', {}, '');
  desk.script.starts = async (start) => {
    start.log('main: model loaded');
    await desk.call('save_local_model', { model: { ...model, threads: 9 } });
  };
  await desk.call('test_local_model', { id: model.id });
  assert.deepEqual([desk.saved().models[0]!.threads, desk.saved().models[0]!.measured], [9, undefined]);
  await desk.over();
});

test('a test waits for no reply, holds messages off, and stops when the person or a close says so', withDesk({}, async (desk) => {
  // This one never finishes loading.
  const model = desk.model('first');
  desk.conversation('idle', false);
  const testing = failing(desk.call('test_local_model', { id: model.id }));
  await until('the model starts', () => desk.starts.length === 1);
  assert.deepEqual([(await desk.call('local_models', {})).testing, desk.port.working(), desk.retired], [model.id, true, ['idle']]);
  assert.equal(await keyOf(desk.port.serve('a', model.id)), 'error.localModel.testing');
  assert.equal(await failing(desk.call('test_local_model', { id: model.id })), 'error.localModel.testing');
  await desk.call('stop_local_model', {});
  assert.equal(await testing, 'error.localModel.testStopped');
  assert.deepEqual([desk.starts.map((s) => s.ended), desk.port.working()], [[true], false]);

  const again = failing(desk.call('test_local_model', { id: model.id }));
  await until('the model starts again', () => desk.starts.length === 2);
  await desk.port.stop();
  assert.equal(await again, 'error.localModel.testStopped');
  assert.deepEqual(desk.starts.map((s) => s.ended), [true, true], 'closing starts no other server');
  assert.equal(await keyOf(desk.port.serve('a', model.id)), 'error.localModel.stopped', 'nor does a message after it');
}));

test('a test never takes the model from a reply', withDesk({}, async (desk) => {
  const model = desk.model('first');
  await desk.port.serve('a', model.id);
  desk.conversation('busy', true);
  assert.equal(await failing(desk.call('test_local_model', { id: model.id })), 'error.localModel.busy');
}));

test('a request goes straight to this PC with its key, and an answer past its time is given up', async () => {
  const seen: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers.authorization, request.url);
    if (request.url === '/slow') return;
    if (request.url === '/long') return void response.end(Buffer.alloc(5 * 1024 * 1024, 'x'));
    request.on('data', (piece: Buffer) => seen.push(String(piece)));
    request.on('end', () => response.end('yes'));
  });
  await new Promise<void>((resolve) => void server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  assert.deepEqual(await askServer({ port, path: '/a', key: 'k', body: { a: 1 }, withinMs: 5000 }), { status: 200, text: 'yes' });
  assert.deepEqual(seen.splice(0), ['Bearer k', '/a', '{"a":1}']);
  await assert.rejects(askServer({ port, path: '/slow', withinMs: 30 }));
  await assert.rejects(askServer({ port, path: '/long', withinMs: 5000 }), /too long/, 'parsing it would hold everything else');
  await assert.rejects(askServer({ port, path: '/slow', withinMs: 5000, stop: AbortSignal.abort() }));
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

test('the share of the processor is the one of now, and a model over two cards has both', () => {
  assert.equal(share(3_600_000, 3_600_000, 500, 16), 0, 'an hour of work before counts for nothing');
  assert.equal(share(3_600_000, 3_604_000, 500, 16), 50);
  assert.equal(share(0, 9000, 500, 16), 100);
  assert.equal(share(0, 10, 0, 16), 0);
  assert.deepEqual([cardTotal(6, [8, 1]), cardTotal(14, [8, 8]), cardTotal(1, [])], [8, 16, 0]);
});

test('only a loaded model has a use, and it is its own process that is read', withDesk({}, async (desk) => {
  const model = desk.model('first');
  const own = { pid: 4242, created: 1, parent: 0, name: 'llama-server.exe', privateBytes: 7 };
  let shared = 2 * 1024 ** 3;
  let processes = [{ ...own, cpu: 0 }, { ...own, pid: 1, cpu: 9e9 }];
  Object.assign(desk.services.native, {
    processes: async () => processes,
    cardUse: async () => ({ percent: 40, memory: 9 * 1024 ** 3, shared }),
    residentBytes: async () => [1024 ** 3],
    heldBytes: async () => [5 * 1024 ** 3],
    graphicsCards: async () => [{ nvidia: true, driver: 1, totalMb: 8192, freeMb: null }],
  });
  assert.equal(await desk.call('local_use', {}), null);
  await desk.port.serve('a', model.id);
  const use = await desk.call('local_use', {});
  assert.deepEqual([use?.id, use?.processor, use?.memory], [model.id, 0, 5 * 1024 ** 3]);
  assert.deepEqual(use?.card, { percent: 40, memory: 8 * 1024 ** 3, memoryTotal: 8 * 1024 ** 3 }, 'never more than the card has');
  assert.ok(use!.memoryTotal > 0);
  shared = 6 * 1024 ** 3;
  assert.equal((await desk.call('local_use', {}))?.memory, shared, 'held for the card, it is in memory though the program no longer counts it');
  processes = [];
  assert.equal(await desk.call('local_use', {}), null, 'its process ended');
}));
