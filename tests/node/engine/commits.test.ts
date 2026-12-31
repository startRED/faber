// The Changes tab and the commit box over git answered from a script. The real git runs in git.proof.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { specOf } from '../../../src/contract/info.ts';
import type { HandlersOf } from '../../../src/contract/handlers.ts';
import type { LiveConversation } from '../../../src/contract/state.ts';
import { cleanMessage, committing } from '../../../src/engine/commit.ts';
import { workspaceInspector } from '../../../src/engine/commits/changes.ts';
import { oneAtATime } from '../../../src/engine/commits/reads.ts';
import { commits } from '../../../src/engine/commits.ts';
import { copiesWith } from '../../../src/engine/copies.ts';
import { home } from '../../../src/projects/project/copy.ts';
import { GitError } from '../../../src/projects/project/git.ts';
import { toWire } from '../../../src/shared/codec/json.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { WorkCopy } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Scripted, type Says, scripted } from '../projects/git_support.ts';
import { type World, conversation, message, rest, world } from './git_support.ts';

const base = realpathSync.native(temporaryFolder('commits'));
const COPY: WorkCopy = { path: 'Z:/does-not-exist/copy', branch: 'faber/test', root: 'Z:/does-not-exist' };
const refused = (key: string, detail?: string) => (e: unknown): boolean => e instanceof Fail && e.key === key && e.detail === detail;

interface Setup extends World {
  readonly git: Scripted;
  readonly handlers: Required<HandlersOf<'commits'>>;
  /** Runs while git makes the commit. */
  hook: () => Says | Promise<Says>;
}
const setup = (): Setup => {
  const git = scripted((args) => {
    switch (args[0]) {
      case 'status': return ' M src/a.ts\0?? src/new.ts\0?? .env\0';
      case 'config': return 'someone\n';
      case 'rev-parse': return 'abc1234\n';
      case 'diff': return '1\t0\tsrc/a.ts\n';
      case 'log': return 'feat(ui): antes\n';
      case 'symbolic-ref': return 'refs/heads/faber/test\n';
      case 'commit': return s.hook();
      default: return '';
    }
  });
  const w = world(base, git);
  const s: Setup = { ...w, git, handlers: commits(w.services).handlers as Required<HandlersOf<'commits'>>, hook: () => '' };
  return s;
};
const project = (s: Setup, more: Partial<LiveConversation> = {}): LiveConversation => {
  const c = conversation(s, 'one', { copy: COPY, ...more });
  rest(c);
  return c;
};
const window = {} as never;
const files = async (s: Setup, id = 'one') => s.handlers.commit_files({ id }, window);
const save = async (s: Setup, paths = ['src/a.ts'], id = 'one') => s.handlers.commit_local({ id, paths, message: 'fix: a' }, window);
const draft = async (s: Setup, paths = ['src/a.ts'], id = 'one') => s.handlers.commit_message({ id, paths }, window);

test('the answer about GitHub crosses to the screen', () => {
  assert.equal(toWire(specOf('commit_github')!.result, true), true);
});

test('the send to GitHub is offered only for a copy with a remote there', async () => {
  const cases: [string, boolean][] = [
    ['', false],
    ['origin\tF:/repos/app.git (fetch)\n', false],
    ['origin\thttps://gitlab.com/acme/app.git (fetch)\n', false],
    ['origin\tgit@gitlab.com:acme/github-tools.git (fetch)\n', false],
    ['origin\thttps://github.com/acme/app.git (fetch)\n', true],
    ['origin\tgit@github.com:acme/app.git (fetch)\n', true],
    ['origin\tssh://git@github.acme.dev:22/acme/app (fetch)\n', true],
    ['origin\twork-account:acme/app.git (fetch)\n', true],
  ];
  for (const [remotes, there] of cases) {
    const git = scripted((args) => (args[0] === 'remote' ? remotes : ''));
    const w = world(base, git);
    const c = conversation(w, 'one', { copy: COPY });
    rest(c);
    const handlers = commits(w.services).handlers as Required<HandlersOf<'commits'>>;
    assert.equal(await handlers.commit_github({ id: 'one' }, window), there, remotes);
  }
});

