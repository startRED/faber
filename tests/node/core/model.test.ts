// Ported from the tests of engine-core/src/{model,automations,facts,usage}.rs, with the cases where JavaScript could differ.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTOMATIONS, automatic, cleanAutomations } from '../../../src/core/automations.ts';
import { failureReason } from '../../../src/core/events.ts';
import { factsOf, names } from '../../../src/core/facts.ts';
import {
  addWords, cleanDictation, cleanName, cleanPrograms, cleanReplyStyleText, contextMessages, conversationForScreen, DEFAULT_OUT_OF_REACH, endedCurrent, folderNow, holdQueue, inputHash,
  keptDecisionMatches, keptDecisionOf, messageForScreen, NAME_LIMIT, newMessage, newProject, onlySkills, OUT_OF_REACH_LIMIT, ownAccess, planCovers, PROGRAM_NAME_LIMIT, queueWaits,
  resumable, said, shownPlan, shownSettings, spentCents, tuningOf, withFolderNow, withoutFolderNow, WORDS_LIMIT,
} from '../../../src/core/model.ts';
import { addCall, apiPrice, cacheShare, freshPrice, mergeTotals, newPartTotals, settle, worthLogging } from '../../../src/core/usage.ts';
import { decode, encode, toWire } from '../../../src/shared/codec/json.ts';
import { conversation, project, settings } from '../../../src/shared/codec/model.ts';
import { json } from '../../../src/shared/codec/codec.ts';
import type { Conversation, ToolUse } from '../../../src/shared/model.ts';

const agent = (): ToolUse => ({ id: 'a', name: 'Agent', input: {} });
const chars = (tool: ToolUse): number => (tool.words ?? []).reduce((n, w) => n + Array.from(w.text).length, 0);
const talk = (more: Partial<Conversation> = {}): Conversation => ({ id: 'c', title: '', area: 'project', createdAt: 0, updatedAt: 0, messages: [], ...more }) as Conversation;

test("a subagent's words keep whole entries up to the limit and then say they stopped", () => {
  const a = agent();
  const sentences = 'One sentence here. '.repeat(450);
  addWords(a, 0, sentences);
  addWords(a, 0, 'joined');
  assert.equal(a.words?.length, 1);
  assert.ok(a.words?.[0]?.text.endsWith('\n\njoined'));
  assert.equal(a.wordsCut, undefined);
  addWords(a, 1, sentences);
  addWords(a, 2, 'short');
  assert.deepEqual([a.words?.length, a.wordsCut], [1, true]);
});

test('the blank line that joins words counts against the limit', () => {
  const a = agent();
  addWords(a, 0, 'x'.repeat(WORDS_LIMIT - 2));
  addWords(a, 0, 'y');
  assert.deepEqual([chars(a), a.wordsCut], [WORDS_LIMIT - 2, true]);
  const b = agent();
  addWords(b, 0, 'x'.repeat(WORDS_LIMIT - 4));
  addWords(b, 0, 'y');
  assert.deepEqual([chars(b), b.wordsCut], [WORDS_LIMIT - 1, undefined]);
});

test('one entry over the limit is cut at its last paragraph or sentence, or not kept', () => {
  const a = agent();
  addWords(a, 0, `First paragraph. Still the first.\n\n${'word '.repeat(4000)}`);
  assert.deepEqual([a.words?.[0]?.text, a.wordsCut], ['First paragraph. Still the first.', true]);
  const b = agent();
  addWords(b, 0, 'Une phrase \u{1F600}. '.repeat(2000));
  assert.ok(b.words?.[0]?.text.endsWith('\u{1F600}.') && chars(b) <= WORDS_LIMIT && chars(b) > WORDS_LIMIT - 20);
  const c = agent();
  addWords(c, 0, 'x'.repeat(WORDS_LIMIT + 1));
  assert.deepEqual([c.words, c.wordsCut], [undefined, true]);
});

test('the screen is told how much a subagent wrote, never what, and the record keeps it', () => {
  const call = { ...agent(), exitCode: 1, failure_tail: 'secret' };
  addWords(call, 0, 'héllo wörld');
  const message = { ...newMessage('m', 'assistant', '', 0), tools: [call, agent()] };
  const [first, second] = messageForScreen(message).tools ?? [];
  assert.deepEqual([first?.wordsChars, first?.words, first?.exitCode, first?.failure_tail], [11, undefined, undefined, undefined]);
  assert.equal(second?.wordsChars, undefined);
  assert.equal(call.words?.length, 1);
});

