// The end-to-end slice (slice.test.ts), part two: a session or a Faber that ended in the middle, and what goes on after.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { calls } from '../../../scripts/compare/engine.mjs';
import { ASKED, followed, holding, holdingFile, lastOf, messagesOf, NO_GIT_ON_PATH, request, savedText, send, started, streaming, talks, use, worldOf } from './support/live.ts';

test('a session the CLI no longer has is said to be lost, and the next message starts another with the history', async (t) => {
  const world = worldOf('lost');
  use(world, { file: 'claude/chat.jsonl', any: true });
  const first = await started(world, t.after.bind(t), undefined, NO_GIT_ON_PATH);
  const id = await send(first, ASKED);
  await first.idle();
  assert.equal(await first.stop(), 0);

  const gone = { faber_die: 'No conversation found with session ID: 0' };
  const file = join(world, 'fake/gone.jsonl');
  writeFileSync(file, [{ dir: 'in', msg: { type: 'user', message: { role: 'user', content: '' } } }, { dir: 'out', msg: gone }].map((line) => JSON.stringify(line)).join('\n'));
  use(world, { file, any: true });
  const engine = await started(world, t.after.bind(t), undefined, NO_GIT_ON_PATH);
  await send(engine, 'And at sunset?', id);
  await engine.idle();
  const lost = (await engine.call('open', { id })).ok;
  assert.ok(talks(world).at(-1)?.args.includes('--resume'));
  assert.deepEqual([lost.messages.at(-1).status, lost.messages.at(-1).error, lost.sessions], ['error', 'error.sessionLost', {}]);

  use(world, { file: 'claude/chat.jsonl', any: true });
  await send(engine, 'Once more', id);
  await engine.idle();
  assert.equal((await lastOf(engine, id)).status, 'done');
  const last = talks(world).at(-1);
  assert.equal(last?.args.includes('--resume'), false);
  assert.ok(JSON.stringify(last?.sent).includes(ASKED), 'the history went along');
});

test('Faber ended by force in the middle of a reply keeps its words, and the next start says it was cut', async (t) => {
  const world = worldOf('forced');
  holding(world);
  const engine = await started(world, t.after.bind(t));
  const id = await send(engine, ASKED);
  await streaming(engine, id);
  // The reply says no more, so what the screen has is what the next save has to hold.
  await engine.when(() => savedText(world, id) !== '' && savedText(world, id) === followed(engine.said, id), 'the words on the disk');
  const over = new Promise((done) => engine.child.once('exit', done));
  engine.child.kill();
  await over;
  const again = await started(world, t.after.bind(t));
  const { ended, messages } = (await again.call('open', { id })).ok;
  assert.equal(ended?.kind, 'interrupted');
  const cut = messages.at(-1);
  assert.deepEqual([cut.status, cut.closed, cut.text], ['stopped', true, followed(engine.said, id)]);
});

test('work that an end by force cut goes on by itself in the same session, with either AI', async (t) => {
  const world = worldOf('goes-on');
  const use = { claude: { file: 'claude/chat.jsonl', any: true }, codex: { file: 'codex/chat.jsonl', any: true } };
  writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ claude: holdingFile(world), codex: holdingFile(world, 'codex') }));
  const engine = await started(world, t.after.bind(t), ['claude', 'codex']);
  const cut = new Map<string, string>();
  for (const vendor of ['claude', 'codex']) {
    const { ok } = await engine.call('send', { req: { ...request(ASKED).req, choice: { vendor } } });
    await streaming(engine, ok);
    cut.set(vendor, ok);
  }
  await engine.when(() => [...cut.values()].every((id) => savedText(world, id) !== ''), 'the words on the disk');
  const over = new Promise((done) => engine.child.once('exit', done));
  engine.child.kill();
  await over;
  // The recording of Codex that begins with a thread it goes back to.
  writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ ...use, codex: { file: 'codex/resume.jsonl', any: true } }));
  const before = calls(world).length;
  const again = await started(world, t.after.bind(t), ['claude', 'codex']);
  for (const [vendor, id] of cut) {
    // Twenty seconds after the start, once.
    await again.when(() => messagesOf(again.said, id, 'assistant').some((m) => m.status !== 'streaming'), `${vendor} going on`);
    const { messages, sessions } = (await again.call('open', { id })).ok;
    assert.deepEqual(messages.map((m: { status?: string; wake?: { why: string } }) => m.status ?? m.wake?.why), [undefined, 'stopped', 'wake.resumed', 'done'], vendor);
    assert.notEqual(messages[3].text, '');
    const lines = calls(world).slice(before).filter((call) => call.vendor === vendor).map((call) => JSON.stringify(call));
    assert.ok(lines.some((line) => line.includes(sessions[vendor]) && line.includes(vendor === 'claude' ? '--resume' : 'thread/resume')), `${vendor} went back to its session`);
  }
});
