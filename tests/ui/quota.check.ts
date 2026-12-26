import { createComponent, type JSX } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Message, type RunningItem, type Summary, type VendorUsage } from '../../ui/api.ts';
import { percent, t, useLanguage, type Lang } from '../../ui/i18n.ts';
import { QuotaCard } from '../../ui/QuotaCard.tsx';
import { Running } from '../../ui/Running.tsx';
import { Settings } from '../../ui/Settings.tsx';
import { Sidebar, untilReset, windowName } from '../../ui/Sidebar.tsx';
import { ageOf, floorOnly, freshness, lineReading, seedQuotas, weeklyAvailable } from '../../ui/sidebar.ts';
import { Thread } from '../../ui/Thread.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const NOW = 1_800_000_000_000;
const at = (secondsAgo: number) => NOW / 1000 - secondsAgo;

const usage = (over: Partial<VendorUsage> & { readAt?: number; uncounted?: number | null } = {}): VendorUsage[] => [{
  vendor: 'codex', plan: 'pro', state: 'ok', learning: false, relearning: false, outsideShare: null, foreignUse: false,
  overageOn: false, billedPerUse: false, billingUnknown: false, askForPlan: false, paidPossible: false, ownSpendUsd: 0, unmetered: 0,
  counting: over.counting ?? false,
  windows: [{ name: 'seven_day', used: 0.44, elapsed: 0.5, expected: 0.5, resetsAt: NOW / 1000 + 86_400, readAt: over.readAt ?? at(240), uncounted: over.uncounted ?? null }],
}];

const quotas = { 'codex:seven_day': { vendor: 'codex' as const, window: 'seven_day', used: 0.44, resetsAt: NOW / 1000 + 86_400 } };

check('quota: Antigravity shows the tightest live group and identifies its window', () => {
  useLanguage('pt-BR');
  try {
    const readings = seedQuotas([
      { vendor: 'gemini', window: 'seven_day_agy_gemini', used: 0.25, resetsAt: at(-3600) },
      { vendor: 'gemini', window: 'five_hour_agy_3p', used: 0.86, resetsAt: at(-1800) },
      { vendor: 'gemini', window: 'seven_day_agy_argon', used: 1, resetsAt: at(1) },
    ]);
    const line = lineReading(readings, 'gemini', NOW)!;
    equal(line.used, 0.86);
    equal(windowName(line.window), `Claude e GPT · ${t('quota.five_hour')}`);
    equal(windowName('seven_day_agy_argon'), `Gemini 4 Argon · ${t('quota.seven_day')}`);
  } finally { useLanguage('en'); }
});

function sidebar(u: VendorUsage[], withQuota = true) {
  const host = document.createElement('div');
  const dispose = render(() => createComponent(Sidebar, {
    conversations: [], projects: [], vendors: ['codex'], version: 'test', place: { area: 'chat' }, running: [],
    quotas: withQuota ? quotas : {}, usage: u, now: NOW,
    onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {},
    onOpen: () => {}, onRemove: () => {}, onSettings: () => {},
  }), host);
  // What the sidebar says about the vendors: the visible words and the tooltips, which hold the age and the counting mark.
  const text = () => [host.querySelector('.usage')!.textContent, ...[...host.querySelectorAll<HTMLElement>('.usage .vendor')].map((v) => v.title)].join(' | ');
  return { host, dispose, text };
}

check('quota: unused days carry over and the sidebar announces what is available today', () => {
  const reading = { ...quotas['codex:seven_day'], used: 0, resetsAt: at(-6 * 86_400) };
  equal(weeklyAvailable(reading, NOW - 1), 1 / 7);
  equal(weeklyAvailable(reading, NOW), 2 / 7);
  equal(weeklyAvailable({ ...reading, used: 0.30 }, NOW), 0);
  equal(weeklyAvailable({ ...reading, resetsAt: 0 }, NOW), undefined);
  equal(weeklyAvailable({ ...reading, window: 'five_hour' }, NOW), undefined);
  const s = sidebar(usage());
  try {
    const words = t('quota.availableToday', { share: percent(0.56, 2) });
    const line = s.host.querySelector<HTMLElement>('.usage .vendor')!;
    ok(line.title.includes(words));
    ok(line.querySelector('.sr')?.textContent === words);
  } finally { s.dispose(); }
});