test('a reply is read with its closing words', () => {
  assert.equal(said({ ...newMessage('m', 'assistant', 'Text', 0), wrapUp: { recap: 'Done.', ask: 'Ship it?', actions: ['Yes', 'No'] } as never }), 'Text\n\nDone.\nShip it? (Yes / No)');
});

test('a cleared context holds only the messages after it, and a gone mark gives them all', () => {
  const c = talk({ messages: ['a', 'b', 'c'].map((id) => newMessage(id, 'user', id, 0)) });
  assert.equal(contextMessages(c).length, 3);
  assert.deepEqual(contextMessages({ ...c, freshAfter: 'b' }).map((m) => m.id), ['c']);
  assert.equal(contextMessages({ ...c, freshAfter: 'gone' }).length, 3);
});

test('a temporary conversation has no session to go on with, and a cut one goes on from what was accepted', () => {
  const c = talk({ sessions: { claude: 's' }, tentative: { codex: 't' } });
  assert.deepEqual([resumable(c, 'claude'), resumable(c, 'codex'), resumable(c, 'gemini')], ['s', 't', null]);
  assert.equal(resumable({ ...c, temporary: true }, 'claude'), null);
});

test('small questions of a conversation', () => {
  assert.equal(spentCents(talk({ spentUsd: 1.236 })), 124);
  assert.deepEqual([onlySkills(talk(), 'claude'), onlySkills(talk(), 'local'), onlySkills(talk({ delegatedSkills: ['x'] }), 'claude')], [null, [], ['x']]);
  const queued = [{ id: 'q', text: '', choice: { kind: 'auto' }, at: 0 }, { id: 'w', text: '', choice: { kind: 'auto' }, at: 0, wake: { why: 'x' } }] as never[];
  assert.deepEqual([holdQueue(queued), holdQueue(queued), queueWaits(queued)], [true, false, true]);
  assert.deepEqual([endedCurrent({ kind: 'failed', at: 0 } as never, 86_400_000), endedCurrent({ kind: 'done', at: 0 } as never, 86_400_000)], [false, true]);
  const plan = { steps: [], contract: { size: 'normal', extends: 'x', proof: 'p' } } as never;
  assert.deepEqual([planCovers(plan, 'normal'), planCovers(plan, 'risky'), planCovers({ steps: [] } as never, 'small')], [true, false, true]);
  assert.deepEqual(shownPlan(talk({ plan: { steps: [], estimate: { cents: 1 } }, estimate: { cents: 2 } } as never)), { steps: [], estimate: { cents: 2 } });
  assert.equal('sessionStartCards' in conversationForScreen(talk({ sessionStartCards: {} } as never)), false);
});

test('the screen is sent every switch and the file keeps only what the person changed', () => {
  const { programsOutOfReach, ...shown } = toWire(settings, shownSettings({})) as Record<string, unknown>;
  assert.deepEqual(programsOutOfReach, DEFAULT_OUT_OF_REACH);
  assert.deepEqual(shown, { userHooks: false, permissions: 'dontAsk', notifications: true, notificationSound: true, keepAwake: true, resumeInterrupted: true, autostart: false, strongerWhenStuck: false, seeOtherWindows: false, terminalShell: 'auto', terminalFontSize: 13, terminalScrollback: 5000, extensionDevMode: false, extensionReload: true, profile: 'chat' });
  assert.equal(encode(settings, { keepAwake: false, language: 'de' }), '{"language":"de","keepAwake":false}');
  assert.deepEqual([shownSettings({ terminalFontSize: 99 }).terminalFontSize, shownSettings({ terminalShell: 'x' }).terminalShell, shownSettings({ programsOutOfReach: [] }).programsOutOfReach], [24, 'auto', []]);
  assert.deepEqual([tuningOf({}).web, tuningOf({}).replyStyle, tuningOf({}).apps, tuningOf({ mcpApps: false }).apps], ['live', 'short', true, false]);
});

test('the list of programs keeps file names once, in lower case', () => {
  const raw = ['  KeePass.EXE ', 'C:\\Program Files\\Bitwarden\\Bitwarden.exe', '/usr/bin/keepassxc', 'keepass.exe', '', ' \t', 'a\0b.exe', '"C:\\Vault\\Vault.exe"'];
  assert.deepEqual(cleanPrograms(raw), ['keepass.exe', 'bitwarden.exe', 'keepassxc', 'ab.exe', 'vault.exe']);
  assert.equal(cleanPrograms(Array.from({ length: 150 }, (_, n) => `${n}.exe`)).length, OUT_OF_REACH_LIMIT);
  assert.equal(cleanPrograms(['x'.repeat(300)])[0]?.length, PROGRAM_NAME_LIMIT);
});

