import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import type { Changes, ModuleFactory } from '../../../src/contract/ports.ts';
import { changesWith } from '../../../src/engine/changes.ts';
import { cards } from '../../../src/engine/projects/card.ts';
import { buildChecks } from '../../../src/engine/checks.ts';
import type { HistoryCalls } from '../../../src/engine/rewind/calls.ts';
import { type HistoryThread, type OpenHistory, openHistory } from '../../../src/engine/rewind/history.ts';
import { newId } from '../../../src/lib/ids.ts';
import { GitError } from '../../../src/projects/project/git.ts';
import { type Verifier, verifier } from '../../../src/projects/verify.ts';
import { message as messageCodec } from '../../../src/shared/codec/model.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation, RewindPoint } from '../../../src/shared/model.ts';
import type { RewindMode, RewindPreview, RewindRedoInfo, RewindResult } from '../../../src/shared/projects.ts';
import { later, laterKept } from '../later.ts';
import { Listing, newFolder } from '../projects/rewind/support.ts';
import { printed, silent } from '../projects/verify_support.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { quietCopies } from './support/quiet.ts';

/** The real thread, with a step of the test around each call. */
const around = (step: (name: string, run: () => Promise<unknown>) => Promise<unknown>): OpenHistory => async (options) => {
  const thread = await openHistory(options);
  const call = (name: keyof HistoryCalls, ...args: never[]): Promise<unknown> => step(name, () => (thread.call as (...all: unknown[]) => Promise<unknown>)(name, ...args));
  return { ...thread, call: call as HistoryThread['call'] };
};
const desks = new Set<Desk>();
// Its history keeps the folder open.
afterEach(async () => {
  await Promise.all([...desks].map((desk) => desk.engine.stop()));
  desks.clear();
});

interface Bench extends Desk {
  readonly git: Listing;
  readonly port: Changes;
  write(name: string, text: string): void;
  read(name: string): string | null;
  /** The point of the last message the person sent. */
  point(id: string): RewindPoint | undefined;
  sealed(id: string): Promise<void>;
  preview(id: string, messageId: string, mode?: RewindMode): Promise<RewindPreview>;
  restore(id: string, messageId: string, mode?: RewindMode, savedVersions?: string[]): Promise<RewindResult>;
  /** One turn that leaves this text in `a.txt`. */
  turn(id: string, text: string): Promise<string>;
}
const bench = async (options: Partial<DeskOptions> & { readonly open?: OpenHistory; readonly noGit?: boolean } = {}): Promise<Bench> => {
  const git = new Listing();
  git.names = ['a.txt'];
  const changes: ModuleFactory<'changes'> = (s) => changesWith(options.open)(Object.create(s, { git: { value: { ...git.executor, missing: () => options.noGit ?? false } } }));
  const desk = await openDesk({ folder: newFolder('desk'), ...options, replaced: { changes, ...options.replaced } });
  desks.add(desk);
  const path = (name: string): string => join(desk.project, name);
  const asked = (id: string) => desk.s.conversations.get(id)?.messages.findLast((m) => m.role === 'user');
  const made: Bench = Object.assign(desk, {
    git,
    port: desk.s.changes,
    write: (name: string, text: string) => writeFileSync(path(name), text),
    read: (name: string) => (existsSync(path(name)) ? readFileSync(path(name), 'utf8') : null),
    point: (id: string) => asked(id)?.rewind,
    sealed: (id: string) => until(() => asked(id)?.rewind?.sealed),
    preview: (conversationId: string, messageId: string, mode: RewindMode = 'both') => desk.call('rewind_preview', { request: { conversationId, messageId, mode, savedVersions: [] } }) as Promise<RewindPreview>,
    restore: (conversationId: string, messageId: string, mode: RewindMode = 'both', savedVersions: string[] = []) => desk.call('rewind_restore', { request: { conversationId, messageId, mode, savedVersions } }) as Promise<RewindResult>,
    async turn(id: string, text: string) {
      if (!desk.s.turns.current(id)) await desk.s.turns.sendByItself(id, 'More work.', { why: 'wake.asked' });
      await until(() => desk.live.has(id) && desk.s.turns.current(id)?.sid);
      writeFileSync(path('a.txt'), text);
      desk.done(id);
      await made.sealed(id);
      return asked(id)?.id as string;
    },
  });
  return made;
};
/** The conversation's session, once its CLI has started. */
const sidOf = (desk: Bench, id: string): number => {
  const live = desk.live.get(id);
  assert.ok(live);
  desk.live.set(id, { ...live, model: 'model' });
  return live.sid;
};
/** A project's conversation whose first turn left `text` in the file. */
const worked = async (desk: Bench, text = 'after'): Promise<{ id: string; message: string }> => {
  desk.write('a.txt', 'before');
  // The history takes only ids that Faber gives.
  const { id } = desk.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  return { id, message: await desk.turn(id, text) };
};

test('a turn starts only after the files before it are saved, and its point closes when it ends', async () => {
  const gate = Promise.withResolvers<void>();
  const desk = await bench({
    open: around((name, run) => (name === 'capture' ? gate.promise : Promise.resolve()).then(run)),
  });
  desk.write('a.txt', 'before');
  const { id } = desk.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  void desk.s.turns.sendByItself(id, 'Do the work.', { why: 'wake.asked' });
  await settled();
  assert.equal(desk.live.has(id), false);
  assert.equal(desk.port.blocked(id), false, 'only the turn itself waits');
  gate.resolve();
  await until(() => desk.live.has(id));
  const point = desk.point(id);
  assert.deepEqual([point?.sealed, point?.coverage.unavailable, point?.turnId], [false, false, desk.lastOf(id).id]);
  desk.write('a.txt', 'after');
  desk.done(id);
  await desk.sealed(id);
  assert.deepEqual(await desk.call('rewind_points', { id }), [desk.point(id)]);
});

test('a copy read ahead never costs a turn its own point: the turn waits for it, and nothing is read while one has the history', async () => {
  const said: string[] = [];
  const gates: { prime?: PromiseWithResolvers<void>; capture?: PromiseWithResolvers<void> } = {};
  const d = await bench({ open: around(async (name, run) => {
    said.push(name);
    if (name === 'prime' || name === 'capture') await gates[name]?.promise;
    return run();
  }) });
  d.write('a.txt', 'before');
  const other = newFolder('ready');
  writeFileSync(join(other, 'a.txt'), 'a copy');
  gates.prime = Promise.withResolvers();
  const reading = d.port.prime(other, () => true);
  await until(() => said.includes('prime'));
  const id = d.s.conversations.create({ area: 'project', projectId: 'p' }).id;
  await d.s.turns.sendByItself(id, 'Work.', { why: 'wake.asked' });
  await settled();
  assert.equal(said.includes('capture'), false);
  gates.prime.resolve();
  const read = await reading;
  assert.ok(read);
  await until(() => d.point(id));
  assert.equal(d.point(id)?.coverage.saved, 1, 'saved whole, after the reading');
  said.length = 0;
  gates.capture = Promise.withResolvers();
  const next = d.s.conversations.create({ area: 'project', projectId: 'p' }).id;
  await d.s.turns.sendByItself(next, 'More.', { why: 'wake.asked' });
  await until(() => said.includes('capture'));
  await d.port.prime(newFolder('late'), () => true);
  await d.port.prime(newFolder('unwanted'), () => false);
  assert.deepEqual(said, ['capture'], 'a turn comes first');
  gates.capture.resolve();
  delete gates.prime;
  delete gates.capture;
  await until(() => d.point(next));
  d.port.unprime(read);
  await until(() => said.includes('unprime'));
});

