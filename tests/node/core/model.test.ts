import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as m from '../../../src/core/model.ts';
import type { Conversation, Message, ToolUse } from '../../../src/shared/model.ts';

const call = (): ToolUse => ({ id: 'a', name: 'Agent', input: {} });
const chars = (t: ToolUse) => (t.words ?? []).reduce((sum, w) => sum + [...w.text].length, 0);
const conv = (): Conversation => ({ id: 'c', title: '', area: 'project', createdAt: 0, updatedAt: 0, sessions: {}, messages: [] });

test('a temporary conversation resumes nothing', () => {
  const c = conv();
  c.sessions.claude = 'native';
  assert.equal(m.resumable(c, 'claude'), 'native');
  c.temporary = true;
  assert.equal(m.resumable(c, 'claude'), null);
});

test("a subagent's words keep whole entries up to the limit", () => {
  const sentences = (n: number) => 'One sentence here. '.repeat(n).trim();
  const a = call();
  m.addWords(a, 0, sentences(450));
  m.addWords(a, 0, 'joined');
  assert.equal(a.words?.length, 1);
  assert.ok(a.words?.[0]?.text.endsWith('\n\njoined') && !a.wordsCut);
  m.addWords(a, 1, sentences(450));
  assert.deepEqual([a.words?.length, a.wordsCut], [1, true]);
  m.addWords(a, 2, 'short');
  assert.equal(a.words?.length, 1);
  assert.ok(chars(a) <= m.WORDS_LIMIT);
});

test('the blank line that joins words counts, in characters', () => {
  const a = call();
  m.addWords(a, 0, '😀'.repeat(m.WORDS_LIMIT - 2));
  m.addWords(a, 0, 'y');
  assert.deepEqual([chars(a), a.wordsCut], [m.WORDS_LIMIT - 2, true]);
  const b = call();
  m.addWords(b, 0, 'x'.repeat(m.WORDS_LIMIT - 4));
  m.addWords(b, 0, 'y');
  assert.deepEqual([chars(b), b.wordsCut], [m.WORDS_LIMIT - 1, undefined]);
  m.addWords(b, 0, 'zz');
  assert.deepEqual([chars(b), b.wordsCut], [m.WORDS_LIMIT - 1, true]);
});

test('one entry over the limit is cut at its last paragraph or sentence', () => {
  const p = call();
  m.addWords(p, 0, `First paragraph. Still the first.\n\n${'word '.repeat(4000)}`);
  assert.equal(p.words?.[0]?.text, 'First paragraph. Still the first.');
  const s = call();
  m.addWords(s, 0, 'Une phrase ici. '.repeat(2000));
  const kept = s.words?.[0]?.text ?? '';
  assert.ok(kept.endsWith('ici.') && kept.length <= m.WORDS_LIMIT && kept.length > m.WORDS_LIMIT - 20 && s.wordsCut);
  const solid = call();
  m.addWords(solid, 0, 'x'.repeat(m.WORDS_LIMIT + 1));
  assert.deepEqual([solid.words, solid.wordsCut], [undefined, true]);
});

test("the screen's copy holds how much a subagent wrote and not what", () => {
  const a = call();
  m.addWords(a, 0, 'héllo wörld');
  const message: Message = { ...m.newMessage('m', 'assistant', '', 0), tools: [a, call()] };
  const shown = m.messageForScreen(message);
  assert.deepEqual([shown.tools?.[0]?.words, shown.tools?.[0]?.wordsChars, shown.tools?.[1]?.wordsChars], [undefined, 11, undefined]);
  assert.equal(message.tools?.[0]?.words?.length, 1, 'the stored message keeps them');
});

test('a cleared context holds only the messages after it', () => {
  const c = conv();
  c.messages = ['a', 'b', 'c'].map((id) => m.newMessage(id, 'user', id, 0));
  assert.equal(m.contextMessages(c).length, 3);
  c.freshAfter = 'b';
  assert.deepEqual(m.contextMessages(c).map((x) => x.id), ['c']);
  c.freshAfter = 'gone';
  assert.equal(m.contextMessages(c).length, 3);
});

test('the screen is sent every switch', () => {
  const { programsOutOfReach, ...shown } = m.shownSettings({});
  assert.deepEqual(programsOutOfReach, m.DEFAULT_OUT_OF_REACH);
  assert.deepEqual(shown, {
    userHooks: false, permissions: 'dontAsk', notifications: true, notificationSound: true, keepAwake: true, resumeInterrupted: true,
    autostart: false, strongerWhenStuck: false, seeOtherWindows: false, terminalShell: 'auto', terminalFontSize: 13,
    terminalScrollback: 5000, extensionDevMode: false, extensionReload: true, profile: 'chat',
  });
  const mine = m.shownSettings({ keepAwake: false, language: 'de', terminalFontSize: 99 });
  assert.deepEqual([mine.keepAwake, mine.notifications, mine.language, mine.terminalFontSize], [false, true, 'de', 24]);
});

