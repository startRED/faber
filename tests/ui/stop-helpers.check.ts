import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../src-tauri/src/themes.json';
import { App } from '../../ui/App.tsx';
import { api, type AppEvent, type AppState, type Conversation, type Message } from '../../ui/api.ts';
import { Composer } from '../../ui/Composer.tsx';
import { store } from '../../ui/running.ts';
import { t } from '../../ui/i18n.ts';
import { helpersAtWork } from '../../ui/worklog.ts';
import { check, equal, ok } from './check.ts';

// On 2026-10-17 a Stop ended four helpers at work with the turn, and their work was lost: with helpers at work, Stop
// says so first and offers to let them work.
check('stop-helpers: Stop with helpers at work says what it ends and offers to keep them working', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:500px';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  let stops = 0;
  const mount = (helpers: number) =>
    render(() => createComponent(Composer, {
      vendors: ['claude'], options: [], choice: { vendor: 'claude' }, busy: true, helpers, placeholder: 'Write here',
      onChoice: () => {}, onStop: () => { stops++; }, onWarm: () => {}, onPause: () => {}, onSend: () => {},
    }), root);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const stop = () => root.querySelector<HTMLButtonElement>('button.stop')!;
  const ask = () => root.querySelector('.stop-ask');

  let dispose = mount(0);
  try {
    await settle();
    stop().click();
    equal(stops, 1, 'with no helper at work, Stop stops at once');
    equal(ask(), null);
    dispose();
    stops = 0;

    dispose = mount(4);
    await settle();
    stop().click();
    await settle();
    equal(stops, 0, 'with helpers at work, the first press only asks');
    ok(ask()?.textContent?.includes(t('composer.stopHelpers', { n: 4 })), ask()?.textContent ?? 'no question');
    const [stopAll, keep] = [...ask()!.querySelectorAll<HTMLButtonElement>('button')];
    equal(keep!.textContent, t('composer.keepWorking'));
    equal(document.activeElement, keep, 'letting them work is the default');
    keep!.click();
    await settle();
    equal(stops, 0, 'keep working stops nothing');
    equal(ask(), null, 'and the question goes');
    equal(document.activeElement, stop(), 'focus comes back to Stop, never to the page');

    stop().click();
    await settle();
    equal(stopAll!.isConnected, false);
    ask()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    equal(ask(), null, 'Escape keeps them working');
    equal(document.activeElement, stop(), 'and focus comes back the same way');
    stop().click();
    await settle();
    ask()!.querySelector<HTMLButtonElement>('button.stop')!.click();
    await settle();
    equal(stops, 1, 'Stop all is a real stop');
  } finally {
    dispose();
    root.remove();
  }
});

check('stop-helpers: the helpers at work are every open subagent a Stop would end, nested ones and the background ones of earlier replies too', () => {
  const agent = (id: string, ok?: boolean, background = false, parent?: string) => ({ id, name: 'Agent', input: { prompt: id, run_in_background: background }, ok, parent });
  const reply = (status: Message['status'], tools: ReturnType<typeof agent>[]) => ({ id: status!, role: 'assistant', text: '', at: 0, status, tools }) as Message;
  const mine = { id: 'u', role: 'user', text: 'and also this', at: 0 } as Message;
  equal(helpersAtWork([reply('streaming', [agent('a'), agent('b', undefined, true), agent('c', true)])]), 2, 'one running, one in the background');
  equal(helpersAtWork([reply('streaming', [agent('a'), agent('a1', undefined, false, 'a')])]), 2, 'a subagent of a subagent counts on its own');
  equal(helpersAtWork([reply('done', [agent('a', undefined, true), agent('a1', undefined, false, 'a'), agent('b')]), mine, reply('streaming', [])]), 2,
    'a message taken into the turn ended the reply before it, not its background work');
  equal(helpersAtWork([reply('done', [agent('a', undefined, true)]), mine, reply('done', [agent('b', undefined, false, 'a')]), mine, reply('streaming', [])]), 2,
    'a subagent its background parent started later, in a reply of its own, counts too');
  equal(helpersAtWork([reply('stopped',[agent('a', undefined, true)]), mine, reply('streaming', [])]), 0, 'a Stop ended what came before it');
  equal(helpersAtWork(undefined), 0);
});