test('a restore puts the files and the messages back, and can be undone', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  const second = await desk.turn(id, 'later');
  const before = structuredClone(desk.s.conversations.get(id)?.messages) ?? [];
  assert.equal((await desk.preview(id, second, 'files')).messages, 0);
  const preview = await desk.preview(id, message);
  assert.deepEqual([preview.files, preview.messages, preview.running.length, preview.conflicts, preview.notice], [[{ path: 'a.txt', action: 'replace', conflict: false, unavailable: false }], 4, 0, 0, 'note.rewind.oldHandle']);

  desk.s.conversations.edit(id, 'sessions', (c) => void (c.sessions = { claude: 'old' }));
  const result = await desk.restore(id, message);
  assert.deepEqual([result.restored, result.partial, result.recovery, result.notice], [['a.txt'], false, false, 'note.rewind.savedMessages']);
  assert.equal(desk.read('a.txt'), 'before');
  const now = desk.s.conversations.get(id);
  assert.deepEqual([now?.messages, now?.sessions, now?.rewindNotice], [[], {}, 'note.rewind.savedMessages']);
  assert.equal(desk.disk.get(id)?.messages.length, 0, 'the disk knew it before the journal was closed');
  assert.ok(desk.retired.includes(id), 'the CLI that heard the undone messages is gone');
  assert.equal(desk.port.blocked(id), false);

  const [redo] = (await desk.call('rewind_redos', { id })) as RewindRedoInfo[];
  assert.deepEqual([redo?.id, redo?.messageId, redo?.mode], [result.id, message, 'both']);
  const request = { conversationId: id, id: result.id, savedVersions: [] };
  assert.equal(((await desk.call('rewind_redo_preview', { request })) as RewindPreview).messages, 4);
  assert.deepEqual(((await desk.call('rewind_redo', { request })) as RewindResult).restored, ['a.txt']);
  assert.equal(desk.read('a.txt'), 'later');
  assert.deepEqual(desk.s.conversations.get(id)?.messages, before);
});

test('what a later Faber wrote in the messages comes back when an undo is undone', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  desk.s.conversations.message(id, message, (m) => void Object.assign(m, later(messageCodec, m)));
  const { id: undone } = await desk.restore(id, message);
  assert.deepEqual(desk.s.conversations.get(id)?.messages, []);
  await desk.call('rewind_redo', { request: { conversationId: id, id: undone, savedVersions: [] } });
  const [back] = desk.s.conversations.get(id)?.messages ?? [];
  assert.ok(back?.id === message && laterKept(messageCodec, back) === 1);
});

test('restoring only the files tells the next turn, once, and the reply says that the session started again', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  await desk.restore(id, message, 'files');
  assert.equal(desk.s.conversations.get(id)?.messages.length, 2);
  assert.match(desk.port.notice(id) ?? '', /^Faber restored the files to their saved state before message /);
  assert.equal(desk.port.notice(id), null);
  await desk.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
  await until(() => desk.s.turns.current(id)?.sid);
  await settled();
  assert.equal(desk.lastOf(id).note, 'note.rewind.savedMessages');
  assert.equal(desk.s.conversations.get(id)?.rewindNotice, undefined);
});

test('nothing goes back while something writes in the folder, and the point waits for it too', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  await desk.s.turns.sendByItself(id, 'More.', { why: 'wake.asked' });
  await until(() => desk.s.turns.current(id)?.sid);
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.running');
  const sid = sidOf(desk, id);
  desk.port.writers(id, sid, ['task:server'], false);
  desk.done(id);
  await settled();
  const [running] = (await desk.preview(id, message)).running;
  assert.deepEqual(running, { conversationId: id, writers: ['task:server'], unknown: false });
  assert.equal(desk.point(id)?.sealed, false);
  assert.equal(desk.port.writing(id), true);

  // Another conversation of the same folder is held by it as well.
  const other = desk.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' }, messages: [{ id: 'asked', role: 'user', text: 'Hi', at: 1 }] });
  assert.equal(await keyOf(desk.restore(other.id, 'asked', 'conversation')), 'error.rewind.running');
  desk.port.writers(id, sid, [], false);
  await desk.sealed(id);
  assert.equal(await keyOf(desk.restore(id, message)), 'ok');
});

test('a process the AI left behind holds the files back; an AI that only waits for the next message does not', async () => {
  const desk = await bench();
  desk.write('a.txt', 'before');
  const { id } = await desk.working('project');
  await until(() => desk.s.turns.current(id)?.sid);
  const sid = sidOf(desk, id);
  desk.port.writers(id, sid, ['process-tree:99'], true);
  desk.write('a.txt', 'after');
  desk.done(id);
  await settled();
  const message = desk.s.conversations.get(id)?.messages[0]?.id ?? '';
  assert.equal(desk.point(id)?.sealed, false);
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.running');
  assert.equal(desk.read('a.txt'), 'after');
  desk.port.writers(id, sid, [], false);
  await desk.sealed(id);
  assert.ok(desk.live.has(id), 'its CLI still runs');
  assert.deepEqual((await desk.preview(id, message)).running, []);
  assert.equal(await keyOf(desk.restore(id, message)), 'ok');
  assert.equal(desk.read('a.txt'), 'before');
});

test("the person's own tool servers left open hold no point open and no way back", async () => {
  const desk = await bench();
  desk.write('a.txt', 'before');
  const { id } = await desk.working('project');
  await until(() => desk.s.turns.current(id)?.sid);
  desk.port.writers(id, sidOf(desk, id), ['process-tree:99'], true, undefined, undefined, true);
  desk.write('a.txt', 'after');
  desk.done(id);
  await desk.sealed(id);
  assert.equal(desk.port.writing(id), true, 'its CLI is still not one to end');
  const message = desk.s.conversations.get(id)?.messages[0]?.id ?? '';
  const { running, conflicts } = await desk.preview(id, message);
  assert.deepEqual([running, conflicts], [[], 0]);
  assert.equal(await keyOf(desk.restore(id, message)), 'ok');
  assert.equal(desk.read('a.txt'), 'before');
});

const recordingAuthors = (suspected: boolean[]): Promise<Bench> => bench({
  open: async (options) => {
    const thread = await openHistory(options);
    const call = (name: string, ...args: never[]): Promise<unknown> => {
      if (name === 'capture') suspected.push((args as unknown as [{ unknownAuthor: boolean }])[0].unknownAuthor);
      return (thread.call as (...all: unknown[]) => Promise<unknown>)(name, ...args);
    };
    return { ...thread, call: call as HistoryThread['call'] };
  },
});

test("a turn that begins beside a process the AI left behind says that the files may be somebody else's", async () => {
  const suspected: boolean[] = [];
  const desk = await recordingAuthors(suspected);
  const { id } = await worked(desk);
  desk.port.writers(id, sidOf(desk, id), ['process-tree:99'], true);
  await desk.s.turns.sendByItself(id, 'More work.', { why: 'wake.asked' });
  await until(() => suspected.length === 2);
  assert.deepEqual(suspected, [false, true]);
});

test('undo keeps an edit between turns when the last worker disappears at the next baseline', async () => {
  const desk = await bench();
  desk.write('a.txt', 'before');
  const { id } = await desk.working('project');
  await until(() => desk.s.turns.current(id)?.sid);
  const sid = sidOf(desk, id);
  const first = desk.s.conversations.get(id)?.messages[0]?.id ?? '';
  desk.write('a.txt', 'first turn');
  desk.port.writers(id, sid, ['process-tree:7'], true, async () => desk.port.writers(id, sid, [], false));
  desk.done(id);
  await settled();
  desk.write('a.txt', 'mine');
  await desk.s.turns.sendByItself(id, 'Just read.', { why: 'wake.asked' });
  await until(() => desk.s.turns.current(id)?.sid);
  desk.done(id);
  await desk.sealed(id);
  assert.equal((await desk.preview(id, first, 'files')).conflicts, 1);
  assert.deepEqual((await desk.restore(id, first, 'files')).kept, ['a.txt']);
  assert.equal(desk.read('a.txt'), 'mine');
});

test('a helper in another folder is not asked for names', async () => {
  const suspected: boolean[] = [];
  const desk = await recordingAuthors(suspected);
  const { id } = await worked(desk);
  let asked = false;
  desk.port.writers('helper-owner', 7, ['admission'], true, undefined, newFolder('other'));
  desk.port.writers('helper-owner', 7, ['process-tree:7'], true, async () => { asked = true; });
  await desk.s.turns.sendByItself(id, 'More work.', { why: 'wake.asked' });
  await until(() => suspected.length === 2);
  assert.equal(asked, false);
  assert.equal(suspected[1], false);
});