check('quota: a reading says its age in plain words', () => {
  deepEqual(ageOf(at(10), NOW), { key: 'quota.age.now', n: 0 });
  deepEqual(ageOf(at(240), NOW), { key: 'quota.age.min', n: 4 });
  deepEqual(ageOf(at(2 * 3600 + 120), NOW), { key: 'quota.age.hour', n: 2 });
  deepEqual(ageOf(at(3 * 86_400), NOW), { key: 'quota.age.day', n: 3 });
  deepEqual(ageOf(at(-500), NOW), { key: 'quota.age.now', n: 0 }, 'a clock that went back is not an age from the future');
});

check('quota: freshness takes the newest window, shows a number only where there is a conversion', () => {
  const none = freshness(usage({ counting: true }), 'codex');
  deepEqual([none.counting, none.uncountedPoints], [true, undefined], 'the marker without a number');
  const some = freshness(usage({ counting: true, uncounted: 0.02 }), 'codex', 'seven_day');
  equal(some.uncountedPoints, 2);
  equal(freshness(usage({ counting: true, uncounted: 0.001 }), 'codex').uncountedPoints, undefined, 'under half a point is not a number');
  deepEqual(freshness([], 'codex'), { counting: false });
});

check('quota: the sidebar shows the age, the marker and the not-yet-counted estimate (pt-BR)', () => {
  useLanguage('pt-BR');
  const s = sidebar(usage({ counting: true, uncounted: 0.02 }));
  try {
    const text = s.text();
    ok(text.includes('56%'), text);
    ok(text.includes('cerca de 2% a mais ainda sem contar'), `the estimate is in the tooltip of the line: ${text}`);
    ok(text.includes('há 4 min'), text);
    ok(text.includes('ainda contando'), text);
  } finally { s.dispose(); }
});

check('quota: without recent work the number is final, and without a conversion no estimate is invented', () => {
  useLanguage('pt-BR');
  const calm = sidebar(usage({ readAt: at(10) }));
  try {
    ok(calm.text().includes('agora'), calm.text());
    ok(!calm.text().includes('ainda contando'), calm.text());
    ok(!calm.text().includes('+~'), calm.text());
  } finally { calm.dispose(); }
  const marker = sidebar(usage({ counting: true }));
  try {
    ok(marker.text().includes('ainda contando'), marker.text());
    ok(!marker.text().includes('+~'), 'the marker alone: no estimate without a measured conversion');
  } finally { marker.dispose(); }
  const unread = sidebar([], false);
  try {
    ok(!unread.text().includes('há'), 'a vendor never read has no age');
  } finally { unread.dispose(); }
});

