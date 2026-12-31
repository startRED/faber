// A conversation's own copy: made at the first message, given back at a deletion, retired in a sweep. Git is a script.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SPARE_KEPT, copies, copiesWith } from '../../../src/engine/copies.ts';
import type { CopyNeeds } from '../../../src/engine/copies/needs.ts';
import { PRESSED_WAIT, buildWaits } from '../../../src/engine/copies/sweep.ts';
import type { Copies } from '../../../src/contract/ports.ts';
import type { LiveConversation } from '../../../src/contract/state.ts';
import { claim } from '../../../src/edition.ts';
import { BUILD_KEEP, home } from '../../../src/projects/project/copy.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { WorkCopy } from '../../../src/shared/model.ts';
import { WINDOWS } from '../../../src/store/permissions/path.ts';
import { HEAD, type Repo, repository } from '../projects/repo.ts';
import { workIn } from '../projects/git_support.ts';
import { temporaryFolder } from '../temp.ts';
import { type World, conversation, message, rest, world } from './git_support.ts';

// Its real name: a copy is never made or removed through a link.
const base = realpathSync.native(temporaryFolder('copies'));
const failsWith = (key: string) => (e: unknown): boolean => e instanceof Fail && e.key === key;
interface Setup extends World {
  readonly data: string;
  readonly root: string;
  readonly git: Repo;
  readonly port: Copies;
  start(): Promise<void>;
  stop(): Promise<void>;
  /** One sweep, an hour after the last, to its end. */
  swept(): Promise<void>;
  sent(id: string, more?: Partial<LiveConversation>): Promise<WorkCopy>;
}
let made = 0;
const setup = (needs: Partial<CopyNeeds> = {}): Setup => {
  const top = join(base, String(++made));
  const [data, root] = [join(top, 'data'), join(top, 'project')];
  for (const folder of [data, root]) mkdirSync(folder, { recursive: true });
  const git = repository(root);
  const w = world(data, git);
  w.projects.set('p', { id: 'p', name: 'Project', path: root, separateCopies: true });
  const { port, start, stop } = copiesWith(() => needs)(w.services);
  const own = port;
  const swept = async (): Promise<void> => {
    const before = w.logged.length;
    w.clock.tick(3_600_000);
    own.sweep();
    while (!w.logged.slice(before).some((line) => line.startsWith('copy sweep'))) await new Promise((done) => setTimeout(done, 2));
    await new Promise(setImmediate);
  };
  return {
    ...w, data, root, git, port: own, start: async () => start?.(), stop: async () => stop?.(), swept,
    async sent(id, more) {
      conversation(w, id, more);
      const copy = await own.ready(id, `${id}-a`);
      assert.ok(copy);
      return copy;
    },
  };
};
/** A conversation whose reply ended, with its copy. */
const idle = async (s: Setup, id: string, more?: Partial<LiveConversation>): Promise<WorkCopy> => {
  const copy = await s.sent(id, more);
  rest(s.records.get(id) ?? assert.fail());
  return copy;
};
const adds = (s: Setup): string[] => s.git.said().filter((line) => line.startsWith('worktree add'));
const until = async (what: () => boolean): Promise<void> => {
  while (!what()) await new Promise((done) => setTimeout(done, 2));
};

const ROOM = { room: async () => 1024 ** 4 };
/** The person typed, and git is done with what that started. */
const typed = async (s: Setup): Promise<void> => { await s.port.prepare('p'); };
const spares = (s: Setup): string[] => [...s.git.trees.values()].filter((branch) => branch.startsWith('faber/ready-'));

// ---- Made while the person types ----

test('the copy made while the person typed is the one their conversation works in, with its real name', async () => {
  const begun: string[] = [];
  const s = setup({ ...ROOM, seed: { begin: (_, id) => begun.push(id), seeding: () => false, sweepLeftovers: async () => {} } });
  await typed(s);
  await typed(s);
  assert.deepEqual([spares(s), begun], [['faber/ready-new-1'], []], 'typing again makes no other, and no packages are copied for words nobody sent');
  const id = s.port.take('p') ?? assert.fail();
  assert.equal(s.port.take('p'), undefined, 'one conversation has it');
  assert.deepEqual(s.primed, [join(home(s.data), id)], 'read for undo, and kept so for its first turn');
  const copy = await s.sent(id);
  assert.deepEqual(copy, { path: join(home(s.data), id), branch: `faber/fix-the-login-page-${id.replaceAll('-', '').slice(0, 4)}`, root: s.root, base: 'refs/heads/main' });
  assert.deepEqual([s.git.trees.get(copy.path), adds(s).length, begun], [copy.branch, 1, [id]]);
  await typed(s);
  assert.deepEqual(spares(s), ['faber/ready-new-2'], 'the next message gets another');
});

