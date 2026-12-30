import { createComponent, createSignal, type JSX } from 'solid-js';
import { render } from 'solid-js/web';
import { AccountsSection } from '../../ui/Accounts.tsx';
import { AgentChat } from '../../ui/AgentChat.tsx';
import { agentSteps } from '../../ui/worklog.ts';
import { api, type Message, type Project, type RecentsView, type Summary, type ToolUse, type VendorUsage } from '../../ui/api.ts';
import { Projects } from '../../ui/Projects.tsx';
import { Recents } from '../../ui/Recents.tsx';
import { Running } from '../../ui/Running.tsx';
import { Sidebar } from '../../ui/Sidebar.tsx';
import { Thread } from '../../ui/Thread.tsx';
import { Welcome } from '../../ui/Welcome.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

// Every list that eases its rows (`animateList`) and hears news while an AI works. A row built again fades out over its new
// self, so its words tremble: news has to be drawn in the row that is there.

const pause = () => new Promise((done) => setTimeout(done, 20));

/** Draws a screen, sends news twice and asks that the same rows show it, with no copy fading over them and nothing moving. */
async function steady(view: () => JSX.Element, rows: string, news: (n: number) => void, says: (n: number) => string, ready?: (root: HTMLElement) => void) {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:700px;height:700px;overflow:auto';
  root.dataset.motion = 'full';
  document.body.append(root);
  const dispose = render(view, root);
  const surface = () => document.querySelector('.motion-exit')?.shadowRoot;
  const settle = () => [document, surface()].flatMap((at) => at?.getAnimations() ?? [])
    .forEach((one) => { if (one.effect?.getComputedTiming().iterations !== Infinity) one.finish(); });
  const all = () => [...root.querySelectorAll<HTMLElement>(rows)];
  const moving = () => root.getAnimations({ subtree: true }).filter((one) => all().includes((one.effect as KeyframeEffect).target as HTMLElement)).length;
  try {
    await pause();
    ready?.(root);
    await pause();
    settle();
    await pause();
    const before = all();
    ok(before.length > 1, `${rows}: the rows are there (${before.length})`);
    ok(before.every((row) => row.getBoundingClientRect().height > 0), `${rows}: and in sight`);
    for (const n of [1, 2]) {
      news(n);
      await pause();
      ok(all().some((row) => row.textContent!.includes(says(n))), `${rows}: the news "${says(n)}" shows in ${all().map((row) => row.textContent).join(' | ')}`);
      deepEqual([...surface()?.querySelectorAll('.motion-exit') ?? []].map((one) => one.textContent), [], `${rows}: no copy of a row fades over the row itself`);
      equal(moving(), 0, `${rows}: nothing moves`);
      deepEqual(all().map((row, i) => row === before[i]), before.map(() => true), `${rows}: each is the row that was there`);
    }
  } finally { dispose(); root.remove(); }
}

const now = Date.now();
const work = (id: string, title: string): Summary => ({ id, title, area: 'project', projectId: 'p', updatedAt: now, state: 'waiting', ended: { at: now, kind: 'done', workMs: 0 } });
const project: Project = { id: 'p', name: 'Shop', path: 'C:/shop' };
/** The engine sends every conversation again as a new object when one of them has news. */
const conversations = () => {
  const [all, setAll] = createSignal<Summary[]>([work('a', 'Fix the menu'), work('b', 'Build the shop'), work('c', 'Read the notes')]);
  return { all, news: (n: number) => setAll((rows) => rows.map((c) => (c.id === 'b' ? { ...c, title: `News ${n}` } : { ...c }))) };
};
const said = (n: number) => `News ${n}`;

const home = { running: [], projects: [project], onSuggest: () => {}, onOpen: () => {}, onProjects: () => {}, children: undefined };
for (const [where, view] of [
  ['the Chat home', (all: () => Summary[]) => createComponent(Welcome, { ...home, get recent() { return all(); } })],
  ['a project', (all: () => Summary[]) => createComponent(Welcome, { ...home, project, get recent() { return all(); } })],
  ['Projects', (all: () => Summary[]) => createComponent(Projects, { vendors: [], projects: [project], running: [], get recent() { return all(); }, onOpen: () => {}, onAdd: () => {}, onOpened: () => {}, onError: () => {} })],
] as const) check(`kept rows: the conversations to pick up, on ${where}`, async () => {
  const before = { recents: api.recents, runAppStatus: api.runAppStatus };
  api.recents = async () => ({ folders: [], environments: [] });
  api.runAppStatus = async () => { throw 'none'; };
  const { all, news } = conversations();
  try {
    await steady(() => view(all), '.home-resume-row', news, said, (root) => root.querySelector<HTMLElement>('.home-more > summary')?.click());
  } finally { Object.assign(api, before); }
});

check('kept rows: what finished, in the running column', async () => {
  const { all, news } = conversations();
  await steady(() => createComponent(Running, { items: [], get done() { return all(); }, projects: [project], onOpen: () => {}, onOpenDone: () => {}, onDismiss: () => {}, onClose: () => {}, modal: false, ref: () => {} }),
    '.ri.done', news, said);
});