test('all outstanding names share one wait before the author is recorded', async () => {
  for (const stalled of [false, true]) {
    const suspected: boolean[] = [];
    const desk = await recordingAuthors(suspected);
    const { id } = await worked(desk);
    const sid = sidOf(desk, id);
    const naming = Promise.withResolvers<void>();
    let asked = 0;
    for (const owner of [sid, sid + 1]) {
      desk.port.writers(id, owner, ['process-tree:7'], true, async () => {
        asked++;
        await naming.promise;
        desk.port.writers(id, owner, [], false);
      });
    }
    await desk.s.turns.sendByItself(id, 'More work.', { why: 'wake.asked' });
    await until(() => asked === 2 || suspected.length === 2);
    assert.equal(asked, 2);
    desk.clock.tick(1_499);
    await settled();
    assert.deepEqual(suspected, [false]);
    if (stalled) desk.clock.tick(1);
    else naming.resolve();
    await until(() => suspected.length === 2);
    assert.deepEqual(suspected, [false, stalled]);
  }
});

test('checks that may still write hold the files back, whoever started them and until their end is known', async () => {
  const ends: PromiseWithResolvers<boolean>[] = [];
  let one: Verifier | undefined;
  const checks = buildChecks((s) => (one = verifier({
    clock: s.clock,
    runner: {
      async start() {
        const end = Promise.withResolvers<boolean>();
        ends.push(end);
        return { stdout: silent(), stderr: printed(), exit: new Promise(() => {}), stop: () => {}, confirmed: end.promise };
      },
    },
  })));
  const desk = await bench({ replaced: { checks } });
  assert.ok(one);
  const v = one;
  const check = async (): Promise<void> => {
    const [nth, folder] = [ends.length, desk.project];
    void v.start({ folder, owner: 'a goal', level: 'full', request: async () => ({ folder, level: 'full', commands: ['node check.js'] }) });
    await until(() => ends.length > nth);
    v.stop(folder, 'a goal');
  };
  desk.write('a.txt', 'before');
  const { id } = await desk.working('project');
  await until(() => desk.s.turns.current(id)?.sid);
  desk.write('a.txt', 'after');
  await check();
  desk.done(id);
  await settled();
  const message = desk.s.conversations.get(id)?.messages[0]?.id ?? '';
  assert.deepEqual((await desk.preview(id, message)).running, [{ conversationId: id, writers: ['checks'], unknown: false }]);
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.running');
  assert.equal(desk.point(id)?.sealed, false);
  // Nobody says that they are over: the point is closed by itself a moment later.
  ends[0]?.resolve(true);
  await until(() => !v.activeIn(desk.project));
  desk.clock.tick(5_000);
  await desk.sealed(id);
  assert.deepEqual((await desk.preview(id, message)).running, []);

  await check();
  ends[1]?.resolve(false);
  await until(() => v.unknownIn(desk.project));
  assert.deepEqual((await desk.preview(id, message)).running, [{ conversationId: id, writers: ['checks'], unknown: true }]);
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.running');
  assert.equal(desk.read('a.txt'), 'after');
});

test('a message sent as the last turn ends waits for its closing, and its own files are saved', async () => {
  const [reading, gate] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const desk = await bench({
    open: around(async (name, run) => {
      if (name !== 'scan') return run();
      reading.resolve();
      await gate.promise;
      return run();
    }),
  });
  desk.write('a.txt', 'before');
  const { id } = await desk.working('project');
  await until(() => desk.s.turns.current(id)?.sid);
  desk.write('a.txt', 'one');
  desk.done(id);
  await reading.promise;
  const first = desk.point(id)?.id;
  void desk.s.turns.sendByItself(id, 'And then?', { why: 'wake.asked' });
  await settled();
  assert.ok(!desk.s.turns.current(id)?.sid, 'it waits');
  gate.resolve();
  await until(() => desk.s.turns.current(id)?.sid);
  assert.notEqual(desk.point(id)?.id, first);
  assert.equal(desk.point(id)?.coverage.unavailable, false);
  desk.write('a.txt', 'two');
  desk.done(id);
  await desk.sealed(id);
  const asked = desk.s.conversations.get(id)?.messages.filter((m) => m.role === 'user') ?? [];
  assert.deepEqual(asked.map((m) => m.rewind?.sealed), [true, true]);
  assert.equal(await keyOf(desk.restore(id, asked[1]?.id ?? '')), 'ok');
  assert.equal(desk.read('a.txt'), 'one');
});

/** As the person does it: a message that comes by itself waits after a Stop. */
const send = (desk: Bench, conversationId: string, text: string): Promise<unknown> =>
  desk.call('send', { req: { conversationId, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor: 'claude' } }, access: null });

test('a message sent right after a Stop waits for the files of the stopped turn, and what it changes can be undone', async () => {
  const [reading, gate] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let captures = 0;
  const desk = await bench({
    open: around(async (name, run) => {
      if (name !== 'capture' || (captures += 1) > 1) return run();
      reading.resolve();
      await gate.promise;
      return run();
    }),
  });
  desk.write('a.txt', 'before');
  const { id } = desk.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  void desk.s.turns.sendByItself(id, 'One.', { why: 'wake.asked' });
  await reading.promise;
  await desk.call('interrupt', { id });
  void send(desk, id, 'Two.');
  await settled();
  let gone = false;
  const free = desk.port.mayRemove(id).then(() => (gone = true));
  assert.ok(!desk.s.turns.current(id)?.sid, 'it waits');
  gate.resolve();
  await until(() => desk.s.turns.current(id)?.sid);
  await free;
  assert.ok(gone);
  assert.deepEqual([desk.point(id)?.coverage.unavailable, desk.point(id)?.coverage.incomplete], [false, false]);
  desk.write('a.txt', 'two');
  desk.done(id);
  await desk.sealed(id);
  const asked = desk.s.conversations.get(id)?.messages.findLast((m) => m.role === 'user');
  assert.equal(asked?.text, 'Two.');
  const { restored, kept } = await desk.restore(id, asked?.id ?? '');
  assert.deepEqual([restored, kept, desk.read('a.txt')], [['a.txt'], [], 'before']);
});

test('a conversation is not free to go while the next turn still reads its files, although the stopped one has them', async () => {
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let captures = 0;
  const desk = await bench({
    open: around(async (name, run) => {
      if (name === 'capture') await gates[captures++]?.promise;
      return run();
    }),
  });
  desk.write('a.txt', 'before');
  const { id } = desk.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  void desk.s.turns.sendByItself(id, 'One.', { why: 'wake.asked' });
  await until(() => captures === 1);
  await desk.call('interrupt', { id });
  void send(desk, id, 'Two.');
  await settled();
  gates[0]?.resolve();
  await until(() => captures === 2);
  let free = false;
  const asked = desk.port.mayRemove(id).then(() => (free = true));
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(free, false);
  gates[1]?.resolve();
  await asked;
});

test('a session that was let go counts until its processes are known to have ended', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  const sid = sidOf(desk, id);
  desk.s.news.say('sessionStarted', { conversation: id, sid, vendor: 'claude' });
  desk.live.delete(id);
  desk.s.news.say('sessionEnded', { conversation: id, sid, vendor: 'claude' });
  assert.deepEqual((await desk.preview(id, message)).running, [{ conversationId: id, writers: ['session-closing'], unknown: true }]);
  desk.s.news.say('writersGone', { conversation: id, sid });
  assert.equal(await keyOf(desk.restore(id, message)), 'ok');
});

test('an agent opened while the person types holds back going back only until its start is over', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  const sid = sidOf(desk, id);
  desk.s.news.say('sessionStarted', { conversation: id, sid, vendor: 'claude' });
  const live = desk.live.get(id)!;
  desk.live.set(id, { ...live, model: undefined } as never);
  assert.deepEqual((await desk.preview(id, message)).running, [{ conversationId: id, writers: ['startup'], unknown: true }]);
  assert.equal(desk.port.writing(id), true);
  desk.live.set(id, { ...live, model: undefined, ready: true } as never);
  desk.s.news.say('work', { conversation: id });
  assert.equal(desk.port.writing(id), false, 'nor does Auto take it for work');
  assert.deepEqual((await desk.preview(id, message)).running, []);
  assert.equal(await keyOf(desk.restore(id, message)), 'ok');
});

test('late writer reports cannot register another check after either end of a session', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  const sid = sidOf(desk, id);
  const retired = sid + 1;
  desk.s.news.say('sessionStarted', { conversation: id, sid, vendor: 'claude' });
  desk.s.news.say('sessionStarted', { conversation: id, sid: retired, vendor: 'claude' });
  desk.s.news.say('sessionEnded', { conversation: id, sid: retired, vendor: 'claude' });
  desk.s.news.say('writersGone', { conversation: id, sid });
  let calls = 0;
  for (const owner of [sid, retired]) desk.port.writers(id, owner, [], false, async () => { calls++; });
  assert.equal((await desk.preview(id, message)).running[0]?.unknown, true);
  assert.equal(calls, 0);
  desk.s.news.say('writersGone', { conversation: id, sid: retired });
  assert.deepEqual((await desk.preview(id, message)).running, []);
});

