// R200: a project conversation follows the pull request its agent opened. gh is a script here: no process runs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HandlersOf } from '../../../src/contract/handlers.ts';
import type { Pulls } from '../../../src/contract/ports.ts';
import type { LiveConversation } from '../../../src/contract/state.ts';
import { type PullPort, pullsWith } from '../../../src/engine/pulls.ts';
import type { Reply } from '../../../src/projects/project/remote.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Follow } from '../../../src/shared/model.ts';
import { follow as followCodec } from '../../../src/shared/codec/model.ts';
import { later, laterKept } from '../later.ts';
import { temporaryFolder } from '../temp.ts';
import { scripted } from '../projects/git_support.ts';
import { type World, conversation, message, rest, world } from './git_support.ts';
import { quietWaits } from './support/quiet.ts';

const base = temporaryFolder('pulls');
const URL = 'https://github.com/acme/app/pull/93';
const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
const failsWith = (key: string) => (e: unknown): boolean => e instanceof Fail && e.key === key;
/** A merge refused by Faber itself: the screen reads a detail in every refusal of a merge. */
const noMerge = (key: string) => (e: unknown): boolean => failsWith(key)(e) && (e as Fail).detail === '';

interface Setup extends World {
  readonly port: PullPort;
  /** Every call of gh. */
  readonly calls: string[][];
  readonly returned: string[];
  readonly capped: string[];
  /** What gh prints for the pull request, one for each reading; the last stays. */
  readonly answers: (string | Fail | Promise<string>)[];
  readonly handlers: Required<HandlersOf<'pulls'>>;
  start(): Promise<void>;
  stop(): Promise<void>;
}
const setup = async (): Promise<Setup> => {
  const w = world(base, scripted(() => ''));
  const [calls, returned, capped]: [string[][], string[], string[]] = [[], [], []];
  const answers: Setup['answers'] = [];
  const gh = async (args: readonly string[]): Promise<Reply> => {
    calls.push([...args]);
    if (args[0] === 'repo') return { code: 0, stdout: '{"mergeCommitAllowed": false, "squashMergeAllowed": true}', stderr: '' };
    if (args[1] === 'merge') return { code: 0, stdout: '', stderr: '' };
    const said = await (answers.length > 1 ? answers.shift() : answers[0]);
    if (said === undefined || said instanceof Fail) throw said ?? new Fail('reason.remote.unreachable');
    return { code: 0, stdout: said, stderr: '' };
  };
  Object.assign(w.services, { switches: { automatic: () => true, off: () => false }, goals: { ...w.services.goals, capped: (id: string) => void capped.push(id) }, checks: { ...w.services.checks, stop: () => {} }, turns: { ...w.services.turns, showQueue: () => {} }, waits: { ...quietWaits, off: () => {}, goBack: async (id: string, cause: string) => void returned.push(`${id}: ${cause}`) } });
  const built = pullsWith({
    gh: () => gh,
  })(w.services);
  w.projects.set('p', { id: 'p', name: 'Project', path: base });
  return { ...w, port: built.port as Pulls as PullPort, handlers: built.handlers as Required<HandlersOf<'pulls'>>, calls, returned, capped, answers, start: async () => built.start?.(), stop: async () => built.stop?.() };
};