// The engine answers Stop at once; the CLI ends the turn seconds later. Until then the button has to say it is stopping.
check('stop-helpers: Stop reads Stopping until the reply is really over, not until the engine answers', async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
  const root = document.createElement('div'); root.dataset.motion = 'none'; document.body.append(root);
  const original = { state: api.state, open: api.open, interrupt: api.interrupt, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts };
  const storage = localStorage.getItem('faber.place');
  const now = Date.now();
  const server = {
    conversations: [{ id: 'talk', title: 'Talk', area: 'chat', updatedAt: now }, { id: 'other', title: 'Other', area: 'chat', updatedAt: now - 1 }],
    groups: [], projects: [], vendors: ['claude'],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    models: [], running: { revision: 0, items: [] }, quotas: [], version: 'test',
    look: { vars: {}, scheme: 'dark', motion: 'none', checks: [], notices: [], effects: { ambient: false, texture: false, glow: false },
      appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } } },
  } as unknown as AppState;
  const live = (id: string): Message => ({ id, role: 'assistant', text: 'Working on it.', at: now, status: 'streaming', vendor: 'claude' });
  const talk: Conversation = { id: 'talk', title: 'Talk', area: 'chat', sessions: {}, createdAt: now, updatedAt: now, messages: [{ id: 'u', role: 'user', text: 'Do it', at: now }, live('r1')] };
  let hear: ((event: AppEvent) => void) | undefined;
  let refuse = false;
  api.state = async () => structuredClone(server);
  api.open = async (id) => structuredClone(id === 'talk' ? talk : { ...talk, id: 'other', title: 'Other', messages: [] });
  api.interrupt = async () => { if (refuse) throw 'error.chat.saveFailed'; };
  api.warm = async () => {}; api.routeDraft = async () => {}; api.setClock = async () => {}; api.setShellTexts = async () => {};
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id: 'talk' }));
  store.reset();
  const dispose = render(() => createComponent(App, { initial: server, inbox: { take: (listener) => { hear = listener; } } }), root);
  const stop = () => root.querySelector<HTMLButtonElement>('.composer button.stop');
  const says = (key: 'composer.stop' | 'commands.stopping', disabled: boolean, why: string) => {
    ok(stop(), why);
    equal(stop()!.getAttribute('aria-label'), t(key), why);
    equal(stop()!.disabled, disabled, why);
  };
  const reply = async (message: Message) => { hear!({ type: 'message', conversationId: 'talk', message }); await settle(); };
  try {
    await settle();
    await settle();
    says('composer.stop', false, 'a reply at work can be stopped');
    refuse = true;
    stop()!.click(); await settle();
    says('composer.stop', false, 'a refused Stop can be pressed again');
    refuse = false;
    stop()!.click(); await settle();
    says('commands.stopping', true, 'the engine answered, the reply still runs');
    await reply({ ...live('r1'), text: 'Still writing.' });
    says('commands.stopping', true, 'more words are not the end');
    await reply({ ...live('r1'), status: 'stopped' });
    equal(stop(), null, 'the reply is over, so is Stop');
    await reply(live('r2'));
    says('composer.stop', false, 'the next reply starts with a plain Stop');
    stop()!.click(); await settle();
    await reply(live('r3'));
    says('composer.stop', false, 'a new reply is not the one that was stopped');
    stop()!.click(); await settle();
    // Gone from the screen and from the running list (removed, or ended while another was open): nothing is left behind.
    root.querySelector<HTMLButtonElement>('[data-conversation-id="other"] .item')!.click(); await settle();
    root.querySelector<HTMLButtonElement>('[data-conversation-id="talk"] .item')!.click(); await settle();
    says('composer.stop', false, 'no Stopping survives a conversation that stopped being at work');
  } finally {
    dispose(); root.remove(); store.reset(); Object.assign(api, original);
    if (storage === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', storage);
  }
});
