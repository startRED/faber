// What stands beside the helpers: the review before "done", the questions on the side, the two judges of a comparison, and the
// one notice when a leading agent's job ends.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import { snap } from '../../../src/core/budget.ts';
import { newMessage } from '../../../src/core/model.ts';
import { PROFILES } from '../../../src/core/route.ts';
import { projectLimits } from '../../../src/engine/project_guard.ts';
import { carried, recordOf } from '../../../src/engine/aside.ts';
import { asker } from '../../../src/engine/sessions/ask.ts';
import { judgesOf } from '../../../src/engine/creative_judges.ts';
import { excerpt, inFull, instruction, notesText, reviewersFor } from '../../../src/engine/review.ts';
import type { Aside } from '../../../src/shared/engine.ts';
import type { Message, Vendor, WrapUp } from '../../../src/shared/model.ts';
import type { ChangePatch, FileChange } from '../../../src/shared/projects.ts';
import { scripted } from '../projects/git_support.ts';
import { keyOf, settled, until } from './support/desk.ts';
import { type CrewDesk, crewDesk, type CrewOptions, realRouting } from './support/helpers.ts';

// ---- What a reviewer reads ----

const changed = (path: string): FileChange => ({ path, added: 1, removed: 0, binary: false, countsKnown: true, tooLarge: false, status: 'modified' });
const patch = (text: string): ChangePatch => ({ text, tooLarge: false, binary: false });

test('reviewers read what the author names first, and still see the other paths', async () => {
  const reads: string[] = [];
  const text = await excerpt(['a', 'b', 'c', 'd', 'z'].map(changed), false, ['z', 'unlisted'], async (path) => (reads.push(path), patch(path.repeat(12_000))));
  assert.equal(reads[0], 'z');
  assert.ok(!reads.includes('unlisted') && !text.includes('unlisted'), 'only what the change scan found is read');
  assert.ok(text.includes('Also changed, read in the folder: d'));
});

test('an incomplete scan keeps the paths the author named, without reading them', async () => {
  const none = await excerpt([], true, ['z', 'z', 'a'], async () => assert.fail('no file was found'));
  assert.ok(none.includes('The change scan was incomplete') && none.includes('Author-reported paths to check: z, a\n'));
  const one = await excerpt([changed('a')], true, ['z', 'z', 'a'], async (path) => (assert.equal(path, 'a'), patch('real patch')));
  assert.ok(one.includes('--- a\nreal patch') && one.includes('Author-reported paths to check: z\n'));
});

test('the excerpt counts bytes and leaves room to say what is missing', async () => {
  const files = ['a'.repeat(100), 'b', 'c', 'd', ...Array.from({ length: 100 }, (_, i) => `${i}-${'e'.repeat(100)}`)].map(changed);
  const text = await excerpt(files, true, [], async () => patch('🙂界'.repeat(12_000)));
  assert.ok(Buffer.byteLength(text) <= 40_000);
  const body = Buffer.byteLength(text.split('\n')[1] ?? '');
  assert.ok(body <= 12_000 && body >= 12_000 - 3);
  for (const words of ['[cut: read the rest in the folder]', 'Also changed, read in the folder:', 'More paths omitted', 'The change scan was incomplete']) assert.ok(text.includes(words), words);
});

test('a reviewer that cannot run git gets every change in full when the excerpt leaves some out', async () => {
  const files = ['a', 'b', 'c', 'd', 'e'].map(changed);
  const read = async (path: string): Promise<ChangePatch> => patch(`-${path.repeat(12_000)}`);
  const shown = await excerpt(files, false, [], read);
  assert.ok(shown.includes('[cut: read the rest in the folder]'));
  const whole = await inFull(files, false, shown, read);
  for (const { path } of files) assert.ok(whole?.includes(`--- ${path}\n-${path.repeat(12_000)}\n`), path);
  const small = async (): Promise<ChangePatch> => patch('-one\n+two');
  assert.equal(await inFull(files, false, await excerpt(files, false, [], small), small), null, 'an excerpt that holds it all needs no file');
  const huge = await inFull(files, true, '', async () => patch('x'.repeat(900_000)));
  assert.ok(huge?.startsWith('[the change scan was incomplete') && huge.endsWith('Also changed, not in this file: c, d, e\n') && Buffer.byteLength(huge) <= 2_000_000);
  const many = Array.from({ length: 202 }, (_, i) => changed(`f${i}`));
  assert.ok((await inFull(many, false, '', small))?.endsWith('Also changed, not in this file: f200, f201\n'));
});