test('a message sent before git is done waits for that copy, and one git could not make is made the usual way', async () => {
  const s = setup(ROOM);
  const git = Promise.withResolvers<void>();
  s.git.onAdd = () => git.promise;
  void s.port.prepare('p');
  await until(() => adds(s).length === 1);
  const id = s.port.take('p') ?? assert.fail();
  const sent = s.sent(id);
  git.resolve();
  assert.equal(s.git.trees.get((await sent).path), (await sent).branch);
  assert.equal(adds(s).length, 1);
  // The message comes in the same breath as the first letter, or git fails: there is no copy to take over.
  const early = s.port.prepare('p');
  const second = s.port.take('p') ?? assert.fail();
  await early;
  assert.equal((await s.sent(second)).branch, `faber/fix-the-login-page-${second.replaceAll('-', '').slice(0, 4)}`);
  s.git.onAdd = () => { rmSync(join(home(s.data), 'new-3'), { recursive: true }); throw new Fail('error.git'); };
  await typed(s);
  assert.equal(s.port.take('p'), undefined);
  assert.ok((await s.sent('later')).branch.startsWith('faber/fix-the-login-page-'));
});

test('a copy nobody sent a message for goes: after half an hour, when the project moves, and in the first sweep of the next run', async () => {
  const s = setup(ROOM);
  const there = (id: string): boolean => existsSync(join(home(s.data), id));
  s.git.held = true;
  await typed(s);
  s.port.sweep();
  await until(() => s.logged.some((line) => line.startsWith('copy sweep')));
  assert.deepEqual([there('new-1'), spares(s).length], [true, 1], 'a sweep leaves it to who is typing');
  s.clock.tick(SPARE_KEPT);
  await until(() => !there('new-1') && spares(s).length === 0);
  assert.deepEqual(s.primed, []);
  assert.equal(s.port.take('p'), undefined);
  await typed(s);
  s.projects.set('p', { id: 'p', name: 'Project', path: join(s.root, 'moved'), separateCopies: true });
  assert.equal(s.port.take('p'), undefined, 'it is of the folder the project had');
  await typed(s);
  await until(() => !there('new-2'));
  await s.stop();
  assert.equal(there('new-3'), true);
  // Faber ended while git was writing it: all its files look deleted, which is nobody's work.
  rmSync(join(s.root, '.git/worktrees/new-3/index'));
  s.git.dirty = true;
  const next = copiesWith(() => ROOM)(s.services);
  next.port.sweep();
  await until(() => !there('new-3') && spares(s).length === 0);
});

test('a copy nobody sent a message for stays when somebody worked in it', async () => {
  const s = setup(ROOM);
  s.git.held = true;
  await typed(s);
  s.git.dirty = true;
  s.clock.tick(SPARE_KEPT);
  await until(() => s.git.said().some((line) => line.startsWith('status ')));
  await new Promise((done) => setTimeout(done, 20));
  s.port.sweep();
  await until(() => s.logged.some((line) => line.startsWith('copy sweep')));
  assert.deepEqual(spares(s), ['faber/ready-new-1']);
});

test('nothing is made ahead without room, without git or for a project without separate copies', async () => {
  const s = setup({ room: async () => 1024 ** 3 });
  await typed(s);
  assert.equal(s.port.take('p'), undefined);
  const other = setup(ROOM);
  other.state.gitMissing = true;
  await typed(other);
  assert.equal(other.port.take('p'), undefined);
  other.state.gitMissing = false;
  other.projects.set('p', { id: 'p', name: 'Project', path: other.root, separateCopies: false });
  await typed(other);
  assert.deepEqual([...adds(s), ...adds(other)], []);
});

// ---- The first message ----

test('each project conversation gets a copy of its own on a branch of its own, named before git starts', async () => {
  const s = setup();
  const record = conversation(s, 'one');
  const making = s.port.ready('one', 'one-a');
  assert.deepEqual(record.copy, { path: join(home(s.data), 'one'), branch: 'faber/fix-the-login-page-one', root: '' }, 'the screen has the name at once');
  assert.equal(s.port.due('one'), true);
  const a = await making;
  const b = await s.sent('two');
  assert.deepEqual(a, { path: join(home(s.data), 'one'), branch: 'faber/fix-the-login-page-one', root: s.root, base: 'refs/heads/main' });
  assert.deepEqual([record.copy, s.port.due('one'), await s.port.folder('one')], [a, false, a?.path]);
  assert.notEqual(b.branch, a?.branch);
  assert.deepEqual(adds(s), [a, b].map((copy) => `worktree add -b ${copy?.branch} -- ${copy?.path} ${HEAD}`));
  assert.ok(s.saved.includes('one'));
  assert.equal(await s.port.ready('one', 'later'), a, 'one that is there is used as it is');
  assert.equal(adds(s).length, 2);
});

test("the test edition's branch for a conversation is never the one the installed Faber has for it", async () => {
  const s = setup();
  const marked = join(base, 'marked', 'data');
  mkdirSync(marked, { recursive: true });
  claim({ name: 'FaberTest', id: 'x' }, marked);
  const w = world(marked, s.git);
  w.projects.set('p', { id: 'p', name: 'Project', path: s.root, separateCopies: true });
  const { port } = copiesWith(() => ({}))(w.services);
  const theirs = await s.sent('one');
  conversation(w, 'one');
  const copy = await port.ready('one', 'one-a');
  assert.deepEqual([theirs.branch, copy?.branch], ['faber/fix-the-login-page-one', 'faber/fabertest-fix-the-login-page-one']);
});

