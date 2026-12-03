// Settings > Accounts and limits, Usage (ui/UsageSection.tsx): read on opening and on each filter, the total and each AI,
// the stacked timeline and its keyboard reading, day names on the clock that cut them, the breakdowns, the costliest
// conversations opening, and a failed read.
import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type UsageHistory, type UsageTotals, type UsageWindow, type Vendor } from '../../ui/api.ts';
import { compact, lang, money, t } from '../../ui/i18n.ts';
import { vendorName } from '../../ui/models.ts';
import { niceTop, scaleDigits, stepWords, UsageSection } from '../../ui/UsageSection.tsx';
import { check, deepEqual, equal, frames, ok } from './check.ts';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const totals = (over: Partial<UsageTotals> = {}): UsageTotals => ({
  replies: 1, inputTokens: 1000, outputTokens: 100, cacheReadTokens: 800, cacheWriteTokens: 100, apiValueUsd: 1,
  cost: { inputUsd: 0.1, cacheReadUsd: 0.2, cacheWriteUsd: 0.3, outputUsd: 0.4, otherUsd: 0 },
  cacheSavingsUsd: 0.5, unpricedReplies: 0, partialReplies: 0, mixedReplies: 0, cacheHitShare: 0.8, ...over,
});

function report(over: Partial<UsageHistory> = {}): UsageHistory {
  const claude = totals();
  const codex = totals({ apiValueUsd: 0.5 });
  return {
    start: NOW - 7 * DAY, end: NOW, total: totals({ replies: 3, apiValueUsd: 1.5, unpricedReplies: 2 }),
    rows: [{ vendor: 'claude', projectId: 'p1', usage: claude }, { vendor: 'codex', projectId: null, usage: codex }],
    unreadableConversations: 0, conversations: 2,
    vendors: [{ vendor: 'claude', conversations: 1, usage: claude }, { vendor: 'codex', conversations: 1, usage: codex }],
    models: [{ vendor: 'claude', model: 'claude-opus-5-5', usage: claude }, { vendor: 'codex', model: 'gpt-6.1-sol', usage: codex }],
    // The engine's order is not the screen's: the codex series comes first here and must still be drawn after Claude.
    timeline: { start: NOW - 7 * DAY, step: DAY, steps: 8, utcOffset: 0, series: [
      { vendor: 'codex', apiValueUsd: [0, 0, 0, 0, 0, 0, 0, 0.5], tokens: [0, 0, 0, 0, 0, 0, 0, 1100] },
      { vendor: 'claude', apiValueUsd: [0, 0, 0, 0, 0, 0, 1, 0], tokens: [0, 0, 0, 0, 0, 0, 1100, 0] },
    ] },
    top: [{ id: 'c1', title: 'Login screen', projectId: 'p1', usage: claude }, { id: 'c2', title: ' ', projectId: null, usage: codex }],
    limits: [],
    ...over,
  };
}

type Call = [UsageWindow, Vendor | undefined, string | undefined];

function mount(read: (...call: Call) => Promise<UsageHistory>, opened: [string, string | null][] = []) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:760px';
  document.body.append(host);
  const original = api.usageHistory;
  const calls: Call[] = [];
  api.usageHistory = (...call: Call) => { calls.push(call); return read(...call); };
  const dispose = render(() => createComponent(UsageSection, {
    projects: [{ id: 'p1', name: 'Shop', path: 'C:/fixture/shop' }],
    onOpenConversation: (id: string, projectId: string | null) => opened.push([id, projectId]),
  }), host);
  return { host, calls, stop: () => { dispose(); host.remove(); api.usageHistory = original; } };
}

// The check page may not hold the window's focus, and then focus() moves focus without its event (as in chat-groups).
const focusOn = (el: HTMLElement) => { el.focus(); if (!document.hasFocus()) el.dispatchEvent(new FocusEvent('focus')); };
const blurOff = (el: HTMLElement) => { el.blur(); if (!document.hasFocus()) el.dispatchEvent(new FocusEvent('blur')); };

const press = (host: HTMLElement, group: string, words: string) =>
  [...host.querySelectorAll<HTMLButtonElement>(`#${group} button`)].find((b) => b.textContent === words)!.click();

check('usage: the scale tops at a round 1, 2, 2.5 or 5 times a power of ten, and its lines carry the decimals they need', () => {
  deepEqual([0, 0.7, 1.3, 2.2, 37, 1100].map(niceTop), [1, 1, 2, 2.5, 50, 2000]);
  // $25 halves to $12.50, not "$13"; a cheap hour's $0.005 halves to $0.0025, not "$0.00".
  deepEqual([20, 25, 1, 0.5, 0.005, 0.25].map(scaleDigits), [0, 2, 2, 2, 4, 3]);
});