// The 2026-10-29 live look: the bars said "≥ 24 %" and "16 %" with what they measure only on hover.
check('quota: each sidebar line says whose quota and how much is free in words, on one line at the sidebar width in every language', () => {
  for (const lang of ['en', 'pt-BR', 'es', 'fr', 'de'] as Lang[]) {
    useLanguage(lang);
    const s = sidebar(usage({ counting: true }));
    s.host.style.width = '288px';
    document.body.append(s.host);
    try {
      const line = s.host.querySelector<HTMLElement>('.usage .vendor')!;
      equal(line.querySelector('.name')?.textContent, 'Codex', `${lang}: the AI is named on the line`);
      equal(`${line.querySelector('.share')?.textContent} ${line.querySelector('.used')?.textContent}`, `${percent(0.56)} ${t('quota.free')}`, `${lang}: the share says it is free`);
      ok(line.title.startsWith('Codex · '), `${lang}: the tooltip is as before: ${line.title}`);
      const name = line.querySelector<HTMLElement>('.name')!.getBoundingClientRect();
      const share = line.querySelector<HTMLElement>('.used')!.getBoundingClientRect();
      ok(Math.abs(name.top - share.top) <= 2 && share.right <= line.getBoundingClientRect().right + 0.5, `${lang}: one line inside the sidebar`);
    } finally { s.dispose(); s.host.remove(); }
  }
  useLanguage('en');
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// The owner's 2026-11-22 report: with work always running, every line said "at least" and never the share as read.
check('quota: a recent reading shows the share as read while still counting; only an old one says "up to"', async () => {
  useLanguage('pt-BR');
  ok(!floorOnly(freshness(usage({ counting: true, readAt: at(540) }), 'codex'), NOW), 'nine minutes on a clock that may be a minute behind');
  ok(floorOnly(freshness(usage({ counting: true, readAt: at(541) }), 'codex'), NOW));
  ok(!floorOnly(freshness(usage({ readAt: at(30 * 60) }), 'codex'), NOW), 'a settled reading stands between two timed readings');
  ok(floorOnly(freshness(usage({ readAt: at(24 * 3600) }), 'codex'), NOW), 'a reading a day old is never shown as the share now');
  ok(floorOnly({ counting: true }, NOW), 'no read time: a floor');
  ok(!floorOnly(freshness(usage({ counting: true, readAt: at(-60) }), 'codex'), NOW), 'read since the clock last moved');
  ok(floorOnly(freshness(usage({ counting: true, readAt: at(-61) }), 'codex'), NOW), 'the system clock went back: age unknown');
  for (const [readAt, free, used] of [[at(240), '56%', '44%'], [at(660), 'até 56%', 'pelo menos 44%']] as const) {
    const u = usage({ counting: true, readAt });
    const s = sidebar(u);
    const host = document.createElement('div');
    document.body.append(host);
    const props = { start: 'accounts', look: { appearance: { base: 'sala' }, vars: {}, scheme: 'dark', motion: 'none', effects: {}, checks: [], notices: [] }, saved: {}, vendors: ['codex'],
      quotas, now: NOW, usage: u, onClose: () => {}, onSave: async () => true, onOpenSetup: () => {} } as unknown as Parameters<typeof Settings>[0];
    const dispose = render(() => createComponent(Settings, props), host);
    try {
      await tick();
      const line = s.host.querySelector<HTMLElement>('.usage .vendor')!;
      equal(line.querySelector('.share')?.textContent, free, 'the sidebar line');
      ok(line.title.includes('ainda contando') && line.querySelector('.sr')?.textContent === 'ainda contando', `the marker stays beside the number: ${line.title}`);
      host.querySelector<HTMLButtonElement>('.acct[data-vendor="codex"] .acct-head button[aria-expanded]')!.click();
    await tick();
    equal(host.querySelector('.acct[data-vendor="codex"] .urow .share')?.textContent, `${used} ainda contando`, 'Settings still reports used quota');
    } finally { s.dispose(); dispose(); host.remove(); }
  }
});

/** Runs a check with both CLIs saying someone is signed in, as the accounts section asks them when it opens. */
async function signedIn<T>(run: () => Promise<T> | T): Promise<T> {
  const was = api.setupCheck;
  api.setupCheck = async (vendor) => ({ vendor, installed: true, account: 'signedIn', canInstall: false });
  try { return await run(); } finally { api.setupCheck = was; }
}

check('quota: missing readings explain where to check the limit', () => signedIn(async () => {
  useLanguage('en');
  const s = sidebar(usage(), false);
  const host = document.createElement('div');
  document.body.append(host);
  const props = { start: 'accounts', look: { appearance: { base: 'sala' }, vars: {}, scheme: 'dark', motion: 'none', effects: {}, checks: [], notices: [] }, saved: {}, vendors: ['codex'],
    quotas: {}, now: NOW, usage: usage(), onClose: () => {}, onSave: async () => true, onOpenSetup: () => {} } as unknown as Parameters<typeof Settings>[0];
  const dispose = render(() => createComponent(Settings, props), host);
  try {
    await tick();
    ok(s.host.querySelector('.usage .vendor')!.textContent!.includes(t('side.usage')), s.text());
    ok(!s.host.querySelector('.usage .meter'), 'no empty bar for an unknown reading');
    host.querySelector<HTMLButtonElement>('.acct[data-vendor="codex"] .acct-head button[aria-expanded]')!.click();
    await tick();
    ok(host.textContent!.includes(t('quota.unavailable')), host.textContent!);
    ok(!host.querySelector('.acct[data-vendor="codex"] .meter'), 'no empty bar in Settings');
  } finally { s.dispose(); dispose(); host.remove(); }
}));

check('quota: Settings spells out the estimate and the age, behind the Details of the account', async () => {
  useLanguage('pt-BR');
  const host = document.createElement('div');
  document.body.append(host);
  const props = { start: 'accounts', look: { appearance: { base: 'sala' }, vars: {}, scheme: 'dark', motion: 'none', effects: {}, checks: [], notices: [] }, saved: {}, vendors: ['codex'],
    quotas, now: NOW, usage: usage({ counting: true, uncounted: 0.02 }), onClose: () => {}, onSave: async () => true, onOpenSetup: () => {} } as unknown as Parameters<typeof Settings>[0];
  const dispose = render(() => createComponent(Settings, props), host);
  try {
    ok(!host.textContent!.includes('Atualizado há 4 min'), 'the notes are closed until Details opens');
    host.querySelector<HTMLButtonElement>('.acct[data-vendor="codex"] .acct-head button[aria-expanded]')!.click();
    await tick();
    host.querySelector<HTMLButtonElement>('#acct-codex-details')!.click();
    await tick();
    const text = host.textContent!;
    ok(text.includes('cerca de 2% a mais ainda sem contar'), text);
    ok(text.includes('Atualizado há 4 min'), text);
    ok(text.includes('O número ainda pode subir'), text);
  } finally { dispose(); host.remove(); }
});

check('quota: Settings gives each window its own age, never the newest one', async () => {
  useLanguage('pt-BR');
  const two = usage({ readAt: at(10) });
  two[0].windows.push({ name: 'five_hour', used: 0.1, elapsed: 0.5, expected: 0.5, resetsAt: NOW / 1000 + 3600, readAt: at(3 * 3600), uncounted: null });
  const host = document.createElement('div');
  document.body.append(host);
  const props = { start: 'accounts', look: { appearance: { base: 'sala' }, vars: {}, scheme: 'dark', motion: 'none', effects: {}, checks: [], notices: [] }, saved: {}, vendors: ['codex'],
    quotas: { ...quotas, 'codex:five_hour': { vendor: 'codex' as const, window: 'five_hour', used: 0.1, resetsAt: NOW / 1000 + 3600 } }, now: NOW, usage: two, onClose: () => {}, onSave: async () => true, onOpenSetup: () => {} } as unknown as Parameters<typeof Settings>[0];
  const dispose = render(() => createComponent(Settings, props), host);
  try {
    host.querySelector<HTMLButtonElement>('.acct[data-vendor="codex"] .acct-head button[aria-expanded]')!.click();
    await tick();
    host.querySelector<HTMLButtonElement>('#acct-codex-details')!.click();
    await tick();
    const ages = [...host.querySelectorAll('.wnote .age')].map((e) => e.textContent);
    deepEqual(ages.sort(), ['Atualizado agora', 'Atualizado há 3 h'].sort());
  } finally { dispose(); host.remove(); }
});

check('quota: Settings says running low only for a nearly used window, and fast use calmly (C002)', () => signedIn(async () => {
  const stateText = async (state: VendorUsage['state']) => {
    const u = usage();
    u[0].state = state;
    const host = document.createElement('div');
    document.body.append(host);
    const props = { start: 'accounts', look: { appearance: { base: 'sala' }, vars: {}, scheme: 'dark', motion: 'none', effects: {}, checks: [], notices: [] }, saved: {}, vendors: ['codex'],
      quotas, now: NOW, usage: u, onClose: () => {}, onSave: async () => true, onOpenSetup: () => {} } as unknown as Parameters<typeof Settings>[0];
    const dispose = render(() => createComponent(Settings, props), host);
    try {
      await tick();
      await tick();
      const pill = host.querySelector('.acct[data-vendor="codex"] .acct-pill')!;
      return { text: pill.textContent!, amber: pill.classList.contains('warn') };
    } finally { dispose(); host.remove(); }
  };
  useLanguage('pt-BR');
  deepEqual(await stateText('fast'), { text: 'Rápido', amber: false });
  deepEqual(await stateText('low'), { text: 'Baixa', amber: true });
  deepEqual(await stateText('out'), { text: 'Esgotada', amber: true });
  for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
    useLanguage(language);
    const fast = await stateText('fast');
    ok(!fast.amber && !/acabando|running low|poca cuota|faible|knapp|baja|baixa|low|out|épuis/i.test(fast.text), `${language}: "${fast.text}" must not alarm`);
  }
}));

check('quota: Auto never alarms about quota that is far from the limit (C002)', () => {
  const reply = (kind: 'fast' | 'low') => ({ id: 'reply', role: 'assistant', text: 'Answer', at: 1, status: 'done', vendor: 'claude',
    reason: 'reason.route.code.medium', pace: { kind, vendor: 'codex' } }) as Message;
  const said = (kind: 'fast' | 'low') => {
    const host = document.createElement('div');
    const dispose = render(() => createComponent(Thread, { conversationId: 'chat', messages: [reply(kind)], from: 0, options: [], onBranch: () => {} }), host);
    try { return host.querySelector('.pace')!.textContent!; } finally { dispose(); }
  };
  useLanguage('pt-BR');
  equal(said('fast'), t('reason.pace.fast', { vendor: 'Codex', other: 'Claude' }));
  equal(said('low'), t('reason.pace.low', { vendor: 'Codex', other: 'Claude' }));
  for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
    useLanguage(language);
    ok(!/acabando|running out|running low|agotando|épuis|ausgeht/i.test(said('fast')), `${language}: "${said('fast')}" must not alarm`);
  }
});