test('who did not write reviews first, and a fresh sceptic of the writer second', () => {
  assert.deepEqual(reviewersFor('crossMaker', 'codex', ['claude']), [['claude', 'defects'], ['codex', 'skeptic']]);
  assert.deepEqual(reviewersFor('crossMaker', 'codex', []), [['codex', 'defects'], ['codex', 'skeptic']]);
  assert.deepEqual(reviewersFor('crossMaker', 'gemini', ['claude', 'codex']), [['claude', 'defects'], ['codex', 'skeptic']]);
  assert.deepEqual(reviewersFor('crossMaker', 'local', ['claude']), [['claude', 'defects'], ['claude', 'skeptic']]);
  assert.deepEqual(reviewersFor('none', 'codex', ['claude']), []);
  assert.deepEqual(reviewersFor('single', 'codex', ['claude']), [['claude', 'defects']]);
  assert.deepEqual(reviewersFor('single', 'codex', []), [['codex', 'skeptic']]);
});

test('the agent reads the gravest note first, and what to do next', () => {
  const note = (severity: 'P0' | 'P3', what: string, evidence?: string) => ({ line: 2, file: 'a.ts', at: 3, what, should: 'x', severity, ...(evidence ? { evidence } : {}) }) as never;
  const text = notesText([note('P3', 'small', 'seen'), note('P0', 'grave', 'seen'), note('P0', 'claimed')]);
  assert.ok(text.indexOf('grave') < text.indexOf('small') && !text.includes('claimed'));
  assert.match(text, /Notes without evidence: 1/);
  assert.match(instruction('fix'), /call review again/);
  assert.match(instruction('revert'), /put back your edits/);
});

// ---- A review ----

const asksReview = (d: CrewDesk, id: string, call: string, input: unknown = { request: 'All done.', files: ['a.ts'] }): void => {
  d.says(id, { type: 'tool', id: call, name: 'Review', input });
  d.says(id, { type: 'reviewCall', id: call, input });
};
const verdict = (lines: readonly number[], rows: readonly unknown[] = []): string => JSON.stringify({ lines, rows });
const ROW = { line: 2, file: 'a.ts', at: 7, what: 'The limit is off by one', should: 'use <=', evidence: 'i < n', severity: 'P1' };
const ROWS = [ROW, { ...ROW, line: 3, at: 9, what: 'The path is not checked' }];
const reviewed = async (d: CrewDesk, id: string, call = 'rev') => {
  const before = d.opened.length;
  asksReview(d, id, call);
  await until(() => d.opened.length === before + 2);
  return d.opened.slice(before);
};

test('a reviewer close to its time limit is asked for its verdict, never for a report', async (t) => {
  const d = await crewDesk(t);
  d.around.vendors = ['claude', 'codex'];
  const { id } = await d.crew(0);
  const [first] = await reviewed(d, id);
  first?.says({ type: 'turnStarted' });
  await d.pass(25 * 60_000);
  assert.deepEqual(first?.notes.map(([, text]) => /ends this review[^]*in exactly the form you were asked for/.test(text)), [true]);
});

test('two reviewers only read, and their word goes back once both answered', async (t) => {
  const d = await crewDesk(t);
  d.around.vendors = ['claude', 'codex'];
  const { id } = await d.crew(0);
  const [first, second] = await reviewed(d, id);
  assert.deepEqual([first?.vendor, second?.vendor], ['codex', 'claude']);
  for (const one of [first, second]) {
    assert.equal(one?.start.launch.permissions, 'plan');
    assert.match(one?.sent[0] ?? '', /a\.ts/);
  }
  assert.deepEqual(d.tools.asked.map((a) => [a.helper, a.job]), [['reviewer', 'review'], ['reviewer', 'review']]);
  asksReview(d, id, 'again');
  assert.match(d.replies()[0]?.join(' ') ?? '', /^again false A review of this conversation is already running/);
  first?.report(verdict([5, 1, 1, 5, 5], ROWS));
  await settled();
  assert.equal(d.replies().length, 1);
  second?.report(verdict([5, 1, 1, 5, 5], ROWS));
  await until(() => d.replies().length === 2);
  const [call, ok, text] = d.replies()[1] ?? [];
  assert.deepEqual([call, ok], ['rev', true]);
  assert.match(text ?? '', /Score: \d+ out of 25/);
  assert.match(text ?? '', /Agreed, fix: Correct, a\.ts:7: The limit is off by one/);
  assert.match(text ?? '', /Next: fix the rows marked Agreed/);
  const review = d.lastOf(id).review;
  assert.deepEqual([review?.rounds.length, review?.rounds[0]?.call, review?.stop], [1, 'rev', undefined]);
  assert.deepEqual(d.cameBack(id), [], "a reviewer's words are not a helper's report");
});