test('a name is trimmed, without control characters, and cut by characters', () => {
  assert.equal(cleanName('Er\0ick\n\t\x7f'), 'Erick');
  assert.equal(cleanName(' \t\n\x07 '), null);
  assert.equal(Array.from(cleanName('\u{1F600}'.repeat(50)) ?? '').length, NAME_LIMIT);
  assert.equal(cleanName(`${'a'.repeat(39)} x`), 'a'.repeat(39));
  assert.deepEqual(cleanDictation({ language: 'xx', model: 'small', device: '\0', words: [' Faber ', 'FABER', ''] }), { model: 'small', words: ['Faber'] });
  assert.equal(cleanReplyStyleText('\0 a\0\n\tb \n'), 'a\n\tb');
});

test('what is read of a folder travels with the project and is never stored', () => {
  const p = newProject('p', 'n', 'x');
  assert.deepEqual(folderNow(p), { state: 'present', repository: false });
  const seen = withFolderNow(p, { state: 'missing', repository: true });
  assert.deepEqual(folderNow(decode(project, encode(project, seen))), { state: 'missing', repository: true });
  assert.deepEqual(withoutFolderNow(seen), p);
});

test('a decision is known by its first line and its text, and an older record by its start', () => {
  const kept = keptDecisionOf('- Use  tabs\nbecause');
  assert.deepEqual(keptDecisionOf('* Use tabs\nbecause').id, kept.id);
  assert.equal(keptDecisionMatches(kept.hash.slice(0, 32), kept), true);
  assert.equal(keptDecisionMatches(kept, { ...kept, stale: true }), true);
  assert.equal(keptDecisionMatches(kept, keptDecisionOf('- Use tabs')), false);
});

test('an own access level never shares its tokens', () => {
  const [a, b] = [ownAccess('ask'), ownAccess('ask')];
  assert.equal(new Set([a.epoch, a.revision, b.epoch, b.revision]).size, 4);
});

test('the same input has the same hash, and a float is not an integer', () => {
  assert.equal(inputHash({ b: 1, a: 2 }), inputHash({ a: 2, b: 1 }));
  assert.notEqual(inputHash(decode(json, '{"a":1.0}')), inputHash(decode(json, '{"a":1}')));
});

test('every automation is on until turned off, and unknown names are dropped', () => {
  const off = { automationsOff: cleanAutomations(['title', 'newer', 'checks', 'title']) };
  assert.deepEqual(off.automationsOff, ['checks', 'title']);
  assert.deepEqual(AUTOMATIONS.filter((a) => !automatic(off, a)), ['checks', 'title']);
});

const step = (id: string, name: string, input: unknown, parent?: string, ok?: boolean): ToolUse => ({ id, name, input, ...(parent ? { parent } : {}), ...(ok === undefined ? {} : { ok }) });
test('a subagent counts its changed files, its checks and the files its brief never named', () => {
  const call = step('a', 'Agent', { prompt: 'Fix the parser in src/parser.rs and run the tests.' }, undefined, true);
  const edit = (id: string, path: string, ok?: boolean, parent = 'a') => step(id, 'Edit', { file_path: path }, parent, ok);
  const tools = [
    call, edit('e1', 'src/parser.rs', true), edit('e2', 'src/Parser.rs', true), edit('e3', 'C:\\repo\\build.rs', true), edit('e4', 'src/parser.rs', true),
    step('t1', 'Bash', { command: 'cargo test' }, 'a', false), step('t2', 'Bash', { command: 'cargo test' }, 'a', true), step('l', 'Bash', { command: 'ls' }, 'a', true),
    step('own', 'Edit', { file_path: 'README.md' }, undefined, true), edit('o', 'open.rs'), edit('f', 'failed.rs', false), { ...edit('d', 'declined.rs', true), declined: true },
  ];
  assert.deepEqual(factsOf(tools, call), { edited: ['src/parser.rs', 'src/Parser.rs', 'C:\\repo\\build.rs'], checks: 2, failed: 1, unnamed: ['C:\\repo\\build.rs'] });
  assert.equal(factsOf(tools, tools[1] as ToolUse), null);
});

