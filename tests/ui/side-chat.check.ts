import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { App } from '../../ui/App.tsx';
import { applyLook } from '../../ui/appearance.ts';
import { api, type AppEvent, type AppState, type Choice, type Conversation, type Message, type SendRequest, type Summary } from '../../ui/api.ts';
import { t } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

// A conversation beside the one on the stage (R654): the button, the model chosen before the first word, what is sent, what the
// lists leave out, and the events of each conversation reaching its own thread.

const look = {
  vars: {}, scheme: 'dark', motion: 'none', checks: [], notices: [], effects: { ambient: false, texture: false, glow: false },
  appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } },
};
const user = (id: string, text: string): Message => ({ id, role: 'user', text, at: 1 });
const reply = (id: string, text: string, more: Partial<Message> = {}): Message => ({ id, role: 'assistant', text, at: 2, status: 'done', vendor: 'claude', model: 'claude-sonnet-5-5', ...more });
const talk = (id: string, more: Partial<Conversation>): Conversation => ({ id, title: id, area: 'chat', createdAt: 1, updatedAt: 1, sessions: {}, queued: [], messages: [], ...more });
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

async function mirror(all: Conversation[], run: (app: {
  host: HTMLElement; hear: (e: AppEvent) => void; sent: SendRequest[]; access: unknown[]; store: Map<string, Conversation>;
  main: () => HTMLTextAreaElement; side: () => HTMLTextAreaElement; write: (box: HTMLTextAreaElement, text: string) => void; submit: (box: HTMLTextAreaElement) => void;
}) => Promise<void>, answer?: () => Promise<string>) {
  const host = document.createElement('div');
  document.body.append(host);
  const store = new Map(all.map((c) => [c.id, c]));
  const names = ['open', 'send', 'state', 'warm', 'routeDraft', 'setClock', 'setShellTexts', 'commands', 'versions', 'visualAnswers', 'setChoice', 'seen', 'remove', 'askAside', 'asides', 'siteOpen', 'sitePicture'] as const;
  const before = Object.fromEntries(names.map((name) => [name, api[name]]));
  const place = localStorage.getItem('faber.place');
  const rows = (): Summary[] => [...store.values()].map((c) => ({ id: c.id, title: c.title, area: c.area, updatedAt: c.updatedAt, ...(c.sideOf ? { sideOf: c.sideOf } : {}) }) as Summary);
  const state = () => ({ conversations: rows(), projects: [], vendors: ['claude', 'codex'], settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    running: { revision: 0, items: [] }, quotas: [], usage: [], models: [{ id: 'gpt-6-astra', name: 'GPT-6 Astra' }], version: 'test', look }) as unknown as AppState;
  const sent: SendRequest[] = [];
  const access: unknown[] = [];
  let hear!: (e: AppEvent) => void;
  Object.assign(api, {
    open: async (id: string) => store.get(id) ?? null,
    state: async () => state(),
    send: async (req: SendRequest, level?: unknown) => {
      sent.push(req); access.push(level);
      if (answer) return answer();
      const id = req.conversationId ?? 'fresh';
      const was = store.get(id) ?? talk(id, { title: 'A look at the page', ...(req.sideOf ? { sideOf: req.sideOf } : {}), choice: req.choice });
      store.set(id, { ...was, updatedAt: was.updatedAt + 1, messages: [...was.messages, user(`${id}-q${sent.length}`, req.text), reply(`${id}-a${sent.length}`, '', { status: 'streaming' })] });
      hear({ type: 'list' } as AppEvent);
      return id;
    },
    warm: async () => {}, routeDraft: async () => {}, setClock: async () => {}, setShellTexts: async () => {}, commands: async () => [], versions: async () => [],
    visualAnswers: async () => [], setChoice: async () => {}, seen: async () => {}, asides: async () => [],
    remove: async (id: string) => { store.delete(id); hear({ type: 'list' } as AppEvent); },
    siteOpen: async () => true, sitePicture: async () => null,
    askAside: async () => { throw new Error('a side conversation never asks the quick question'); },
  });
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id: all[0]!.id }));
  applyLook(state().look, host);
  const dispose = render(() => createComponent(App, { initial: state(), inbox: { take: (listener?: (e: AppEvent) => void) => { if (listener) hear = listener; } } }), host);
  try {
    await settle();
    await run({
      host, sent, access, store, hear: (e) => hear(e),
      main: () => host.querySelector<HTMLTextAreaElement>('.main .dock .composer textarea')!,
      side: () => host.querySelector<HTMLTextAreaElement>('.beside-talk .composer textarea')!,
      write: (box, text) => { box.value = text; box.dispatchEvent(new InputEvent('input', { bubbles: true })); },
      submit: (box) => box.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    });
  } finally {
    dispose();
    host.remove();
    Object.assign(api, before);
    for (const key of Object.keys(localStorage)) if (/^faber\.(choice|unsent)\./.test(key)) localStorage.removeItem(key);
    if (place === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', place);
  }
}
const MAIN = () => talk('main', { title: 'The page', messages: [user('q', 'Redo the page'), reply('a', 'Working on it', { status: 'streaming' })] });

