// The proof that what a command answered is on the disk: the real engine is killed at the answer, and the file is read.
//
//   node tests/node/host/answered.proof.mjs [folder]
//
// The folder (`../ts-tmp/answered` beside the checkout) is emptied at the start and at the end. No CLI is there.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Engine, ROOT } from '../../../scripts/compare/engine.mjs';

const base = path.resolve(process.argv[2] ?? path.join(ROOT, '../ts-tmp/answered'));
const clear = () => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
clear();
for (const dir of ['home/AppData/Local', 'home/AppData/Roaming', 'tmp', 'data/conversations']) mkdirSync(path.join(base, dir), { recursive: true });
const world = realpathSync.native(base);
writeFileSync(path.join(world, 'data/settings.json'), JSON.stringify({ setup: 'done', language: 'en' }));
const file = path.join(world, 'data/conversations/one.json');
const tomorrow = Date.now() + 86_400_000;
const chat = {
  id: 'one', title: 'Before', area: 'chat', createdAt: 1, updatedAt: 2, keepGoing: { turns: 1, failed: 0, waitUntil: tomorrow },
  messages: [{ id: 'q', role: 'user', text: 'Hello', at: 1 }, { id: 'a', role: 'assistant', text: 'Hello.', at: 2, status: 'done', vendor: 'claude' }],
};
const saved = () => JSON.parse(readFileSync(file, 'utf8'));
let engine;
/** Opens the chat, sends `commands` together and kills the engine at the last answer. */
const killedAfter = async (...commands) => {
  writeFileSync(file, JSON.stringify(chat));
  engine = new Engine('ts', world, []);
  await engine.started();
  assert.ok((await engine.call('open', { id: 'one' })).ok);
  const asked = performance.now();
  const answers = await Promise.all(commands.map(([command, args]) => engine.call(command, { id: 'one', ...args })));
  const took = performance.now() - asked;
  engine.child.kill('SIGKILL');
  await engine.exited;
  for (const answer of answers) assert.equal(answer.error, undefined);
  return { chat: saved(), took };
};

/** Stop waits for a slow disk no longer than this (`AT_MOST` in src/host/access.ts); one answered that late promises nothing. */
const LIMIT = 250;
/** Four answers of `commands` that came before the limit. A busy PC may need more tries. */
const early = async (...commands) => {
  const found = [];
  for (let tries = 0; found.length < 4; tries += 1) {
    assert.ok(tries < 40, 'the disk of this PC is too slow to tell');
    const { chat, took } = await killedAfter(...commands);
    if (took < LIMIT - 10) found.push(chat);
  }
  return found;
};

try {
  for (let i = 0; i < 4; i += 1) assert.equal((await killedAfter(['rename', { title: `T${i}` }])).chat.title, `T${i}`);
  console.log('ok  four renames, however long the disk took');
  for (const chat of await early(['interrupt'])) assert.equal(chat.keepGoing, undefined, 'the chat would go on by itself');
  console.log('ok  four Stops of a chat that was to go on by itself');
  for (const chat of await early(['rename', { title: 'Both' }], ['interrupt'])) assert.deepEqual([chat.title, chat.keepGoing], ['Both', undefined]);
  console.log('ok  both at once, four times');
} finally {
  engine?.child.kill('SIGKILL');
  await engine?.exited;
  clear();
}
