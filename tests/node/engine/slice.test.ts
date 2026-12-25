// The first end-to-end slice, with the engine as the desktop starts it (`src/host/main.ts`, every module its own): a process
// spoken to in lines, and the comparator's fake CLIs behind it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { calls, Engine, type Said } from '../../../scripts/compare/engine.mjs';
import { temporaryFolder } from '../temp.ts';

const ROOT = temporaryFolder('slice');
// A program that just ended may keep its folder for a moment.
after(() => rm(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

const CHAT = readFileSync(resolve(import.meta.dirname, '../../fixtures/claude/chat.jsonl'), 'utf8').trim().split('\n');
/** The recorded chat, each word some milliseconds after the one before. */
const slowly = (world: string, ms: number): void => {
  const pause = JSON.stringify({ dir: 'out', msg: { faber_pause: ms } });
  const file = join(world, 'fake/slow.jsonl');
  writeFileSync(file, CHAT.flatMap((line) => (line.includes('text_delta') ? [line, pause] : [line])).join('\n'));
  use(world, { file, any: true });
};
/** The recorded chat, which stops after its first words until `release`. */
const holding = (world: string): void => {
  const file = join(world, 'fake/holding.jsonl');
  const at = CHAT.findIndex((line) => line.includes('text_delta')) + 1;
  writeFileSync(file, [...CHAT.slice(0, at), JSON.stringify({ dir: 'out', msg: { faber_hold: true } }), ...CHAT.slice(at)].join('\n'));
  use(world, { file, any: true });
};
const release = (world: string): void => writeFileSync(join(world, 'fake/release'), '');
const use = (world: string, claude: unknown): void => writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ claude }));

/** The conversations' own processes, without the ones asked for a title. */
const talks = (world: string) => calls(world).filter((call) => call.args.includes('stream-json') && !call.args.join(' ').includes('Name the conversation'));