check('kept rows: a project and its conversations, in the sidebar', async () => {
  const layout = localStorage.getItem('faber.layout');
  localStorage.removeItem('faber.layout');
  const [projects, setProjects] = createSignal<Project[]>([project, { id: 'q', name: 'Garden', path: 'C:/garden' }]);
  try {
    await steady(() => createComponent(Sidebar, {
      conversations: [work('a', 'Fix the menu')], groups: [], get projects() { return projects(); }, vendors: [], version: '1', place: { area: 'project', projectId: 'p' }, running: [], quotas: {}, now,
      onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {}, onOpen: () => {}, onRemove: () => {}, onSettings: () => {},
    }), '.proj, .crow', (n) => setProjects((all) => all.map((p) => (p.id === 'p' ? { ...p, name: `News ${n}` } : { ...p }))), said);
  } finally { if (layout !== null) localStorage.setItem('faber.layout', layout); }
});

check('kept rows: recent folders and saved environments', async () => {
  const before = api.recents;
  let word = 'work';
  const folder = (name: string) => ({ path: `X:/${name}`, name, parent: word });
  api.recents = async (): Promise<RecentsView> => ({ folders: [folder('alpha'), folder('beta')], environments: [{ id: 'e', name: word, folders: [folder('alpha')] }] });
  try {
    await steady(() => createComponent(Recents, { mode: 'project', onPick: () => {}, onError: () => {} }), '.rec',
      (n) => { word = said(n); window.dispatchEvent(new Event('focus')); }, said);
  } finally { api.recents = before; }
});

check('kept rows: the limits of an account', async () => {
  const before = api.setupCheck;
  api.setupCheck = (async () => ({ signedIn: true })) as unknown as typeof api.setupCheck;
  const until = Math.floor(now / 1000) + 7 * 3600;
  const [used, setUsed] = createSignal(0.4);
  try {
    await steady(() => createComponent(AccountsSection, {
      vendors: ['claude'], now, onManage: () => {}, usage: [{ vendor: 'claude', state: 'ok', ownSpendUsd: 0, windows: [] }] as unknown as VendorUsage[],
      get quotas() { return Object.fromEntries(['five_hour', 'seven_day'].map((window) => [`claude:${window}`, { vendor: 'claude' as const, window, used: used(), resetsAt: until }])); },
    }), '.urow', (n) => setUsed(0.4 + n / 10), (n) => `${40 + n * 10}%`,
    (root) => root.querySelectorAll<HTMLButtonElement>('.acct-head button[aria-expanded="false"]').forEach((b) => b.click()));
  } finally { api.setupCheck = before; }
});

for (const [what, rows] of [['what was said to a helper', '.side-told'], ['what a helper said to its team', '.side-body > p.side-meta']] as const) check(`kept rows: ${what}`, async () => {
  const [last, setLast] = createSignal('On it');
  const call = (): ToolUse => ({
    id: 'a1', name: 'Agent', input: { description: 'Find it', prompt: 'Search.' },
    told: [{ text: 'Look in src', at: now }, { text: last(), at: now }],
    team: { messages: [{ from: 'lead', to: 'h', toName: 'Scout', text: 'Start', at: now }, { from: 'h', fromName: 'Scout', to: 'lead', text: last(), at: now }] },
  }) as unknown as ToolUse;
  const chat = () => createComponent(AgentChat, { get step() { return agentSteps([call()])[0]!; }, streaming: true, onBack: () => {}, onClose: () => {} });
  await steady(chat, rows, (n) => setLast(said(n)), said);
});

for (const what of ['files', 'pages'] as const) check(`kept rows: the ${what} of a reply`, async () => {
  const before = api.sitePicture;
  let pictures = 0;
  api.sitePicture = async () => { pictures++; return null; };
  const page = (name: string, title: string): ToolUse => ({ id: name, name: 'Browser', input: { url: `https://${name}.example/` }, ok: true, output: `Opened https://${name}.example/ in Faber's browser\nTitle: ${title}` });
  const [title, setTitle] = createSignal('First');
  const [size, setSize] = createSignal(1);
  const reply = (): Message => ({
    id: 'r', role: 'assistant', at: now, status: 'done', text: 'Ready.', wrapUp: { outcome: 'done', present: 'sites', recap: 'Ready', summary: { did: 'Built', result: 'Ready' } }, tools: [page('one', title()), page('two', 'Second')],
    files: [{ path: 'notes.txt', size: size() }, { path: 'plan.txt', size: 7 }],
  });
  const thread = () => createComponent(Thread, { get messages() { return [{ id: 'u', role: 'user', text: 'Go', at: now, status: 'done' } as Message, reply()]; }, from: 0, conversationId: 'kept', options: [], onBranch: () => {} });
  try {
    if (what === 'files') return await steady(thread, '.file:not(.site)', (n) => setSize(100 + n), (n) => String(100 + n));
    await steady(thread, '.file.site', (n) => setTitle(said(n)), said);
    equal(pictures, 2, 'the picture of a page is read once, not at every update');
  } finally { api.sitePicture = before; }
});