test('deleting a conversation does not end what it left writing', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  const { id: other } = await desk.working('project');
  await until(() => desk.s.turns.current(other)?.sid);
  const sid = sidOf(desk, other);
  desk.port.writers(other, sid, ['task:server'], false);
  desk.done(other);
  await settled();
  await desk.s.conversations.remove(other);
  desk.live.delete(other);
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.running');
  desk.s.news.say('writersGone', { conversation: other, sid });
  await settled();
  assert.equal(await keyOf(desk.restore(id, message)), 'ok');
});

test('an idle tree is sampled again before publishing and before undo', async () => {
  let busy = false;
  let scans = 0;
  const desk = await bench({
    open: around(async (name, run) => {
      const result = await run();
      if (name === 'scan' && ++scans === 1) busy = true;
      return result;
    }),
  });
  desk.write('a.txt', 'before');
  const { id } = await desk.working('project');
  await until(() => desk.s.turns.current(id)?.sid);
  const sid = sidOf(desk, id);
  const message = desk.s.conversations.get(id)?.messages[0]?.id ?? '';
  const report = async (): Promise<void> => desk.port.writers(id, sid, busy ? ['process-tree:7'] : [], busy, report);
  await report();
  desk.done(id);
  await until(() => desk.port.writing(id) || desk.point(id)?.sealed);
  assert.equal(desk.point(id)?.sealed, false);
  desk.write('a.txt', 'late');
  busy = false;
  await report();
  await desk.sealed(id);
  assert.equal(scans, 2);
  busy = true;
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.running');
  assert.equal(desk.read('a.txt'), 'late');
});

test('an idle tree that stops answering cannot authorize undo', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  const sid = sidOf(desk, id);
  const asking = Promise.withResolvers<void>();
  desk.port.writers(id, sid, [], false, () => {
    asking.resolve();
    return new Promise(() => {});
  });
  const restore = keyOf(desk.restore(id, message));
  await Promise.race([asking.promise, restore]);
  desk.clock.tick(1_500);
  assert.equal(await restore, 'error.rewind.running');
  assert.equal(desk.read('a.txt'), 'after');
});

test('what begins while the files are read makes that reading worthless', async () => {
  let scans = 0;
  let desk: Bench | undefined;
  let meanwhile = (): void => {};
  desk = await bench({
    open: around(async (name, run) => {
      const answer = await run();
      if (name === 'scan' && (scans += 1) === 1) meanwhile();
      return answer;
    }),
  });
  desk.write('a.txt', 'before');
  const { id } = await desk.working('project');
  await until(() => desk?.s.turns.current(id)?.sid);
  const sid = sidOf(desk, id);
  meanwhile = () => {
    desk?.port.writers(id, sid, ['task:late'], false);
    desk?.write('a.txt', 'written late');
    desk?.port.writers(id, sid, [], false);
  };
  desk.write('a.txt', 'after');
  desk.done(id);
  await desk.sealed(id);
  assert.equal(scans, 2);
  // The late text is what the turn left: nobody else changed it.
  assert.equal((await desk.preview(id, desk.s.conversations.get(id)?.messages[0]?.id ?? '')).conflicts, 0);
});

test('without git, or while the history is busy, the turn goes on and its point says that nothing was saved', async () => {
  const none = await bench({ noGit: true });
  none.write('a.txt', 'before');
  const { id } = await none.working('project');
  await until(() => none.s.turns.current(id)?.sid);
  assert.deepEqual([none.point(id)?.coverage.unavailable, none.point(id)?.coverage.incomplete, none.point(id)?.sealed], [true, true, false]);

  const gate = Promise.withResolvers<void>();
  const desk = await bench({
    open: around((name, run) => (name === 'capture' ? gate.promise : Promise.resolve()).then(run)),
  });
  desk.write('a.txt', 'before');
  const { id: first } = desk.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  void desk.s.turns.sendByItself(first, 'One.', { why: 'wake.asked' });
  await until(() => desk.s.turns.current(first));
  await new Promise((done) => setTimeout(done, 300));
  const { id: second } = await desk.working('project');
  await until(() => desk.s.turns.current(second)?.sid);
  assert.equal(desk.point(second)?.coverage.unavailable, true);
  gate.resolve();
  await until(() => desk.s.turns.current(first)?.sid);
  assert.equal(desk.point(first)?.coverage.unavailable, false);
  const preview = await keyOf(desk.preview(second, desk.s.conversations.get(second)?.messages[0]?.id ?? '', 'files'));
  assert.equal(preview, 'error.rewind.unavailable');
});

test('a git that ran out of time is told as such, not as a disk that failed', async () => {
  const desk = await bench();
  desk.write('a.txt', 'before');
  desk.git.fail = new GitError('timeout');
  const { id } = await desk.working('project');
  await until(() => desk.s.turns.current(id)?.sid);
  assert.equal(desk.point(id)?.coverage.unavailable, true);
  assert.match(desk.logged.join('\n'), /git did not list the files of a project: timeout, after \d+ of \d+ ms/);
  assert.ok(desk.logged.includes('the files before a turn were not saved: reason.git.command'));
});

test('a turn whose end could not be read says so, now and after a restart, and an older point stays good', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const desk = await bench({ folder, disk });
  const { id, message } = await worked(desk);
  await desk.s.turns.sendByItself(id, 'More.', { why: 'wake.asked' });
  await until(() => desk.s.turns.current(id)?.sid);
  desk.git.fail = true;
  desk.done(id);
  await until(() => desk.point(id)?.coverage.unavailable);
  const states = async (one: Bench): Promise<unknown> => ((await one.call('rewind_points', { id })) as RewindPoint[]).map((point) => [point.messageId === message, point.sealed, point.coverage.unavailable]);
  assert.deepEqual(await states(desk), [[true, true, false], [false, false, true]]);
  await desk.engine.stop();
  assert.deepEqual(await states(await bench({ folder, disk })), [[true, true, false], [false, false, true]]);
});

test('a point that was saved stays good when tidying up fails, and only new points are refused', async () => {
  const desk = await bench();
  desk.write('a.txt', 'before');
  const { id } = desk.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  await desk.s.turns.sendByItself(id, 'Work.', { why: 'wake.asked' });
  await until(() => desk.s.turns.current(id)?.sid);
  // The name of a saved file, on a folder: only the cleaning meets it.
  const history = readdirSync(join(desk.dataDir, 'rewind')).find((entry) => entry.length === 64) ?? '';
  mkdirSync(join(desk.dataDir, 'rewind', history, 'objects', '00', '0'.repeat(62)), { recursive: true });
  desk.done(id);
  await desk.sealed(id);
  const [point] = (await desk.call('rewind_points', { id })) as RewindPoint[];
  assert.deepEqual([point?.sealed, point?.coverage.unavailable], [true, false]);
  await desk.s.turns.sendByItself(id, 'More.', { why: 'wake.asked' });
  await until(() => desk.s.turns.current(id)?.sid);
  assert.equal(desk.point(id)?.coverage.unavailable, true);
});

test('a chat keeps the files of its own folder too', async () => {
  const desk = await bench();
  desk.git.names = [];
  const { id } = await desk.working('chat');
  await until(() => desk.s.turns.current(id)?.sid);
  assert.deepEqual([desk.point(id)?.coverage.unavailable, desk.point(id)?.sealed], [false, false]);
  desk.done(id);
  await desk.sealed(id);
});

test('a temporary chat leaves nothing in the history', async () => {
  const desk = await bench();
  const { id } = await desk.working('chat', { temporary: true });
  await until(() => desk.s.turns.current(id)?.sid);
  assert.equal(desk.point(id), undefined);
  assert.equal(existsSync(join(desk.dataDir, 'rewind')), false);
});

