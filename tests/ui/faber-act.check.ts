import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { Thread } from '../../ui/Thread.tsx';
import type { FaberAct, Message } from '../../ui/api.ts';
import { lang, useLanguage, t } from '../../ui/i18n.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';

/** Opens a closed line and waits for its rows, which are drawn only while it is open. */
const opened = async (line: HTMLDetailsElement) => { line.open = true; line.dispatchEvent(new Event('toggle')); await frames(1); };

check('faber-act: a reply and the message before it each say their acts in one closed line, with no reason on it', async () => {
  const wake: FaberAct = { kind: 'wake', actor: { who: 'faber' }, what: 'wake.keepGoing', why: 'act.why.keepGoing', change: 'keepGoing', sent: 'Please continue.' };
  const route: FaberAct = { kind: 'route', actor: { who: 'ai', vendor: 'codex', role: 'router' }, what: 'act.route.chose', why: 'reason.autoDefault', params: { model: 'A', effort: 'medium' } };
  const messages: Message[] = [
    { id: 'w', role: 'user', at: 1, text: 'private', wake: { why: 'wake.keepGoing' }, acts: [wake] },
    { id: 'r', role: 'assistant', at: 2, text: 'Answer here', acts: [route] },
    { id: 'u', role: 'user', at: 3, text: 'My words' },
  ];
  const root = document.createElement('div'); root.style.width = '720px'; document.body.append(root);
  const old = lang(); useLanguage('de');
  const changed: string[] = [];
  const dispose = render(() => createComponent(Thread, { messages, from: 0, conversationId: 'test', options: [], onBranch: () => {}, onActChange: (target) => changed.push(target) }), root);
  try {
    const lines = root.querySelectorAll<HTMLDetailsElement>('details.faber-act-group');
    equal(lines.length, 2);
    equal(lines[0]!.querySelector('summary')!.textContent, `${t('act.faber')} · ${t('act.count.keepGoing', { n: 1 })}`);
    // The router decided alone, so its line names it; the effort reads in the screen's language, never the raw "medium".
    const choice = lines[1]!.querySelector('summary')!.textContent!;
    equal(choice, `${t('act.router', { name: 'Codex' })} · ${t('act.route.chose', { model: 'A', effort: t('effort.medium').toLocaleLowerCase('de') })}`);
    for (const line of lines) {
      ok(!line.open, 'closed by default');
      ok(!line.querySelector('summary')!.textContent!.includes(t('act.why', { why: '' }).trim()), 'no reason on the closed line');
      equal(line.querySelectorAll('.faber-act').length, 0, 'rows are drawn only while open');
    }
    await opened(lines[0]!);
    const row = lines[0]!.querySelector<HTMLElement>('.faber-act')!;
    ok(row.textContent!.startsWith(t('act.wake.keepGoing').charAt(0).toLocaleUpperCase('de')), row.textContent!);
    ok(row.textContent!.includes(t('act.why', { why: t('act.why.keepGoing') })), 'opened, the reason is there');
    row.querySelector('button')!.click(); equal(changed[0], 'keepGoing');
    const disclosure = row.querySelector('details')!; ok(!disclosure.open); disclosure.open = true;
    equal(disclosure.querySelector('.faber-act-sent')!.textContent, wake.sent);
    ok(lines[1]!.compareDocumentPosition(root.querySelector('.ai > .md')!) & Node.DOCUMENT_POSITION_FOLLOWING);
    ok(root.querySelector('.you')!.textContent!.includes('My words'));
    for (const line of lines) ok(line.getBoundingClientRect().right <= root.getBoundingClientRect().right + 1, 'the line fits the narrow window');
  } finally { dispose(); root.remove(); useLanguage(old); }
});

check('faber-act: Faber messages with nothing drawn between them share one line that counts them', async () => {
  const report = (n: number): FaberAct => ({ kind: 'wake', actor: { who: 'faber' }, what: 'wake.childDone', why: 'act.why.childDone', sent: `Report ${n}` });
  const asked: FaberAct = { kind: 'wake', actor: { who: 'faber' }, what: 'wake.asked', why: 'act.why.asked', sent: 'May I delete it?' };
  const turn = (id: string, act: FaberAct, text = ''): Message[] => [
    { id: `${id}-w`, role: 'user', at: 1, text: act.sent!, wake: { why: act.what }, acts: [act] },
    { id: `${id}-r`, role: 'assistant', at: 2, status: 'done', text },
  ];
  // One wake turn, then the person, then three: the person's message ends the first line, and the empty replies end none.
  const messages: Message[] = [
    { id: 'q', role: 'user', at: 0, text: 'Build it' }, { id: 'a', role: 'assistant', at: 0, status: 'done', text: 'Started.' },
    ...turn('1', report(1), 'Read the first report.'),
    { id: 'u', role: 'user', at: 3, text: 'Go on' }, { id: 'b', role: 'assistant', at: 3, status: 'done', text: 'On it.' },
    ...turn('2', report(2)), ...turn('3', report(3)), ...turn('4', asked, 'Both parts are done.'),
  ];
  const root = document.createElement('div'); root.style.width = '720px'; document.body.append(root);
  const old = lang(); useLanguage('pt-BR');
  const dispose = render(() => createComponent(Thread, { messages, from: 0, conversationId: 'test', options: [], onBranch: () => {} }), root);
  try {
    const lines = [...root.querySelectorAll<HTMLDetailsElement>('details.faber-act-group')];
    equal(root.querySelectorAll('.run-block').length, 1, 'the three in a row are one run; the single turn is not');
    deepEqual(lines.map((line) => line.querySelector('summary')!.textContent), [
      `${t('act.faber')} · ${t('act.count.childDone', { n: 1 })}`,
    ], 'the run of three is inside its block');
  } finally { dispose(); root.remove(); useLanguage(old); }
});