test('a second message meanwhile waits for the same copy', async () => {
  const s = setup();
  conversation(s, 'one');
  const both = [s.port.ready('one', 'one-a'), s.port.ready('one', 'one-b')];
  const [first, second] = await Promise.all(both);
  assert.equal(first, second);
  assert.equal(adds(s).length, 1);
});

test('no copy: the project keeps none, the session comes from a terminal, the chat is no project, or it began without one', async () => {
  const s = setup();
  conversation(s, 'terminal', { sessions: { claude: 'terminal-1' } });
  conversation(s, 'chat', { area: 'chat' });
  const later = conversation(s, 'later', { projectStartPending: false });
  later.messages = [message('u1', 'user'), message('a1', 'assistant'), message('u2', 'user'), message('a2', 'assistant')];
  for (const [id, reply] of [['terminal', 'terminal-a'], ['chat', 'chat-a'], ['later', 'a2'], ['gone', 'x']] as const) assert.equal(await s.port.ready(id, reply), null, id);
  s.projects.set('p', { id: 'p', name: 'Project', path: s.root, separateCopies: false });
  conversation(s, 'off');
  assert.equal(await s.port.ready('off', 'off-a'), null);
  assert.equal(s.port.due('off'), false);
  assert.deepEqual(s.git.said(), []);
});

test('without git, or in a folder that is no repository, the conversation works in the folder and its named copy goes', async () => {
  const s = setup();
  s.state.gitMissing = true;
  const record = conversation(s, 'one');
  assert.equal(await s.port.ready('one', 'one-a'), null);
  assert.equal(record.copy, undefined);
  assert.deepEqual(s.saved, ['one']);
  assert.ok(s.told.some((event) => event.type === 'list'), 'the screen, which may have read the name, is told');
});

test('a copy that cannot be made says so, and the next message tries it again, never in the folder', async () => {
  const s = setup();
  s.git.onAdd = () => { throw new Fail('error.git'); };
  const record = conversation(s, 'one');
  await assert.rejects(s.port.ready('one', 'one-a'), failsWith('error.copy.failed'));
  const named = record.copy;
  assert.equal(named?.root, '');
  assert.equal(s.port.due('one'), true, 'a restart finds it named only');
  rmSync(join(home(s.data), 'one'), { recursive: true });
  record.messages.push(message('u2', 'user'), message('a2', 'assistant', { status: 'streaming' }));
  delete record.projectStartPending;
  assert.equal((await s.port.ready('one', 'a2'))?.branch, named?.branch, 'the same branch, so nothing is left behind');
});

test('a conversation deleted while its copy was being made leaves no copy', async () => {
  const s = setup();
  conversation(s, 'one');
  s.git.onAdd = () => s.records.delete('one');
  await assert.rejects(s.port.ready('one', 'one-a'), failsWith('error.conversationGone'));
  await until(() => !existsSync(join(home(s.data), 'one')));
});

test('a plan step starts from its leader’s branch and records where, and a crash goal starts from the build that crashed', async () => {
  const started: unknown[] = [];
  const at = '3'.repeat(40);
  const s = setup({ stepStarted: (id, copy) => started.push([id, copy]), startAt: (id) => (id === 'goal' ? at : undefined) });
  const lead = await s.sent('lead');
  const leader = s.records.get('lead') ?? assert.fail();
  leader.plan = { steps: [{ text: 'a', state: 'active', worker: { conversation: 'step' } }] } as unknown as NonNullable<LiveConversation['plan']>;
  const step = await s.sent('step', { startedBy: 'lead' });
  assert.ok(adds(s).at(-1)?.endsWith(` ${lead.branch}`));
  assert.deepEqual(started, [['step', { branch: step.branch, base: HEAD }]]);
  await s.sent('goal').catch(() => {});
  assert.ok(s.git.said().includes(`rev-parse --verify --quiet ${at}^{commit}`));
});

test('build folders are started from the project’s only in a new copy', async () => {
  const begun: string[] = [];
  const s = setup({ seed: { begin: (_, id) => begun.push(id), seeding: () => false, sweepLeftovers: async () => {} } });
  await s.sent('one');
  s.records.get('one')!.copy = { ...s.records.get('one')!.copy!, root: '' };
  await s.port.ready('one', 'one-a');
  assert.deepEqual(begun, ['one']);
});

test('a branched conversation gets a copy from its source’s branch, and a refused one leaves none', async () => {
  const s = setup();
  const source = await idle(s, 'one');
  const copy = await s.port.branched('one', { id: 'fork', title: 'Fix it again' }, async (given) => {
    conversation(s, 'fork', given ? { copy: given } : {});
    return given;
  });
  assert.equal(copy?.branch, 'faber/fix-it-again-fork');
  assert.ok(adds(s).at(-1)?.endsWith(` ${source.branch}`));
  await assert.rejects(s.port.branched('one', { id: 'none', title: 'x' }, async () => { throw new Fail('error.messageGone'); }), failsWith('error.messageGone'));
  await until(() => !existsSync(join(home(s.data), 'none')));
  assert.ok(existsSync(copy?.path ?? ''));
});