const ASKED = 'In one sentence: why is the sky blue?';
const worldOf = (name: string): string => {
  const world = join(ROOT, name);
  for (const folder of ['home', 'tmp', 'data', 'fake']) mkdirSync(join(world, folder), { recursive: true });
  return world;
};
/** An engine that ends with its test, also one that failed. */
const started = async (world: string, stop: (end: () => Promise<unknown>) => void, clis = ['claude']): Promise<Engine> => {
  const engine = new Engine('ts', world, clis);
  stop(async () => engine.ended ?? engine.stop());
  await engine.started();
  return engine;
};
const request = (text: string, conversationId?: string) => ({ req: { ...(conversationId && { conversationId }), area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' } } });
const send = async (engine: Engine, text: string, id?: string): Promise<string> => {
  const { ok, error } = await engine.call('send', request(text, id));
  assert.equal(error, undefined);
  return ok as string;
};
const messagesOf = (said: readonly Said[], id: string, role: string) => said.flatMap(({ event }) => (event?.type === 'message' && event.conversationId === id && event.message.role === role ? [event.message] : []));
/** The words a screen ends with when it puts the pieces together as they come. */
const followed = (said: readonly Said[], id: string): string => messagesOf(said, id, 'assistant').reduce((text, m) => (m.textFrom === undefined ? m.text : text.slice(0, m.textFrom) + m.text), '');

/** The title a small model gives after the first answer; nothing waits for it. */
const named = async (engine: Engine, id: string, title: string): Promise<void> => {
  for (let left = 100; (await engine.call('open', { id })).ok.title !== title; left -= 1) {
    assert.ok(left > 0, 'the title never came');
    await new Promise((over) => setTimeout(over, 50));
  }
};

test('a message is answered as it streams, saved, and there again after a restart', async (t) => {
  const world = worldOf('happy');
  slowly(world, 25);
  const engine = await started(world, t.after.bind(t));
  assert.deepEqual((await engine.call('conversations', {})).ok, []);
  const id = await send(engine, ASKED);
  await engine.idle();
  const title = 'A short title';
  await named(engine, id, title);
  const { ok: before } = await engine.call('open', { id });
  assert.equal(before.title, title);
  const [question, reply] = before.messages;
  assert.equal(question.text, ASKED);
  assert.equal(reply.status, 'done');
  assert.match(reply.text, /blue/i);
  assert.equal(followed(engine.said, id), reply.text);
  assert.ok(messagesOf(engine.said, id, 'assistant').some((m) => m.status === 'streaming' && m.textFrom > 0), 'the reply came in pieces');
  assert.equal(await engine.stop(), 0);

  const again = await started(world, t.after.bind(t));
  assert.deepEqual((await again.call('conversations', {})).ok.map((row: { id: string }) => row.id), [id]);
  assert.deepEqual((await again.call('open', { id })).ok, before);
  // The next message goes on in the same session of the CLI.
  await send(again, 'And at sunset?', id);
  await again.idle();
  const starts = talks(world);
  assert.equal(starts.at(-1)?.args[starts.at(-1)!.args.indexOf('--resume') + 1], before.sessions.claude);
  assert.equal((await again.call('open', { id })).ok.messages.length, 4);
});

const lastOf = async (engine: Engine, id: string) => (await engine.call('open', { id })).ok.messages.at(-1);
/** The reply on the screen has words, and is still coming. */
const streaming = (engine: Engine, id: string): Promise<unknown> => engine.when(() => messagesOf(engine.said, id, 'assistant').find((m) => m.status === 'streaming' && m.text !== ''), 'the first words');

test('a reply that is stopped keeps its words, and the conversation goes on', async (t) => {
  const world = worldOf('stopped');
  use(world, 'claude/interrupt.jsonl');
  const engine = await started(world, t.after.bind(t));
  const id = await send(engine, 'Write a 600-word essay about the history of bread.');
  await streaming(engine, id);
  assert.deepEqual(await engine.call('interrupt', { id }), { ok: null });
  await engine.idle();
  const stopped = await lastOf(engine, id);
  assert.equal(stopped.status, 'stopped');
  assert.match(stopped.text, /^# The Long Rise/);
  assert.equal(stopped.error, undefined);
  await send(engine, 'Reply with just the word: pong', id);
  await engine.idle();
  assert.deepEqual([(await lastOf(engine, id)).status, (await lastOf(engine, id)).text], ['done', 'pong']);
  assert.equal(talks(world).length, 1, 'the same process answered');
});

test('a reply that closing Faber cut says so in the list from the next start', async (t) => {
  const world = worldOf('cut');
  use(world, 'claude/interrupt.jsonl');
  const engine = await started(world, t.after.bind(t));
  const id = await send(engine, 'Write a 600-word essay about the history of bread.');
  await streaming(engine, id);
  await engine.stop();
  const again = await started(world, t.after.bind(t));
  const [row] = (await again.call('conversations', {})).ok;
  assert.deepEqual([row.id, row.ended], [id, 'interrupted']);
  assert.equal((await again.call('open', { id })).ok.ended?.kind, 'interrupted');
});

test('a CLI that dies in the middle of a reply ends that reply alone', async (t) => {
  const world = worldOf('died');
  holding(world);
  const engine = await started(world, t.after.bind(t));
  // Two conversations answer at the same time, each from a process of its own.
  const [dies, lives] = [await send(engine, ASKED), await send(engine, 'And why is grass green?')];
  await Promise.all([streaming(engine, dies), streaming(engine, lives)]);
  assert.deepEqual(new Set(engine.running.map((item) => item.conversationId)), new Set([dies, lives]));
  const its = calls(world).find((call) => call.cwd.endsWith(dies));
  assert.ok(its);
  process.kill(its.pid);
  // The other one still has words to come when this one is over.
  await engine.when(() => !engine.running.some((item) => item.conversationId === dies), 'the end of the broken reply');
  assert.deepEqual(engine.running.map((item) => item.conversationId), [lives]);
  release(world);
  await engine.idle();
  const [broken, whole] = [await lastOf(engine, dies), await lastOf(engine, lives)];
  assert.equal(broken.status, 'error');
  assert.match(broken.error, /^Claude Code stopped \(exit \d+\)\.$/);
  assert.ok(broken.text.startsWith('Sunlight') && broken.text.length < whole.text.length, 'its words stay');
  assert.deepEqual([whole.status, whole.error], ['done', undefined]);
  assert.equal(followed(engine.said, lives), whole.text);
  // A new process answers the next message.
  use(world, { file: 'claude/chat.jsonl', any: true });
  await send(engine, 'Once more', dies);
  await engine.idle();
  assert.equal((await lastOf(engine, dies)).status, 'done');
  assert.equal(await engine.stop(), 0);
  const again = await started(world, t.after.bind(t));
  assert.equal((await again.call('open', { id: dies })).ok.messages[1].error, broken.error);
  assert.equal((await lastOf(again, lives)).text, whole.text);
});

test('a process started while the person types still hears what was said before', async (t) => {
  const world = worldOf('warm');
  use(world, { file: 'claude/chat.jsonl', any: true });
  const first = await started(world, t.after.bind(t));
  const id = await send(first, ASKED);
  await first.idle();
  assert.equal(await first.stop(), 0);
  // The CLI has no session to go back to, as after a change of AI.
  const file = join(world, 'data/conversations', `${id}.json`);
  const { sessions: _, ...saved } = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify(saved));

  const engine = await started(world, t.after.bind(t));
  assert.deepEqual(await engine.call('warm', request('', id)), { ok: null });
  await send(engine, 'And at sunset?', id);
  await engine.idle();
  assert.equal(talks(world).length, 2, 'the warm process answered: one start for each engine');
  const told = talks(world).at(-1)?.sent.map((line) => JSON.stringify(line)).join('') ?? '';
  assert.ok(told.includes(ASKED) && told.includes('And at sunset?'), 'the history went along');
  const added = (await lastOf(engine, id)).sent.find((part: { kind: string }) => part.kind === 'before');
  assert.ok((await engine.call('sent_text', { id, text: added.text })).ok.includes(ASKED), 'and the reply shows that it did');

  // A research that asks nothing starts nothing.
  const known = (await engine.call('conversations', {})).ok.length;
  for (const one of [id, undefined]) assert.equal((await engine.call('send', request('/research ', one))).error, 'error.research.question');
  assert.deepEqual([talks(world).length, (await engine.call('conversations', {})).ok.length], [2, known]);
});

test('a session the CLI no longer has is said to be lost, and the next message starts another with the history', async (t) => {
  const world = worldOf('lost');
  use(world, { file: 'claude/chat.jsonl', any: true });
  const first = await started(world, t.after.bind(t));
  const id = await send(first, ASKED);
  await first.idle();
  assert.equal(await first.stop(), 0);

  const gone = { faber_die: 'No conversation found with session ID: 0' };
  const file = join(world, 'fake/gone.jsonl');
  writeFileSync(file, [{ dir: 'in', msg: { type: 'user', message: { role: 'user', content: '' } } }, { dir: 'out', msg: gone }].map((line) => JSON.stringify(line)).join('\n'));
  use(world, { file, any: true });
  const engine = await started(world, t.after.bind(t));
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
  const world = worldOf('cut');
  slowly(world, 60);
  const engine = await started(world, t.after.bind(t));
  const id = await send(engine, ASKED);
  await streaming(engine, id);
  await new Promise((over) => setTimeout(over, 400));
  const over = new Promise((done) => engine.child.once('exit', done));
  engine.child.kill();
  await over;
  const again = await started(world, t.after.bind(t));
  const { ended, messages } = (await again.call('open', { id })).ok;
  assert.equal(ended?.kind, 'interrupted');
  const cut = messages.at(-1);
  assert.deepEqual([cut.status, cut.closed], ['stopped', true]);
  assert.match(cut.text, /^Sunlight/);
});

test('a second engine on the same data is refused and the first goes on', async (t) => {
  const world = worldOf('two');
  const first = await started(world, t.after.bind(t));
  const second = new Engine('ts', world, ['claude']);
  await assert.rejects(second.started());
  assert.equal(second.ended, 1);
  assert.match(second.stderr, /error\.store\.write/);
  assert.deepEqual((await first.call('conversations', {})).ok, []);
  assert.equal(await first.stop(), 0);
  assert.equal(await (await started(world, t.after.bind(t))).stop(), 0, 'and the folder is free again');
});

test('Auto reads who may work, picks for each message, and keeps the conversation with the AI it chose', async (t) => {
  const world = worldOf('auto');
  // The recorded reply names a model that the recorded list of the account leaves out.
  const file = join(world, 'fake/codex.jsonl');
  writeFileSync(file, readFileSync(resolve(import.meta.dirname, '../../fixtures/codex/chat.jsonl'), 'utf8').replaceAll('gpt-6-luna', 'gpt-6.1-sol'));
  writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ claude: { file: 'claude/chat.jsonl', any: true }, codex: { file, any: true } }));
  const engine = await started(world, t.after.bind(t), ['claude', 'codex']);
  // Nothing is spent on an account before it said how it is paid.
  const paid = (vendor: string) => engine.said.some(({ event }) => event?.type === 'usage' && event.vendors.some((v: { vendor: string; billingUnknown: boolean }) => v.vendor === vendor && !v.billingUnknown));
  await engine.when(() => paid('claude') && paid('codex'), 'both accounts');
  const auto = (text: string, conversationId?: string) => engine.call('send', { req: { ...request(text, conversationId).req, choice: { vendor: 'auto' } } });
  const { ok: id } = await auto(ASKED);
  await engine.idle();
  const first = await lastOf(engine, id);
  assert.deepEqual([first.status, first.acts.filter((act: { kind: string }) => act.kind === 'route').length], ['done', 1]);
  await auto('And at sunset?', id);
  await engine.idle();
  const second = await lastOf(engine, id);
  assert.deepEqual([second.status, second.vendor, second.error], ['done', first.vendor, undefined], engine.stderr);
  assert.notEqual(second.reason, 'reason.routing');
});