test("a saved commit runs the person's git and leaves one quiet line in the work log", async () => {
  const s = setup();
  const c = project(s);
  assert.deepEqual(await files(s), ['src/a.ts', 'src/new.ts'], 'a file the project keeps out of reach is never offered');
  s.hook = () => {
    assert.ok(committing(s.services, 'one'), 'a message sent now is queued');
    return '';
  };
  assert.deepEqual(await save(s), { commit: 'abc1234', files: 1 });
  assert.equal(committing(s.services, 'one'), false);
  const names = s.git.calls.map(({ args }) => args[0]);
  assert.ok(names.includes('add') && names.includes('commit'));
  assert.ok(!names.some((name) => ['push', 'checkout', 'reset'].includes(name ?? '')), names.join());
  assert.deepEqual(c.messages[1]?.acts?.map((act) => act.what), ['act.commit.saved']);
  assert.deepEqual([s.shown, s.drained], [['one'], ['one']], 'what was sent meanwhile goes out');
  await assert.rejects(save(s, ['.env']), refused('error.commit.changed', ''));
  assert.equal(c.messages[1]?.acts?.length, 1, 'a refused save leaves no line');
  assert.equal(s.drained.length, 2);
});

test('the work is brought only when nothing runs, and git’s own silence says so in the person’s words', async () => {
  const s = setup();
  project(s);
  const bring = async (id = 'one') => s.handlers.commit_bring({ id, branch: 'main' }, window);
  await assert.rejects(bring('gone'), refused('error.commit.unavailable', ''));
  await assert.rejects(async () => s.handlers.commit_waiting({ id: 'gone' }, window), refused('error.commit.unavailable'));
  s.working.add('one');
  await assert.rejects(bring(), refused('error.commit.busy', ''));
  s.working.clear();
  assert.equal(s.git.calls.length, 0);
  await assert.rejects(bring(), refused('error.bring.unsaved', ''), 'files are still to be saved');
  assert.equal(committing(s.services, 'one'), false);
  assert.ok(!s.git.calls.some(({ args }) => args[0] === 'merge'));
  assert.equal(toWire(specOf('commit_waiting')!.result, null), null);
  assert.deepEqual(toWire(specOf('commit_waiting')!.result, { branch: 'main', commits: 2 }), { branch: 'main', commits: 2 });
});

test('no copy, or work in progress, commits nothing and asks git nothing', async () => {
  const s = setup();
  conversation(s, 'chat', { area: 'chat', copy: COPY });
  conversation(s, 'folder');
  conversation(s, 'named', { copy: { ...COPY, root: '' } });
  for (const id of ['chat', 'folder', 'named', 'gone']) {
    for (const call of [files(s, id), draft(s, ['a'], id)]) await assert.rejects(call, refused('error.commit.unavailable'), id);
    await assert.rejects(save(s, ['a'], id), refused('error.commit.unavailable', ''), id);
  }
  project(s);
  for (const [begin, end] of [
    [() => s.working.add('one'), () => s.working.clear()], [() => (s.state.checking = true), () => (s.state.checking = false)],
    [() => s.state.helpers.push('helper'), () => s.state.helpers.pop()],
  ] as const) {
    begin();
    await assert.rejects(save(s), refused('error.commit.busy', ''));
    end();
  }
  assert.equal(s.git.calls.length, 0);
});

test('a second save meanwhile does not reach git, and does not clear the mark of the first', async () => {
  const s = setup();
  project(s);
  const going = Promise.withResolvers<string>();
  s.hook = () => going.promise;
  const first = save(s);
  while (!s.git.calls.some(({ args }) => args[0] === 'commit')) await new Promise(setImmediate);
  const asked = s.git.calls.length;
  await assert.rejects(save(s), refused('error.commit.busy', ''));
  assert.deepEqual([s.git.calls.length, committing(s.services, 'one')], [asked, true]);
  going.resolve('');
  await first;
  assert.equal(committing(s.services, 'one'), false);
});