test('the same call id in two conversations is two reviews, each with its own answer', async (t) => {
  const d = await crewDesk(t);
  d.around.vendors = ['claude', 'codex'];
  const [one, two] = [await d.crew(0), await d.crew(0)];
  const reviewers = [...(await reviewed(d, one.id)), ...(await reviewed(d, two.id))];
  assert.equal(new Set(reviewers).size, 4);
  for (const reviewer of reviewers) reviewer?.report(verdict([5, 1, 1, 5, 5], ROWS));
  await until(() => d.replies().length === 2);
  assert.deepEqual(d.replies().map(([call, ok]) => [call, ok]), [['rev', true], ['rev', true]]);
  for (const { id } of [one, two]) assert.equal(d.lastOf(id).review?.rounds.length, 1);
});

test('a review holds no place in the limit of the project', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.working('project', { startedBy: undefined });
  const limits = projectLimits(d.s);
  await limits.setLimits('p', { maxConcurrent: 1 });
  asksReview(d, id, 'r0');
  await until(() => d.opened.length > 0);
  assert.ok(d.atWork(id).length > 0);
  assert.equal(limits.admit('p', 'childConversation'), null);
});

test('one reviewer without an answer is named, and none ends the review', async (t) => {
  const d = await crewDesk(t);
  d.around.vendors = ['claude', 'codex'];
  const { id } = await d.crew(0);
  const [first, second] = await reviewed(d, id);
  first?.says({ type: 'writerExit', confirmed: true });
  second?.report(verdict([5, 5, 5, 5, 5]));
  await until(() => d.replies().length === 1);
  assert.match(d.replies()[0]?.[2] ?? '', /Only one reviewer answered/);
  assert.match(d.replies()[0]?.[2] ?? '', /Reviewers left out: codex 1/);
  const other = (await d.working('project')).id;
  const pair = await reviewed(d, other);
  for (const one of pair) one.report('No JSON here.');
  await until(() => d.replies().length === 2);
  assert.match(d.replies()[1]?.[2] ?? '', /Next: stop reviewing \(the reviewers gave no valid answer\)/);
  assert.equal(d.lastOf(other).review?.stop, 'review.stop.invalid');
  asksReview(d, other, 'more');
  assert.match(d.replies()[2]?.[2] ?? '', /Next: stop/, 'the same reply is not reviewed again');
});

test('one reply reviews each change it lands, and the same change no more than its rounds', async (t) => {
  const d = await crewDesk(t);
  d.around.vendors = ['claude', 'codex'];
  const { id } = await d.crew(0);
  for (const one of await reviewed(d, id)) one.report(verdict([5, 5, 5, 5, 5]));
  await until(() => d.replies().length === 1);
  assert.equal(d.lastOf(id).review?.stop, 'review.stop.target');
  asksReview(d, id, 'same', { request: 'Again.', files: ['A.ts', 'b.ts'] });
  assert.match(d.replies()[1]?.[2] ?? '', /reviewed in this reply already[^]*Next: stop reviewing \(target\)/);
  asksReview(d, id, 'new', { request: 'Another change.', files: ['c.ts', 'd.ts', 'a.ts'] });
  await until(() => d.opened.length === 4);
  for (const one of d.opened.slice(2)) one.report(verdict([5, 1, 1, 5, 5], ROWS));
  await until(() => d.replies().length === 3);
  assert.match(d.replies()[2]?.[2] ?? '', /Next: fix the rows marked Agreed/, 'judged by itself, not against the first change');
  assert.deepEqual([d.lastOf(id).review?.rounds.length, d.lastOf(id).review?.stop], [2, undefined]);
});

test('a review starts beside a helper that only reads', async (t) => {
  const d = await crewDesk(t);
  d.around.vendors = ['claude', 'codex'];
  const { id } = await d.crew(0);
  await d.hire(id, 'h0', { ...(d.piece(0) as object), job: 'read' });
  assert.equal((await reviewed(d, id)).length, 2);
});