test('a name counts only as a whole word', () => {
  for (const [brief, path] of [['Fix src/a.rs.', 'src/a.rs'], ['look at a.rs, then', 'C:\\repo\\src\\A.rs'], ['in (src/a.rs)', 'C:/repo/src/a.rs'], ['Edit .gitignore.', '.gitignore']] as const) assert.ok(names(brief, path), brief);
  for (const [brief, path] of [['Fix data.rs', 'src/a.rs'], ['see a.rs.bak', 'a.rs'], ['see my-a.rs', 'a.rs'], ['see lib/a.rs', 'src/a.rs.x']] as const) assert.ok(!names(brief, path), brief);
});

test('a turn costs the difference from the last total of its session', () => {
  const base = { session: 's1', total: 0.5 };
  assert.deepEqual(settle(null, 's1', true, 0.25), { cost: 0.25, base: { session: 's1', total: 0.25 } });
  assert.deepEqual(settle(base, 's1', false, 0.75), { cost: 0.25, base: { session: 's1', total: 0.75 } });
  assert.deepEqual(settle(base, 's1', false, null), { cost: null, base: null });
  assert.deepEqual(settle(base, 's2', false, 0.01), { cost: 0.01, base: { session: 's2', total: 0.01 } });
  assert.deepEqual(settle(base, 's1', false, 0.2), { cost: null, base: { session: 's1', total: 0.2 } });
  assert.deepEqual(settle(null, 's1', false, 0.3), { cost: null, base: { session: 's1', total: 0.3 } });
  assert.equal(settle(null, 's', true, Number.NaN).base, null);
  assert.equal(settle(null, 's', true, -1).base, null);
});

test('prices count each kind of token once', () => {
  const near = (got: number | null, want: number) => assert.ok(got !== null && Math.abs(got - want) < 1e-9, `${got} is not ${want}`);
  near(apiPrice('gpt-6.1-sol', 1_000_000, 100_000, 600_000, 200_000, 0), 3.42);
  near(apiPrice('gpt-6.1-sol', 100_000, 10_000, 60_000, 20_000, 0), 0.196);
  near(apiPrice('gpt-6.2-astra', 100_000, 10_000, 60_000, 0, 0), 0.744);
  near(apiPrice('claude-haiku-5-5', 3120, 73, 535, 2583, 2583), 0.00055865);
  near(apiPrice('gemini-4-neon-high', 1_000_000, 100_000, 0, 0, 0), 4.5);
  assert.equal(apiPrice('unknown', 100, 10, 0, 0, 0), null);
  assert.equal(apiPrice('gpt-6.1-sol', 100, 10, 101, 0, 0), null);
  const done = { type: 'done', ok: true, reason: '', inputTokens: 300_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: true } as const;
  near(freshPrice(done, 'gpt-6.1-sol').cost, 0.6);
  assert.deepEqual(freshPrice({ ...done, costTotalUsd: 1 }, 'claude-x'), { cost: 1, incomplete: false });
  assert.deepEqual(freshPrice({ ...done, costTotalUsd: 1 }, 'gpt-6.1-sol'), { cost: 1, incomplete: true });
  assert.deepEqual(freshPrice(done, 'unknown'), { cost: null, incomplete: true });
});

test('only a warm turn with a big prompt and a low share of cache is logged', () => {
  assert.deepEqual([cacheShare(0, 0), cacheShare(10_000, 8_400)], [null, 0.84]);
  assert.deepEqual([worthLogging(10_000, 7_999, false), worthLogging(10_000, 8_000, false), worthLogging(10_000, 0, true), worthLogging(2_047, 0, false), worthLogging(2_048, 0, false)], [true, false, false, false, true]);
});

test('a call of unknown cost is counted and marked', () => {
  const sum = newPartTotals();
  addCall(sum, 1, false);
  addCall(sum, null, false);
  mergeTotals(sum, { calls: 2, apiValueUsd: Number.NaN, unmetered: 1 });
  assert.deepEqual(sum, { calls: 4, apiValueUsd: 1, unmetered: 2 });
});

test('the subtype says why when the terminal reason is unknown, and nothing known is generic', () => {
  assert.deepEqual([failureReason('future_word', 'error_max_turns'), failureReason('completed', 'success'), failureReason(undefined, 'api_error'), failureReason()], ['reason.turnLimit', 'reason.failed', 'reason.failed', 'reason.other']);
});

test('a conversation from the disk crosses to the screen whole', () => {
  const read = decode(conversation, '{"id":"c","area":"chat","title":"T","createdAt":2,"updatedAt":3,"messages":[{"id":"m","role":"assistant","text":"Hi","at":5,"status":"done"}]}');
  assert.equal(conversationForScreen(read).messages[0]?.text, 'Hi');
});
