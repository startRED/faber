import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { App } from '../../ui/App.tsx';
import { api, type AppEvent, type AppState, type BackgroundCommand, type Conversation, type Profile } from '../../ui/api.ts';
import { useLanguage } from '../../ui/i18n.ts';
import { paneMayOpen } from '../../ui/running.ts';
import { showSite } from '../../ui/Site.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

// The first run's profile (board F01) opens a pane by itself only where it is out of the person's way.

const rule = (over: Partial<Parameters<typeof paneMayOpen>[0]> = {}) =>
  paneMayOpen({ profile: 'browser', want: 'site', catalog: false, focus: false, closedHere: false, docked: true, shown: false, wait: 0, ...over });

check('profile: a pane opens by itself only with a profile that asks for it, never over the Catalog, focus mode, a closed column or a covered stage', () => {
  equal(rule(), 'now');
  equal(rule({ profile: undefined }), 'never', 'no profile is an install from before the question: nothing opens');
  equal(rule({ profile: 'chat' }), 'never');
  equal(rule({ want: 'terminal' }), 'never', 'Chat and browser never opens the terminal');
  equal(rule({ profile: 'tools', want: 'terminal' }), 'now');
  equal(rule({ catalog: true }), 'never', 'not over the Catalog');
  equal(rule({ focus: true }), 'never', 'not in focus mode');
  equal(rule({ closedHere: true }), 'never', 'not after the person closed the column here');
  equal(rule({ docked: false }), 'never', 'never an overlay on a narrow window');
  equal(rule({ shown: 'other' }), 'never', 'never over a view the person has open');
  equal(rule({ shown: 'terminal' }), 'now', 'the app may replace the terminal it started from');
  equal(rule({ profile: 'tools', want: 'terminal', shown: 'terminal' }), 'never');
  equal(rule({ wait: 900 }), 900, 'it waits while the person types');
});

const look = {
  vars: {}, scheme: 'dark', motion: 'none', checks: [], notices: [], effects: { ambient: false, texture: false, glow: false },
  appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } },
};
const command = (id: string, over: Partial<BackgroundCommand> = {}): BackgroundCommand => ({ id, conversationId: 'profile-check', vendor: 'claude', command: 'npm run dev', started: 1, output: '', state: 'running', stoppable: true, ...over });

/** Mounts the app on one chat with `profile`, focuses its composer, and gives back how to send it events. */
async function mounted(profile: Profile | undefined) {
  const host = document.createElement('div');
  document.body.append(host);
  const c: Conversation = { id: 'profile-check', title: 'Preview', area: 'chat', createdAt: 1, updatedAt: 1, sessions: {}, messages: [{ id: 'q', role: 'user', at: 1, text: 'Start the app' }] };
  const initial = {
    conversations: [{ id: c.id, title: c.title, area: c.area, updatedAt: 1 }], projects: [], vendors: ['claude'],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' }, ...(profile ? { profile } : {}) },
    running: { revision: 0, items: [] }, background: { revision: 0, items: [] }, quotas: [], usage: [], models: [], version: 'test', look,
  } as unknown as AppState;
  api.open = async () => c; api.state = async () => initial;
  api.warm = async () => {}; api.routeDraft = async () => {};
  api.setClock = async () => {}; api.setShellTexts = async () => {};
  const opened: string[] = [];
  api.siteOpen = async (_id, url) => { opened.push(url); return true; };
  api.siteTabs = async () => null;
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id: c.id }));
  let hear!: (event: AppEvent) => void;
  const dispose = render(() => createComponent(App, { initial, inbox: { take: (listener?: (event: AppEvent) => void) => { if (listener) hear = listener; } } }), host);
  await settle();
  const field = host.querySelector<HTMLTextAreaElement>('.composer textarea');
  ok(field, 'the composer is there');
  field.focus();
  return { host, field, opened, hear: (e: AppEvent) => hear(e), stop: () => { dispose(); host.remove(); showSite(undefined); } };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