test('a branch being made is no reason to delete its source without asking, until its conversation is there', async () => {
  const s = setup();
  await idle(s, 'source');
  s.git.related = true;
  await s.port.branched('source', { id: 'next', title: 'Next' }, async (given) => {
    await assert.rejects(s.port.release('source', false), failsWith('error.copy.unsaved'), 'it may still be refused, and go');
    conversation(s, 'next', given ? { copy: given } : {});
  });
  const release = await s.port.release('source', false);
  assert.equal(release.stands(), true, 'now it holds the work');
  await assert.rejects(s.port.release('next', false), failsWith('error.copy.unsaved'), 'and the source, going, does not');
});

test('the copy a guarded session may change is the conversation’s own, and only in a guarded mode', { skip: !WINDOWS }, async () => {
  const s = setup();
  const copy = await s.sent('one');
  assert.deepEqual(s.port.guarded('one', 'ask'), { dataDir: s.data, conversation: 'one', copy });
  assert.equal(s.port.guarded('one', 'dontAsk'), null);
  s.records.get('one')!.temporary = true;
  assert.equal(s.port.guarded('one', 'ask'), null);
});

test('new copies go to the chosen drive, and one there needs that drive with this data folder’s mark', async () => {
  const chosen = join(base, 'Faber-storage');
  mkdirSync(chosen);
  let fresh: string | null = chosen;
  const s = setup({ storage: () => ({ fresh, roots: [chosen] }) });
  writeFileSync(join(chosen, '.faber-owner'), s.data);
  const copy = await s.sent('one');
  assert.equal(copy.path, join(home(chosen), 'one'));
  assert.ok(adds(s)[0]?.startsWith('worktree add --lock -b '), 'git must not forget it while the drive is away');
  renameSync(chosen, `${chosen}-away`);
  conversation(s, 'two');
  await assert.rejects(s.port.ready('two', 'two-a'), failsWith('error.storage.unreachable'));
  renameSync(`${chosen}-away`, chosen);
  fresh = null;
  assert.equal(await s.port.folder('one'), copy.path);
  assert.equal((await s.sent('three')).path, join(home(s.data), 'three'));
  writeFileSync(join(chosen, '.faber-owner'), 'a different profile');
  assert.equal(await s.port.folder('one'), null);
});

test('a stalled copy check retires its worker before the next lookup', async () => {
  const s = setup();
  const copy = { path: s.root, branch: 'b' };
  let closed = false;
  Object.assign(s.services, { folderWorker: { run: () => Promise.withResolvers<null>().promise, close: async () => { closed = true; } } });
  const checking = s.port.folder('one', copy);
  s.clock.tick(10_000);
  assert.equal(await checking, null);
  assert.ok(closed);
  assert.equal(await s.port.folder('one', copy), copy.path);
  await s.stop();
});

test('a slow copy folder check fails closed after ten seconds', async () => {
  const s = setup();
  const checking = s.port.folder('one', { path: join(s.data, 'legacy'), branch: 'b' });
  s.clock.tick(10_000);
  assert.equal(await checking, null);
  await s.stop();
});

// ---- Deleting ----

test('a copy on a drive that is away is deleted only when the person says so, and its work outlives the return', async () => {
  const chosen = join(base, 'drive', 'Faber-storage');
  mkdirSync(chosen, { recursive: true });
  const s = setup({ storage: () => ({ fresh: chosen, roots: [chosen] }) });
  writeFileSync(join(chosen, '.faber-owner'), s.data);
  const copy = await idle(s, 'one');
  s.git.held = true;
  assert.ok((await s.port.release('one', false)).stands(), 'with the drive there, nothing is found that only the copy has');
  renameSync(chosen, `${chosen}-away`);
  await assert.rejects(s.port.release('one', false), failsWith('error.copy.unsaved'));
  const release = await s.port.release('one', true);
  assert.ok(release.stands());
  s.records.delete('one');
  rmSync(join(s.data, 'conversations/one.json'));
  release.drop();
  renameSync(`${chosen}-away`, chosen);
  s.git.dirty = true;
  await s.swept();
  assert.ok(existsSync(copy.path), 'no one saw what was in it');
});

test('a copy with work found nowhere else is deleted only when the person says so', async () => {
  const s = setup();
  const copy = await idle(s, 'one');
  const refusal = async (state: Partial<Repo>): Promise<unknown[]> => {
    Object.assign(s.git, { dirty: false, held: false, left: '', detached: false, unreadable: false }, state);
    const why = await s.port.release('one', false).then(() => assert.fail('it may go'), (e: unknown) => e as Fail);
    assert.equal(why.key, 'error.copy.unsaved');
    return [why.detail, why.data];
  };
  assert.deepEqual(await refusal({ dirty: true, held: true }), ['src/lib.rs', { changes: true }]);
  assert.deepEqual(await refusal({}), [undefined, undefined], 'commits on its own branch alone');
  assert.deepEqual(await refusal({ detached: true, held: true }), [undefined, undefined], 'a commit on no branch');
  assert.deepEqual(await refusal({ left: '!! .venv/\0' }), ['.venv/', { changes: true }]);
  assert.deepEqual(await refusal({ held: true, dirty: true, left: '!! .env\0!! .venv/\0!! coverage/\0' }), ['src/lib.rs, .env, .venv/', { changes: true }]);
  assert.deepEqual(await refusal({ held: true, left: '!! .venv/\0' }), ['.venv/', { changes: false }]);
  assert.deepEqual(await refusal({ held: true, unreadable: true }), [undefined, undefined]);
  s.state.gitMissing = true;
  assert.deepEqual(await refusal({ held: true }), [undefined, undefined], 'nobody could look');
  s.state.gitMissing = false;
  assert.ok(existsSync(copy.path));

  const release = await s.port.release('one', true);
  assert.equal(release.stands(), true);
  s.records.delete('one');
  release.drop();
  await until(() => s.git.said().includes(`branch -D ${copy.branch}`));
  assert.ok(!existsSync(copy.path));
  assert.ok(s.git.said().includes(`worktree remove --force --force -- ${copy.path}`));
});