test('a chat is answered by the other CLI too, and a project Faber does not know is refused', async (t) => {
  const world = worldOf('codex');
  writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ codex: { file: 'codex/chat.jsonl', any: true } }));
  const engine = await started(world, t.after.bind(t), ['codex']);
  const by = (more: object) => engine.call('send', { req: { ...request(ASKED).req, choice: { vendor: 'codex' }, ...more } });
  const { ok: id } = await by({});
  await engine.idle();
  const reply = await lastOf(engine, id);
  assert.equal(reply.status, 'done');
  assert.match(reply.text, /blue/);
  assert.equal((await by({ area: 'project', projectId: 'p' })).error, 'error.projectGone');
});

test('a message sent in a project works in its folder, with its start card', async (t) => {
  const world = worldOf('project');
  const [site, gone] = [join(world, 'site'), join(world, 'gone')];
  mkdirSync(join(world, 'site'));
  writeFileSync(join(site, 'package.json'), '{"scripts":{"test":"node --test"}}');
  writeFileSync(join(world, 'data/projects.json'), JSON.stringify([{ id: 'p', name: 'site', path: site }, { id: 'gone', name: 'gone', path: gone }]));
  use(world, { file: 'claude/chat.jsonl', any: true });
  const engine = await started(world, t.after.bind(t));
  const inside = (projectId: string) => engine.call('send', { req: { ...request(ASKED).req, area: 'project', projectId } });
  const { ok: id, error } = await inside('p');
  assert.equal(error, undefined);
  await engine.idle();
  assert.equal((await lastOf(engine, id)).status, 'done');
  const [talk] = talks(world);
  assert.equal(talk?.cwd?.toLowerCase(), site.toLowerCase());
  assert.match(JSON.stringify(calls(world)) + readFileSync(join(site, '.faber/rules.md'), 'utf8'), /npm run test/);
  assert.equal((await inside('gone')).error, 'error.project.missing');
});