test('a reviewer the agent calls itself gets the change in a file when it can run no command', async (t) => {
  for (const lead of ['codex', 'claude'] as const) {
    let folder = '';
    const copies = () => ({ port: { ready: async () => null, guarded: () => null, folder: () => folder, storage: () => null } });
    const d: CrewDesk = await crewDesk(t, { vendor: lead, replaced: { copies } as never });
    d.around.vendors = ['claude', 'codex'];
    folder = await d.s.projects.folder('p');
    const { id } = await d.crew(0, { copy: { path: folder, branch: 'faber/x', root: folder, base: 'refs/heads/main' } });
    writeFileSync(join(folder, 'new.ts'), 'hello');
    Object.assign(d.s, { git: Object.assign(scripted((args) => {
      if (args[0] === 'rev-parse') return `${'1'.repeat(40)}\n`;
      if (args.includes('--others')) return 'new.ts\0';
      if (args.includes('--no-index')) return '@@ -0,0 +1 @@\n+hello\n';
      return '';
    }), { missing: () => false }) });
    const { sent, vendor } = await d.hire(id, 'h0', { ...(d.piece(0) as object), job: 'review' });
    assert.notEqual(vendor, lead);
    const file = /to (\.faber\/verify\/changes-\S+?)\. It may/.exec(sent[0] ?? '')?.[1];
    if (vendor === 'codex') assert.equal(file, undefined, 'it reads the change with git');
    else assert.match(readFileSync(join(folder, file ?? 'none'), 'utf8'), /--- new\.ts\n[^]*\+hello/);
  }
});

test('a stopped turn has no review, and what it cannot review it says', async (t) => {
  const d = await crewDesk(t);
  d.around.vendors = ['claude', 'codex'];
  const { id } = await d.crew(0);
  const pair = await reviewed(d, id);
  d.s.helpers.stop(id);
  assert.ok(pair.every((one) => one.closed));
  assert.equal(d.lastOf(id).review, undefined);
  await settled();
  assert.deepEqual(d.cameBack(id), [], 'no reply is paid for what a cut reviewer had written');
  const helper = await d.hire(id, 'h0', d.piece(0));
  asksReview(d, id, 'early');
  assert.match(d.replies().at(-1)?.join(' ') ?? '', /^early false The review did not start: .+ can still change files/, 'the work it would review is still changing');
  helper.report();
  asksReview(d, id, 'r1', { files: [] });
  asksReview(d, id, 'r2', { request: 'Done', files: 'a.ts' });
  const chat = (await d.working('chat')).id;
  asksReview(d, chat, 'r3');
  assert.deepEqual(d.replies().filter(([call]) => call.startsWith('r') && call !== 'rev').map(([, , text]) => text.split('. ')[0]), [
    'The review did not start: `request` is missing', 'The review did not start: `files` must be a list of paths inside the project.', 'Next: stop (unavailable)',
  ]);
});

// ---- Questions on the side ----

const sideDesk = async (t: Parameters<typeof crewDesk>[0], options: CrewOptions = {}) => {
  const d = await crewDesk(t, options);
  d.around.vendors = ['claude', 'codex'];
  const answer = (id: string, text: string, vendor: Vendor): Message => ({ ...newMessage(id, 'assistant', text, 2), vendor, status: 'done' });
  const talk = (vendor: Vendor, more = {}): string => d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor }, messages: [newMessage('q1', 'user', 'Fix the parser.', 1), answer('r1', 'It is fixed.', vendor)], ...more }).id;
  const ask = (id: string, question: string): Promise<string> => d.call('ask_aside', { id, question }) as Promise<string>;
  const thread = (id: string): Promise<Aside[]> => d.call('asides', { id }) as Promise<Aside[]>;
  return { d, talk, ask, thread };
};

test('a side question is refused while its chat moves', async (t) => {
  const { d, ask } = await sideDesk(t);
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'codex' } });
  const over = d.s.turns.moving(id);
  try {
    assert.equal(await keyOf(ask(id, 'What changed?')), 'error.moveChat.busy');
    assert.equal(d.opened.length, 0);
  } finally {
    over();
  }
});

test('a move checks for a side question again before writing', async (t) => {
  const { d } = await sideDesk(t);
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'codex' } });
  d.s.store.archive.nextGeneration = () => 1;
  d.s.store.moveChatToProject = async (_chat, _generation, ready) => {
    t.mock.method(d.s.helpers, 'asking', () => true);
    await ready?.();
    return true;
  };
  assert.equal(await keyOf(d.call('move_to_project', { id, projectId: 'p' })), 'error.moveChat.busy');
  assert.equal(d.s.conversations.get(id)?.area, 'chat');
});