test('an agent at work, or a message while git looked, makes the deletion ask', async () => {
  const s = setup();
  await idle(s, 'one');
  s.git.held = true;
  s.working.add('one');
  await assert.rejects(s.port.release('one', false), failsWith('error.copy.unsaved'));
  s.working.clear();
  const release = await s.port.release('one', false);
  assert.equal(release.stands(), true, 'saved work and nothing at work needs no question');
  s.records.get('one')!.messages.push(message('u2', 'user'));
  assert.equal(release.stands(), false);
  assert.equal((await s.port.release('one', true)).stands(), true);
});

test('of two related copies deleted in a row, the second asks while the first is going', async () => {
  const s = setup();
  const [first] = [await idle(s, 'aaaa-1'), await idle(s, 'bbbb-2'), await idle(s, 'cccc-3')];
  s.git.related = true;
  const [release, looked] = [await s.port.release('aaaa-1', false), await s.port.release('cccc-3', false)];
  assert.equal(release.stands(), true, 'the other branches hold its commits');
  assert.equal(looked.stands(), false, 'a look from before the first one went is worth nothing');
  s.records.delete('aaaa-1');
  const two = await s.port.release('bbbb-2', false);
  assert.equal(two.stands(), true, 'the third one still holds them');
  await assert.rejects(s.port.release('cccc-3', false), failsWith('error.copy.unsaved'), 'nobody else does');
  // The branch is gone: what is asked of git says so by itself.
  release.drop();
  await until(() => s.git.said().includes(`branch -D ${first.branch}`));
  await assert.rejects(s.port.release('cccc-3', false), failsWith('error.copy.unsaved'));
});

test('a copy a program still holds is tried again a few times', { skip: !WINDOWS }, async () => {
  const s = setup();
  const copy = await idle(s, 'one');
  const free = workIn(copy.path);
  const waits: number[] = [];
  const { after } = s.clock;
  Object.assign(s.clock, { after: (ms: number, run: () => void) => (waits.push(ms), after(ms, run)) });
  const release = await s.port.release('one', true);
  s.records.delete('one');
  release.drop();
  await until(() => waits.length > 0);
  assert.deepEqual(waits, [500]);
  // A CLI that does not listen is ended only after five seconds, and holds the folder until then.
  for (let tries = waits.length; tries <= 10; tries += 1) {
    s.clock.tick(500);
    await until(() => waits.length > tries);
  }
  free();
  assert.ok(existsSync(copy.path), 'not before a moment passed');
  s.clock.tick(500);
  await until(() => s.git.said().includes(`branch -D ${copy.branch}`));
  assert.ok(!existsSync(copy.path));
});

test('a copy whose files a rewind point is reading goes when that ends, and a sweep knows it was agreed', async () => {
  const s = setup();
  const copy = await idle(s, 'one');
  s.sealing.add(copy.path);
  const release = await s.port.release('one', true);
  release.stands();
  s.records.delete('one');
  rmSync(join(s.data, 'conversations/one.json'));
  release.drop();
  await until(() => (s.clock.tick(500), s.logged.some((line) => line.startsWith("a conversation's copy stays"))));
  await s.swept();
  assert.ok(existsSync(copy.path));
  s.sealing.clear();
  await s.swept();
  assert.ok(!existsSync(copy.path), 'its commits were on no other branch, and the person had said yes');
});

// ---- The sweep ----

test('a conversation given another copy while git worked keeps that one, and the other goes', async () => {
  const s = setup();
  const other: WorkCopy = { path: join(s.root, 'elsewhere'), branch: 'faber/other', root: s.root };
  s.git.onAdd = () => { s.records.get('one')!.copy = other; };
  assert.deepEqual(await s.sent('one'), other);
  assert.deepEqual(s.records.get('one')?.copy, other);
  await until(() => s.git.said().some((line) => line.startsWith('branch -D')));
  assert.ok(!existsSync(join(home(s.data), 'one')));

  const t = setup();
  const copy = await idle(t, 'two');
  t.git.merged = true;
  t.git.onStatus = () => { t.records.get('two')!.copy = { ...copy, base: 'refs/heads/next' }; };
  await t.swept();
  assert.ok(existsSync(copy.path), 'what git looked at is not what the conversation has now');
});