test('a reply stopped in a project is undone, in the project’s folder and in a copy of its own', async (t) => {
  const world = worldOf('undone');
  const git = (cwd: string, ...args: string[]): void => void execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' });
  const projects = [false, true].map((separateCopies) => {
    const path = join(world, separateCopies ? 'copied' : 'shared');
    mkdirSync(path);
    writeFileSync(join(path, 'a.txt'), 'before');
    git(path, 'init', '-q');
    git(path, 'add', '.');
    git(path, 'commit', '-qm', 'first');
    return { id: separateCopies ? 'copied' : 'shared', name: 'site', path, separateCopies };
  });
  writeFileSync(join(world, 'data/projects.json'), JSON.stringify(projects));
  use(world, 'claude/interrupt.jsonl');
  const engine = await started(world, t.after.bind(t));
  for (const { id: projectId, path, separateCopies } of projects) {
    const { ok: id, error } = await engine.call('send', { req: { ...request('Write a 600-word essay about the history of bread.').req, area: 'project', projectId } });
    assert.equal(error, undefined);
    await streaming(engine, id);
    const folder = talks(world).at(-1)?.cwd as string;
    assert.equal(folder.toLowerCase() === path.toLowerCase(), !separateCopies);
    writeFileSync(join(folder, 'a.txt'), 'after');
    writeFileSync(join(folder, 'new.txt'), 'made by the turn');
    await engine.call('interrupt', { id });
    await engine.idle();
    assert.equal((await lastOf(engine, id)).status, 'stopped');
    // The point closes once the process that may still write is gone or known to rest.
    let point: { messageId: string; sealed: boolean } | undefined;
    for (let left = 200; !point?.sealed; left -= 1) {
      assert.ok(left > 0, `the point never closed: ${engine.stderr}`);
      await new Promise((over) => setTimeout(over, 50));
      [point] = (await engine.call('rewind_points', { id })).ok;
    }
    const undone = await engine.call('rewind_restore', { request: { conversationId: id, messageId: point.messageId, mode: 'files', savedVersions: [] } });
    assert.deepEqual([undone.error, undone.ok?.failed, undone.ok?.partial], [undefined, [], false]);
    assert.deepEqual([readFileSync(join(folder, 'a.txt'), 'utf8'), existsSync(join(folder, 'new.txt'))], ['before', false]);
    assert.equal(readFileSync(join(path, 'a.txt'), 'utf8'), 'before');
  }
});
