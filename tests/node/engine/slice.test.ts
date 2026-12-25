// The first end-to-end slice, with the engine as the desktop starts it (`src/host/main.ts`, every module its own): a process
// spoken to in lines, and the comparator's fake CLIs behind it.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { calls, Engine } from '../../../scripts/compare/engine.mjs';
import { ASKED, closedPoint, followed, holding, holdingFile, lastOf, messagesOf, named, read, release, repository, request, restore, savedText, send, slowly, started, streaming, talks, use, useOf, worldOf } from './support/live.ts';

test('a message is answered as it streams, saved, and there again after a restart', async (t) => {
  const world = worldOf('happy');
  slowly(world, 25);
  const engine = await started(world, t.after.bind(t));
  assert.deepEqual((await engine.call('conversations', {})).ok, []);
  const id = await send(engine, ASKED);
  await engine.idle();
  const title = 'A short title';
  await named(engine, id, title);
  // A point is written whole when it closes, a moment after the reply.
  await closedPoint(engine, id);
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
  const answer = await lastOf(engine, id);
  assert.deepEqual([answer.status, answer.error], ['done', undefined], engine.stderr);
  const told = await engine.when(() => talks(world).flatMap(({ sent }) => sent.map((line) => JSON.stringify(line))).find((line) => line.includes('And at sunset?')), 'the message in the CLI');
  assert.ok(told.includes(ASKED), 'the history went along');
  assert.equal(talks(world).length, 2, 'the warm process answered: one start for each engine');
  // What was sent is saved beside the turn, which does not wait for it.
  let added: { text: string } | undefined;
  for (let left = 200; !(added = (await lastOf(engine, id)).sent?.find((part: { kind: string }) => part.kind === 'before')); left -= 1) {
    assert.ok(left > 0, 'what was sent was never saved');
    await new Promise((over) => setTimeout(over, 50));
  }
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

test('a second engine on the same data is refused and the first goes on', async (t) => {
  const world = worldOf('two');
  const first = await started(world, t.after.bind(t));
  const second = new Engine('ts', world, ['claude']);
  await assert.rejects(second.started());
  assert.equal(second.ended, 1);
  assert.match(second.stderr, /error\.store\.otherFaber/);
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

for (const vendor of ['claude', 'codex']) {
  test(`what a turn changed in a project is shown and undone, whatever ended it (${vendor})`, async (t) => {
    const world = worldOf(`undone-${vendor}`);
    // Each AI works in the project's folder and in a copy of its own.
    const projects = [repository(world, 'shared', false), repository(world, 'copied', true)];
    writeFileSync(join(world, 'data/projects.json'), JSON.stringify(projects));
    // Work that was cut would go on by itself 20 seconds after a start.
    writeFileSync(join(world, 'data/settings.json'), JSON.stringify({ resumeInterrupted: false }));
    let engine = await started(world, t.after.bind(t), [vendor]);
    /** Until its own reply has words: only then does the AI have the message, and only then may its files change. */
    const says = async (projectId: string, conversationId?: string): Promise<string> => {
      const earlier = new Set(engine.said.map(({ event }) => event?.message?.id));
      const { ok, error } = await engine.call('send', { req: { ...request(ASKED, conversationId).req, area: 'project', projectId, choice: { vendor } } });
      assert.equal(error, undefined);
      await engine.when(() => messagesOf(engine.said, ok, 'assistant').find((m) => !earlier.has(m.id) && m.text !== ''), 'the first words');
      return ok;
    };
    /** Where the AI was told to work: Codex runs every thread's process in one place and names the folder. */
    const folderOf = (words: string): string => {
      const folders = calls(world).filter(({ sent }) => sent.some((line) => JSON.stringify(line).includes(words))).map(({ cwd, sent }) =>
        (sent.findLast(({ in: { method } }) => method === 'thread/start' || method === 'thread/resume')?.in.params.cwd ?? cwd) as string);
      // The small job that names a conversation reads its words too, in Faber's own folder.
      return folders.findLast((folder) => folder.toLowerCase() !== join(world, 'data').toLowerCase()) ?? assert.fail('no AI has the message');
    };
    /** What the turn writes, from its own folder. */
    const writes = (): string => {
      const folder = folderOf('sky blue');
      writeFileSync(join(folder, 'a.txt'), 'after');
      writeFileSync(join(folder, 'new.txt'), 'made by the turn');
      return folder;
    };
    for (const { id: projectId, path, separateCopies } of projects) {
      // It ends well: the answer shows its files, and both the files and the messages go back.
      holding(world, vendor);
      const id = await says(projectId);
      const folder = writes();
      assert.equal(folder.toLowerCase() === path.toLowerCase(), !separateCopies);
      release(world);
      await engine.idle();
      assert.equal((await lastOf(engine, id)).status, 'done');
      const { messageId } = await closedPoint(engine, id);
      const { ok: changes, error: unshown } = await engine.call('answer_changes', { id, messageId, offset: 0 });
      assert.equal(unshown, undefined);
      // The rules Faber writes in the project's folder at a first turn count too, as in the reference; a copy gets none.
      const written = ['a.txt', 'new.txt', ...(separateCopies ? [] : ['.faber/rules.md'])].sort();
      assert.deepEqual(changes.files.map((file: { path: string }) => file.path).sort(), written);
      await restore(engine, id, 'both');
      assert.deepEqual([read(folder), read(folder, 'new.txt'), read(path)], ['before', null, 'before']);
      assert.deepEqual((await engine.call('open', { id })).ok.messages, []);

      // Only its files go back: the AI is told with the next message, once.
      holding(world, vendor);
      await says(projectId, id);
      writes();
      release(world);
      await engine.idle();
      await restore(engine, id, 'files');
      assert.equal(read(folder), 'before');
      const { rewindSummary: undone } = JSON.parse(readFileSync(join(world, 'data/conversations', `${id}.json`), 'utf8'));
      assert.match(undone, /restored the files/);
      const told = (): number => calls(world).flatMap((call) => call.sent).filter((line) => JSON.stringify(line).includes(JSON.stringify(undone).slice(1, -1))).length;
      assert.equal(told(), 0);
      await says(projectId, id);
      await engine.idle();
      assert.equal(told(), 1);

      // While another conversation's program is open in the folder, a changed file has no certain author.
      writeFileSync(join(world, `fake/die-${vendor}`), '');
      await closedPoint(engine, id);

      // The person stops it.
      useOf(world, vendor, `${vendor}/interrupt.jsonl`);
      const stopped = (await engine.call('send', { req: { ...request('Write a 600-word essay about the history of bread.').req, area: 'project', projectId, choice: { vendor } } })).ok;
      await streaming(engine, stopped);
      const itsFolder = folderOf('history of bread');
      writeFileSync(join(itsFolder, 'a.txt'), 'after');
      await engine.call('interrupt', { id: stopped });
      await engine.idle();
      assert.equal((await lastOf(engine, stopped)).status, 'stopped');
      await restore(engine, stopped, 'files');
      assert.equal(read(itsFolder), 'before');

      writeFileSync(join(world, `fake/die-${vendor}`), '');
      // Its CLI dies.
      holding(world, vendor);
      const died = await says(projectId);
      const broken = writes();
      writeFileSync(join(world, `fake/die-${vendor}`), '');
      await engine.idle();
      assert.equal((await lastOf(engine, died)).status, 'error');
      await restore(engine, died, 'files');
      assert.deepEqual([read(broken), read(broken, 'new.txt')], ['before', null]);
    }

    // Faber is ended by force in the middle: nothing is lost, and the next start can still undo it.
    holding(world, vendor);
    const cut = await says('shared');
    const folder = writes();
    await engine.when(() => savedText(world, cut) !== '', 'the words on the disk');
    const over = new Promise((done) => engine.child.once('exit', done));
    engine.child.kill();
    await over;
    release(world);
    engine = await started(world, t.after.bind(t), [vendor]);
    const [question, reply] = (await engine.call('open', { id: cut })).ok.messages;
    assert.deepEqual([reply.status, reply.closed, reply.text === ''], ['stopped', true, false]);
    assert.equal(read(folder), 'after', 'a start undoes nothing by itself');
    // The turn has no end to compare with: its files stay until the person picks them, and one it made is not known. The answer says so.
    const undo = async (savedVersions: string[]) => (await engine.call('rewind_restore', { request: { conversationId: cut, messageId: question.id, mode: 'files', savedVersions } })).ok;
    const kept = await undo([]);
    assert.deepEqual([kept.kept.includes('a.txt'), kept.restored, kept.partial, read(folder)], [true, [], true, 'after']);
    const picked = await undo(['a.txt']);
    assert.deepEqual([picked.restored, picked.partial, read(folder), read(folder, 'new.txt')], [['a.txt'], true, 'before', 'made by the turn']);
  });
}