test('a file the person changed since is a conflict: it stays unless its saved version is asked for', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  desk.write('a.txt', 'mine');
  assert.equal((await desk.preview(id, message, 'files')).conflicts, 1);
  const kept = await desk.restore(id, message, 'files');
  assert.deepEqual([kept.kept, kept.partial, desk.read('a.txt')], [['a.txt'], true, 'mine']);
  assert.deepEqual((await desk.restore(id, message, 'files', ['a.txt'])).restored, ['a.txt']);
  assert.equal(desk.read('a.txt'), 'before');
});

test('a restore has its folder to itself', async () => {
  const gate = Promise.withResolvers<void>();
  let held = false;
  const desk = await bench({
    open: around(async (name, run) => {
      if (name === 'restore') {
        held = true;
        await gate.promise;
      }
      return run();
    }),
  });
  const { id, message } = await worked(desk);
  const other = desk.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' } }).id;
  const chat = desk.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } }).id;
  const restoring = desk.restore(id, message);
  await until(() => held);
  await until(() => !desk.port.blocked(chat));
  assert.deepEqual([desk.port.blocked(id), desk.port.blocked(other)], [true, true]);
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.busy');
  gate.resolve();
  assert.equal((await restoring).recovery, false);
  assert.deepEqual([desk.port.blocked(id), desk.port.blocked(other)], [false, false]);
});

/** Copies in `folder`; `look` says whether what git found still holds when the deletion goes on, or throws why it may not. */
const copied = (folder: () => string, look: (discard: boolean) => Promise<boolean>, judged: () => void = () => {}): ModuleFactory<'copies'> => () => ({
  port: {
    ...quietCopies,
    folder: async () => folder(),
    async release(_id, discard) {
      const holds = await look(discard);
      return { stands: () => (judged(), holds), drop: () => {} };
    },
  },
});

test('a deletion waits for the files being saved before a turn and for a restore, and only then asks about unsaved work', async () => {
  for (const [during, discard] of [['capture', false], ['capture', true], ['restore', false], ['restore', true]] as const) {
    const gate = Promise.withResolvers<void>();
    let held = false;
    let holds = during === 'capture';
    const looked: boolean[] = [];
    const desk: Bench = await bench({
      open: around(async (name, run) => {
        if (name === during && holds) {
          held = true;
          await gate.promise;
        }
        return run();
      }),
      replaced: {
        copies: copied(() => desk.project, async (all) => {
          looked.push(all);
          if (!all) throw new Fail('error.copy.unsaved');
          return true;
        }),
      },
    });
    const { id } = desk.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' }, copy: { path: desk.project, root: desk.project, branch: 'faber/held', sub: '' } });
    let work: Promise<unknown> = Promise.resolve();
    if (during === 'capture') void desk.s.turns.sendByItself(id, 'Do the work.', { why: 'wake.asked' });
    else {
      const message = await desk.turn(id, 'after');
      holds = true;
      work = desk.restore(id, message);
    }
    await until(() => held);
    let over = false;
    const removed = keyOf(desk.call('remove', { id, discard })).finally(() => (over = true));
    await new Promise((done) => setTimeout(done, 50));
    assert.deepEqual([over, looked, desk.s.conversations.get(id) !== undefined], [false, [], true], `${during}: waiting changes nothing`);
    gate.resolve();
    await work;
    assert.equal(await removed, discard ? 'ok' : 'error.copy.unsaved', during);
    assert.deepEqual([looked, desk.s.conversations.get(id) !== undefined], [[discard], !discard], during);
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(desk.disk.has(id), !discard, 'what was late did not bring it back');
  }
});

test('a restore that begins while a deletion looks at the copy is waited for too', async () => {
  const gate = Promise.withResolvers<void>();
  const look = Promise.withResolvers<void>();
  let held = false;
  let looking = false;
  const steps: string[] = [];
  const desk: Bench = await bench({
    open: around(async (name, run) => {
      if (name === 'restore') {
        held = true;
        await gate.promise;
        steps.push('restored');
      }
      return run();
    }),
    replaced: {
      copies: copied(() => desk.project, async () => {
        looking = true;
        await look.promise;
        return false;
      }, () => steps.push('judged')),
    },
  });
  const { id, message } = await worked(desk);
  desk.s.conversations.edit(id, 'projects', (c) => void (c.copy = { path: desk.project, root: desk.project, branch: 'faber/held', sub: '' }));
  const removed = keyOf(desk.s.conversations.remove(id));
  await until(() => looking);
  const restoring = desk.restore(id, message);
  await until(() => held);
  look.resolve();
  await new Promise((done) => setTimeout(done, 50));
  gate.resolve();
  await restoring;
  assert.equal(await removed, 'error.copy.unsaved', 'the look at the copy no longer holds');
  assert.deepEqual(steps, ['restored', 'judged']);
  assert.ok(desk.s.conversations.get(id));
});

test('a restore that begins while the history says whether a conversation may go is waited for too', async () => {
  const [answer, gate] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let asked = 0;
  let held = false;
  const steps: string[] = [];
  const desk = await bench({
    open: around(async (name, run) => {
      const found = await run();
      if (name === 'pending' && ++asked === 1) await answer.promise;
      if (name === 'restore') {
        held = true;
        await gate.promise;
        steps.push('restored');
      }
      return found;
    }),
  });
  const { id, message } = await worked(desk);
  const may = keyOf(desk.port.mayRemove(id)).finally(() => steps.push('answered'));
  await until(() => asked === 1);
  const restoring = desk.restore(id, message);
  await until(() => held);
  answer.resolve();
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(steps, [], 'it may not go while the files go back');
  gate.resolve();
  assert.deepEqual([(await restoring).restored, await may, steps], [['a.txt'], 'ok', ['restored', 'answered']]);
});

test('no restore begins in a conversation that is on its way out, and one that stays after all can go back', async () => {
  for (const stays of [false, true]) {
    const answer = Promise.withResolvers<void>();
    let asked = 0;
    const desk: Bench = await bench({
      open: around(async (name, run) => {
        const found = await run();
        if (name === 'pending' && ++asked === 2) await answer.promise;
        return found;
      }),
      replaced: { copies: copied(() => desk.project, async () => !stays) },
    });
    const { id, message } = await worked(desk);
    desk.s.conversations.edit(id, 'projects', (c) => void (c.copy = { path: desk.project, root: desk.project, branch: 'faber/held', sub: '' }));
    const removed = keyOf(desk.s.conversations.remove(id));
    await until(() => asked === 2);
    assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.busy');
    answer.resolve();
    assert.deepEqual([await removed, desk.read('a.txt')], [stays ? 'error.copy.unsaved' : 'ok', 'after']);
    if (stays) assert.deepEqual((await desk.restore(id, message)).restored, ['a.txt']);
  }
});

test('a refused deletion lets no restore into the confirmed deletion waiting behind it', async () => {
  const looks: boolean[] = [];
  let asked = 0;
  let answered = 0;
  const desk: Bench = await bench({
    open: around(async (name, run) => {
      const found = await run();
      if (name === 'pending') {
        const check = ++asked;
        if (check === 2 || check === 4) await until(() => answered >= check);
      }
      return found;
    }),
    replaced: {
      copies: copied(() => desk.project, async (discard) => {
        looks.push(discard);
        return discard;
      }),
    },
  });
  const { id, message } = await worked(desk);
  desk.s.conversations.edit(id, 'projects', (c) => void (c.copy = { path: desk.project, root: desk.project, branch: 'faber/held', sub: '' }));
  const first = desk.s.conversations.remove(id);
  const refused = keyOf(first);
  await until(() => asked === 2);
  assert.equal(desk.s.conversations.remove(id), first);
  const goes = keyOf(desk.call('remove', { id, discard: true }));
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.busy');
  assert.deepEqual(looks, [false]);
  answered = 2;
  assert.equal(await refused, 'error.copy.unsaved');
  await until(() => asked === 4);
  assert.deepEqual(looks, [false, true]);
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.busy');
  answered = 4;
  assert.deepEqual([await goes, desk.read('a.txt')], ['ok', 'after']);
});