test('a git that cannot run is an error, not an empty list, and the mark is always cleared', async () => {
  const s = setup();
  project(s);
  s.state.gitMissing = true;
  await assert.rejects(files(s), refused('error.commit.read'));
  await assert.rejects(save(s), refused('error.commit.failed', ''));
  await assert.rejects(draft(s), refused('error.commit.failed'));
  assert.equal(committing(s.services, 'one'), false);
  s.state.gitMissing = false;
  s.hook = () => { throw new TypeError('git exploded'); };
  await assert.rejects(save(s), refused('error.commit.failed', ''));
  assert.equal(committing(s.services, 'one'), false);
});

test("the message is asked once from the cheapest model, in the repository's words, and cleaned", async () => {
  const s = setup();
  const c = project(s);
  s.state.answer = '```\n\u202Efeat(ui): botao novo\n\nAdiciona o botao.\n```';
  assert.equal(await draft(s), 'feat(ui): botao novo\n\nAdiciona o botao.');
  const [question] = s.questions;
  assert.deepEqual([question?.vendor, question?.effort, question?.part, question?.withinMs, question?.conversation], ['claude', 'low', 'title', 30_000, 'one']);
  assert.match(question?.instructions ?? '', /language of the recent subjects/);
  assert.deepEqual(JSON.parse(question?.text ?? ''), { changedFiles: '1\t0\tsrc/a.ts', diffCut: '1\t0\tsrc/a.ts', recentSubjects: 'feat(ui): antes', settingsLanguage: 'en' });
  await assert.rejects(draft(s, ['.env']), refused('error.commit.changed'));
  c.messages.push(message('l', 'assistant', { status: 'done', vendor: 'local' }));
  await assert.rejects(draft(s), refused('error.commit.noAi'));
  assert.equal(s.questions.length, 1, 'a refused choice, or the work of a model on this PC, asks no model');
  c.messages.push(message('c', 'assistant', { status: 'done', vendor: 'claude' }));
  s.state.answer = null;
  await assert.rejects(draft(s), refused('error.commit.noAi'), 'no answer leaves the box empty');
  s.quota.why = 'reason.budget.other';
  s.state.answer = 'feat: x';
  await assert.rejects(draft(s), refused('error.commit.noAi'));
  assert.equal(s.questions.length, 2);
});

test('a drafted message keeps no fences, quotes or hidden marks, and a bounded size', () => {
  assert.equal(cleanMessage('"fix: a"'), 'fix: a');
  assert.equal(cleanMessage('  “fix: a”  \n'), 'fix: a');
  assert.equal(cleanMessage('fix:\u200B a\u0007\n\n- b   \n'), 'fix: a\n\n- b');
  assert.equal(cleanMessage('می\u200Cخواهم'), 'می\u200Cخواهم', 'a joiner spells the word');
  assert.equal(cleanMessage('``` \n```'), '');
  assert.equal(cleanMessage('x'.repeat(3000)).length, 2000);
});

// ---- Reading ----

test('a conversation without a copy has no changes, and git is not asked', async () => {
  const s = setup();
  conversation(s, 'folder');
  for (const id of ['folder', 'gone']) {
    assert.deepEqual(await s.handlers.changes({ id }, window), { files: [], incomplete: false, next: null });
    assert.deepEqual(await s.handlers.change_patch({ id, path: 'a' }, window), { text: '', tooLarge: false, binary: false, error: 'error.changes.read' });
  }
  assert.equal(s.git.calls.length, 0);
  project(s, { copy: { ...COPY, path: base } });
  await s.handlers.changes({ id: 'one' }, window);
  assert.ok(s.git.calls.length > 0);
});

test('a copy whose folder was deleted is said, not listed as files still to be read', async () => {
  const s = setup();
  project(s);
  await assert.rejects(s.handlers.changes({ id: 'one' }, window) as Promise<unknown>, refused('error.copy.gone'));
});

test('one listing runs and one waits: a newer request replaces the waiting one', async () => {
  const read = oneAtATime();
  const order: string[] = [];
  const slow = Promise.withResolvers<void>();
  const work = (name: string, until?: Promise<void>) => async (): Promise<string> => {
    order.push(name);
    await until;
    return name;
  };
  const first = read('', work('first', slow.promise));
  await new Promise(setImmediate);
  const second = read('', work('second'));
  const third = read('', work('third'));
  await assert.rejects(second, refused('error.changes.read', 'A newer request replaced this read.'));
  assert.deepEqual(order, ['first']);
  slow.resolve();
  assert.deepEqual([await first, await third, order], ['first', 'third', ['first', 'third']]);
});