test('a question on the side reads the record, changes nothing and stays out of the conversation', async (t) => {
  const { d, talk, ask, thread } = await sideDesk(t);
  const id = talk('codex');
  const { asking } = d.s.helpers;
  assert.equal(asking(id), false);
  const asked = ask(id, ' What was wrong? ');
  await Promise.resolve();
  assert.equal(asking(id), true, 'its folder is taken while it opens');
  await asked;
  assert.deepEqual([asking(id), asking('other')], [true, false]);
  const [side] = d.opened;
  assert.deepEqual([side?.vendor, side?.start.launch.permissions, side?.start.launch.helper, side?.start.launch.effort], ['codex', 'isolated', 'aside', 'low']);
  assert.match(side?.sent[0] ?? '', /Faber's record of the conversation so far:[^]*It is fixed\.[^]*Question: What was wrong\?/);
  assert.equal(await keyOf(ask(id, 'Another?')), 'error.aside.busy');
  side?.says({ type: 'text', text: 'Let me look.' });
  side?.says({ type: 'break', finalAnswer: true });
  side?.says({ type: 'text', text: 'The limit.' });
  side?.done(0.02);
  assert.equal(asking(id), false);
  const [turn] = await thread(id);
  assert.deepEqual([turn?.question, turn?.answer, turn?.state], ['What was wrong?', 'The limit.', 'done']);
  assert.equal(side?.closed, true);
  assert.equal(d.tools.released, 1);
  assert.equal(d.s.conversations.get(id)?.messages.length, 2);
  assert.equal(d.s.turns.current(id), undefined);
  await settled();
  assert.equal((d.kept.side.get(id) as Aside[]).length, 1);
  await ask(id, 'And that one?');
  assert.match(d.opened[1]?.sent[0] ?? '', /Earlier in this side chat[^]*Answer: The limit\./);
});

test('a conversation nobody looks at stays in memory while a question on its side or its helper is at work, and leaves after', async (t) => {
  const { d, talk, ask, thread } = await sideDesk(t);
  // Longer than the person's last message keeps a conversation, shorter than a helper may work.
  const aWhile = async () => {
    for (let at = 0; at < 5; at += 1) (d.clock.tick(5 * 60_000), await settled());
  };
  const asked = talk('codex');
  await ask(asked, 'What was wrong?');
  await aWhile();
  d.opened[0]?.says({ type: 'text', text: 'The limit.' });
  d.opened[0]?.done(0.02);
  assert.deepEqual((await thread(asked)).map((one) => [one.answer, one.state]), [['The limit.', 'done']]);

  // Archived, with its own CLI closed: no list of what runs names it any more.
  const { id: lead } = await d.working('project');
  const helper = await d.hire(lead, 'h0', d.piece(0));
  d.done(lead);
  await settled();
  await d.s.conversations.archive(lead, true);
  d.live.delete(lead);
  await aWhile();
  assert.equal(helper.closed, false);
  // Told by now that its time is almost up.
  helper.says({ type: 'injected', tag: helper.notes[0]?.[0] ?? '' });
  helper.report();
  await settled();
  assert.deepEqual([d.tool(lead, 'h0')?.ok, d.tool(lead, 'h0')?.output], [true, 'Changed the file; check passed.']);
  const c = d.s.conversations.get(lead);
  assert.ok(c?.archivedAt !== undefined, 'its report brings nothing back from the archive');
  assert.deepEqual([d.cameBack(lead), d.s.turns.current(lead)], [[], undefined]);
  await aWhile();
  assert.deepEqual([d.s.conversations.get(asked), d.s.conversations.get(lead)], [undefined, undefined]);
});

test('a question on the side is in flight from its sending until its cost is counted, however it ends', async (t) => {
  for (const end of ['done', 'stopped', 'dead'] as const) {
    const { d, talk, ask } = await sideDesk(t);
    const said: string[] = [];
    Object.assign(d.s.routing, { paying: (vendor: Vendor) => (said.push(`asked ${vendor}`), () => said.push('over')), spent: ({ part }: { part: string }) => said.push(part) });
    const asked = await ask(talk('codex'), 'What was wrong?');
    assert.deepEqual(said, ['asked codex']);
    if (end === 'done') d.opened[0]?.done(0.02);
    else if (end === 'stopped') await d.call('stop_aside', { asideId: asked });
    else d.opened[0]?.says({ type: 'writerExit', confirmed: true });
    assert.deepEqual(said, ['asked codex', 'aside', 'over'], end);
  }
});

test('on Claude Code it goes on from a copy of the session', async (t) => {
  const { d, talk, ask } = await sideDesk(t);
  const id = talk('claude', { sessions: { claude: 'native-1' } });
  await ask(id, 'What was wrong?');
  const launch = d.opened[0]?.start.launch;
  assert.ok(launch?.resume);
  assert.equal(launch?.instructions, undefined);
  assert.doesNotMatch(d.opened[0]?.sent[0] ?? '', /Faber's record/);
});

test('who cannot answer on the side says so before anything starts', async (t) => {
  const { d, talk, ask } = await sideDesk(t);
  assert.equal(await keyOf(ask(talk('codex'), '  ')), 'error.aside.empty');
  assert.equal(await keyOf(ask(talk('local'), 'Hi?')), 'error.aside.local');
  assert.equal(await keyOf(ask(talk('gemini'), 'Hi?')), 'error.aside.unsupported');
  assert.equal(await keyOf(ask(d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } }).id, 'Hi?')), 'error.aside.none');
  d.around.snaps.codex = snap({ billing: 'unknown' });
  assert.equal(await keyOf(ask(talk('codex'), 'Hi?')), 'error.billedPerUse');
  assert.equal(d.opened.length, 0);
  // The account changed while the tools were made ready: they are let go.
  d.around.snaps.codex = snap({ billing: 'subscription' });
  d.tools.ready = async () => void (d.around.snaps.codex = snap({ billing: 'unknown' }));
  assert.equal(await keyOf(ask(talk('codex'), 'Hi?')), 'error.billedPerUse');
  assert.deepEqual([d.opened.length, d.tools.asked.length, d.tools.released], [0, 1, 1]);
});