check('quota: handoff names both AIs and the exhausted model, while same-AI and old moves stay honest', async () => {
  const previousWidth = document.documentElement.style.width;
  document.documentElement.style.width = '720px';
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      for (const detail of ['full', 'summary', 'recent'] as const) {
        for (const source of ['claude', 'codex', undefined] as const) {
          for (const model of ['claude-sonnet-4-6', undefined]) {
            const message: Message = { id: 'move', role: 'assistant', text: 'Answer', at: 1, status: 'done',
              vendor: 'codex', model: 'gpt-6.1-sol', movedFrom: source, movedFromModel: model,
              reason: 'reason.moved.' + detail, acts: [{ kind: 'recovery', actor: { who: 'faber' }, what: 'act.recovery.moved', params: { vendor: 'Codex' } }] };
            const host = document.createElement('div');
            document.body.append(host);
            const dispose = render(() => createComponent(Thread, { conversationId: 'chat', messages: [message], from: 0, options: [], onBranch: () => {} }), host);
            try {
              await tick();
              const title = host.querySelector<HTMLElement>('.ai .model')!.title;
              const expected = source === 'claude'
                ? t(`reason.moved.${detail}`, { from: model ? 'Claude (Sonnet 4.6)' : 'Claude', to: 'Codex' })
                : t(`reason.moved.same.${detail}`, { to: 'Codex' });
              ok(title.includes(expected), language + ': ' + title + ' expected ' + expected);
              ok(!host.textContent!.includes('out of quota'), host.textContent!);
              ok(host.scrollWidth <= host.clientWidth + 1, 'handoff fits a 720px window');
            } finally { dispose(); host.remove(); }
          }
        }
      }
    }
  } finally { document.documentElement.style.width = previousWidth; }
});