test('a restore whose end was not saved holds its folder until it is finished', async () => {
  let fails = true;
  const desk = await bench({
    open: around(async (name, run) => {
      if (name === 'acknowledge' && fails) throw new Fail('error.rewind.storage');
      return run();
    }),
  });
  const { id, message } = await worked(desk);
  const result = await desk.restore(id, message);
  assert.deepEqual([result.recovery, result.partial, result.notice], [true, true, 'note.rewind.recovery']);
  assert.equal(desk.port.blocked(id), true);
  assert.equal(await keyOf(desk.restore(id, message)), 'error.rewind.recovery');
  assert.equal(await keyOf(desk.port.mayRemove(id)), 'error.rewind.deleteRecovery');
  assert.equal(await keyOf(desk.s.conversations.remove(id)), 'error.rewind.deleteRecovery');
  assert.ok(desk.s.conversations.get(id), 'nothing of it went');
  assert.equal(await keyOf(desk.call('rewind_recover', { id })), 'error.rewind.recovery');
  fails = false;
  await desk.call('rewind_recover', { id });
  assert.equal(desk.port.blocked(id), false);
  assert.deepEqual([desk.read('a.txt'), desk.s.conversations.get(id)?.messages], ['before', []]);
});

test('the next start finishes a restore that was cut, before anything goes on', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const cut = await bench({
    folder, disk,
    open: around(async (name, run) => {
      if (name === 'acknowledge') throw new Fail('error.rewind.storage');
      return run();
    }),
  });
  const { id, message } = await worked(cut);
  const whole = structuredClone(disk.get(id)) as Conversation;
  await cut.restore(id, message);
  await cut.engine.stop();
  // As if the conversation had not been saved either.
  disk.set(id, { ...whole, sessions: { claude: 'old' } });
  const next = await bench({ folder, disk });
  assert.deepEqual(next.logged, []);
  assert.equal(next.port.blocked(id), false);
  assert.deepEqual([disk.get(id)?.messages, disk.get(id)?.sessions, next.read('a.txt')], [[], {}, 'before']);
  const [redo] = (await next.call('rewind_redos', { id })) as RewindRedoInfo[];
  assert.equal(redo?.recovery ?? false, false);
  assert.equal(((await next.call('rewind_redo', { request: { conversationId: id, id: redo?.id ?? '', savedVersions: [] } })) as RewindResult).recovery, false);
  assert.equal(next.read('a.txt'), 'after');
});

test('a restore that cannot be finished holds its own project and no other, and names the folder that is missing', async () => {
  for (const instead of ['nothing', 'a file', 'another folder', 'a link'] as const) {
    const folder = newFolder('desk');
    const disk = new Map<string, Conversation>();
    const cut = await bench({
      folder, disk,
      open: around(async (name, run) => {
        if (name === 'acknowledge') throw new Fail('error.rewind.storage');
        return run();
      }),
    });
    const { id, message } = await worked(cut);
    await cut.restore(id, message);
    const { id: chat } = cut.s.conversations.create({ id: newId(), area: 'chat', choice: { vendor: 'claude' } });
    assert.deepEqual([cut.port.blocked(id), cut.port.blocked(chat)], [true, false], 'the same before a restart');
    await cut.engine.stop();
    const away = `${cut.project}-moved`;
    renameSync(cut.project, away);
    // Another folder is there when Faber starts.
    const next = await bench({ folder, disk });
    if (instead !== 'another folder') rmSync(next.project, { recursive: true });
    if (instead === 'a file') writeFileSync(next.project, '');
    if (instead === 'a link') symlinkSync(folder, next.project, 'junction');
    const elsewhere = await next.working('chat');
    await until(() => next.point(elsewhere.id));
    assert.deepEqual([next.port.blocked(elsewhere.id), next.point(elsewhere.id)?.coverage.unavailable, next.port.blocked(id)], [false, false, true], instead);
    next.done(elsewhere.id);
    await next.sealed(elsewhere.id);
    await next.port.mayRemove(elsewhere.id);
    const refused = await next.call('rewind_recover', { id }).then(() => null, (error: Fail) => error);
    assert.equal(refused?.key, 'error.rewind.recoveryFolder', instead);
    assert.equal(refused?.detail?.toLowerCase(), next.project.toLowerCase());
    await next.call('rewind_recover', { id: elsewhere.id });
    if (instead === 'another folder') rmSync(next.project, { recursive: true });
    else if (instead !== 'nothing') unlinkSync(next.project);
    renameSync(away, next.project);
    await next.call('rewind_recover', { id });
    assert.deepEqual([next.port.blocked(id), next.read('a.txt'), disk.get(id)?.messages], [false, 'before', []], instead);
    await next.engine.stop();
  }
});

test('a conversation whose cut restore lost its folder for good can be deleted, and its record waits for nobody', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  let fails = true;
  const desk = await bench({
    folder, disk,
    open: around(async (name, run) => {
      if (name === 'acknowledge' && fails) throw new Fail('error.rewind.storage');
      return run();
    }),
  });
  const { id, message } = await worked(desk);
  const { id: journal } = await desk.restore(id, message);
  assert.equal(await keyOf(desk.port.mayRemove(id)), 'error.rewind.deleteRecovery', 'the folder is there, so it can be finished');
  const [name = ''] = readdirSync(join(desk.dataDir, 'rewind')).filter((entry) => entry.length === 64);
  const path = join(desk.dataDir, 'rewind', name, 'journals', `${journal}.json`);
  const record = () => JSON.parse(readFileSync(path, 'utf8')) as { files_done: boolean; conversation_done: boolean; operations: { path: string }[] };
  // As if it had been cut while the file was being replaced.
  await desk.engine.stop();
  const cut = record();
  writeFileSync(path, JSON.stringify({ ...cut, files_done: false }));
  const away = `${desk.project}-moved`;
  renameSync(desk.project, away);
  fails = false;
  // On Windows even a reader polling the journal can prevent its atomic replacement.
  let setApart = false;
  const next = await bench({
    folder, disk,
    open: around(async (name, run) => {
      const result = await run();
      if (name === 'setApart') setApart = true;
      return result;
    }),
  });
  await next.port.mayRemove(id);
  await next.s.conversations.remove(id);
  assert.equal(next.s.conversations.get(id), undefined);
  await until(() => setApart || next.logged.some((line) => line.includes('a restore was not set apart')));
  assert.ok(setApart, next.logged.join('\n'));
  const kept = record();
  assert.equal(kept.conversation_done, true);
  assert.deepEqual([kept.files_done, kept.operations], [false, cut.operations], 'what it saved is still named');
  const { id: other } = next.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  assert.equal(next.port.blocked(other), false, 'the new folder of that name waits for nothing');
  await next.engine.stop();
  // The folder comes back: its files are put right, and nobody waits.
  rmSync(next.project, { recursive: true });
  renameSync(away, next.project);
  const last = await bench({ folder, disk });
  assert.equal(last.port.blocked(id), false);
  assert.equal(record().files_done, true);
  assert.equal(last.read('a.txt'), 'before');
});

test('a cut restore of a conversation that is gone holds nothing', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const cut = await bench({
    folder, disk,
    open: around(async (name, run) => {
      if (name === 'acknowledge') throw new Fail('error.rewind.storage');
      return run();
    }),
  });
  const { id, message } = await worked(cut);
  await cut.restore(id, message);
  await cut.engine.stop();
  disk.delete(id);
  const next = await bench({ folder, disk });
  const { id: other } = next.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  assert.deepEqual([next.port.blocked(other), next.read('a.txt')], [false, 'before']);
});

test('a restore that was cut half way says so, and can still be undone', async () => {
  for (const half of [true, false]) {
    const folder = newFolder('desk');
    const disk = new Map<string, Conversation>();
    const cut = await bench({
      folder, disk,
      open: around(async (name, run) => {
        if (name === 'acknowledge') throw new Fail('error.rewind.storage');
        return run();
      }),
    });
    const { id, message } = await worked(cut);
    const whole = structuredClone(disk.get(id)) as Conversation;
    const { id: journal } = await cut.restore(id, message);
    await cut.engine.stop();
    const [name = ''] = readdirSync(join(cut.dataDir, 'rewind')).filter((entry) => entry.length === 64);
    const path = join(cut.dataDir, 'rewind', name, 'journals', `${journal}.json`);
    // Cut after its first file, or before it: nobody knows how many were still to come.
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), files_done: false }));
    if (!half) writeFileSync(join(cut.project, 'a.txt'), 'after');
    disk.set(id, whole);
    const next = await bench({ folder, disk });
    const now = disk.get(id);
    assert.deepEqual([now?.messages.length, now?.rewindNotice], [2, half ? 'note.rewind.half' : undefined]);
    const [redo] = (await next.call('rewind_redos', { id })) as RewindRedoInfo[];
    await next.call('rewind_redo', { request: { conversationId: id, id: redo?.id ?? '', savedVersions: ['a.txt'] } });
    assert.deepEqual([next.read('a.txt'), next.s.conversations.get(id)?.rewindNotice], ['after', 'note.rewind.savedMessages']);
  }
});