check('usage: a day is named on the clock the engine cut it with, whatever the zone or season of this screen', () => {
  // Sydney (+11) in summer: its 1 October started at 13:00 UTC on 30 September. Read with this screen's own zone and today's
  // rules, the label could fall on 30 September; on the engine's clock it is 1 October, and an hour step keeps its hour.
  const line = { start: Date.UTC(2026, 8, 30, 13), step: DAY, steps: 2, utcOffset: 11 * 3_600_000, series: [] };
  const day = (ms: number) => new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(ms);
  equal(stepWords(line, 0), day(Date.UTC(2026, 9, 1)));
  equal(stepWords(line, 1), day(Date.UTC(2026, 9, 2)));
  const hour = (ms: number) => new Intl.DateTimeFormat(lang(), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(ms);
  equal(stepWords({ ...line, step: 3_600_000 }, 1), hour(Date.UTC(2026, 9, 1, 1)));
});

check('usage: reads once on opening and again per filter, under its own heading, with the total and each AI', async () => {
  const view = mount(async () => report());
  try {
    await frames(2);
    deepEqual(view.calls, [['30d', undefined, undefined]], 'one read when the section opens, for 30 days');
    equal(view.host.querySelector('.use-title')!.textContent, t('usage.v.title'));
    equal(view.host.querySelector('section.use')!.getAttribute('aria-labelledby'), view.host.querySelector('.use-title')!.id);
    equal(view.host.querySelector('.use-big')!.textContent, money(1.5));
    const ais = [...view.host.querySelectorAll('.use-ais li')];
    equal(ais.length, 2);
    ok(ais[0]!.textContent!.includes(vendorName('claude')) && ais[0]!.textContent!.includes(money(1)), 'Claude first, at its value');
    ok(ais[1]!.textContent!.includes(vendorName('codex')) && ais[1]!.textContent!.includes(money(0.5)), 'then Codex');
    press(view.host, 'use-period', t('usage.v.7d'));
    await frames(2);
    deepEqual(view.calls.at(-1), ['7d', undefined, undefined]);
    const ai = view.host.querySelector<HTMLSelectElement>(`select[aria-label="${t('usage.v.ai')}"]`)!;
    ai.value = 'codex';
    ai.dispatchEvent(new Event('change', { bubbles: true }));
    const project = view.host.querySelector<HTMLSelectElement>(`select[aria-label="${t('usage.v.project')}"]`)!;
    project.value = 'p1';
    project.dispatchEvent(new Event('change', { bubbles: true }));
    await frames(2);
    deepEqual(view.calls.at(-1), ['7d', 'codex', 'p1']);
    const kinds = [...view.host.querySelectorAll('.use-kinds li')].map((li) => li.textContent);
    equal(kinds.length, 4, 'a kind with no value is not listed');
    ok(view.host.textContent!.includes(t('usage.v.unpriced', { n: 2 })), 'replies without a price are counted out loud');
  } finally { view.stop(); }
});

check('usage: the timeline draws each AI in its own colour and order, and the arrow keys read one day at a time', async () => {
  const view = mount(async () => report());
  try {
    await frames(2);
    const columns = [...view.host.querySelectorAll('.use-col')];
    equal(columns.length, 8);
    equal(columns[6]!.querySelectorAll('.use-seg.claude').length, 1);
    equal(columns[7]!.querySelectorAll('.use-seg.codex').length, 1);
    equal(columns[0]!.querySelector('.use-stack'), null, 'an empty day draws nothing');
    deepEqual([...view.host.querySelectorAll('.use-legend li')].map((li) => li.textContent), [vendorName('claude'), vendorName('codex')]);
    const chart = view.host.querySelector<HTMLElement>('.use-cols')!;
    const live = () => view.host.querySelector('.use-plot [aria-live]')!.textContent!;
    focusOn(chart);
    await frames(1);
    ok(live().includes(money(0.5)) && live().includes(vendorName('codex')), `focus reads the newest day: ${live()}`);
    ok(view.host.querySelector('.use-tip'), 'the tooltip shows the same step');
    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await frames(1);
    ok(live().includes(money(1)), `the day before: ${live()}`);
    ok(columns[6]!.classList.contains('on') && columns[7]!.classList.contains('dim'));
    blurOff(chart);
    await frames(1);
    equal(view.host.querySelector('.use-tip'), null, 'leaving the chart hides the tooltip');
    press(view.host, 'use-measure', t('usage.v.tokens'));
    await frames(1);
    equal(view.host.querySelector('.use-grid b')!.textContent, compact(2000), 'the scale follows the measure');
  } finally { view.stop(); }
});

check('usage: the breakdowns name projects and models, and the costliest conversation opens', async () => {
  const opened: [string, string | null][] = [];
  const view = mount(async () => report(), opened);
  try {
    await frames(2);
    const names = () => [...view.host.querySelectorAll('.use-table tbody th')].map((th) => th.firstElementChild!.textContent);
    deepEqual(names(), ['Opus 5.5', 'GPT-6.1 Sol']);
    press(view.host, 'use-by', t('usage.v.by.project'));
    await frames(1);
    deepEqual(names(), ['Shop', t('usage.v.chat')]);
    press(view.host, 'use-by', t('usage.v.by.day'));
    await frames(1);
    equal(names().length, 2, 'only days with use, newest first');
    press(view.host, 'use-by', t('usage.v.by.conversation'));
    await frames(1);
    const open = [...view.host.querySelectorAll<HTMLButtonElement>('.use-open')];
    deepEqual(open.map((b) => b.textContent), ['Login screen', t('usage.v.untitled')]);
    open[0]!.click();
    deepEqual(opened, [['c1', 'p1']]);
  } finally { view.stop(); }
});

check('usage: a failed read says so and Try again reads again; an empty period says there were no replies', async () => {
  let fail = true;
  const view = mount(async () => {
    if (fail) throw new Error('error.store.corrupt');
    return report({ total: totals({ replies: 0, apiValueUsd: 0 }), vendors: [], conversations: 0 });
  });
  try {
    await frames(2);
    ok(view.host.querySelector('[role="alert"]')!.textContent!.includes(t('usage.v.error')));
    fail = false;
    [...view.host.querySelectorAll<HTMLButtonElement>('.use-state button')].find((b) => b.textContent === t('usage.v.retry'))!.click();
    await frames(2);
    equal(view.calls.length, 2);
    equal(view.host.querySelector('[role="alert"]'), null);
    ok(view.host.textContent!.includes(t('usage.v.empty')));
  } finally { view.stop(); }
});