test('merged idle copies retire while another conversation works, and come back with the next message', async () => {
  const s = setup();
  const done = await idle(s, 'done');
  const working = await s.sent('working');
  s.git.merged = true;
  await s.swept();
  assert.ok(!existsSync(done.path));
  assert.ok(existsSync(working.path), 'an active copy stays, merged or not');
  assert.deepEqual(s.records.get('done')?.copy, done, 'the conversation can still go on');
  assert.ok(s.logged.includes('copy sweep retired 1, kept 0 without a confirmed merge, kept 1 busy'), s.logged.join('\n'));
  const record = s.records.get('done') ?? assert.fail();
  record.messages.push(message('u2', 'user'), message('a2', 'assistant', { status: 'streaming' }));
  assert.deepEqual(await s.port.ready('done', 'a2'), done, 'the same folder and branch, so the CLI finds its session');
  assert.ok(existsSync(done.path));
});

test('a copy with unmerged work stays, and so does everything in it', async () => {
  const s = setup({ room: async () => 2 ** 50 });
  const copy = await idle(s, 'one', { archivedAt: 5 });
  mkdirSync(join(copy.path, 'target'));
  s.git.ignored = true;
  await s.swept();
  assert.ok(existsSync(join(copy.path, 'target')));
  assert.ok(s.git.said().some((line) => line.startsWith('merge-base --is-ancestor')));
});

test('merged copies stay while something outside the turn uses them', async () => {
  for (const use of ['live', 'rewinding', 'sealing', 'queued', 'inUse'] as const) {
    const s = setup({ inUse: (id, folder) => use === 'inUse' && id === 'one' && folder.endsWith('one') });
    const copy = await idle(s, 'one');
    s.git.merged = true;
    if (use === 'live' || use === 'rewinding') s[use].add('one');
    if (use === 'sealing') s.sealing.add(copy.path);
    if (use === 'queued') s.records.get('one')!.queued = [{ id: 'q', text: 'x' }] as never;
    await s.swept();
    assert.ok(existsSync(copy.path), use);
  }
});

test('a message, a question on the side or an install that comes while git looks keeps the copy', async () => {
  for (const event of [(s: Setup) => s.records.get('one')!.messages.push(message('u2', 'user')), (s: Setup) => s.live.add('one')]) {
    const s = setup();
    const copy = await idle(s, 'one');
    s.git.merged = true;
    s.git.onStatus = () => event(s);
    await s.swept();
    assert.ok(existsSync(copy.path));
    assert.ok(!s.git.said().some((line) => line.startsWith('branch -D')));
  }
  const s = setup();
  const copy = await idle(s, 'one');
  s.git.merged = true;
  s.git.onStatus = () => (s.state.installing = true);
  await s.swept();
  assert.ok(existsSync(copy.path), 'nothing is retired once something is being installed');
});

test('a message during the retirement waits, and its copy is made after the old branch is gone', async () => {
  const s = setup();
  const copy = await idle(s, 'one');
  s.git.merged = true;
  let again: Promise<WorkCopy | null> | undefined;
  let lookedAt = false;
  s.git.beforeBranchDelete = async () => {
    const record = s.records.get('one') ?? assert.fail();
    record.messages.push(message('u2', 'user'), message('a2', 'assistant', { status: 'streaming' }));
    s.git.onBranchLookup = () => (lookedAt = true);
    again = s.port.ready('one', 'a2');
    await new Promise((done) => setTimeout(done, 30));
    assert.equal(lookedAt, false, 'the old branch is not asked about before it is gone');
  };
  await s.swept();
  assert.deepEqual(await again, copy);
  assert.ok(existsSync(copy.path) && lookedAt);
});

test('what only the copy has keeps it: ignored files, hidden new files, or no answer from git', async () => {
  const s = setup();
  const copy = await idle(s, 'one');
  Object.assign(s.git, { merged: true, held: true });
  for (const state of [{ left: '!! node_modules/\0!! out/\0' }, { hidden: '?? notes.txt\0' }, { unreadable: true }, { left: '!! .env\0' }, { detached: true }] as Partial<Repo>[]) {
    Object.assign(s.git, { left: '', hidden: '', unreadable: false, detached: false }, state);
    writeFileSync(join(copy.path, '.env'), 'KEY=new');
    await s.swept();
    assert.ok(existsSync(copy.path), JSON.stringify(state));
  }
  writeFileSync(join(s.root, '.env'), 'KEY=new');
  Object.assign(s.git, { detached: false, left: '!! node_modules/\0!! .faber/verify/1.log\0!! .env\0' });
  await s.swept();
  assert.ok(!existsSync(copy.path), 'nothing here exists only here');
});