test('the processes of a helper and of a question count as Faber\'s until they are over', async (t) => {
  const { d, talk, ask } = await sideDesk(t);
  let owned = 0;
  Object.assign(d.s.sessions, { owns: () => ((owned += 1), () => void (owned -= 1)) });
  await ask(talk('codex'), 'Hi?');
  const { team: [h0] } = await d.crew(1);
  assert.equal(owned, 2);
  d.opened[0]?.done();
  h0?.report();
  assert.equal(owned, 0);
});

test('a question stops when the person, the account or its process says so', async (t) => {
  const { d, talk, ask, thread } = await sideDesk(t);
  const id = talk('codex');
  const aside = await ask(id, 'One?');
  await d.call('stop_aside', { asideId: aside });
  await ask(id, 'Two?');
  d.around.snaps.codex = snap({ billing: 'subscription', overageActive: true });
  d.s.news.say('quota', { vendor: 'codex' } as never);
  d.around.snaps.codex = snap({ billing: 'subscription' });
  await ask(id, 'Three?');
  d.opened[2]?.says({ type: 'writerExit', confirmed: true } as EngineEvent);
  assert.deepEqual((await thread(id)).map((a) => [a.state, a.error]), [['stopped', null], ['failed', 'error.quotaOut'], ['failed', 'error.aside.failed']]);
  assert.ok(d.opened.every((one) => one.closed));
  await ask(id, 'Four?');
  await d.call('clear_asides', { id });
  assert.deepEqual([await thread(id), d.opened[3]?.closed, d.kept.side.get(id)], [[], true, []]);
});

test('a clear in flight cannot restore a deleted side thread', async (t) => {
  const { d, talk } = await sideDesk(t);
  const id = talk('codex');
  const read = Promise.withResolvers<Aside[]>();
  const sideChat = t.mock.fn(() => read.promise);
  Object.assign(d.s.store, { sideChat });
  const clearing = d.call('clear_asides', { id });
  await until(() => sideChat.mock.callCount() > 0);
  d.s.news.say('gone', { conversation: id, removed: true });
  read.resolve([]);
  await clearing;
  assert.equal(d.kept.side.has(id), false);
  assert.equal(d.told.some((event) => event.type === 'asides'), false);
});

test('clearing stops a question opened during the first thread read', async (t) => {
  const { d, talk, ask, thread } = await sideDesk(t);
  const id = talk('codex');
  const read = Promise.withResolvers<Aside[]>();
  let first = true;
  Object.assign(d.s.store, { sideChat: async () => first ? ((first = false), read.promise) : [] });
  const clearing = d.call('clear_asides', { id });
  await until(() => !first);
  await ask(id, 'One?');
  read.resolve([]);
  await clearing;
  assert.deepEqual([d.opened[0]?.closed, await thread(id)], [true, []]);
});

test('paid credit that goes away ends a question of that AI, and only of it', async (t) => {
  const { d, talk, ask, thread } = await sideDesk(t, { replaced: { routing: realRouting } });
  for (const vendor of ['claude', 'codex'] as const) d.s.routing.signals(vendor, { billing: 'subscription', creditBalance: 100 });
  const id = talk('codex');
  await ask(id, 'One?');
  d.s.routing.signals('claude', { creditBalance: 90 });
  assert.equal((await thread(id))[0]?.state, 'running');
  d.s.routing.signals('codex', { creditBalance: 90 });
  assert.deepEqual((await thread(id)).map((a) => [a.state, a.error]), [['failed', 'error.quotaOut']]);
  assert.equal(d.opened[0]?.closed, true);
});

