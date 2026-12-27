import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import { api, type AppEvent, type AppState, type Conversation, type VendorUsage } from '../../ui/api.ts';
import { App } from '../../ui/App.tsx';
import { closeMenu } from '../../ui/contextmenu.ts';
import { useLanguage } from '../../ui/i18n.ts';

// The whole shell on one open conversation, for the features reached from that conversation's row in the sidebar. The check
// only clicks: no shortcut and no command palette.

export const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

export const talked = (id: string, area: Conversation['area']): Conversation => ({
  id, title: id, area, projectId: area === 'project' ? 'door-project' : undefined, sessions: {}, createdAt: 0, updatedAt: 1,
  messages: [{ id: 'q', role: 'user', text: 'Hello', at: 0 }, { id: 'a', role: 'assistant', text: 'Hi.', at: 1, status: 'done', vendor: 'claude' }],
});

export const lowQuota: VendorUsage = {
  vendor: 'claude', state: 'low', learning: false, relearning: false, foreignUse: false, overageOn: false, billedPerUse: false,
  billingUnknown: false, askForPlan: false, paidPossible: false, ownSpendUsd: 0, unmetered: 0, counting: false, windows: [],
};

/** Opens `convo` in the app, with one other conversation beside it in the same list. `asked` records each Keep going call;
 * `hear` gives the app an event of the engine. */
export async function inApp(convo: Conversation, run: (root: HTMLElement, asked: [string, boolean][], hear: (event: AppEvent) => void) => Promise<void>, usage: VendorUsage[] = []) {
  const original = { state: api.state, open: api.open, setClock: api.setClock, keepGoing: api.keepGoing, projectRooms: api.projectRooms };
  const kept = ['faber.place', 'faber.layout'].map((key) => [key, localStorage.getItem(key)] as const);
  const asked: [string, boolean][] = [];
  const effects = { ambient: false, texture: false, glow: false };
  const row = (id: string) => ({ id, title: id, area: convo.area, projectId: convo.projectId, updatedAt: 1 });
  const initial: AppState = {
    vendors: ['claude'], models: [], quotas: [], usage, version: '0.0.0', running: { revision: 0, items: [] },
    projects: convo.projectId ? [{ id: convo.projectId, name: 'Shop', path: 'C:\\work\\shop' } as AppState['projects'][number]] : [],
    conversations: [row(convo.id), row('other-one')],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    look: {
      vars: themes.css.base, scheme: 'dark', motion: 'none', effects, checks: [], notices: [],
      appearance: { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects },
    },
  };
  useLanguage('en');
  api.open = async () => convo;
  api.setClock = async () => {};
  api.keepGoing = async (id, on) => void asked.push([id, on]);
  // What the engine answers when the lists are read again: the switch as it was last set.
  api.state = async () => ({
    ...initial,
    conversations: initial.conversations.map((c) => ({ ...c, keepGoing: asked.findLast(([id]) => id === c.id)?.[1] })),
  });
  api.projectRooms = async () => [{ name: 'Login', kind: 'screen', at: 'src/pages/Login.tsx', recent: [], touched: false }];
  localStorage.setItem('faber.place', JSON.stringify({ area: convo.area, projectId: convo.projectId, id: convo.id }));
  localStorage.removeItem('faber.layout');
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0';
  root.dataset.motion = 'none';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  const background = document.getElementById('root');
  const backgroundInert = background?.inert ?? false;
  let listener: ((event: AppEvent) => void) | undefined;
  const dispose = render(() => createComponent(App, { initial, inbox: { take: (take) => { listener = take; } } }), root);
  try {
    if (background) background.inert = true;
    await settle(80);
    await run(root, asked, (event) => listener?.(event));
  } finally {
    closeMenu();
    dispose();
    root.remove();
    if (background) background.inert = backgroundInert;
    Object.assign(api, original);
    for (const [key, value] of kept) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  }
}

/** Clicks the ⋯ of a conversation's row and returns the menu's items. */
export async function rowMenu(root: HTMLElement, id: string): Promise<HTMLButtonElement[]> {
  closeMenu();
  await settle();
  root.querySelector<HTMLButtonElement>(`.side [data-conversation-id="${id}"] .more`)!.click();
  await settle();
  return [...document.querySelectorAll<HTMLButtonElement>('.cmenu:not(.leaving) .cm-item')];
}

/** The item of an open menu that reads `label`, with or without a line that explains it. */
export const item = (items: HTMLButtonElement[], label: string) =>
  items.find((b) => b.firstChild?.textContent === label || b.firstChild?.firstChild?.textContent === label);