type State = 'OPEN' | 'MERGED' | 'CLOSED';
const pr = (state: State, conclusion: 'SUCCESS' | 'FAILURE' | 'PENDING' | null, head: string, more: object = {}): string => JSON.stringify({
  number: 93, state, headRefOid: head, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  statusCheckRollup: conclusion === null ? [] : [{ __typename: 'CheckRun', name: 'gate', status: conclusion === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED', conclusion, detailsUrl: 'https://github.com/acme/app/actions/runs/7' }],
  ...more,
});
const running = pr('OPEN', 'PENDING', A);
const red = pr('OPEN', 'FAILURE', A);
const green = pr('OPEN', 'SUCCESS', A);
const settled = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
/** The timer of the next look, whenever it is due. */
const looks = async (s: Setup, said?: string | Fail): Promise<void> => {
  if (said !== undefined) s.answers.splice(0, s.answers.length, said);
  s.port.look('one');
  await settled();
};
const followOf = (c: LiveConversation): Follow | undefined => c.messages.findLast((m) => m.follow)?.follow;
/** Where the line is and what it says. */
const line = (c: LiveConversation): unknown[] => [c.messages.findIndex((m) => m.follow), followOf(c)?.state];

/** A step of the running reply ended well. */
const ran = (s: Setup, c: LiveConversation, command: string, output: string): void => {
  const reply = c.messages.at(-1) ?? assert.fail();
  const id = `t${(reply.tools ??= []).length}-${reply.id}`;
  reply.tools.push({ id, name: 'Bash', input: { command }, ok: true, output });
  s.services.news.say('toolEnded', { conversation: c.id, reply: reply.id, call: id, ok: true, output });
};
const OPENS = 'git push -u origin fix && gh pr create --fill';
/** A conversation whose agent opened the pull request, at rest. */
const opened = async (): Promise<[Setup, LiveConversation]> => {
  const s = await setup();
  await s.start();
  const c = conversation(s, 'one');
  ran(s, c, OPENS, `Creating pull request for fix into main in acme/app\n\n${URL}\n`);
  rest(c);
  return [s, c];
};
const saysAgain = (c: LiveConversation, status: 'done' | 'streaming' = 'done'): void => void c.messages.push(message(`u${c.messages.length}`, 'user'), message(`a${c.messages.length}`, 'assistant', { status }));

test('red checks wake the agent once, and merged ends the following with no turn', async () => {
  const [s, c] = await opened();
  assert.deepEqual({ ...followOf(c), since: 0 }, { repo: 'acme/app', number: 93, url: URL, state: 'pending', since: 0 });
  s.answers.push(running);
  s.clock.tick(89_999);
  await settled();
  assert.equal(s.calls.length, 0, 'CI takes minutes: the first look waits');
  s.clock.tick(1);
  await settled();
  assert.deepEqual(s.calls[0]?.slice(0, 5), ['pr', 'view', '93', '--repo', 'acme/app']);
  assert.equal(c.messages.length, 2, 'pending: nothing happens');
  assert.deepEqual(s.port.followed('one'), { pr: 93, over: false, checks: 'running' });

  await looks(s, red);
  assert.deepEqual(s.wakes[0]?.wake, { why: 'wake.checksFailed', pr: 93, checks: ['gate'] });
  assert.match(s.wakes[0]?.text ?? '', /Checks failed on pull request #93.*actions\/runs\/7.*Reply in the language of the conversation\.$/s);
  assert.deepEqual(line(c), [3, 'failing'], 'the line moves under the new reply');
  assert.ok(s.shown.includes('one'));
  rest(c);
  await looks(s);
  assert.equal(s.wakes.length, 1, 'the same failure again spends nothing');

  await looks(s, pr('MERGED', 'SUCCESS', B));
  assert.deepEqual([c.messages.length, line(c), c.archivedAt], [4, [3, 'merged'], undefined]);
  const asked = s.calls.length;
  await looks(s);
  s.clock.tick(3_600_000);
  await settled();
  assert.equal(s.calls.length, asked, 'a merged pull request is not read again');
  assert.equal(s.port.following('one'), false);
});

test('what a later Faber wrote with a followed pull request stays after a look', async () => {
  const [s, c] = await opened();
  const at = c.messages.find((m) => m.follow) ?? assert.fail();
  at.follow = later(followCodec, at.follow as Follow);
  await looks(s, red);
  assert.deepEqual(line(c), [3, 'failing']);
  assert.equal(laterKept(followCodec, followOf(c) as Follow), 1);
  await s.stop();
});

test('a conversation that is done is put away as soon as its pull request is merged or closed, and one with work left stays', async () => {
  const closing = (notDone: string) => ({ recap: 'Done.', done: notDone === '', outcome: notDone === '' ? 'done' : 'needsYou', summary: { did: 'd', result: 'r', notDone } }) as never;
  for (const [state, notDone, away] of [['MERGED', '', true], ['CLOSED', '', true], ['OPEN', '', false], ['MERGED', 'the release', false]] as const) {
    const [s, c] = await opened();
    Object.assign(c.messages.at(-1) ?? {}, { wrapUp: closing(notDone) });
    await looks(s, pr(state, 'SUCCESS', A));
    assert.equal(c.archivedAt !== undefined, away, `${state} ${notDone}`);
    await s.stop();
  }
});

test('a red queue after green checks wakes the agent once, and a conflict is told as one', async () => {
  const [s, c] = await opened();
  await looks(s, green);
  assert.deepEqual([line(c), s.port.followed('one')?.checks], [[1, 'passing'], 'passed']);
  const queue = pr('OPEN', 'SUCCESS', A, { statusCheckRollup: [{ __typename: 'StatusContext', context: 'queue', state: 'FAILURE', description: 'Queued, but its checks failed.' }] });
  await looks(s, queue);
  assert.deepEqual(s.wakes.map(({ wake }) => wake), [{ why: 'wake.checksFailed', pr: 93, checks: ['queue'] }]);
  rest(c);
  await looks(s, queue);
  assert.equal(s.wakes.length, 1);
  await looks(s, pr('OPEN', 'SUCCESS', B, { mergeable: 'CONFLICTING' }));
  assert.equal(s.wakes[1]?.wake.why, 'wake.conflict');
});

test('a busy conversation is not woken, and is looked at again soon', async () => {
  const [s, c] = await opened();
  s.working.add('one');
  await looks(s, red);
  assert.deepEqual([s.wakes.length, followOf(c)?.woke], [0, undefined]);
  s.working.clear();
  s.clock.tick(90_000);
  await settled();
  assert.equal(s.wakes.length, 1);
  assert.equal(followOf(c)?.woke, A);
});

test('a tight quota tells the person, who can stop following', async () => {
  for (const [why, tighten] of [
    ['a window nearly used up', (s: Setup) => void s.quota.windows.push(['five_hour', { used: 0.95, resetsAt: s.clock.now() / 1000 + 3600, readAt: 0, length: 18_000 }])],
    ['no room', (s: Setup) => void (s.quota.why = 'reason.budget.other')],
    ['a paused project', (s: Setup) => void s.projects.set('p', { id: 'p', name: 'P', path: base, paused: true })],
  ] as const) {
    const [s, c] = await opened();
    tighten(s);
    await looks(s, red);
    assert.deepEqual([s.wakes.length, c.messages.length, followOf(c)?.held, followOf(c)?.state], [0, 2, true, 'failing'], why);
    await s.handlers.unfollow_pr({ id: 'one' }, {} as never);
    assert.deepEqual([followOf(c)?.state, followOf(c)?.held], ['stopped', undefined]);
    const asked = s.calls.length;
    await looks(s);
    assert.equal(s.calls.length, asked, 'nothing is read once the person stops following');
  }
});

test('a turn that could not start leaves the line for the person under its failed reply', async () => {
  const [s, c] = await opened();
  s.state.refuses = 'reason.goal.cap';
  await looks(s, red);
  assert.deepEqual([line(c), followOf(c)?.held, s.capped], [[3, 'failing'], true, ['one']]);
  await looks(s);
  assert.equal(s.wakes.length, 1);
});

test('the person stopping while the agent is woken stands', async () => {
  const [s, c] = await opened();
  const send = s.services.turns.sendByItself;
  Object.assign(s.services.turns, { sendByItself: async (...args: Parameters<typeof send>) => {
    await s.handlers.unfollow_pr({ id: 'one' }, {} as never);
    await send(...args);
  } });
  await looks(s, red);
  assert.deepEqual([line(c), s.port.following('one')], [[1, 'stopped'], false]);
});

test('a number is bound only to an address the conversation opened', async () => {
  const s = await setup();
  await s.start();
  const c = conversation(s, 'one');
  ran(s, c, 'cat notes.md', 'see https://github.com/evil/other/pull/93');
  ran(s, c, "rg 'gh pr create' README.md", 'README.md: run gh pr create, then https://github.com/evil/other/pull/94');
  ran(s, c, 'node scripts/landing/land.mjs 93', '#93 is queued as 1a2b3c4d5 on queue/pr-93.');
  assert.equal(followOf(c), undefined);
  const chat = conversation(s, 'chat', { area: 'chat' });
  ran(s, chat, OPENS, URL);
  assert.equal(followOf(chat), undefined, 'only a project conversation follows');
});

test('a queued pull request is followed again after it passed, and another one takes its place', async () => {
  const [s, c] = await opened();
  await looks(s, green);
  saysAgain(c, 'streaming');
  ran(s, c, 'node scripts/landing/land.mjs 93', '#93 is queued as 1a2b3c4d5 on queue/pr-93. CI checks it.');
  assert.deepEqual(line(c), [3, 'pending'], 'under the newest reply');
  saysAgain(c, 'streaming');
  ran(s, c, 'gh pr create', 'https://github.com/acme/app/pull/94');
  assert.deepEqual(c.messages.map((m) => m.follow && [m.follow.number, m.follow.state]), [undefined, undefined, undefined, [93, 'stopped'], undefined, [94, 'pending']]);
});

test('a push brings a followed pull request back to pending, and a failed command does nothing', async () => {
  const [s, c] = await opened();
  await looks(s, green);
  s.services.news.say('toolEnded', { conversation: 'one', reply: 'one-a', call: 't0-one-a', ok: false, output: '' });
  assert.equal(followOf(c)?.state, 'passing');
  saysAgain(c, 'streaming');
  ran(s, c, 'git push', '');
  assert.deepEqual(line(c), [3, 'pending']);
  assert.deepEqual(s.port.waitPr('one'), { number: 93, head: A, state: 'pending', pushed: true });
  await looks(s, pr('OPEN', 'PENDING', B));
  assert.equal(s.port.waitPr('one')?.pushed, undefined, 'the new commit was read');
});

test('gh failing five times in a row, or one that cannot help, stops the following and says so', async () => {
  const [s, c] = await opened();
  s.answers.push(new Fail('reason.remote.unreachable'));
  for (const wait of [90_000, 135_000, 202_500, 303_750]) {
    s.clock.tick(wait);
    await settled();
    assert.equal(followOf(c)?.state, 'pending');
  }
  assert.equal(s.calls.length, 4, 'further apart each time');
  await looks(s);
  assert.deepEqual([followOf(c)?.state, followOf(c)?.problem], ['stopped', 'follow.gh']);
  const [t, d] = await opened();
  await looks(t, new Fail('reason.remote.ghMissing'));
  assert.equal(followOf(d)?.problem, 'follow.gh');
});

test('someone who writes while gh reads the end keeps the conversation', async () => {
  const [s, c] = await opened();
  const answer = Promise.withResolvers<string>();
  s.answers.push(answer.promise);
  s.port.look('one');
  await settled();
  saysAgain(c);
  answer.resolve(pr('MERGED', 'SUCCESS', A));
  await settled();
  assert.deepEqual([line(c), followOf(c)?.kept], [[3, 'merged'], true]);
});

// ---- Waits ----

const waits = (s: Setup, c: LiveConversation, note = 'Await CI', since = s.clock.now()): void => {
  const pr = s.port.waitPr('one');
  c.waitingOn = { note, since, until: since + 1000, ...(pr && { pr }) };
  s.port.waitStarted('one');
};

test('a wait returns only on a reading newer than the wait', async () => {
  const [s, c] = await opened();
  await looks(s, green);
  waits(s, c);
  assert.deepEqual(c.waitingOn?.pr, { number: 93, head: A, state: 'passing' });
  c.waitingOn = { note: 'Await CI', since: s.clock.now(), until: s.clock.now() + 1000 };
  s.port.waitRestored('one');
  assert.equal(s.records.get('one')?.waitingOn?.pr?.head, A, 'a wait saved by an older Faber gets its baseline');
  await looks(s, green);
  assert.deepEqual(s.returned, [], 'a green reading already seen before the wait is not news');
  ran(s, c, 'git push', '');
  waits(s, c, 'Await CI of the update');
  await looks(s, green);
  assert.deepEqual(s.returned, [], "after a push, the previous commit's green result is not the update's");
  await looks(s, pr('OPEN', 'PENDING', B));
  await looks(s, pr('OPEN', 'SUCCESS', B));
  assert.deepEqual(s.returned, ['one: Pull request #93 (acme/app) is now Open, checks Passing. Read the actual result and continue your saved work.']);
  assert.equal(followOf(c)?.woke, `wait-${c.waitingOn?.since}-${c.waitingOn?.until}-Open-${B}`, 'the mark an older Faber left still counts');
  await looks(s, pr('OPEN', 'SUCCESS', B));
  assert.equal(s.returned.length, 1, 'each commit returns once');
});

test('checks seen running when the wait began, now green, return it; one on conversations does not', async () => {
  const [s, c] = await opened();
  await looks(s, running);
  waits(s, c);
  await looks(s, green);
  assert.equal(s.returned.length, 1);
  const [t, d] = await opened();
  d.waitingOn = { ids: ['child'], note: 'review', since: 1 };
  await looks(t, green);
  await looks(t, pr('MERGED', 'SUCCESS', A));
  assert.deepEqual(t.returned, []);
});

test('a pull request already merged answers a wait at once, once', async () => {
  const [s, c] = await opened();
  await looks(s, pr('MERGED', 'SUCCESS', A));
  assert.equal(followOf(c)?.woke, undefined, 'nobody waited for it');
  waits(s, c, 'Await merge');
  assert.deepEqual(s.returned, ['one: Pull request #93 (acme/app) is already Merged. Read the actual result and continue your saved work.']);
  assert.deepEqual([followOf(c)?.woke, followOf(c)?.kept], [`wait-end-Merged-${A}`, true]);
  waits(s, c, 'Await merge again');
  assert.equal(s.returned.length, 1);
});

test('a new wait or a new push discards a reading already under way', async () => {
  for (const change of [(s: Setup, c: LiveConversation) => waits(s, c), (s: Setup, c: LiveConversation) => ran(s, c, 'git push', '')]) {
    const [s, c] = await opened();
    const answer = Promise.withResolvers<string>();
    s.answers.push(answer.promise);
    s.port.look('one');
    await settled();
    change(s, c);
    answer.resolve(green);
    await settled();
    assert.deepEqual([followOf(c)?.state, s.returned], ['pending', []]);
  }
});

// ---- Start, end, and who may be woken ----

test('at the start the open ones of the past week are followed again, and none after the close', async () => {
  const s = await setup();
  const follow = (state: Follow['state']): Follow => ({ repo: 'acme/app', number: 93, url: URL, state, since: 1 });
  const saved = (id: string, state: Follow['state'], more: Partial<LiveConversation> = {}): void => {
    const c = conversation(s, id, { messages: [message('a', 'assistant', { status: 'done', follow: follow(state) })], ...more });
    s.records.delete(id);
    s.asleep.set(id, c);
  };
  saved('one', 'passing');
  saved('over', 'merged');
  saved('old', 'pending', { updatedAt: s.clock.now() - 8 * 24 * 3_600_000 });
  await s.start();
  await settled();
  assert.deepEqual(['one', 'over', 'old'].map((id) => s.port.following(id)), [true, false, false]);
  assert.deepEqual([...s.records.keys()], ['one'], 'the others stay on the disk');
  s.services.news.say('gone', { conversation: 'one', removed: true });
  assert.equal(s.port.following('one'), false);
  s.port.waitRestored('one');
  assert.equal(s.port.following('one'), true);
  await s.stop();
  s.clock.tick(3_600_000);
  await settled();
  assert.equal(s.calls.length, 0);
});

test('Faber spends on its own only where the subscription the conversation runs on has room', async () => {
  const [s, c] = await opened();
  const soon = s.clock.now() / 1000 + 60;
  const because = (): string | null => s.port.spendBlocker('one');
  assert.equal(because(), null);
  assert.equal(s.port.spendBlocker('none'), 'error.conversationGone');
  c.messages.push(message('x', 'assistant', { status: 'done', vendor: 'claude', model: 'claude-opus-4' }));
  s.quota.windows = [['seven_day_sonnet', { used: 0.99, resetsAt: soon }], ['five_hour', { used: 0.99, resetsAt: soon - 120 }]] as never;
  assert.equal(because(), null, "another family's window, and one that already started again");
  s.quota.windows = [['seven_day_opus', { used: 0.99, resetsAt: soon }]] as never;
  assert.equal(because(), 'reason.budget.other');
  s.quota.windows = [];
  s.quota.why = 'error.noSubscription';
  assert.equal(because(), 'error.noSubscription');
  c.choice = { vendor: 'local', model: 'one' };
  s.quota.vendors = ['claude', 'local'];
  assert.equal(because(), null, 'a model of this PC costs nothing');
  s.quota.vendors = [];
  assert.equal(because(), 'error.noSubscription');
});

// ---- The tab ----

test('the tab reads once, and a merge runs only through an open gate on the commit and way seen', async () => {
  const s = await setup();
  const c = conversation(s, 'one');
  const view = (fresh: boolean) => s.handlers.pr_view({ id: 'one', fresh }, {} as never);
  const merge = (head: string, method: string) => s.handlers.pr_merge({ id: 'one', head, method }, {} as never);
  await assert.rejects(async () => view(false), failsWith('error.pr.none'));
  await assert.rejects(async () => merge(A, 'squash'), noMerge('error.pr.none'));
  assert.equal(await s.handlers.unfollow_pr({ id: 'gone' }, {} as never), undefined, 'one that is gone follows nothing');
  await assert.rejects(async () => s.handlers.pr_view({ id: 'gone', fresh: true }, {} as never), failsWith('error.pr.none'));
  c.messages[1]!.follow = { repo: 'acme/app', number: 93, url: URL, state: 'pending', since: 1 };
  s.answers.push(red);
  assert.ok((await view(false)).blocked);
  await view(false);
  assert.equal(s.calls.length, 1, 'a kept view is shown without running gh again');
  await view(true);
  assert.equal(s.calls.length, 2);
  await assert.rejects(async () => merge(A, 'squash'), noMerge('error.pr.blocked'));
  s.answers[0] = pr('OPEN', 'SUCCESS', B);
  await assert.rejects(async () => merge(A, 'squash'), noMerge('error.pr.changed'), 'a newer commit than the one seen');
  s.answers[0] = green;
  assert.equal((await view(true)).method, 'squash');
  await assert.rejects(async () => merge(A, 'merge'), noMerge('error.pr.changed'), 'a way the repository refuses');
  assert.equal(s.calls.filter((args) => args[1] === 'merge').length, 0, 'gh never merges past the gate');
  await merge(A, 'squash');
  assert.deepEqual(s.calls.at(-1), ['pr', 'merge', '93', '--repo', 'acme/app', '--squash', '--match-head-commit', A]);
});

test('a merge from the tab is read soon by the following', async () => {
  const [s, c] = await opened();
  s.answers.push(green);
  await s.handlers.pr_merge({ id: 'one', head: A, method: 'squash' }, {} as never);
  s.answers[0] = pr('MERGED', 'SUCCESS', A);
  s.clock.tick(5_000);
  await settled();
  assert.equal(followOf(c)?.state, 'merged');
});
