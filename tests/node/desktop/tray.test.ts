import assert from 'node:assert/strict';
import test from 'node:test';
import { AMBER, AMBER_INK, glyph, traySide, withBadge } from '../../../src/host/tray/badge.ts';
import {
  type Attention, type Brief, brief, counts, coversMonitor, createWatch, delivery, ENGLISH, gameInFront, haltedNotice, noticeText, parkedNoticeText,
  shellTexts, spoken, stoppedText, tooltip, windowsAttention,
} from '../../../src/host/tray/decide.ts';
import { attention, type FrontReads, gameNow } from '../../../src/host/tray/front.ts';

const item = (conversationId: string, turnId: string, title: string, requests: string[] = [], more: Partial<Brief> = {}): Brief => ({
  conversationId, turnId, title, state: requests.length || Object.keys(more).length ? 'needsYou' : 'working', permissions: requests,
  stuck: [], stall: null, held: null, parked: [], parkedMore: 0, ...more,
});
const titles = (update: { notices: { title: string }[] } | null) => update?.notices.map((n) => n.title);
const parked = (update: { parkedNotices: { title: string; n: number }[] } | null) => update?.parkedNotices.map((p) => [p.title, p.n]);

test('a notification names the conversation a click opens', () => {
  const update = createWatch().take(1, [item('a', 't1', 'Fix the build', ['0']), item('b', 't2', 'Other', [], { parkedMore: 3 })], false, 0);
  assert.ok(update);
  assert.deepEqual(spoken(ENGLISH, update), [
    { text: 'Fix the build needs you', conversationId: 'a' },
    { text: 'Other: 3 requests need you', conversationId: 'b' },
  ]);
  const halted = { conversationId: 'c', title: 'Fix login', why: 'reason.keepGoing.done', ai: null };
  assert.deepEqual(haltedNotice(ENGLISH, halted), { text: 'Fix login: kept going until nothing was left', conversationId: 'c' });
  assert.equal(haltedNotice(ENGLISH, { ...halted, conversationId: '' }).conversationId, null);
});

test('only the ids of a request leave the engine, never what a tool was asked to do', () => {
  const sent = brief({
    conversationId: 'a', turnId: 't', title: 'T', state: 'needsYou', permissions: [{ requestId: 'r', tool: 'Bash', input: { command: 'secret' } } as { requestId: string }],
    stall: { kind: 'quiet' }, parked: [{ toolUseId: 'p', label: 'secret' } as { toolUseId: string }],
  });
  assert.deepEqual(sent, { ...item('a', 't', 'T', ['r']), stall: 'quiet', parked: ['p'] });
});

test('delivery respects focus, quiet states and both switches', () => {
  const cases: [Attention, boolean, boolean, boolean, boolean][] = [
    ['normal', true, true, true, true], ['normal', true, false, true, false], ['normal', false, true, false, true], ['normal', false, false, false, false],
    ['soundOnly', true, true, false, true], ['soundOnly', true, false, false, false], ['soundOnly', false, true, false, true], ['soundOnly', false, false, false, false],
    ['silent', true, true, false, false], ['silent', false, false, false, false],
  ];
  for (const [state, notifications, notificationSound, toast, sound] of cases) {
    assert.deepEqual(delivery(false, state, { notifications, notificationSound }), { toast, sound }, `${state} ${notifications} ${notificationSound}`);
    assert.deepEqual(delivery(true, state, { notifications, notificationSound }), { toast: false, sound: false });
  }
  assert.deepEqual(delivery(false, 'normal', {}), { toast: true, sound: true }, 'settings from before the switches');
});

test('only "accepts notifications" shows one, and locked or quiet time is silent', () => {
  for (const [state, expected] of [[1, 'silent'], [2, 'soundOnly'], [3, 'soundOnly'], [4, 'soundOnly'], [5, 'normal'], [6, 'silent'], [7, 'soundOnly'], [null, 'soundOnly'], [0, 'soundOnly'], [-1, 'soundOnly'], [8, 'soundOnly']] as const) {
    assert.equal(windowsAttention(state, false), expected, `state ${state}`);
  }
  assert.deepEqual([5, 1, 6].map((state) => windowsAttention(state, true)), ['soundOnly', 'silent', 'silent']);
});