test('patches of different files wait for each other and none is dropped; a failed one lets the next go', async () => {
  const read = oneAtATime();
  let running = 0;
  const work = (fails = false) => async (): Promise<number> => {
    assert.equal(++running, 1, 'one at a time');
    await new Promise(setImmediate);
    running--;
    if (fails) throw new GitError('command');
    return 1;
  };
  const all = await Promise.allSettled([read('a', work(true)), read('b', work()), read('c', work())]);
  assert.deepEqual(all.map((one) => one.status), ['rejected', 'fulfilled', 'fulfilled']);
});

test('an answer’s own changes are read from its rewind point', async () => {
  const s = setup();
  const asked: unknown[] = [];
  Object.assign(s.services.changes, { answerChanges: async (...args: unknown[]) => void asked.push(args), answerChangePatch: async (...args: unknown[]) => void asked.push(args) });
  await s.handlers.answer_changes({ id: 'one', messageId: 'm', offset: 5 }, window);
  await s.handlers.answer_change_patch({ id: 'one', messageId: 'm', path: 'a.ts', offset: 0 }, window);
  assert.deepEqual(asked, [['one', 'm', 5], ['one', 'm', 'a.ts', 0]]);
});

// ---- The agent's own look ----

test('an agent sees only its live copy, with the work Faber observed', async () => {
  const data = join(base, 'data');
  const source = join(base, 'repo');
  const copy: WorkCopy = { path: join(home(data), 'one'), branch: 'faber/test', root: source };
  const metadata = join(source, '.git', 'worktrees', 'copy');
  for (const folder of [copy.path, metadata]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(copy.path, '.git'), `gitdir: ${metadata}\n`);
  writeFileSync(join(metadata, 'commondir'), '../..\n');
  writeFileSync(join(metadata, 'gitdir'), `${join(copy.path, '.git')}\n`);
  writeFileSync(join(metadata, 'MERGE_HEAD'), 'marker');
  let during = async (): Promise<void> => {};
  const git = scripted(async (args) => {
    if (args.at(-1) === '--git-common-dir') return `${join(source, '.git')}\n`;
    await during();
    return 'UU source.txt\0';
  });
  const w = world(data, git);
  Object.assign(w.services, { copies: copiesWith(() => ({}))(w.services).port });
  const c = conversation(w, 'one', { copy });
  const inspect = workspaceInspector(w.services);
  const look = (): ReturnType<typeof inspect> => inspect({ conversation: 'one', reply: 'one-a', sid: 1 });
  const read = async () => JSON.parse((await look())?.text ?? '');

  assert.deepEqual(await look(), { ok: false, text: 'Workspace inspection requires an active turn.' });
  w.working.add('one');
  w.live.add('one');
  w.state.folder = copy.path;
  w.state.helpers.push('helper');
  const found = await read();
  assert.deepEqual([found.git.state, found.git.mergeInProgress, found.git.conflicts, found.gitUnavailable], ['changed', true, ['source.txt'], null]);
  assert.deepEqual(found.observedWork, { registeredHelpers: 1, commandReportedRunning: false });

  const gate = Promise.withResolvers<void>();
  during = () => gate.promise;
  const reads = [look(), look()];
  assert.match((await look())?.text ?? '', /workspace reads are busy/);
  w.working.clear();
  gate.resolve();
  assert.deepEqual(await Promise.all(reads), [null, null], 'the old call never reaches the new turn');
  w.working.add('one');
  during = async () => {};

  w.state.folder = source;
  assert.equal((await read()).git, null, 'the session works in another folder');
  w.state.folder = copy.path;
  c.copy = { ...copy, branch: 'main' };
  assert.equal((await read()).git, null, 'the copy is on a branch Faber did not make');
  delete c.copy;
  assert.equal((await read()).gitUnavailable, 'no Git runner or active separate copy');
  c.area = 'chat';
  assert.equal((await look())?.ok, false);
});