test('the list of programs keeps file names once, in lower case', () => {
  const raw = ['  KeePass.EXE ', 'C:\\Program Files\\Bitwarden\\Bitwarden.exe', '/usr/bin/keepassxc', 'keepass.exe', '', ' \t', 'a\u0000b.exe', '"C:\\Vault\\Vault.exe"'];
  assert.deepEqual(m.cleanPrograms(raw), ['keepass.exe', 'bitwarden.exe', 'keepassxc', 'ab.exe', 'vault.exe']);
  assert.deepEqual(m.cleanPrograms([`C:\\${'folder\\'.repeat(60)}deep.exe`]), ['deep.exe']);
  assert.equal(m.cleanPrograms(Array.from({ length: 150 }, (_, i) => `${i}.exe`)).length, m.OUT_OF_REACH_LIMIT);
  assert.equal(m.cleanPrograms(['x'.repeat(300)])[0]?.length, m.PROGRAM_NAME_LIMIT);
  assert.deepEqual(m.programsOutOfReach({ programsOutOfReach: [] }), []);
});

test('a name loses control characters and is cut at forty characters', () => {
  assert.equal(m.cleanName('  Erick  '), 'Erick');
  assert.equal(m.cleanName('Er\u0000ick\n\t\u007f'), 'Erick');
  assert.equal(m.cleanName('José da Silva'), 'José da Silva');
  assert.equal(m.cleanName(''), null);
  assert.equal(m.cleanName(' \t\n\u0007 '), null);
  assert.equal([...(m.cleanName('ã'.repeat(50)) ?? '')].length, m.NAME_LIMIT);
  assert.equal(m.cleanName(`${'a'.repeat(39)} x`), 'a'.repeat(39));
});

test('dictation, ids, days and the queue', () => {
  assert.deepEqual(m.cleanedDictation({ language: 'xx', model: 'small', device: '\u0001', words: [' Faber ', 'faber', '', 'x'.repeat(50)] }), {
    model: 'small', words: ['Faber', 'x'.repeat(40)],
  });
  assert.ok(m.validId('a-B_1') && !m.validId('') && !m.validId('a/b') && !m.validId('a'.repeat(65)));
  const ended = { at: 0, kind: 'failed' as const, workMs: 0 };
  assert.ok(m.endedCurrent(ended, 86_399_999) && !m.endedCurrent(ended, 86_400_000));
  assert.ok(m.endedCurrent({ ...ended, kind: 'done' }, 6 * 86_400_000));
  const c = conv();
  c.queued = [{ id: 'q', text: 't', choice: { vendor: 'auto' }, at: 0 }];
  assert.ok(m.queueWaits(c) && m.holdQueue(c) && !m.queueWaits(c) && !m.holdQueue(c));
});

test('a kept decision matches its record and the old short form', () => {
  const a = m.keptDecision('- Use   tabs\nbecause\n');
  assert.ok(typeof a !== 'string');
  assert.ok(m.keptMatches(a, m.keptDecision('- Use tabs\nbecause')) === false, 'the body differs');
  assert.ok(m.keptMatches(a, m.keptDecision('- Use   tabs\nbecause')));
  assert.equal(a.id, m.revision('Use tabs'));
  assert.ok(m.keptMatches(a.hash.slice(0, 32), a));
  assert.equal(m.keptMatches('nope', a), false);
});

test('the installed CLI is read from its help', () => {
  const help = [
    'Options:', '  --autocompact <tokens>  x', '  -a, --agents <json>  y', '  --permission-mode <mode>  choices: "acceptEdits",',
    '                            "auto"', '  --plugin-directory <d>  z', 'see --permission-prompts',
  ].join('\n');
  assert.deepEqual(m.claudeFlags(help), { autocompact: true, permissionPrompts: false, autoMode: true, pluginDir: false, agents: true });
  assert.equal(m.forClaude('auto', m.claudeFlags('')), 'acceptEdits');
  assert.equal(m.fallbackNote('auto', 'acceptEdits'), 'mode.fallback.auto');
  assert.equal(m.tuningOf({}).web, 'live');
  assert.equal(m.tuningOf({ replyStyleText: ` \u0007${'a'.repeat(500)}` }).replyStyleText?.length, 400);
});