check('faber-act: a Keep going run keeps its acts inside its block, in order with its turns', async () => {
  const act = (what: string, sent: string): FaberAct => ({ kind: 'wake', actor: { who: 'faber' }, what, why: what === 'wake.keepGoing' ? 'act.why.keepGoing' : 'act.why.childDone', sent });
  const turn = (id: string, what: string, text = ''): Message[] => [
    { id: `${id}-w`, role: 'user', at: 1, text: id, wake: { why: what }, acts: [act(what, `Sent ${id}`)] },
    { id: `${id}-r`, role: 'assistant', at: 2, status: 'done', text },
  ];
  const messages: Message[] = [
    { id: 'q', role: 'user', at: 0, text: 'Build it' }, { id: 'a', role: 'assistant', at: 0, status: 'done', text: 'Started.' },
    ...turn('k', 'wake.keepGoing'), ...turn('c1', 'wake.childDone'), ...turn('c2', 'wake.childDone', 'Halfway.'),
    ...turn('c3', 'wake.childDone'), ...turn('c4', 'wake.childDone', 'All done.'),
  ];
  const root = document.createElement('div'); root.style.width = '720px'; document.body.append(root);
  const old = lang(); useLanguage('en');
  const dispose = render(() => createComponent(Thread, { messages, from: 0, conversationId: 'test', options: [], onBranch: () => {} }), root);
  try {
    const block = root.querySelector<HTMLDetailsElement>('details.run-block')!;
    ok(block, 'the five turns are one run');
    equal(root.querySelectorAll('details.faber-act-group').length, 0, 'nothing of the run is in the thread');
    equal(root.querySelectorAll('article.ai').length, 2, 'the first answer and the one the run keeps open');
    block.open = true; block.dispatchEvent(new Event('toggle')); await frames(1);
    const lines = [...block.querySelectorAll<HTMLDetailsElement>('details.faber-act-group')];
    deepEqual(lines.map((line) => line.querySelector('summary')!.textContent), [
      `${t('act.faber')} · ${t('act.count.keepGoing', { n: 1 })} · ${t('act.count.childDone', { n: 2 })}`,
      `${t('act.faber')} · ${t('act.count.childDone', { n: 2 })}`,
    ]);
    ok(lines[0]!.compareDocumentPosition(block.querySelector('article.ai')!) & Node.DOCUMENT_POSITION_FOLLOWING, 'the acts come before the turn they started');
    await opened(lines[1]!);
    deepEqual([...lines[1]!.querySelectorAll('.faber-act-sent')].map((sent) => sent.textContent), ['Sent c3', 'Sent c4']);
  } finally { dispose(); root.remove(); useLanguage(old); }
});

check('faber-act: helpers handed out together are counted, and opened each row names its helper', async () => {
  const helper = (call: string, model: string): FaberAct => ({ kind: 'helper', actor: { who: 'ai', vendor: 'claude', model, role: 'helper' }, what: 'act.helper.started', params: { call }, sent: `Brief ${call}` });
  const route: FaberAct = { kind: 'route', actor: { who: 'ai', vendor: 'codex', role: 'router' }, what: 'act.route.chose', params: { model: 'A', effort: 'medium' } };
  const messages: Message[] = [{ id: 'r', role: 'assistant', at: 2, text: 'Answer here', acts: [route, helper('h1', 'claude-opus-5-5'), helper('h2', 'claude-haiku-5-5'), helper('h3', 'claude-opus-5-5')] }];
  const root = document.createElement('div'); root.style.width = '720px'; document.body.append(root);
  const old = lang(); useLanguage('en');
  const dispose = render(() => createComponent(Thread, { messages, from: 0, conversationId: 'test', options: [], onBranch: () => {} }), root);
  try {
    const lines = root.querySelectorAll<HTMLDetailsElement>('details.faber-act-group');
    equal(lines.length, 1, 'the route and the helpers share one line');
    equal(lines[0]!.querySelector('summary')!.textContent, `${t('act.faber')} · ${t('act.route.chose', { model: 'A', effort: t('effort.medium').toLocaleLowerCase('en') })} · ${t('act.count.helpers', { n: 3 })}`);
    root.style.width = '220px';
    const summary = lines[0]!.querySelector('summary')!;
    const [mark, words] = [...summary.children].map((el) => el.getBoundingClientRect());
    ok(words!.height > 25 && mark!.right <= words!.left && summary.getBoundingClientRect().height < words!.height + 8, 'long words wrap beside their mark, with the arrow after them');
    root.style.width = '720px';
    await opened(lines[0]!);
    const rows = lines[0]!.querySelectorAll<HTMLElement>(':scope > .faber-act');
    equal(rows.length, 4);
    equal(rows[1]!.querySelector('.faber-act-line')!.textContent, t('act.helper', { name: 'Opus 5.5' }), 'a helper row only names its helper');
    equal(lines[0]!.querySelectorAll('.faber-act-sent')[1]!.textContent, 'Brief h2');
  } finally { dispose(); root.remove(); useLanguage(old); }
});