test('a journal nobody can read keeps the turns of its own folder from starting, and no other', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const first = await bench({ folder, disk });
  const { id, message } = await worked(first);
  const { id: journal } = await first.restore(id, message);
  await first.engine.stop();
  const [name] = readdirSync(join(first.dataDir, 'rewind')).filter((entry) => entry.length === 64);
  const path = join(first.dataDir, 'rewind', name ?? '', 'journals', `${journal}.json`);
  const text = readFileSync(path);
  // It cannot be opened now, so it may still say something: only one that was read and says nothing is put apart.
  unlinkSync(path);
  mkdirSync(path);
  const next = await bench({ folder, disk });
  assert.equal(next.port.blocked(id), true);
  const [row] = (await next.call('rewind_redos', { id })) as RewindRedoInfo[];
  assert.deepEqual(row, { id: '', messageId: '', mode: 'both', expiresAt: 0, recovery: true });
  assert.equal(((await next.call('rewind_redo_preview', { request: { conversationId: id, id: '', savedVersions: [] } })) as RewindPreview).recovery, true);
  assert.equal(await keyOf(next.call('rewind_recover', { id })), 'error.rewind.recovery');
  assert.equal(await keyOf(next.port.mayRemove(id)), 'error.rewind.deleteRecovery', 'what cannot be read may name this conversation');
  assert.equal(await keyOf(next.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' })).then((key) => key === 'ok' && next.live.has(id)), false);
  const chat = await next.working('chat');
  await until(() => next.point(chat.id));
  assert.deepEqual([next.port.blocked(chat.id), next.point(chat.id)?.coverage.unavailable], [false, false], 'a chat works elsewhere, and its point is kept');
  await next.port.mayRemove(chat.id);
  assert.deepEqual(await next.call('rewind_redos', { id: chat.id }), []);
  next.done(chat.id);
  await next.sealed(chat.id);
  rmSync(path, { recursive: true });
  writeFileSync(path, text);
  await next.call('rewind_recover', { id });
  assert.equal(next.port.blocked(id), false);
});

test('a damaged record of a restore is put apart: its folder goes on, the conversation says so once, and the text is kept', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const first = await bench({ folder, disk });
  const { id, message } = await worked(first);
  const { id: journal } = await first.restore(id, message, 'files');
  await first.engine.stop();
  const [name = ''] = readdirSync(join(first.dataDir, 'rewind')).filter((entry) => entry.length === 64);
  const journals = join(first.dataDir, 'rewind', name, 'journals');
  writeFileSync(join(journals, `${journal}.json`), '{"cut in the middle');
  const next = await bench({ folder, disk });
  await until(() => !next.port.blocked(id));
  assert.equal(disk.get(id)?.rewindNotice, 'note.rewind.damaged', 'on the disk before the folder goes on');
  assert.deepEqual([readdirSync(journals), readFileSync(join(journals, `${journal}.json.damaged`), 'utf8')], [[`${journal}.json.damaged`], '{"cut in the middle']);
  assert.deepEqual([next.read('a.txt'), await next.call('rewind_redos', { id })], ['before', []], 'no file is touched');
  await next.port.mayRemove(id);
  const later = await next.turn(id, 'after again');
  assert.equal(next.lastOf(id).note, 'note.rewind.damaged');
  assert.deepEqual((await next.restore(id, later, 'files')).restored, ['a.txt']);
  await next.engine.stop();
  const again = await bench({ folder, disk });
  await again.call('rewind_points', { id });
  assert.deepEqual([again.port.blocked(id), disk.get(id)?.rewindNotice], [false, 'note.rewind.savedMessages'], 'it is not said a second time');
});

test('a record of a later Faber is left where it is, and its conversation is told why the folder goes on', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const first = await bench({ folder, disk });
  const { id, message } = await worked(first);
  const { id: journal } = await first.restore(id, message, 'files');
  await first.engine.stop();
  const [name = ''] = readdirSync(join(first.dataDir, 'rewind')).filter((entry) => entry.length === 64);
  const path = join(first.dataDir, 'rewind', name, 'journals', `${journal}.json`);
  const later = '{"format":3,"conversation_done":true}';
  writeFileSync(path, later);
  const next = await bench({ folder, disk });
  await until(() => !next.port.blocked(id));
  assert.deepEqual([disk.get(id)?.rewindNotice, readFileSync(path, 'utf8')], ['note.rewind.later', later]);
});
test('a restore that a later Faber has not finished keeps its conversation waiting, so nothing newer can go when that one finishes it', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const first = await bench({ folder, disk });
  const { id, message } = await worked(first);
  await first.engine.stop();
  const cut = structuredClone(disk.get(id) as Conversation);
  const second = await bench({ folder, disk });
  const { id: journal } = await second.restore(id, message);
  await second.engine.stop();
  const [name = ''] = readdirSync(join(first.dataDir, 'rewind')).filter((entry) => entry.length === 64);
  const place = join(first.dataDir, 'rewind', name);
  const path = join(place, 'journals', `${journal}.json`);
  const record = { ...JSON.parse(readFileSync(path, 'utf8')), conversation_done: false };
  const { operations, root, ...rest } = record;
  writeFileSync(path, JSON.stringify({ ...rest, place: root, steps: operations }));
  // Nothing beside it says where that was, and it says only whose.
  rmSync(join(place, 'points'), { recursive: true });
  disk.set(id, cut);
  const next = await bench({ folder, disk });
  await until(() => next.logged.some((line) => line.includes('cannot be read, so its folder waits')));
  assert.deepEqual([next.port.blocked(id), disk.get(id)?.rewindNotice], [true, cut.rewindNotice]);
  assert.equal(await keyOf(next.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' })).then((key) => key === 'ok' && next.live.has(id)), false);
  assert.equal(await keyOf(next.call('rewind_recover', { id })), 'error.rewind.recovery');
  assert.equal(await keyOf(next.port.mayRemove(id)), 'error.rewind.deleteRecovery');
  writeFileSync(path, JSON.stringify(record));
  await next.call('rewind_recover', { id });
  assert.deepEqual([next.port.blocked(id), next.read('a.txt')], [false, 'before']);
});

test('a damaged record holds its folder while the conversation could not be told', async () => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const first = await bench({ folder, disk });
  const { id, message } = await worked(first);
  const { id: journal } = await first.restore(id, message, 'files');
  await first.engine.stop();
  const [name = ''] = readdirSync(join(first.dataDir, 'rewind')).filter((entry) => entry.length === 64);
  const path = join(first.dataDir, 'rewind', name, 'journals', `${journal}.json`);
  writeFileSync(path, '{');
  let full = true;
  class Full extends Map<string, Conversation> {
    override set(key: string, value: Conversation): this {
      if (full) throw new Fail('error.store.full');
      return super.set(key, value);
    }
  }
  const next = await bench({ folder, disk: Object.setPrototypeOf(disk, Full.prototype) as Map<string, Conversation> });
  await next.call('rewind_points', { id });
  assert.deepEqual([next.port.blocked(id), readFileSync(path, 'utf8')], [true, '{']);
  full = false;
  await next.call('rewind_recover', { id });
  assert.deepEqual([next.port.blocked(id), existsSync(path), disk.get(id)?.rewindNotice], [false, false, 'note.rewind.damaged']);
});

test('a history whose thread ended recovers by itself, and a finished restore keeps nobody waiting', async () => {
  let lose = async (): Promise<void> => {};
  let opened = 0;
  const open: OpenHistory = async (options) => {
    opened++;
    const thread = await openHistory(options);
    lose = async () => {
      await thread.close();
      options.lost();
    };
    return thread;
  };
  const desk = await bench({ open });
  const { id, message } = await worked(desk);
  await desk.restore(id, message);
  await lose();
  assert.equal(desk.port.blocked(id), true, 'only reading the journal tells that it is finished');
  await until(() => !desk.port.blocked(id));
  assert.equal(opened, 2);
});