test('a game is a full-screen app or another window over its whole monitor, never Faber', () => {
  for (const state of [2, 3, 4, 7]) {
    assert.ok(gameInFront(state, { own: false, covers: false }) && gameInFront(state, null), `state ${state}`);
    assert.ok(!gameInFront(state, { own: true, covers: true }), 'Faber itself, full screen');
  }
  assert.ok(gameInFront(5, { own: false, covers: true }), 'a borderless game');
  assert.ok(!gameInFront(5, { own: false, covers: false }) && !gameInFront(5, null));
  for (const state of [null, 0, 1, 6, 8]) assert.ok(!gameInFront(state, { own: false, covers: true }), `state ${state}`);
});

test('full screen is the whole monitor, wherever it is', () => {
  const monitor = { left: -2560, top: -1440, right: 0, bottom: 0 };
  const none = { left: 0, top: 0, right: 0, bottom: 0 };
  assert.ok(coversMonitor(monitor, monitor) && coversMonitor({ left: -2568, top: -1448, right: 8, bottom: 8 }, monitor));
  for (const window of [{ ...monitor, bottom: -48 }, { ...monitor, left: -2559 }, { left: 0, top: 0, right: 2560, bottom: 1440 }, none]) assert.ok(!coversMonitor(window, monitor));
  assert.ok(!coversMonitor(monitor, none), 'invalid monitor');
});

test('what Windows says is read once and an unreadable answer never shows a notice', () => {
  const full = { left: 0, top: 0, right: 10, bottom: 10 };
  const reads = (state: number, front: ReturnType<FrontReads['frontWindow']>): FrontReads => ({ notificationState: () => state, frontWindow: () => front });
  const broken: FrontReads = { notificationState: () => { throw new Error('no'); }, frontWindow: () => null };
  const other = { own: false as const, window: { ...full, bottom: 9 }, monitor: full };
  assert.equal(attention(reads(5, other), 1, true), 'normal');
  assert.equal(attention(reads(5, { ...other, window: full }), 1, true), 'soundOnly');
  assert.equal(attention(reads(5, { own: true }), 1, true), 'silent');
  assert.equal(attention(reads(5, null), 1, true), 'soundOnly');
  assert.equal(attention(reads(1, other), 1, true), 'silent');
  assert.equal(attention(broken, 1, true), 'soundOnly');
  assert.equal(attention(null, 1, true), 'soundOnly');
  assert.equal(attention(null, 1, false), 'normal');
  assert.deepEqual([gameNow(reads(5, { ...other, window: full }), 1), gameNow(reads(3, { own: true }), 1), gameNow(broken, 1), gameNow(null, 1)], [true, false, false, false]);
});

test('a question notifies once, whatever leaves, comes back or is renamed', () => {
  const watch = createWatch();
  const asking = [item('a', 't1', 'A', ['0'])];
  assert.deepEqual(titles(watch.take(0, asking, false)), ['A'], 'the first list may be revision 0');
  assert.deepEqual(titles(watch.take(1, [item('a', 't1', 'New title', ['0'])], false)), []);
  assert.deepEqual(titles(watch.take(2, [], false)), [], 'finished work is not a request');
  assert.deepEqual(titles(watch.take(3, asking, false)), []);
  assert.deepEqual(titles(watch.take(4, [item('a', 't1', 'A', ['1', '1', '2'])], false)), ['A', 'A'], 'one notice per new question');
  assert.deepEqual(titles(watch.take(5, [item('a', 't2', 'A', ['0']), item('b', 't1', 'B', ['0'])], false)), ['A', 'B'], 'another turn, another conversation');
});

test('nothing notifies while the window is focused, nor later', () => {
  const watch = createWatch();
  const list = [item('a', 't1', 'A', ['0'])];
  const seen = watch.take(1, list, true);
  assert.deepEqual([titles(seen), seen?.counts.needsYou], [[], 1], 'the number still shows');
  assert.deepEqual(titles(watch.take(2, list, false)), []);
  assert.deepEqual(titles(watch.take(3, [item('a', 't1', 'A', ['0', '1'])], false)), ['A']);
});

test('an older or repeated list changes nothing', () => {
  const watch = createWatch();
  const asking = [item('a', 't1', 'A', ['0'])];
  assert.ok(watch.take(5, [], false));
  assert.equal(watch.take(4, asking, false), null);
  assert.equal(watch.take(5, asking, false), null);
  assert.deepEqual(titles(watch.take(6, asking, false)), ['A'], 'nothing of the ignored lists was kept');
});