check('side conversation: the button opens it beside one at work, and the first message carries the model and access chosen there', async () => {
  await mirror([MAIN()], async ({ host, sent, access, store, hear, main, side, write, submit }) => {
    const button = host.querySelector<HTMLButtonElement>('.pane-side')!;
    ok(button, 'the top bar has its button');
    equal(button.textContent, t('beside.tab'));
    write(main(), 'my own draft');
    button.click();
    await settle();
    equal(host.querySelector('#running-title')!.textContent, t('beside.title'));
    ok(document.activeElement === side(), 'its box is ready to write in');
    equal(host.querySelectorAll('.beside-start .chip').length, 4, 'an empty one offers a start');
    host.querySelector<HTMLButtonElement>('.beside-talk .model-chip')!.click();
    await settle();
    [...document.querySelectorAll<HTMLButtonElement>('.model-menu button')].find((b) => b.textContent!.startsWith('Codex'))!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('.model-menu .model-content .model-option')!.click();
    await settle();
    write(side(), 'Show me how it looks');
    submit(side());
    await settle(80);
    equal(sent.length, 1);
    deepEqual([sent[0]!.sideOf, sent[0]!.conversationId, sent[0]!.text, (sent[0]!.choice as Choice).vendor], ['main', undefined, 'Show me how it looks', 'codex']);
    equal(access[0], 'dontAsk', 'a new one starts with the access of the other');
    equal(main().value, 'my own draft', 'the main box keeps its draft');
    ok(host.querySelector('.beside-talk .mine')!.textContent!.includes('Show me how it looks'), 'the words stand in the side thread');
    ok(!host.querySelector('.main .thread')!.textContent!.includes('Show me how it looks'), 'and never in the main one');
    ok(![...host.querySelectorAll('.list .item')].some((row) => row.textContent!.includes('A look at the page')), 'the sidebar lists only the main one');

    // Each thread hears its own conversation.
    hear({ type: 'message', conversationId: 'fresh', message: { ...store.get('fresh')!.messages[1]!, text: 'Here is the **page**.', status: 'done' } });
    hear({ type: 'message', conversationId: 'main', message: reply('a', 'The header is done') });
    await settle();
    equal(host.querySelector('.beside-talk .md strong')?.textContent, 'page');
    ok(host.querySelector('.main .thread')!.textContent!.includes('The header is done'));
    ok(!host.querySelector('.main .thread .beside-tell'), 'only an answer beside is sent to the agent');
    host.querySelector<HTMLButtonElement>('.beside-tell')!.click();
    await settle();
    equal(main().value, 'Here is the **page**.my own draft', 'its words go ahead of the draft in the main box');
    equal(sent.length, 1, 'and nothing is sent by itself');

    // The next message goes to the same one.
    write(side(), 'And on a phone?');
    submit(side());
    await settle(80);
    deepEqual([sent[1]!.conversationId, sent[1]!.sideOf, access[1]], ['fresh', undefined, undefined]);

    // What was chosen for that one is not the start of the next.
    host.querySelector<HTMLButtonElement>('.beside-new')!.click();
    await settle();
    write(side(), 'Something else');
    submit(side());
    await settle(80);
    deepEqual([sent[2]!.sideOf, (sent[2]!.choice as Choice).vendor], ['main', (MAIN().choice as Choice | undefined)?.vendor ?? 'auto']);
  });
});

