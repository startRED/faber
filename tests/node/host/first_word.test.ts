// What Faber itself adds to a message in a session that is already open (docs/product/README.md): from the command to the first
// words of the reply on the wire, with a stand-in CLI that answers at once. No git is on PATH, so the rewind point is not in it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { calls, Engine, ROOT } from '../../../scripts/compare/engine.mjs';

const CAP = 400;
const WARM = 20;
// Loose lines of a recording and of the engine.
// biome-ignore lint/suspicious/noExplicitAny: see above
type Loose = any;
const FOLDERS = path.join(ROOT, 'node_modules/.tmp');

/** The first turn of the vendor's own recording. It stops after the first words, so they leave by the timer of a reply under way. */
const oneTurn = (vendor: string): Loose[] => {
  const rows: Loose[] = readFileSync(path.join(ROOT, 'tests/fixtures', vendor, 'chat.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const words = rows.findIndex(({ msg }) => msg.event?.delta?.type === 'text_delta' || msg.method === 'item/agentMessage/delta');
  assert.ok(words > 0, 'the recording streams words');
  const next = rows.findIndex((row, i) => i > words && row.dir === 'in');
  return [...rows.slice(0, words + 1), { dir: 'out', msg: { faber_pause: 150 } }, ...rows.slice(words + 1, next < 0 ? undefined : next)];
};

const worldOf = (vendor: string): string => {
  mkdirSync(FOLDERS, { recursive: true });
  const world = mkdtempSync(path.join(realpathSync(FOLDERS), 'first-word-'));
  for (const name of ['home', 'tmp', 'data', 'fake']) mkdirSync(path.join(world, name));
  const file = path.join(world, 'fake', 'turn.jsonl');
  writeFileSync(file, oneTurn(vendor).map((row) => JSON.stringify(row)).join('\n'));
  writeFileSync(path.join(world, 'fake', 'use.json'), JSON.stringify({ [vendor]: { file, any: true } }));
  return world;
};

/** Sends one message and answers how long its first words took. It returns once the reply ended. */
const timed = async (engine: Loose, vendor: string, conversationId: string | undefined): Promise<{ id: string; ms: number }> => {
  const from = engine.said.length;
  const reply = (status: (s: string) => boolean): Loose => engine.said.slice(from).find(({ event }: Loose) =>
    event?.type === 'message' && event.message.role === 'assistant' && event.message.text && status(event.message.status));
  const started = performance.now();
  const sent = await engine.call('send', { req: { area: 'chat', text: 'Hi', images: [], files: [], choice: { vendor }, ...(conversationId && { conversationId }) } });
  assert.ok(sent.ok, JSON.stringify(sent));
  await engine.when(() => reply((s) => s === 'streaming'), 'the first words');
  const ms = performance.now() - started;
  await engine.when(() => reply((s) => s === 'done'), 'the end of the reply');
  return { id: sent.ok, ms };
};

for (const vendor of ['claude', 'codex']) {
  test(`${vendor}: Faber adds less than ${CAP} ms to a message in an open session`, { timeout: 180_000 }, async (t) => {
    const world = worldOf(vendor);
    const engine = new Engine('ts', world, [vendor], undefined, { PATH: path.join(process.env.SystemRoot ?? '/nowhere', 'System32') });
    try {
      await engine.started();
      const cold = await timed(engine, vendor, undefined);
      const warm: number[] = [];
      for (let n = 0; n < WARM; n++) warm.push((await timed(engine, vendor, cold.id)).ms);
      warm.sort((a, b) => a - b);
      const [fastest = Number.NaN, middle = Number.NaN] = [warm[0], warm[WARM / 2]];
      t.diagnostic(`cold ${cold.ms.toFixed(0)} ms, warm: fastest ${fastest.toFixed(0)} ms, median ${middle.toFixed(0)} ms`);
      const talks = calls(world).filter((call: Loose) => call.sent.length > WARM);
      assert.equal(talks.length, 1, 'one CLI answered every message');
      // The fastest is what Faber costs; the others also hold what else the machine was doing.
      assert.ok(fastest < CAP, `the fastest of ${WARM} took ${fastest.toFixed(0)} ms`);
    } finally {
      await engine.stop();
      rmSync(world, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
}
