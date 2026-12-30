// The whole window with chosen AIs connected, for checks of what is offered and what is not.
import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { App } from '../../ui/App.tsx';
import { applyLook } from '../../ui/appearance.ts';
import { api, type AppEvent, type AppState, type Conversation, type Project, type Settings, type Vendor } from '../../ui/api.ts';

export const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

const look = {
  vars: {}, scheme: 'dark', motion: 'none', checks: [], notices: [], effects: { ambient: false, texture: false, glow: false },
  appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } },
};

/** Draws the app on a new chat, or on `conversation` (in one of `projects` when it belongs to one); `tell` is news from the engine; `close` takes it away and puts the bridge back. */
export async function appWith(vendors: Vendor[], conversation?: Conversation, settings: Partial<Settings> = {}, projects: Project[] = []) {
  const host = document.createElement('div');
  document.body.append(host);
  const names = ['open', 'state', 'warm', 'routeDraft', 'setClock', 'setShellTexts', 'setChoice', 'asides', 'commands', 'setupCheck', 'contextParts', 'toolsInUse', 'toolsUsed'] as const;
  const before = Object.fromEntries(names.map((name) => [name, api[name]]));
  const storage = localStorage.getItem('faber.place');
  const initial = {
    conversations: conversation ? [{ id: conversation.id, title: conversation.title, area: conversation.area, projectId: conversation.projectId, updatedAt: 1 }] : [],
    projects, vendors, settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' }, ...settings },
    running: { revision: 0, items: [] }, quotas: [], usage: [], models: [], version: 'test', look,
  } as unknown as AppState;
  api.open = async () => conversation!;
  api.state = async () => initial;
  api.warm = async () => {}; api.routeDraft = async () => {}; api.setClock = async () => {}; api.setShellTexts = async () => {};
  api.setChoice = async () => {}; api.contextParts = async () => false;
  api.asides = async () => []; api.commands = async () => []; api.toolsInUse = async () => []; api.toolsUsed = async () => [[], []];
  api.setupCheck = (async () => ({ account: 'signedIn' })) as unknown as typeof api.setupCheck;
  localStorage.setItem('faber.place', JSON.stringify(projects.length ? { area: 'project', projectId: projects[0]!.id, id: conversation?.id } : { area: 'chat', id: conversation?.id }));
  applyLook(initial.look, host);
  let hear: ((event: AppEvent) => void) | undefined;
  const dispose = render(() => createComponent(App, { initial, inbox: { take: (listener) => { hear = listener; } } }), host);
  await settle();
  return {
    host,
    tell: (event: AppEvent) => hear!(event),
    close: () => {
      dispose();
      host.remove();
      Object.assign(api, before);
      if (storage === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', storage);
    },
  };
}