test('an answer shows what its own turn changed, never a copy of the message', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk, 'after');
  desk.write('a.txt', 'mine');
  assert.deepEqual((await desk.port.answerChanges(id, message, 0)).files.map(({ path, status }) => [path, status]), [['a.txt', 'modified']]);
  assert.ok((await desk.port.answerChangePatch(id, message, 'a.txt', 0)).lines.includes('+after'));
  assert.equal(await keyOf(desk.port.answerChanges(id, desk.lastOf(id).id, 0)), 'error.rewind.message');
  const copied = structuredClone(desk.s.conversations.get(id)?.messages) ?? [];
  const branch = desk.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' }, messages: [...copied] as never });
  assert.equal(await keyOf(desk.port.answerChanges(branch.id, message, 0)), 'error.rewind.unavailable');
  desk.s.conversations.message(id, message, (m) => void (m.rewind = { ...(m.rewind as RewindPoint), id: newId() }));
  assert.equal(await keyOf(desk.port.answerChangePatch(id, message, 'a.txt', 0)), 'error.rewind.unavailable');
});

test('a line for a turn under way has a point of its own, and the line behind it never goes first', async () => {
  const gate = Promise.withResolvers<void>();
  let holds = false;
  const desk = await bench({ open: around((name, run) => (name === 'capture' && holds ? gate.promise : Promise.resolve()).then(run)) });
  const { id, message } = await worked(desk, 'one');
  await desk.s.turns.sendByItself(id, 'More.', { why: 'wake.asked' });
  await until(() => desk.s.turns.current(id)?.sid);
  holds = true;
  const order: string[] = [];
  const lines = ['line-1', 'line-2'].map((queued) => desk.port.steer(id, queued).then((point) => {
    order.push(queued);
    return point;
  }));
  await settled();
  assert.deepEqual(order, []);
  assert.ok((await desk.preview(id, message, 'conversation')).running[0]?.writers.includes('admission'));
  gate.resolve();
  const [first, second] = await Promise.all(lines);
  assert.deepEqual(order, ['line-1', 'line-2']);
  assert.deepEqual([first?.messageId, first?.coverage.unavailable, second?.coverage.unavailable], ['line-1', false, true]);
  assert.equal(desk.port.steered('line-1'), first);
  assert.equal(await desk.port.steer(id, 'line-1'), first, 'one line has one point');
  desk.port.forgetSteer('line-1');
  assert.equal(desk.port.steered('line-1'), undefined);
  assert.equal(await desk.port.steer(desk.s.conversations.create({ area: 'chat', temporary: true }).id, 'line-3'), null);
});

test('a message joins the turn under way only once the files before it are saved, and carries that point', async () => {
  const gate = Promise.withResolvers<void>();
  let holds = false;
  const desk = await bench({ open: around((name, run) => (holds && name === 'capture' ? gate.promise : Promise.resolve()).then(run)) });
  const { id } = await worked(desk);
  const steers = (): number => desk.commands.filter(({ command }) => command.kind === 'steer').length;
  const says = (text: string): Promise<string> => desk.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor: 'claude' } } as never);
  await says('Go on.');
  await until(() => desk.s.turns.current(id)?.sid);
  holds = true;
  desk.says(id, { type: 'mainIdle' });
  await says('And the tests too.');
  await until(() => desk.s.conversations.get(id)?.queued?.[0]?.sending);
  await settled();
  assert.equal(steers(), 0, 'its files are not saved yet');
  gate.resolve();
  await until(() => steers() === 1);
  const queued = desk.s.conversations.get(id)?.queued?.[0]?.id as string;
  const point = desk.port.steered(queued);
  desk.says(id, { type: 'injected', tag: queued });
  assert.deepEqual([desk.point(id), desk.lastOf(id).id], [point, point?.turnId]);
  assert.equal(desk.port.steered(queued), undefined);
  desk.done(id);
});

test('a turn that ends while the files of a joining message are read leaves it to the next turn, once', async () => {
  const gate = Promise.withResolvers<void>();
  let holds = false;
  const desk = await bench({ open: around((name, run) => (holds && name === 'capture' ? gate.promise : Promise.resolve()).then(run)) });
  const { id } = await worked(desk);
  const says = (text: string): Promise<string> => desk.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor: 'claude' } } as never);
  await says('Go on.');
  await until(() => desk.s.turns.current(id)?.sid);
  holds = true;
  const { steer } = desk.port;
  let saving: Promise<unknown> = Promise.resolve();
  Object.assign(desk.port, { steer: (...asked: Parameters<typeof steer>) => (saving = steer(...asked)) });
  desk.says(id, { type: 'mainIdle' });
  await says('And the tests too.');
  await until(() => desk.s.conversations.get(id)?.queued?.[0]?.sending);
  const queued = desk.s.conversations.get(id)?.queued?.[0]?.id as string;
  desk.done(id);
  gate.resolve();
  await until(() => desk.commands.filter(({ command }) => command.kind === 'send' && command.turn.text.includes('And the tests too.')).length === 1);
  await saving;
  await settled();
  assert.equal(desk.port.steered(queued), undefined, 'nobody will ask for its point');
  assert.equal(desk.commands.some(({ command }) => command.kind === 'steer'), false);
  assert.equal(desk.s.conversations.get(id)?.messages.filter((m) => m.text === 'And the tests too.').length, 1);
  assert.deepEqual(desk.s.conversations.get(id)?.queued ?? [], []);
  desk.done(id);
});

test('what was undone is told ahead of the next message', async () => {
  const desk = await bench();
  const { id, message } = await worked(desk);
  await desk.restore(id, message, 'files');
  const summary = desk.s.conversations.get(id)?.rewindSummary as string;
  assert.ok(summary);
  await desk.turn(id, 'again');
  const [last] = desk.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : [])).slice(-1);
  assert.ok(last?.startsWith(`${summary}\n\n`));
  assert.equal(desk.s.conversations.get(id)?.rewindSummary, undefined);
});

test('a cut restore of the messages alone is finished also when the project\'s folder is gone, and the conversation can go', async (t) => {
  const folder = newFolder('desk');
  const disk = new Map<string, Conversation>();
  const cut = await bench({
    folder, disk,
    open: around(async (name, run) => {
      if (name === 'acknowledge') throw new Fail('error.rewind.storage');
      return run();
    }),
  });
  const { id, message } = await worked(cut);
  await cut.restore(id, message, 'conversation');
  await cut.engine.stop();
  // The start is over before the folder goes: what it could not finish is asked for again.
  let starting = true;
  const next = await bench({
    folder, disk,
    open: around(async (name, run) => {
      if (name === 'recover' && starting) throw new Fail('error.rewind.storage');
      return run();
    }),
  });
  await until(() => next.logged.some((line) => line.includes('a restore that was cut is not finished')));
  starting = false;
  rmSync(next.project, { recursive: true });
  t.mock.method(next.s.projects, 'folder', () => Promise.reject(new Fail('error.projectFolder')));
  await next.call('rewind_recover', { id });
  assert.deepEqual([next.port.blocked(id), next.s.conversations.get(id)?.messages], [false, []]);
  await next.port.mayRemove(id);
});

test("Faber's own rules file is whole before the AI has the words, so an undo of the turn takes it back for good", async () => {
  const gate = Promise.withResolvers<void>();
  const desk = await bench();
  desk.git.names = ['a.txt', '.faber/rules.md'];
  mkdirSync(join(desk.project, '.faber'));
  desk.write('a.txt', 'before');
  Object.assign(desk.s.store, { refreshRules: async (_: string, folder: string) => (await gate.promise, writeFileSync(join(folder, '.faber/rules.md'), 'rules'), { stacks: [] }) });
  Object.assign(desk.s.projects, cards(desk.s));
  const { id } = desk.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  void desk.s.turns.sendByItself(id, 'Do the work.', { why: 'wake.asked' });
  await until(() => desk.live.has(id));
  await settled();
  const words = () => desk.commands.filter(({ command }) => command.kind === 'send').length;
  assert.equal(words(), 0);
  gate.resolve();
  await until(() => words() === 1);
  const message = await desk.turn(id, 'after');
  const { restored, kept, partial } = await desk.restore(id, message, 'files');
  assert.deepEqual([restored, kept, partial], [['.faber/rules.md', 'a.txt'], [], false]);
  await settled();
  assert.deepEqual([desk.read('.faber/rules.md'), desk.read('a.txt')], [null, 'before']);
});
