import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { App } from '../../ui/App.tsx';
import { api, type AppEvent, type AppState, type Conversation, type Message, type Settings as Saved } from '../../ui/api.ts';
import { Composer } from '../../ui/Composer.tsx';
import { store } from '../../ui/running.ts';
import { t } from '../../ui/i18n.ts';
import recorded from '../fixtures/conversation-changes.json';
import { check, deepEqual, equal, ok } from './check.ts';

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

// A project conversation with a reply at work, so an access change reaches it. Puts the page back when closed.
async function mountWorking(edit?: (c: Conversation) => void, over: Partial<AppState> = {}, extra: object[] = []) {
  const was = { open: api.open, state: api.state, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts, changes: api.changes, saveSettings: api.saveSettings, setChoice: api.setChoice, setAccess: api.setAccess };
  const place = localStorage.getItem('faber.place');
  const c = structuredClone(recorded.conversation) as Conversation;
  c.messages = [{ id: 'u1', role: 'user', text: 'Fix the page.', at: 1 }, { id: 'a1', role: 'assistant', text: 'Working on it.', at: 2, status: 'streaming', vendor: 'claude' }] as Message[];
  c.area = 'project'; c.projectId = 'p1';
  edit?.(c);
  const initial = {
    conversations: [{ id: c.id, title: c.title, area: 'project', projectId: 'p1', updatedAt: c.updatedAt }],
    projects: [{ id: 'p1', name: 'Greeting', path: 'E:/greeting' }], vendors: ['claude'],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } } as Saved,
    running: { revision: store.list().revision + 1, items: [{ conversationId: c.id, turnId: 'a1', title: c.title, area: 'project', projectId: 'p1', state: 'working', since: 2, permissions: [] }, ...extra] },
    quotas: [], usage: [], models: [], version: 'test',
    look: { vars: {}, scheme: 'dark', motion: 'none', checks: [], notices: [], effects: { ambient: false, texture: false, glow: false },
      appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } } },
  ...over } as unknown as AppState;
  const saves: Saved[] = [];
  const access: string[] = [];
  const choices: unknown[] = [];
  const changeReads = { n: 0 };
  api.open = async () => c; api.state = async () => initial;
  api.warm = async () => {}; api.routeDraft = async () => {};
  api.setClock = async () => {}; api.setShellTexts = async () => {};
  api.changes = async () => { changeReads.n++; return { files: [], incomplete: false }; };
  api.saveSettings = async (patch) => { saves.push(patch); return { settings: { ...initial.settings, ...patch }, look: initial.look } as never; };
  api.setChoice = async (_id, choice) => { choices.push(choice); };
  api.setAccess = async (_id, level) => { access.push(level); return level; };
  localStorage.setItem('faber.place', JSON.stringify({ area: 'project', projectId: 'p1', id: c.id }));
  store.offer(initial.running);
  const host = document.createElement('div');
  document.body.append(host);
  let hear!: (event: AppEvent) => void;
  const dispose = render(() => createComponent(App, { initial, inbox: { take: (listener?: (event: AppEvent) => void) => { if (listener) hear = listener; } } }), host);
  await settle();
  return {
    host, c, saves, access, choices, changeReads, hear: (event: AppEvent) => hear(event),
    close: () => { dispose(); host.remove(); Object.assign(api, was); if (place === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', place); },
  };
}

check('shown is true: a stricter access choice with a reply at work asks before it stops it, and Keep as it was stops nothing', async () => {
  const view = await mountWorking();
  try {
    const pick = async (mode: 'ask' | 'dontAsk') => {
      view.host.querySelector<HTMLButtonElement>('.permission-chip button')!.click();
      await settle();
      [...document.querySelectorAll<HTMLElement>('.permission-chip [role="option"]')].find((o) => o.querySelector('b')!.textContent === t(`access.level.${mode}`))!.click();
      await settle();
    };
    const toast = () => [...view.host.querySelectorAll<HTMLElement>('.toast')].find((el) => el.textContent!.includes(t('access.stopApply')));
    await pick('ask');
    ok(toast()?.textContent?.includes(t('access.stopAsk', { n: 1 })), 'the reply that would stop is counted in words');
    deepEqual(view.access, [], 'nothing is saved, so nothing stops, before the answer');
    [...toast()!.querySelectorAll('button')].find((b) => b.textContent === t('access.stopKeep'))!.click();
    await settle();
    equal(toast(), undefined, 'the question goes');
    deepEqual(view.access, [], 'keeping it as it was saves nothing');
    await pick('ask');
    [...toast()!.querySelectorAll('button')].find((b) => b.textContent === t('access.stopApply'))!.click();
    await settle();
    deepEqual(view.access, ['ask'], 'Stop and apply saves the stricter level of this conversation, which stops its reply');
    deepEqual(view.saves, [], 'the default for new conversations does not move (board F08)');
    await pick('dontAsk');
    equal(toast(), undefined, 'a looser choice never asks to stop');
    view.host.querySelector<HTMLButtonElement>('.access-confirm .stop')!.click();
    await settle();
    deepEqual(view.access, ['ask', 'dontAsk'], 'Full access applies once confirmed');
    await pick('ask');
    ok(toast(), 'asked again');
    view.access.length = 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    equal(toast(), undefined, 'Escape answers keep');
    deepEqual(view.access, [], 'and saves nothing');
  } finally { view.close(); }
});

check('shown is true: Keep going says it starts when this reply ends while a reply runs', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [busy, setBusy] = createSignal(true);
  const dispose = render(() => createComponent(Composer, {
    vendors: ['claude'], options: [], choice: { vendor: 'claude' }, get busy() { return busy(); }, keepGoing: true, onKeepGoing: () => {}, placeholder: 'Write here',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root);
  try {
    const chip = () => root.querySelector<HTMLButtonElement>('.keep')!;
    equal(chip().title, t('composer.keepGoing.onLater'));
    setBusy(false);
    equal(chip().title, t('composer.keepGoing.on'), 'once the reply is over it is simply on');
  } finally { dispose(); root.remove(); }
});

check('shown is true: the Changes list is read again while a turn edits, at most once in a few seconds', async () => {
  const view = await mountWorking();
  try {
    await settle(300);
    const before = view.changeReads.n;
    const edit = (n: number): AppEvent => ({ type: 'message', conversationId: view.c.id, message: { id: 'a1', role: 'assistant', text: 'Working on it.', at: 2, status: 'streaming', vendor: 'claude',
      tools: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, name: 'Edit', input: {}, ok: true, change: { added: 1, removed: 0, lines: [] } })) } as never });
    view.hear(edit(1));
    view.hear(edit(2));
    view.hear(edit(3));
    await settle(100);
    equal(view.changeReads.n, before, 'nothing is read at each edit');
    await settle(3400);
    equal(view.changeReads.n, before + 1, 'three edits in a burst are one new reading');
  } finally { view.close(); }
});