test('the copy of a deleted conversation goes, but never one whose conversation has a file, or a folder that is nobody’s', async () => {
  const s = setup();
  const ids = ['orphan', 'asleep', 'unreadable', 'anybodys'];
  for (const id of ids) mkdirSync(join(home(s.data), id), { recursive: true });
  for (const id of ids.slice(0, 3)) writeFileSync(join(home(s.data), id, '.branch'), `faber/old-${id}`);
  mkdirSync(join(s.data, 'conversations'));
  writeFileSync(join(s.data, 'conversations', 'unreadable.json'), 'not a conversation');
  writeFileSync(join(home(s.data), 'anybodys', 'theirs.txt'), 'x');
  const sleeping = conversation(s, 'asleep', { copy: { path: join(home(s.data), 'asleep'), branch: 'faber/old-asleep', root: s.root } });
  rest(sleeping);
  s.records.clear();
  s.asleep.set('asleep', sleeping);
  // Its file may have been lost, not deleted: with work found nowhere else it stays.
  await s.swept();
  assert.ok(existsSync(join(home(s.data), 'orphan')), 'commits on its own branch alone');
  Object.assign(s.git, { held: true, dirty: true });
  await s.swept();
  assert.ok(existsSync(join(home(s.data), 'orphan')), 'a file not saved');
  s.git.dirty = false;
  // Its file comes back (a sync tool) while git looks.
  const saved = join(s.data, 'conversations', 'orphan.json');
  s.git.onStatus = () => writeFileSync(saved, '{}');
  await s.swept();
  assert.ok(existsSync(join(home(s.data), 'orphan')), 'it is a conversation again');
  rmSync(saved);
  await s.swept();
  assert.deepEqual(ids.filter((id) => existsSync(join(home(s.data), id))), ['asleep', 'unreadable', 'anybodys']);
});

test('a copy being made for a branch is not an orphan, and a sweep waits for it', async () => {
  const s = setup();
  await idle(s, 'one');
  // A sweep asks when the last one was only once nothing else stops it.
  let begun = 0;
  const { steady } = s.clock;
  Object.assign(s.clock, { steady: () => (begun++, steady()) });
  s.git.onAdd = () => s.port.sweep();
  const copy = await s.port.branched('one', { id: 'fork', title: 'x' }, async (given) => given);
  assert.ok(copy);
  assert.equal(begun, 0);
  s.port.sweep();
  assert.equal(begun, 1);
});

test('what a stopped sweep left behind goes only while a sweep may run', async () => {
  let asked = 0;
  const s = setup({ quiet: () => ++asked <= 3 });
  for (const name of ['.gone-one', '.gone-two']) mkdirSync(join(home(s.data), name), { recursive: true });
  await s.swept();
  assert.equal(['.gone-one', '.gone-two'].filter((name) => existsSync(join(home(s.data), name))).length, 1);
});

test('a merged copy that cannot be set aside keeps its build folders', async () => {
  const s = setup();
  const copy = await idle(s, 'one', { updatedAt: 1 });
  Object.assign(s.git, { merged: true, ignored: true });
  mkdirSync(join(copy.path, 'target'));
  writeFileSync(join(home(s.data), '.gone-one'), 'in the way');
  await s.swept();
  assert.ok(existsSync(join(copy.path, 'target')));
});

test('a copy whose record is spelled in other letters is retired on Windows', { skip: !WINDOWS }, async () => {
  const s = setup();
  const copy = await idle(s, 'one');
  s.records.get('one')!.copy = { ...copy, path: copy.path.toUpperCase() };
  s.git.merged = true;
  await s.swept();
  assert.ok(!existsSync(copy.path));
  s.records.get('one')!.messages.push(message('u2', 'user'), message('a2', 'assistant', { status: 'streaming' }));
  assert.equal((await s.port.ready('one', 'a2'))?.path, copy.path, 'attached, not dropped as a stray');
  assert.ok(existsSync(copy.path));
});

test('a copy whose build folders are still being copied in is left alone', async () => {
  const s = setup({ seed: { begin: () => {}, seeding: () => true, sweepLeftovers: async () => {} } });
  const copy = await idle(s, 'one');
  s.git.merged = true;
  await s.swept();
  assert.ok(existsSync(copy.path));
});

test('while nobody can tell whether a program runs in a copy, it keeps its build folders', async () => {
  const s = setup();
  const { path } = await idle(s, 'old', { updatedAt: 1 });
  mkdirSync(join(path, 'node_modules'));
  s.git.ignored = true;
  await s.swept();
  assert.ok(existsSync(join(path, 'node_modules')));
});

test('the build folders of old stopped copies go, those of a recent one or one back at work stay', async () => {
  const s = setup({ room: async () => 2 ** 50, inUse: () => false });
  const [recent, old, back] = [await idle(s, 'recent'), await idle(s, 'old', { updatedAt: 1 }), await idle(s, 'back', { updatedAt: 2 })];
  for (const { path } of [recent, old, back]) {
    mkdirSync(join(path, 'target'));
    writeFileSync(join(path, 'target', 'cache'), 'cache');
  }
  // A message for `back` comes while git answers about its folder.
  let looks = 0;
  Object.defineProperty(s.git, 'ignored', { get: () => {
    if (++looks === 1) s.records.get('back')!.messages.push(message('u2', 'user'));
    return true;
  } });
  await s.swept();
  assert.deepEqual([recent, old, back].map(({ path }) => existsSync(join(path, 'target', 'cache'))), [true, false, true]);
  assert.ok(existsSync(old.path));
});

test('nothing is read or removed while a game is in front', async () => {
  let games = 0;
  const s = setup({ room: async () => 2 ** 50, inUse: () => false, playing: async () => ++games > 0 });
  const { path } = await idle(s, 'old', { updatedAt: 1 });
  mkdirSync(join(path, 'target'));
  s.git.ignored = true;
  const before = s.git.said().length;
  s.clock.tick(3_600_000);
  s.port.sweep();
  await until(() => games > 0);
  await new Promise(setImmediate);
  assert.deepEqual([s.git.said().length, existsSync(join(path, 'target'))], [before, true]);
});