test('a stuck agent, a stuck subagent and a held pull request notify once each', () => {
  for (const [first, again] of [
    [{ stall: 'quiet' }, { stall: 'quiet' }], [{ stuck: ['call'] }, { stuck: ['call'] }], [{ held: [93, 'aaa'] }, { held: [93, 'aaa'] }],
  ] as [Partial<Brief>, Partial<Brief>][]) {
    const watch = createWatch();
    assert.deepEqual(titles(watch.take(1, [item('a', 't1', 'A', [], first)], false)), ['A']);
    assert.deepEqual(titles(watch.take(2, [item('a', 't1', 'A')], false)), []);
    assert.deepEqual(titles(watch.take(3, [item('a', 't1', 'A', [], again)], false)), []);
    assert.deepEqual(titles(createWatch().take(1, [item('a', 't1', 'A', [], first)], true)), []);
  }
  const watch = createWatch();
  watch.take(1, [item('a', 't1', 'A', [], { held: [93, 'aaa'] })], false);
  assert.deepEqual(titles(watch.take(2, [item('a', 't1', 'A', [], { held: [93, 'bbb'] })], false)), ['A'], 'a new commit is news');
});

test('a flood of denials is one counted notice, and the next turn waits out the cooldown', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `t${i}`);
  const watch = createWatch();
  const flood = item('a', 't1', 'Ship it', [], { parked: ids, parkedMore: 80 });
  const other = item('b', 't2', 'Other', [], { parked: ['x1', 'x2'] });
  assert.deepEqual(parked(watch.take(1, [flood], false, 0)), [['Ship it', 100]]);
  const inside = watch.take(2, [flood, other], false, 10);
  assert.deepEqual([parked(inside), inside?.counts.needsYou], [[], 2]);
  assert.deepEqual(parked(watch.take(3, [flood, other], false, 500)), []);
  assert.deepEqual(parked(watch.take(4, [flood, item('c', 't3', 'Third', [], { parked: ['y1', 'y2', 'y3'] })], false, 500)), [['Third', 3]]);
  assert.deepEqual(parked(watch.take(5, [{ ...flood, parkedMore: 85 }], false, 1000)), [['Ship it', 5]]);
  assert.equal(watch.remembered(), 1, 'turns that left the list are forgotten');
  assert.deepEqual([1, 7].map((n) => parkedNoticeText(ENGLISH, 'Ship it', n)), ['Ship it needs you', 'Ship it: 7 requests need you']);
  assert.equal(parkedNoticeText(ENGLISH, '', 7), 'Faber: 7 requests need you');
});

test('a stop of "keep going" says why in the words sent, in English before any', () => {
  const said = (why: string, ai: string | null = null, texts = ENGLISH, title = 'Login') => stoppedText(texts, title, why, ai);
  assert.equal(said('reason.keepGoing.pace', 'codex', ENGLISH, ''), 'Faber: stopped keeping going so Codex stays on pace');
  assert.equal(said('reason.keepGoing.pace', 'gemini'), 'Login: stopped keeping going so Antigravity stays on pace');
  const sent = { ...ENGLISH, stopped: { quota: '{title}: parou até {ai} ter cota de novo', billed: '{title}: parou, {ai} pode cobrar por uso' } };
  assert.equal(said('reason.keepGoing.quota', 'claude', sent), 'Login: parou até Claude ter cota de novo');
  assert.equal(said('reason.keepGoing.billed', 'gemini', sent), 'Login: parou, Antigravity pode cobrar por uso');
  assert.equal(said('reason.keepGoing.cap', null, sent), 'Login: stopped keeping going after a long run on its own');
  assert.equal(said('reason.goal.needsYou'), 'Login: Faber could not fix this goal by itself');
  assert.equal(said('reason.keepGoing.stage'), 'Login: done, come and look');
  assert.equal(said('reason.keepGoing.decision'), 'Login: needs a decision from you');
  assert.equal(said('constructor'), 'Login needs you');
});

