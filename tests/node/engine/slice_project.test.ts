// The end-to-end slice (slice.test.ts), part three: work in a project.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { calls } from '../../../scripts/compare/engine.mjs';
import { ASKED, closedPoint, holding, lastOf, messagesOf, read, release, repository, request, restore, savedText, send, started, streaming, talks, use, useOf, worldOf } from './support/live.ts';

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