test('a question still being prepared opens nothing once its thread is cleared, its conversation goes or Faber closes', async (t) => {
  const { d, talk, ask, thread } = await sideDesk(t);
  for (const [name, close] of [
    ['cleared', (id: string) => d.call('clear_asides', { id })],
    ['deleted', (id: string) => d.s.news.say('gone', { conversation: id, removed: true })],
    ['closing', () => d.engine.stop()],
  ] as const) {
    const id = talk('codex');
    let go = (): void => {};
    const before = d.tools.asked.length;
    d.tools.ready = () => new Promise((ready) => void (go = ready));
    const asked = keyOf(ask(id, 'One?'));
    await until(() => d.tools.asked.length > before);
    await close(id);
    go();
    assert.equal(await asked, 'ok', name);
    assert.deepEqual([d.opened.length, await thread(id), d.tools.released], [0, [], d.tools.asked.length], name);
  }
});

test('the side thread carries its last answered turns, and the record its end', () => {
  const turn = (n: number, state: Aside['state'] = 'done'): Aside => ({ id: `${n}`, question: `q${n}`, answer: `a${n}`, vendor: 'codex', model: 'm', state, error: null });
  const text = carried([turn(0), turn(1), turn(2, 'failed'), ...[3, 4, 5, 6, 7].map((n) => turn(n))]);
  assert.ok(!text.includes('q0') && !text.includes('q2') && text.includes('q1') && text.includes('a7'));
  assert.equal(carried([turn(1, 'stopped')]), '');
  assert.match(recordOf([newMessage('q', 'user', 'Hello there', 1)]), /Hello there/);
});

// ---- The judges ----

test('two judges are two models, of two makers when both may work', () => {
  const two = judgesOf(PROFILES, false);
  assert.deepEqual(two?.map((p) => p.vendor), ['claude', 'codex']);
  for (const vendor of ['claude', 'codex'] as const) {
    const only = PROFILES.filter((p) => p.vendor === vendor);
    const picked = judgesOf(only, false);
    assert.ok(picked && picked[0].vendor === picked[1].vendor && picked[0].model !== picked[1].model);
    assert.equal(judgesOf(only.filter((p) => p.model === picked[0].model), false), null);
  }
  assert.equal(judgesOf([], false), null);
});

const COMPARISON = { request: 'Synthetic headline', rubric: 'Clarity', first: 'First', second: 'Second' };
type Asked = { vendor: Vendor; text: string; conversation?: string; part: string; stop?: AbortSignal };
const judging = async (t: Parameters<typeof crewDesk>[0], says: (asked: Asked) => Promise<string | null>) => {
  const d = await crewDesk(t);
  const asked: Asked[] = [];
  d.s.sessions.ask = (one) => new Promise((resolve) => {
    const send = () => {
      asked.push(one);
      resolve(says(one));
    };
    if (one.dispatch) one.dispatch(send, () => true);
    else send();
  });
  const { id, turn } = await d.working('project');
  const got: [boolean, string][] = [];
  const judge = (input: unknown = COMPARISON): Promise<unknown> => Promise.resolve(d.engine.tools.CreativeJudge?.(turn, { id: 'comparison', input } as never, ((ok: boolean, text: string) => void got.push([ok, text])) as never));
  return { d, id, asked, got, judge };
};
for (const interruption of ['Stop', 'peer failure'])
  test(`neither judge receives drafts on ${interruption} during open`, async (t) => {
    const { d, id, judge, got } = await judging(t, async () => null);
    d.s.sessions.ask = asker(d.s, async () => {}, () => {
      if (d.opened.length === 2) {
        if (interruption === 'Stop') d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true));
        else d.opened[0]!.says({ type: 'error', message: 'closed', fatal: true });
      }
      return () => {};
    }, 1000).ask;
    const work = judge();
    await settled();
    assert.deepEqual(d.opened.map((one) => [one.sent, one.closed]), [[[], true], [[], true]]);
    await work;
    assert.deepEqual(got.map(([ok]) => ok), interruption === 'Stop' ? [] : [false]);
  });

test('neither judge receives drafts if the second session cannot open', async (t) => {
  const { d, judge, got } = await judging(t, async () => null);
  Object.assign(d.s.drivers.codex, { open: () => { throw new Error('unavailable'); } });
  d.s.sessions.ask = asker(d.s, async () => {}, () => () => {}, 1000).ask;
  const work = judge();
  await settled();
  assert.deepEqual(d.opened.map((one) => [one.sent, one.closed]), [[[], true]]);
  await work;
  assert.deepEqual([got[0]?.[0], d.kept.creative], [false, []]);
});