test('the tooltip and the notices use the words the screen sent', () => {
  const tip = (running: number, needsYou: number) => tooltip(ENGLISH, { running, needsYou });
  assert.deepEqual([tip(0, 0), tip(1, 0), tip(3, 1), tip(12, 11)], ['Faber', 'Faber: 1 running', 'Faber: 3 running, 1 needs you', 'Faber: 12 running, 11 need you']);
  const texts = shellTexts({
    open: 'Abrir', quit: 'Sair', running: { one: 'Faber: {n} em andamento', other: 'Faber: {n} em andamento' },
    needsYou: { one: ', {n} precisa de você', other: ', {n} precisam de você' }, notify: '{title} precisa de você',
  });
  assert.ok(texts);
  assert.equal(tooltip(texts, { running: 2, needsYou: 2 }), 'Faber: 2 em andamento, 2 precisam de você');
  assert.equal(noticeText(texts, 'Relatório'), 'Relatório precisa de você');
  assert.equal(texts.quitKeep, ENGLISH.quitKeep, 'a word an older screen does not send');
  assert.equal(noticeText(ENGLISH, ''), 'Faber needs you');
  assert.equal(noticeText(ENGLISH, 'Use {n} and {title}'), 'Use {n} and {title} needs you');
  for (const bad of [null, 'x', {}, { ...ENGLISH, open: 1 }, { ...ENGLISH, stopped: { a: 1 } }]) assert.equal(shellTexts(bad), null);
  assert.deepEqual(counts([item('a', 't', 'A'), item('b', 't', 'B', ['0']), item('c', 't', 'C', ['0', '1'])]), { running: 3, needsYou: 2 });
});

const art = (side: number, c: string) => {
  const badge = withBadge(new Uint8Array(side * side * 4), side, side, c);
  assert.ok(badge);
  const pixel = (at: number) => (badge[at + 3] === 0 ? '.' : badge[at + 3] !== 255 ? ':' : AMBER_INK.every((v, i) => badge[at + i] === v) ? '#' : 'o');
  return Array.from({ length: side }, (_, y) => Array.from({ length: side }, (_, x) => pixel((y * side + x) * 4)).join(''));
};

test('the badge is drawn pixel by pixel', () => {
  assert.deepEqual([0, 1, 9, 10, 12].map(glyph), [null, '1', '9', '+', '+']);
  const [edge, wide] = ['........:::o:::.', '.......::ooooo::'];
  for (const [c, middle] of [
    ['1', ['.......:ooo#ooo:', '.......:oo##ooo:', '.......oooo#oooo', '.......:ooo#ooo:', '.......:oo###oo:']],
    ['9', ['.......:oo###oo:', '.......:oo#o#oo:', '.......ooo###ooo', '.......:oooo#oo:', '.......:oo###oo:']],
    ['+', ['.......:ooooooo:', '.......:ooo#ooo:', '.......ooo###ooo', '.......:ooo#ooo:', '.......:ooooooo:']],
  ] as const) {
    assert.deepEqual(art(16, c), [...Array<string>(7).fill('.'.repeat(16)), edge, wide, ...middle, wide, edge], c);
  }
  for (const [side, diameter] of [[16, 9], [24, 14], [32, 18]] as const) {
    const rows = art(side, '5');
    rows.forEach((row, y) => [...row].forEach((px, x) => assert.ok(px === '.' || (x >= side - diameter && y >= side - diameter), `${side}: ${x}, ${y}`)));
    assert.ok(rows.join('').includes('#'));
  }
});

test('the badge blends over the icon, and a picture it cannot be drawn on is refused', () => {
  const lime = [0xd6, 0xdc, 0x48, 255];
  const badge = withBadge(Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => lime[i % 4] ?? 0), 16, 16, '1');
  const px = (x: number, y: number) => [...(badge ?? []).slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
  assert.deepEqual([px(2, 2), px(8, 12), px(11, 11)], [lime, [...AMBER, 255], [...AMBER_INK, 255]]);
  assert.equal(px(8, 7)[3], 255);
  assert.notDeepEqual(px(8, 7), lime, 'the soft edge takes some amber');
  for (const [size, w, h, c] of [[1600, 20, 20, '1'], [1024, 16, 8, '1'], [10, 16, 16, '1'], [1024, 16, 16, 'x']] as const) assert.equal(withBadge(new Uint8Array(size), w, h, c), null);
  assert.deepEqual([0, 1, 1.25, 1.5, 1.75, 2, 3, Number.NaN].map(traySide), [16, 16, 24, 24, 32, 32, 32, 16]);
});