test('what a sweep removes goes quietly, what the person deletes does not', async () => {
  const gone: string[] = [];
  const s = setup({ room: async () => 2 ** 50, inUse: () => false, erase: async (path) => (gone.push(path), rmSync(path, { recursive: true })), eraseWithin: async (path, inside) => (gone.push(inside), rmSync(join(path, inside), { recursive: true })) });
  const built = await idle(s, 'built', { updatedAt: 1 });
  mkdirSync(join(built.path, 'target'));
  s.git.ignored = true;
  await s.swept();
  assert.ok(gone.some((path) => path.includes('.faber-clean-target')), 'the build folder of a stopped copy');
  s.git.merged = true;
  await s.swept();
  assert.ok(!existsSync(built.path) && gone.some((path) => path.endsWith('built')), 'a merged copy');
  const before = gone.length;
  const mine = await s.sent('mine');
  s.records.get('mine')!.messages.at(-1)!.status = 'done';
  const release = await s.port.release('mine', true);
  s.records.delete('mine');
  release.drop();
  await until(() => !existsSync(mine.path));
  assert.equal(gone.length, before);
});

test('two stopped copies of a project keep their builds for a week, the rest and those on a full drive for an hour', () => {
  const room = (root: string, has = true) => ({ root, room: has });
  assert.deepEqual(buildWaits(['/p/app', '/p/site', '/p/app', '/p/app', '/p/site'].map((root) => room(root))), [BUILD_KEEP, BUILD_KEEP, BUILD_KEEP, PRESSED_WAIT, BUILD_KEEP]);
  assert.deepEqual(buildWaits([room('/p/app', false), room('/p/app')]), [PRESSED_WAIT, BUILD_KEEP]);
  if (WINDOWS) assert.equal(buildWaits([room('C:\\P\\App'), room('c:/p/app'), room('C:/p/APP')])[2], PRESSED_WAIT);
});

test('a game starting during repository discovery stops maintenance', { timeout: 5000 }, async () => {
  const s: Setup = setup({ playing: async () => s.git.said().some((line) => line.includes('--git-common-dir')) });
  mkdirSync(join(s.root, '.git/objects'), { recursive: true });
  await s.swept();
  assert.ok(s.git.said().some((line) => line.includes('--git-common-dir')));
  assert.ok(!s.git.said().some((line) => line.includes('maintenance run')));
});

test('a project without conversations is tidied, at most once an hour, and not while a goal or a turn runs', async () => {
  let goal = false;
  const s = setup({ goalRunning: () => goal });
  mkdirSync(join(s.root, '.git/objects'), { recursive: true });
  const tidied = () => s.git.said().filter((line) => line.includes('maintenance run')).length;
  await s.swept();
  s.port.sweep();
  assert.equal(tidied(), 1);
  goal = true;
  await s.swept();
  goal = false;
  conversation(s, 'one');
  s.working.add('one');
  await s.swept();
  assert.equal(tidied(), 1);
  assert.ok(!s.git.said().some((line) => /\b(?:fetch|gc)\b/.test(line)));
});

test('a sweep starts with the engine and after a turn, and none once Faber closes', async () => {
  const s = setup();
  await s.start();
  s.clock.tick(0);
  await until(() => s.logged.length === 1);
  await new Promise(setImmediate);
  s.clock.tick(3_600_000);
  s.services.news.say('turnEnded', { conversation: 'x', reply: 'r', sid: 1, ok: true, stopped: false, end: null });
  await until(() => s.logged.length === 2);
  await s.stop();
  s.clock.tick(3_600_000);
  s.port.sweep();
  assert.equal(s.logged.length, 2);
});

test('closing waits for a copy being made, for a while, and starts no other', async () => {
  const s = setup();
  const going = Promise.withResolvers<void>();
  s.git.onAdd = () => going.promise;
  conversation(s, 'one');
  const ready = s.port.ready('one', 'one-a');
  await until(() => s.git.said().some((line) => line.startsWith('worktree add')));
  let stopped = false;
  const stop = s.stop().then(() => { stopped = true; });
  s.clock.tick(3_000);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(stopped, false);
  conversation(s, 'two');
  await assert.rejects(s.port.ready('two', 'two-a'), failsWith('error.copy.failed'));
  going.resolve();
  await Promise.all([stop, ready]);
  assert.ok(s.records.get('one')?.copy?.root, 'the copy is recorded before the engine ends');
});

test('a sweep that cannot ask leaves the engine running and says so in the log', async () => {
  const s = setup();
  Object.assign(s.services.git, { missing: () => { throw new Fail('error.host.notPorted'); } });
  await s.start();
  s.clock.tick(0);
  assert.deepEqual(s.logged, ['the copy sweep stopped: error.host.notPorted']);
});

test('the setting of a project decides for its next conversations', async () => {
  const s = setup();
  const { handlers } = copies(s.services);
  await handlers?.project_copies?.({ projectId: 'p', on: false }, {} as never);
  assert.equal(s.projects.get('p')?.separateCopies, false);
  await assert.rejects(async () => handlers?.project_copies?.({ projectId: 'none', on: true }, {} as never), failsWith('error.project.gone'));
});
