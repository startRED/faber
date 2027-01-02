// What Faber itself adds to a message in a session that is already open (docs/product/README.md): from the command to the first
// words of the reply on the wire, with a stand-in CLI that answers at once. No git is on PATH, so the rewind point is not in it.
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { calls, Engine } from '../../../scripts/compare/engine.mjs';
import { CHAT, CODEX, messagesOf, release, request, useOf, worldOf } from '../engine/support/live.ts';

const CAP = 400;
const WARM = 20;
type Vendor = 'claude' | 'codex';

/** The first turn of the vendor's own recording. It stops after the first words, so they leave by the timer of a reply under way. */
const oneTurn = (vendor: Vendor): string => {
  const [lines, words] = vendor === 'claude' ? [CHAT, 'text_delta'] : [CODEX, 'agentMessage/delta'];
  const first = lines.findIndex((line) => line.includes(words)) + 1;
  assert.ok(first > 0, 'the recording streams words');
  const next = lines.findIndex((line, i) => i >= first && line.startsWith('{"dir":"in"'));
  return [...lines.slice(0, first), '{"dir":"out","msg":{"faber_hold":true}}', ...lines.slice(first, next < 0 ? undefined : next)].join('\n');
};

/** Sends one message and answers how long its first words took. It returns once the reply ended. */
const timed = async (engine: Engine, world: string, vendor: Vendor, known?: string): Promise<{ id: string; ms: number }> => {
  // The reply before may be told once more after this send.
  const before = new Set(known === undefined ? [] : messagesOf(engine.said, known, 'assistant').map((m) => m.id));
  const { req } = request('Hi', known);
  rmSync(join(world, 'fake/release'), { force: true });
  const started = performance.now();
  const sent = await engine.call('send', { req: { ...req, choice: { vendor } } });
  assert.ok(sent.ok, JSON.stringify(sent));
  const id = sent.ok as string;
  const reply = (status: string) => (): boolean => messagesOf(engine.said, id, 'assistant').some((m) => !before.has(m.id) && m.text && m.status === status);
  await engine.when(reply('streaming'), 'the first words');
  const ms = performance.now() - started;
  release(world);
  await engine.when(reply('done'), 'the end of the reply');
  return { id, ms };
};

for (const vendor of ['claude', 'codex'] as const) {
  test(`${vendor}: Faber adds less than ${CAP} ms to a message in an open session`, { timeout: 180_000 }, async (t) => {
    const world = worldOf(`first-word-${vendor}`);
    const file = join(world, 'fake/turn.jsonl');
    writeFileSync(file, oneTurn(vendor));
    useOf(world, vendor, { file, any: true });
    const engine = new Engine('ts', world, [vendor], undefined, { PATH: join(process.env['SystemRoot'] ?? '/nowhere', 'System32') });
    t.after(async () => engine.ended ?? engine.stop());
    await engine.started();
    const cold = await timed(engine, world, vendor);
    const warm: number[] = [];
    for (let n = 0; n < WARM; n++) warm.push((await timed(engine, world, vendor, cold.id)).ms);
    warm.sort((a, b) => a - b);
    const [fastest = Number.NaN, middle = Number.NaN] = [warm[0], warm[WARM / 2]];
    t.diagnostic(`cold ${cold.ms.toFixed(0)} ms, warm: fastest ${fastest.toFixed(0)} ms, median ${middle.toFixed(0)} ms`);
    assert.equal(calls(world).filter((call) => call.sent.length > WARM).length, 1, 'one CLI answered every message');
    // The fastest is what Faber costs; the others also hold what else the machine was doing.
    assert.ok(fastest < CAP, `the fastest of ${WARM} took ${fastest.toFixed(0)} ms`);
  });
}