check('profile: an app the agent still runs opens the browser by itself without taking the focus; finished output, a second load, a load overtaken by the Catalog or by its command stopping, and no profile show nothing', async () => {
  if (!navigator.userAgent.includes('Windows')) return; // Faber's browser is Windows only.
  useLanguage('en');
  const before = { open: api.open, state: api.state, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts, siteOpen: api.siteOpen, siteTabs: api.siteTabs };
  const storage = localStorage.getItem('faber.place');
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth')!;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  window.dispatchEvent(new Event('resize'));
  try {
    // The load takes seconds: one automatic load at a time, and the Catalog the person opens meanwhile wins.
    const slow = await mounted('browser');
    try {
      let loaded!: (opened: boolean) => void;
      api.siteOpen = (_id, url) => { slow.opened.push(url); return new Promise((resolve) => { loaded = resolve; }); };
      slow.hear({ type: 'background', revision: 1, items: [command('dev', { output: 'Local: http://localhost:5173/' })] });
      await settle();
      deepEqual(slow.opened, ['http://localhost:5173/'], 'the load started');
      slow.hear({ type: 'background', revision: 2, items: [command('dev', { output: 'Local: http://localhost:5173/' }), command('api', { output: 'Local: http://localhost:8080/' })] });
      await settle();
      deepEqual(slow.opened, ['http://localhost:5173/'], 'a second address waits while a load is in flight');
      slow.hear({ type: 'showPanel', panel: 'catalog' });
      await settle();
      loaded(true);
      await settle();
      equal(slow.host.querySelector('.site-chrome'), null, 'the page does not show over the Catalog');
    } finally { slow.stop(); api.siteOpen = before.siteOpen; }
    // The person types while the page loads, so the screen waits; the command stops before it asks again: nothing shows.
    const stopped = await mounted('browser');
    try {
      let loaded!: (opened: boolean) => void;
      api.siteOpen = (_id, url) => { stopped.opened.push(url); return new Promise((resolve) => { loaded = resolve; }); };
      stopped.hear({ type: 'background', revision: 1, items: [command('dev', { output: 'Local: http://localhost:5173/' })] });
      await settle();
      deepEqual(stopped.opened, ['http://localhost:5173/'], 'the load started');
      stopped.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      loaded(true);
      await settle();
      stopped.hear({ type: 'background', revision: 2, items: [command('dev', { output: 'Local: http://localhost:5173/', state: 'stopped' })] });
      await new Promise((resolve) => setTimeout(resolve, 1700));
      equal(stopped.host.querySelector('.site-chrome'), null, 'a command that stopped before the retry opens nothing');
    } finally { stopped.stop(); api.siteOpen = before.siteOpen; }
    const app = await mounted('browser');
    try {
      // A one-shot command that printed an address (a README, say) and ended is no app that runs.
      app.hear({ type: 'background', revision: 1, items: [command('readme', { command: 'cat README.md', output: 'Server running at http://localhost:3000', state: 'done' })] });
      await settle();
      deepEqual(app.opened, [], 'finished output opens nothing');
      // The dev server is started, then announces its address while it keeps running.
      app.hear({ type: 'background', revision: 2, items: [command('dev')] });
      await settle();
      deepEqual(app.opened, [], 'no address yet');
      app.hear({ type: 'background', revision: 3, items: [command('dev', { output: '  ➜  Local:   http://localhost:5173/' })] });
      await settle();
      deepEqual(app.opened, ['http://localhost:5173/'], 'the app opens once its address is announced');
      ok(app.host.querySelector('.site-chrome'), 'the browser shows');
      equal(document.activeElement, app.field, 'the focus stays in the composer the person may be typing in');
      equal(app.host.querySelector('#running')?.getAttribute('aria-modal') ?? null, null, 'the column is no dialog');
      app.hear({ type: 'background', revision: 4, items: [command('dev', { output: '  ➜  Local:   http://localhost:5173/\nupdated' })] });
      await settle();
      equal(app.opened.length, 1, 'each app opens once');
    } finally { app.stop(); }
    const old = await mounted(undefined);
    try {
      old.hear({ type: 'background', revision: 1, items: [command('dev', { output: 'Local: http://localhost:5173/' })] });
      await settle();
      deepEqual(old.opened, [], 'an install from before the question (no profile) opens nothing by itself');
    } finally { old.stop(); }
  } finally {
    Object.assign(api, before);
    Object.defineProperty(window, 'innerWidth', width); window.dispatchEvent(new Event('resize'));
    if (storage === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', storage);
  }
});