check('faber-act: a helper joining a reply keeps an open line open, in place and focused', async () => {
  const helper = (call: string): FaberAct => ({ kind: 'helper', actor: { who: 'ai', vendor: 'codex', model: 'gpt-6.1-terra', role: 'helper' }, what: 'act.helper.started', params: { call }, sent: `Brief ${call}` });
  const reply = (acts: FaberAct[]): Message[] => [{ id: 'r', role: 'assistant', status: 'streaming', at: 2, text: 'Working', acts }];
  const [messages, setMessages] = createSignal(reply([helper('h1')]));
  const root = document.createElement('div'); root.style.width = '720px'; document.body.append(root);
  const dispose = render(() => createComponent(Thread, { get messages() { return messages(); }, from: 0, conversationId: 'test', options: [], onBranch: () => {} }), root);
  try {
    const line = root.querySelector<HTMLDetailsElement>('details.faber-act-group')!;
    equal(line.querySelector('summary')!.textContent, `${t('act.faber')} · ${t('act.count.helpers', { n: 1 })}`, 'one helper is already counted');
    await opened(line);
    const brief = line.querySelector<HTMLDetailsElement>('.faber-act details.disclosure')!; brief.open = true;
    const inner = brief.querySelector<HTMLElement>('summary')!; inner.focus();
    setMessages(reply([helper('h1'), helper('h2')]));
    ok(line.isConnected && brief.isConnected && brief.open, 'one to two keeps the line and its open brief');
    equal(document.activeElement, inner, 'focus stays on the open brief');
    const summary = line.querySelector<HTMLElement>('summary')!; summary.focus();
    setMessages(reply([helper('h1'), helper('h2'), helper('h3')]));
    equal(root.querySelector('details.faber-act-group'), line, 'the same element');
    ok(line.open, 'still open');
    equal(document.activeElement, summary, 'focus stays on the line');
    equal(summary.textContent, `${t('act.faber')} · ${t('act.count.helpers', { n: 3 })}`);
    equal(line.querySelectorAll(':scope > .faber-act').length, 3);
  } finally { dispose(); root.remove(); }
});

check('faber-act: a command the AI ran without asking in Full access says what was done or tried, why, and opens the mode', async () => {
  const ran: FaberAct = { kind: 'reach', actor: { who: 'faber' }, what: 'act.reach.settings', why: 'act.why.fullAccess', change: 'settings' };
  const failed: FaberAct = { kind: 'reach', actor: { who: 'faber' }, what: 'act.reach.failed.rewind', why: 'act.why.fullAccess', change: 'settings' };
  const messages: Message[] = [{ id: 'r', role: 'assistant', at: 2, text: 'Done.', acts: [ran, failed] }];
  const root = document.createElement('div'); root.style.width = '720px'; document.body.append(root);
  const old = lang(); useLanguage('pt-BR');
  const changed: string[] = [];
  const dispose = render(() => createComponent(Thread, { messages, from: 0, conversationId: 'test', options: [], onBranch: () => {}, onActChange: (target) => changed.push(target) }), root);
  try {
    const line = root.querySelector<HTMLDetailsElement>('details.faber-act-group')!;
    equal(line.querySelector('summary')!.textContent, `${t('act.faber')} · ${t('act.reach.settings')} · ${t('act.reach.failed.rewind')}`, 'a failed try is said too');
    await opened(line);
    const rows = line.querySelectorAll<HTMLElement>('.faber-act');
    equal(rows.length, 2);
    const upper = (key: Parameters<typeof t>[0]) => { const s = t(key); return s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1); };
    const text = rows[0]!.querySelector('.faber-act-line > span')!.textContent!;
    equal(text, `${upper('act.reach.settings')} · ${t('act.why', { why: t('act.why.fullAccess') })}`);
    ok(text.includes(t('access.level.dontAsk')), 'it names the mode as Settings does');
    ok(!/\bact\.|settings|Full access/.test(text), `only the screen's own words, in its language: ${text}`);
    const change = rows[0]!.querySelector('button')!;
    equal(change.textContent, t('act.change')); change.click(); equal(changed[0], 'settings');
    for (const row of rows) ok(row.getBoundingClientRect().right <= root.getBoundingClientRect().right + 1, 'the row fits the narrow window');
  } finally { dispose(); root.remove(); useLanguage(old); }
});