check('shown is true: a saved model the account no longer offers shows Auto with its reason, and the engine is told Auto', async () => {
  const view = await mountWorking((c) => { c.choice = { vendor: 'claude', model: 'claude-retired-1-0' }; });
  try {
    await settle(60);
    ok(view.host.querySelector('.model-next')?.textContent?.includes('no longer offered'), 'the line says why');
    deepEqual(view.choices, [{ vendor: 'auto' }], 'the engine uses the same fallback once');
  } finally { view.close(); }
});

check('shown is true: Needs you opens on the question that waits, its card stays the same one while another reply works, and a removed project counts for nothing', async () => {
  const now = Date.now();
  const said = (id: string, over: object) => ({ id, title: id, area: 'project', projectId: 'p1', updatedAt: now, ...over });
  const view = await mountWorking(undefined, { conversations: [
    said(recorded.conversation.id, {}),
    said('asks', { state: 'waiting', updatedAt: now - 1000 }),
    said('broke', { ended: { at: now, kind: 'failed', workMs: 60_000 } }),
    said('gone', { state: 'waiting', projectId: 'removed' }),
  ] as never });
  try {
    const count = view.host.querySelector<HTMLButtonElement>('.foot-status.needs-you')!;
    equal(count.querySelector('.num')!.textContent, '1', 'nobody can answer in a project that left Faber');
    count.click();
    await settle(60);
    const cards = () => [...view.host.querySelectorAll<HTMLElement>('#running .ri.done')];
    deepEqual(cards().map((el) => el.querySelector('.name')!.textContent!.trim()), ['broke', 'asks'], 'the list shows both, the newest end first');
    const waits = cards()[1]!;
    equal(document.activeElement, waits.querySelector('.name'), 'focus lands on the question, not on the run that failed');
    // Every line a command prints in another conversation refreshes the running list.
    for (let line = 0; line < 3; line++) {
      const held = store.list();
      store.offer({ revision: held.revision + 1, items: held.items.map((item) => ({ ...item, step: `line ${line}` })) as never });
      await settle();
    }
    ok(cards()[1] === waits && waits.isConnected, 'its card is not made again');
    equal(document.activeElement, waits.querySelector('.name'), 'so it keeps the focus');
  } finally { view.close(); }
});

check('shown is true: a stricter conversation level asks about its own reply only, and a saved model is not gone before its vendor lists models', async () => {
  const waiting = { conversationId: 'other', turnId: 'x', title: 'Other', area: 'project', projectId: 'p1', state: 'working', since: 2, permissions: [], waitUntil: Date.now() + 600_000 };
  const view = await mountWorking((c) => { c.choice = { vendor: 'codex', model: 'gpt-5-5' }; }, { vendors: ['claude', 'codex'] as never, models: [] as never }, [waiting]);
  try {
    equal(view.host.querySelector('.model-next'), null, 'a Codex list that has not loaded says nothing');
    deepEqual(view.choices, [], 'and the engine keeps the saved model');
    view.host.querySelector<HTMLButtonElement>('.permission-chip button')!.click();
    await settle();
    [...document.querySelectorAll<HTMLElement>('.permission-chip [role="option"]')].find((o) => o.querySelector('b')!.textContent === t('access.level.ask'))!.click();
    await settle();
    const toast = [...view.host.querySelectorAll<HTMLElement>('.toast')].find((el) => el.textContent!.includes(t('access.stopApply')));
    ok(toast?.textContent?.includes(t('access.stopAsk', { n: 1 })), 'a conversation\'s level stops only its own reply, not the other one waiting (board F08)');
  } finally { view.close(); }
});

check('shown is true: a reply on an unlisted Codex model asks the host once, not on every message', async () => {
  const view = await mountWorking();
  const was = api.setupCheck;
  let asked = 0;
  api.setupCheck = async (vendor) => { asked++; return { vendor, installed: true, account: 'signedIn', canInstall: false } as never; };
  try {
    const reply = (text: string): AppEvent => ({ type: 'message', conversationId: view.c.id, message: { id: 'a9', role: 'assistant', text, at: 5, status: 'streaming', vendor: 'codex', model: 'gpt-9-new' } as never });
    view.hear(reply('one'));
    view.hear(reply('two'));
    await settle();
    equal(asked, 1);
  } finally { api.setupCheck = was; view.close(); }
});