// "Until 5 h" reads as five o'clock: the time is how long is left, beside a word that says so.
check('quota: a wait says how much time is left, never a clock time, in every language', () => {
  const previousWidth = document.documentElement.style.width;
  document.documentElement.style.width = '720px';
  const noop = () => {};
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      for (const [waitUntil, name] of [[Date.now() / 1000 + 5 * 3600 - 60, 'five hours'], [Date.now() / 1000 - 1, 'now']] as const) {
        const when = untilReset(waitUntil);
        const reply: Message = { id: 'r', role: 'assistant', at: 1, text: '', status: 'error', vendor: 'claude', model: 'claude-sonnet-5-5', reason: 'reason.waiting', error: 'error.quotaWait', waitUntil };
        const item: RunningItem = { conversationId: 'c', turnId: 'r', title: 'Site', area: 'chat', state: 'working', since: 0, permissions: [], waitUntil };
        const row = { id: 'c', title: 'Site', area: 'chat', updatedAt: 1 } as Summary;
        const views: [string, string, () => JSX.Element][] = [
          ['card', '.quota-card p', () => createComponent(QuotaCard, { id: 'c', m: reply, usage: [] })],
          ['running', '.runcol', () => createComponent(Running, { items: [item], projects: [], modal: false, onOpen: noop, onClose: noop, ref: noop })],
          ['sidebar', '.waiting-label', () => createComponent(Sidebar, {
            conversations: [row], projects: [], vendors: ['claude'], version: 'test', place: { area: 'chat' }, running: [item], quotas: {}, usage: [], now: Date.now(),
            onNew: noop, onArea: noop, onProject: noop, onNewIn: noop, onAddProject: noop, onOpen: noop, onRemove: noop, onSettings: noop,
          })],
        ];
        for (const [place, at, view] of views) {
          const host = document.createElement('div');
          document.body.append(host);
          const dispose = render(view, host);
          try {
            const words = host.querySelector(at)?.textContent ?? '';
            ok(words.includes(when), `${language} ${place}, ${name}: "${words}" says ${when}`);
            ok(!/(?:until|até|hasta|jusqu’à|bis) (?:5|now|agora|ahora|maintenant|jetzt)/i.test(words), `${language} ${place}: "${words}" reads as a clock time`);
            ok(host.scrollWidth <= host.clientWidth + 1, `${language} ${place} fits a 720px window`);
          } finally { dispose(); host.remove(); }
        }
      }
      for (const key of ['reason.waiting', 'run.waiting', 'error.quotaWait'] as const) {
        ok(!/(?:until|até|hasta|jusqu’à|bis|returns|volta|vuelve|revient|kehrt) \{when\}/.test(t(key)), `${language} ${key}: "${t(key)}"`);
      }
    }
  } finally { useLanguage('en'); document.documentElement.style.width = previousWidth; }
});

check('quota: the French window label starts with a capital', () => {
  useLanguage('fr');
  try { equal(t('quota.window', { window: '5 heures' }), 'Limite sur 5 heures'); }
  finally { useLanguage('en'); }
});