check('side conversation: a page its AI opened shows in the column, and one whose main conversation is gone is a row again', async () => {
  const page = { id: 'see', name: 'Browser', input: { url: 'http://localhost:5173/' }, ok: true, output: "Opened http://localhost:5173/ in Faber's browser\nTitle: The page" } as NonNullable<Message['tools']>[number];
  await mirror([MAIN(), talk('look', { title: 'A look', sideOf: 'main', messages: [user('lq', 'Show it'), reply('la', 'It is running:\n\nhttp://localhost:5173/', { tools: [page] })] }),
    talk('lost', { title: 'Left alone', sideOf: 'deleted', messages: [user('xq', 'Hi')] })], async ({ host }) => {
    const rows = [...host.querySelectorAll('.list .item')].map((row) => row.textContent ?? '');
    deepEqual([rows.some((r) => r.includes('Left alone')), rows.some((r) => r.includes('A look'))], [true, false]);
    host.querySelector<HTMLButtonElement>('.pane-side')!.click();
    await settle(80);
    host.querySelector<HTMLButtonElement>('.beside-talk .site-open')!.click();
    await settle(80);
    ok(host.querySelector('.runcol .site-chrome'), 'the browser pane took its place');
  });
});

check('side conversation: /btw and /recap of the main box go to it, with what was attached', async () => {
  await mirror([MAIN()], async ({ host, sent, main, write, submit }) => {
    write(main(), '/btw why that file?');
    submit(main());
    await settle(80);
    deepEqual(sent.map((r) => [r.sideOf, r.text]), [['main', 'why that file?']]);
    equal(main().value, '', 'the box is free for the agent again');
    ok(host.querySelector('.beside-talk .mine')!.textContent!.includes('why that file?'));
    write(main(), '/btw');
    submit(main());
    await settle(80);
    equal(sent.length, 1, 'alone it only opens it');
  });
  await mirror([MAIN()], async ({ sent, main, write, submit }) => {
    write(main(), '/recap');
    submit(main());
    await settle(80);
    deepEqual(sent.map((r) => [r.sideOf, r.text]), [['main', t('aside.recapQuestion')]]);
  });
});

check('side conversation: it comes back where it was, others are a menu away, and deleting one shows the next', async () => {
  const beside = (id: string, title: string, updatedAt: number) => talk(id, { title, updatedAt, sideOf: 'main', messages: [user(`${id}-q`, title), reply(`${id}-a`, `About ${title}`)] });
  await mirror([MAIN(), beside('one', 'Colors', 5), beside('two', 'Prices', 9)], async ({ host, side }) => {
    const key = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: ';', ctrlKey: true, bubbles: true, cancelable: true }));
    const text = () => host.querySelector('.beside-talk .thread')?.textContent ?? '';
    key();
    await settle();
    ok(text().includes('About Prices'), 'the latest one shows');
    host.querySelector<HTMLButtonElement>('.beside-pick')!.click();
    await settle();
    const items = [...document.querySelectorAll<HTMLButtonElement>('.cmenu button')];
    deepEqual(items.slice(0, 2).map((i) => i.textContent?.trim().startsWith('Prices') || i.textContent?.trim().startsWith('Colors')), [true, true]);
    items.find((i) => i.textContent!.includes('Colors'))!.click();
    await settle();
    ok(text().includes('About Colors'));
    key();
    await settle();
    equal(host.querySelector('.beside-talk'), null, 'the key closes it');
    key();
    await settle();
    ok(text().includes('About Colors'), 'and it comes back on the one the person left');
    host.querySelector<HTMLButtonElement>('.beside-pick')!.click();
    await settle();
    const gone = () => [...document.querySelectorAll<HTMLButtonElement>('.cmenu button')].at(-1)!;
    gone().click();
    // The press that confirms is a separate one (ui/ContextMenu.tsx).
    await settle(700);
    gone().click();
    await settle(80);
    ok(text().includes('About Prices'), 'the next one takes the place of the deleted one');
    host.querySelector<HTMLButtonElement>('.beside-new')!.click();
    await settle();
    ok(host.querySelector('.beside-start') && document.activeElement === side(), 'a new one starts empty, ready to write in');
  });
});

check('side conversation: a refused first message gives the words back and says why', async () => {
  await mirror([MAIN()], async ({ host, side, write, submit }) => {
    host.querySelector<HTMLButtonElement>('.pane-side')!.click();
    await settle();
    write(side(), 'Show me');
    submit(side());
    await settle(80);
    equal(side().value, 'Show me');
    equal(host.querySelector('.beside-talk .note.err')?.textContent, t('error.messageGone'));
  }, async () => { throw { key: 'error.messageGone' }; });
});