for (const second of ['{"a":2,"b":8,"reason":"B is clearer."}', 'invalid', null])
  test(`the second judge sees the texts the other way round, and the whole of both is kept (${second?.slice(0, 7) ?? 'no answer'})`, async (t) => {
    const { d, asked, got, judge } = await judging(t, async ({ vendor }) => (vendor === 'claude' ? '{"a":8,"b":2,"reason":"A is clearer."}' : second));
    await judge();
    const whole = second?.startsWith('{') ?? false;
    assert.equal(got[0]?.[0], whole);
    const [a, b] = asked.map((one) => JSON.parse(one.text) as Record<string, string>);
    assert.deepEqual([a?.A, a?.B], [b?.B, b?.A]);
    const [kept] = d.kept.creative as { first: string; judges: { score: { first: number; reason: string } | null }[] }[];
    assert.equal(kept?.first, 'First');
    assert.equal(kept?.judges[0]?.score?.reason, 'A is clearer.');
    assert.equal(kept?.judges[1]?.score?.first, whole ? 8 : undefined);
    assert.equal(JSON.parse(got[0]?.[1] ?? '').receipt, 'receipt-1');
  });

test('while an update is being put in no comparison starts, and afterwards one does', async (t) => {
  const { d, asked, got, judge } = await judging(t, async () => '{"a":8,"b":2,"reason":"A is clearer."}');
  d.s.news.say('held', { on: true });
  await judge();
  assert.deepEqual([asked.length, got[0]?.[0]], [0, false]);
  d.s.news.say('held', { on: false });
  await judge();
  assert.deepEqual([asked.length, got[1]?.[0]], [2, true]);
});

test('a comparison whose turn ended records and answers nothing', async (t) => {
  const answers: ((text: string) => void)[] = [];
  const { d, id, asked, got, judge } = await judging(t, () => new Promise((done) => void answers.push(done)));
  const work = judge();
  await until(() => answers.length === 2);
  await judge();
  assert.match(got[0]?.[1] ?? '', /already running/);
  d.done(id);
  assert.ok(asked.every((one) => one.stop?.aborted));
  for (const done of answers) done('{"a":8,"b":2,"reason":"A."}');
  await work;
  assert.deepEqual([got.length, d.kept.creative], [1, []]);
});

test('a comparison needs its four texts and two models the accounts allow', async (t) => {
  const { d, asked, got, judge } = await judging(t, async () => null);
  await judge({ ...COMPARISON, more: 'x' });
  assert.match(got[0]?.[1] ?? '', /Supply only bounded/);
  for (const vendor of ['claude', 'codex'] as const) d.around.snaps[vendor] = snap({ billing: 'unknown' });
  await judge();
  assert.match(got[1]?.[1] ?? '', /Two distinct connected models/);
  assert.equal(asked.length, 0);
});

// ---- The end of a stage ----

test("a leader tells once when its job ends, and its members never", async (t) => {
  const d = await crewDesk(t);
  const told = (id: string): string[] => d.told.flatMap((e) => (e.type === 'halted' && e.conversationId === id ? [e.why] : []));
  const boxed = (done: boolean): WrapUp => ({ recap: 'The site is up.', ...(done ? { done } : { ask: 'Publish it?', actions: ['Yes'] }) });
  const ends = async (id: string, box: WrapUp): Promise<void> => {
    d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.wrapUp = box));
    d.done(id);
    await settled();
  };
  const again = async (id: string): Promise<void> => {
    await d.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
    await settled();
  };
  const lead = (await d.working('project')).id;
  await ends(lead, boxed(true));
  assert.deepEqual(told(lead), [], 'one that started nobody is no leader');
  const member = (await d.working('project', { startedBy: lead })).id;
  await again(lead);
  await ends(lead, boxed(true));
  assert.deepEqual(told(lead), [], 'not while a member still works');
  await ends(member, boxed(true));
  assert.deepEqual(told(member), [], 'a member stays silent');
  await again(lead);
  await ends(lead, boxed(true));
  assert.deepEqual(told(lead), ['reason.keepGoing.stage']);
  d.s.news.say('running', { items: [{ conversationId: lead }] } as never);
  d.s.news.say('running', { items: [] } as never);
  assert.equal(told(lead).length, 1, 'one closing box is told once');
  await again(lead);
  await ends(lead, boxed(false));
  assert.equal(told(lead)[1], 'reason.keepGoing.decision');
  // "Keep going" said why on this reply already.
  await again(lead);
  d.s.conversations.message(lead, d.lastOf(lead).id, (m) => void (m.halt = 'reason.keepGoing.done'));
  await ends(lead, boxed(true));
  assert.equal(told(lead).length, 2);
});
