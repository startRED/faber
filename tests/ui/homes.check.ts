import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../src-tauri/src/themes.json';
import { Empty } from '../../ui/Empty.tsx';
import { App } from '../../ui/App.tsx';
import { Projects } from '../../ui/Projects.tsx';
import { api, type AppState, type Summary } from '../../ui/api.ts';
import { ResumeRow, since, Welcome } from '../../ui/Welcome.tsx';
import { lang, t, useLanguage } from '../../ui/i18n.ts';
import { de } from '../../ui/locales/de.ts';
import { en } from '../../ui/locales/en.ts';
import { groupChats } from '../../ui/sidebar.ts';
import { es } from '../../ui/locales/es.ts';
import { fr } from '../../ui/locales/fr.ts';
import { ptBR } from '../../ui/locales/pt-BR.ts';
import { type Box, placeCard, placeStep, tourFor } from '../../ui/tour.ts';
import { atSize } from './at-size.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';
import { settle } from './door.ts';

// Delivery 3a of the calm screens (docs/superpowers/specs/2026-10-16-calm-screens-design.md): one empty state, a tutorial
// card that points at its target at every width, and two what's-new entries that each say only their own news.

const languages = { en, 'pt-BR': ptBR, es, fr, de } as Record<string, Record<string, unknown>>;
const words = (text: unknown) =>
  String(text)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

check('Chat history groups yesterday separately without moving a pinned conversation', () => {
  const now = new Date(2026, 11, 4, 12).getTime();
  const yesterday = new Date(2026, 11, 3, 12).getTime();
  const rows = groupChats([
    { id: 'today', updatedAt: now },
    { id: 'yesterday', updatedAt: yesterday },
    { id: 'pinned', updatedAt: yesterday, pinnedAt: now },
  ], now);
  equal(rows.map(({ group, chats }) => `${group}:${chats.map((c) => c.id).join(',')}`).join(' '), 'pinned:pinned today:today yesterday:yesterday');
});

check('recovery rows: finished, waiting and interrupted conversations are named and open', () => {
  const before = lang();
  useLanguage('de');
  const [state, setState] = createSignal<Summary['state']>('concluded');
  const conversation: Summary = { id: 'c', title: 'Recovery', area: 'chat', updatedAt: Date.now() };
  const root = document.createElement('div');
  // The row's hover band bleeds 8 px into the gutter on each side, as on the board: the column has that gutter.
  root.style.cssText = 'width:440px;padding-inline:8px;box-sizing:content-box';
  root.dataset.motion = 'none';
  document.body.append(root);
  let opened = '';
  const dispose = render(() => createComponent(ResumeRow, {
    get conversation() { return { ...conversation, state: state() }; },
    onOpen: (c) => { opened = c.id; },
  }), root);
  try {
    for (const [value, key] of [['concluded', 'home.state.done'], ['waiting', 'home.state.needs'], ['interrupted', 'run.interrupted']] as const) {
      setState(value);
      ok(root.textContent?.includes(t(key)), `${value} shows its own state`);
      ok(root.querySelector(`.st-${value}`), `${value} has its state glyph`);
      ok(root.scrollWidth <= root.clientWidth, `${value} fits the narrow reading column`);
    }
    const button = root.querySelector<HTMLButtonElement>('button')!;
    button.focus();
    equal(document.activeElement, button, 'the row remains keyboard reachable');
    button.click();
    equal(opened, 'c');
    setState(undefined);
    equal(root.querySelector('.st'), null, 'older summaries do not invent a state');
  } finally {
    dispose();
    root.remove();
    useLanguage(before);
  }
});

check('homes: the empty state is the peeking mark, a title in the heading size, one line and one button', () => {
  useLanguage('en');
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:700px';
  root.dataset.motion = 'none';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  let clicks = 0;
  const dispose = render(
    () => createComponent(Empty, { title: t('empty.noAiTitle'), line: t('empty.noAiBody'), button: { label: t('empty.noAiButton'), onClick: () => clicks++, restore: 'connect' } }),
    root,
  );
  try {
    const box = root.querySelector<HTMLElement>('.empty')!;
    ok(box.querySelector('.peek svg'), 'the peeking mark');
    const title = box.querySelector<HTMLElement>('h1')!;
    equal(title.textContent, t('empty.noAiTitle'));
    const size = parseFloat(getComputedStyle(title).fontSize);
    const heading = parseFloat(themes.css.base['fs-h2']);
    const display = parseFloat(themes.css.base['fs-display']);
    ok(size <= heading + 0.5, `the title is the heading size (${size} px, at most ${heading})`);
    ok(size < display / 2, `and not the display size (${size} px against ${display})`);
    equal(box.querySelectorAll('p').length, 1, 'one line');
    const buttons = box.querySelectorAll('button');
    equal(buttons.length, 1, 'one button');
    buttons[0]!.click();
    equal(clicks, 1, 'the button does what it says');
    equal(buttons[0]!.dataset.restore, 'connect', 'and gives focus back to itself after the dialog it opens');
  } finally {
    dispose();
    root.remove();
  }
});

check('homes: an empty state may have no line and no button', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Empty, { title: 'A project' }), root);
  try {
    equal(root.querySelectorAll('p').length, 0);
    equal(root.querySelectorAll('button').length, 0);
  } finally {
    dispose();
    root.remove();
  }
});

check('homes: no empty-state line names a path through Settings, in any language', () => {
  for (const [code, messages] of Object.entries(languages)) {
    const settings = String(messages['settings.open']);
    const section = String(messages['set.subscriptions']);
    // Projects says what the area is for even before an AI is connected (first-user review, 2026-10-19).
    ok(messages['empty.noAiProjectsBody'] && messages['empty.noAiProjectsBody'] !== messages['empty.noAiBody'], `${code} Projects has its own line`);
    for (const key of ['empty.noAiBody', 'empty.noAiProjectsBody', 'empty.openProjectBody', 'empty.pickProjectBody', 'empty.projectBody']) {
      const line = String(messages[key]);
      ok(!line.includes('→'), `${code} ${key} has no arrow path`);
      ok(!line.includes(settings) && !line.includes(section), `${code} ${key} does not name Settings or its section`);
      ok(line.length <= 60, `${code} ${key} is one short line (${line.length} characters)`);
    }
  }
});

// The running list's tray is the footer at the foot of the sidebar (the Running and Needs you rows show only when they count) (board 2-04: a new chat has no top bar). The sidebar
// shows from 900 px; below that it is behind its button, so there is no tray and the card is centred.
const card = { w: 340, h: 190 };
const tray: Box = { x: 12, y: 600, w: 240, h: 200 };

check('homes: the third tutorial card points at the running tray from 900 px, above it or beside it with its pointer on it', () => {
  const follow = tourFor('beginner')[2]!;
  equal(follow.id, 'follow');
  for (const width of [900, 1100, 1440]) {
    const view = { w: width, h: 800 };
    // The greeting sits over the middle of the stage, clear of the tray.
    const greeting: Box = { x: (width - 660) / 2 + 40, y: 90, w: Math.min(560, width * 0.8), h: 150 };
    const at = placeStep(follow, tray, card, view, [greeting]);
    ok(at.side === 'bottom' || at.side === 'left', `${width}: the pointer is on the card's bottom or left edge (got ${at.side})`);
    if (at.side === 'bottom') {
      ok(at.y + card.h <= tray.y, `${width}: the card sits above the tray`);
      const pointer = at.x + (at.pointer ?? 0);
      ok(pointer >= tray.x && pointer <= tray.x + tray.w, `${width}: the pointer lands on the tray (${pointer})`);
    } else {
      ok(at.x >= tray.x + tray.w, `${width}: the card sits beside the tray`);
      const pointer = at.y + (at.pointer ?? 0);
      ok(pointer >= tray.y && pointer <= tray.y + tray.h, `${width}: the pointer lands on the tray (${pointer})`);
    }
    ok(at.x >= 12 && at.x + card.w <= width - 12, `${width}: the card is inside the window`);
  }
  // Below 900 px the tray is behind the sidebar's button: no anchor, so the card is centred and points at nothing.
  equal(placeStep(follow, undefined, card, { w: 720, h: 480 }, []).side, undefined, '720 px: centred, no pointer');
});

check('homes: the experienced running card points the same way, and an unpinned card still floats rather than cover the greeting', () => {
  const running = tourFor('experienced')[1]!;
  const view = { w: 1100, h: 800 };
  const greeting: Box = { x: 70, y: 90, w: 560, h: 150 };
  equal(placeStep(running, tray, card, view, [greeting]).side, 'bottom');
  const chat = tourFor('beginner')[0]!;
  const composer: Box = { x: 30, y: 300, w: 660, h: 130 };
  equal(placeStep(chat, composer, { w: 340, h: 190 }, { w: 720, h: 480 }, [{ x: 30, y: 100, w: 660, h: 400 }]).side, undefined, 'the composer card keeps the old rule');
  equal(placeStep(running, undefined, card, { w: 720, h: 480 }, []).side, undefined, 'no target on screen: centred, no pointer');
});

check('homes: the Follow along card says it once and briefly, in every language', () => {
  for (const [code, messages] of Object.entries(languages)) {
    const body = String(messages['tour.follow.body']);
    ok(body.length <= 105, `${code}: ${body.length} characters`);
    const count = (text: string) => body.toLowerCase().split(text).length - 1;
    ok(count('running') <= 1 && count('rodando') <= 1 && count('marcha') <= 1 && count('laufend') <= 1, `${code}: the running list is not named twice`);
  }
});

check('homes: the two helper entries of what is new each say only their own news, in every language', () => {
  for (const [code, messages] of Object.entries(languages)) {
    const helpers = words(messages['notes.22.new']);
    const other = words(messages['notes.19.new']);
    ok(String(messages['notes.22.new']) !== String(messages['notes.19.new']), `${code}: the entries differ`);
    const runs = new Set<string>();
    for (let i = 0; i + 3 <= helpers.length; i++) runs.add(helpers.slice(i, i + 3).join(' '));
    const shared: string[] = [];
    for (let i = 0; i + 3 <= other.length; i++) if (runs.has(other.slice(i, i + 3).join(' '))) shared.push(other.slice(i, i + 3).join(' '));
    equal(shared.length, 0, `${code}: no run of three words is said twice (${shared.join(', ')})`);
  }
  // Only the second is about a project and the other AI; only the first is about a step in the answer.
  ok(!/project/i.test(en['notes.22.new']) && !/other AI/.test(en['notes.22.new']), 'the first is about helpers the AI starts');
  ok(/project/.test(en['notes.19.new']) && /other AI/.test(en['notes.19.new']) && !/step/.test(en['notes.19.new']), 'the second is about asking the other AI');
});

check('homes: a recent row reads project, how long ago and state, its title in medium weight as the board draws it, and what waits for the person is said in amber', () => {
  useLanguage('en');
  const at = new Date(2026, 11, 4, 15, 0).getTime();
  equal(since(at - 20_000, at), 'now');
  equal(since(at - 12 * 60_000, at), '12 min');
  equal(since(new Date(2026, 11, 4, 12, 0).getTime(), at), '3 h');
  equal(since(new Date(2026, 11, 3, 12, 0).getTime(), at), 'yesterday');
  equal(since(new Date(2026, 11, 1, 12, 0).getTime(), at), 'Tuesday', 'within a week the weekday');
  const host = document.createElement('div');
  host.dataset.motion = 'none';
  for (const [name, value] of Object.entries(themes.css.base)) host.style.setProperty(`--${name}`, value);
  document.body.append(host);
  const summary = { id: 'r1', title: 'Login with Google', area: 'project', projectId: 'p1', updatedAt: Date.now() - 12 * 60_000 } as Summary;
  const dispose = render(() => createComponent(ResumeRow, { conversation: summary, where: 'bakery', item: { conversationId: 'r1', state: 'needsYou', since: 0, permissions: [] } as never, onOpen: () => {} }), host);
  try {
    const meta = host.querySelector<HTMLElement>('.s')!;
    ok(meta.textContent!.startsWith('bakery · 12 min'), `the row reads project and how long ago: ${meta.textContent}`);
    ok(!/today|hoje/.test(meta.textContent!), 'no clock time');
    equal(getComputedStyle(host.querySelector('.rrow .t')!).fontWeight, '500', 'the title is in medium weight (board 2-04: Archivo Medium 13.5)');
    equal(host.querySelector('.resume-state')!.textContent, t('home.state.needs'), 'the board says it in lower case, after a dot of its own');
    const state = getComputedStyle(host.querySelector('.resume-state')!).color;
    const probe = document.createElement('i');
    probe.style.color = 'var(--amber-ink)';
    host.append(probe);
    equal(state, getComputedStyle(probe).color, 'a conversation that waits says so in amber');
  } finally { dispose(); host.remove(); }
});

check('the chat home takes no click on what moves while a message goes out, so a second click on Send cannot land on it', async () => {
  useLanguage('en');
  const [sending, setSending] = createSignal(false);
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:780px';
  root.dataset.motion = 'none';
  for (const [name, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${name}`, value);
  document.body.append(root);
  const conversation: Summary = { id: 'p1', title: 'Login with Google', area: 'project', projectId: 'a', updatedAt: Date.now() };
  const dispose = render(() => createComponent(Welcome, {
    recent: [conversation], running: [], projects: [{ id: 'a', name: 'bakery', path: 'X:/bakery' }],
    onSuggest: () => {}, onOpen: () => {}, onProjects: () => {},
    get sending() { return sending(); }, children: Object.assign(document.createElement('form'), { className: 'composer' }),
  }), root);
  try {
    await frames(2);
    const button = [...root.querySelectorAll<HTMLButtonElement>('.home-resume .btn')].find((b) => b.textContent!.includes(t('s1.openProjects')))!;
    ok(button, 'the way to Projects is on the home');
    const at = () => { const r = button.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button'); };
    equal(at(), button, 'at rest the button takes the click');
    setSending(true);
    await frames(2);
    equal(at(), null, 'while a message goes out nothing under it takes the click');
    setSending(false);
    await frames(2);
    equal(at(), button, 'and it takes it again when the message is out');
  } finally { dispose(); root.remove(); }
});

check('homes: a finished conversation has a quiet check, and only what waits for the person is in amber', () => {
  const host = document.createElement('div');
  host.dataset.motion = 'none';
  for (const [name, value] of Object.entries(themes.css.base)) host.style.setProperty(`--${name}`, value);
  document.body.append(host);
  const row = (id: string, state: Summary['state']) => createComponent(ResumeRow, { needs: state === 'waiting', conversation: { id, title: id, area: 'project', projectId: 'p1', updatedAt: Date.now(), state }, onOpen: () => {} });
  const dispose = render(() => [row('done', 'concluded'), row('asks', 'waiting')], host);
  try {
    const ink = (name: string) => { const probe = document.createElement('i'); probe.style.color = `var(--${name})`; host.append(probe); return getComputedStyle(probe).color; };
    const [done, asks] = [...host.querySelectorAll('.resume-mark svg')].map((mark) => getComputedStyle(mark).color);
    equal(done, ink('ink-3'), 'the check of a finished conversation is quiet');
    equal(asks, ink('amber-ink'), 'the mark of the one that waits for the person is as amber as its words');
  } finally { dispose(); host.remove(); }
});

check('homes: the Projects start screen is a centred column like the other homes, at 1920 and at 720 px', async () => {
  useLanguage('de');
  const before = api.recents;
  api.recents = async () => ({ folders: [{ path: 'X:/work/bakery', name: 'bakery', parent: 'X:/work' }], environments: [] });
  const host = document.createElement('div');
  document.body.append(host);
  const conversation: Summary = { id: 'p1', title: 'Login with Google', area: 'project', projectId: 'a', updatedAt: Date.now(), state: 'waiting' };
  const dispose = render(() => createComponent(Projects, { vendors: ['claude'], projects: [{ id: 'a', name: 'bakery', path: 'X:/bakery' }], recent: [conversation], running: [],
    onOpen: () => {}, onAdd: () => {}, onOpened: () => {}, onError: () => {} }), host);
  try {
    await frames();
    for (const width of [1920, 720]) {
      await atSize(width, 1000, `<div style="position:fixed;inset:0">${host.innerHTML}</div>`, (page) => {
        const stage = page.querySelector<HTMLElement>('.projects-stage')!;
        const [outer, inner] = [stage.getBoundingClientRect(), page.querySelector('.projects-stage > .welcome-grid')!.getBoundingClientRect()];
        const [left, right] = [inner.left - outer.left, outer.right - inner.right];
        ok(Math.abs(left - right) < 16, `${width}: ${left} px on the left, ${right} px on the right`);
        ok(inner.width <= 780.5 && inner.width >= Math.min(780, width - 120) - 0.5, `${width}: the column is ${inner.width} px wide`);
        ok(stage.scrollWidth <= stage.clientWidth, `${width}: nothing goes past the side`);
      });
    }
  } finally { dispose(); host.remove(); api.recents = before; }
});

check('homes: what opens at the foot of a home scrolls without nudging the page sideways', async () => {
  for (const project of ['', ' project']) {
    await atSize(1160, 700, `<div class="thread welcome" style="position:fixed;inset:0"><div class="welcome-grid${project}"><div class="w-main"><h1 class="hello">bakery</h1><div class="more"></div></div></div></div>`, (page) => {
      const thread = page.querySelector<HTMLElement>('.thread')!;
      const at = () => { const box = page.querySelector('.hello')!.getBoundingClientRect(); return `${box.left} to ${box.right}`; };
      const closed = at();
      equal(thread.scrollHeight, thread.clientHeight, 'closed, the page does not scroll');
      page.querySelector<HTMLElement>('.more')!.style.height = '1200px';
      ok(thread.scrollHeight > thread.clientHeight, 'open, it does');
      equal(at(), closed, `the heading stays where it was${project}`);
    });
  }
});

check('homes: a folder action Faber refuses on the Projects screen says why, every time it is pressed', async () => {
  const before = { addProject: api.addProject, openFolders: api.openFolders, repointProject: api.repointProject, recents: api.recents, setClock: api.setClock, setShellTexts: api.setShellTexts };
  const place = localStorage.getItem('faber.place');
  const effects = { ambient: false, texture: false, glow: false };
  const initial = {
    vendors: ['claude'], models: [], quotas: [], usage: [], version: '0.0.0', running: { revision: 0, items: [] }, conversations: [],
    projects: [{ id: 'gone', name: 'bakery', path: 'X:/bakery', state: 'missing' }],
    settings: { setup: 'done', tutorialDone: true, language: 'de', appearance: { base: 'sala' } },
    look: { vars: themes.css.base, scheme: 'dark', motion: 'none', effects, checks: [], notices: [],
      appearance: { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects } },
  } as unknown as AppState;
  let refusal = '';
  let asked = 0;
  const refuse = async () => { asked++; throw refusal; };
  Object.assign(api, { addProject: refuse, openFolders: refuse, repointProject: refuse, setClock: async () => {}, setShellTexts: async () => {},
    recents: async () => ({ folders: [{ path: 'X:/work/alpha', name: 'alpha', parent: 'X:/work' }], environments: [] }) });
  localStorage.setItem('faber.place', JSON.stringify({ area: 'project' }));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:720px;height:640px';
  root.dataset.motion = 'none';
  for (const [name, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${name}`, value);
  document.body.append(root);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
  const said = () => [...root.querySelectorAll<HTMLElement>('[role=alert]')];
  try {
    await settle();
    useLanguage('de');
    for (const [selector, key] of [
      ['.projects-stage .empty > .btn, .projects-stage .empty .btn.primary', 'error.workingFolder'],
      ['.projects-stage .rec-main', 'error.recents.gone'],
      ['[data-action="find-folder"]', 'error.workingFolder'],
    ] as const) {
      refusal = key;
      const button = root.querySelector<HTMLButtonElement>(selector)!;
      ok(button, `${selector} is on the home`);
      const calls = asked;
      let first: HTMLElement | undefined;
      for (const press of [1, 2]) {
        button.click(); await settle();
        equal(asked, calls + press, `${selector} asks the engine`);
        equal(said().length, 1, `${selector} leaves one alert on screen`);
        ok(said()[0]!.textContent!.includes(t(key)), `${selector} says why: ${said()[0]!.textContent}`);
        if (press === 1) first = said()[0];
        else ok(said()[0] !== first, 'the second refusal is announced again');
      }
      const box = said()[0]!.getBoundingClientRect();
      ok(box.height > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, 'the whole reason is in the window');
      said()[0]!.querySelector<HTMLButtonElement>(`button[aria-label="${t('toast.dismiss')}"]`)!.click(); await settle();
      equal(said().length, 0, 'and it can be put away');
    }
  } finally {
    dispose(); root.remove(); Object.assign(api, before);
    if (place === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', place);
  }
});

check('homes: an open composer menu dims the title, the recent list and the sidebar of the Chat home, and all come back when it closes', async () => {
  const original = { state: api.state, setClock: api.setClock, commands: api.commands, open: api.open };
  const place = localStorage.getItem('faber.place');
  const effects = { ambient: false, texture: false, glow: false };
  const initial: AppState = {
    vendors: ['claude'], models: [], quotas: [], usage: [], version: '0.0.0', running: { revision: 0, items: [] },
    projects: [{ id: 'shop', name: 'Shop', path: 'C:\\work\\shop' } as AppState['projects'][number]],
    conversations: [{ id: 'p', title: 'Fix the cart', area: 'project', projectId: 'shop', updatedAt: 1 }, { id: 'c', title: 'A chat', area: 'chat', updatedAt: 1 }],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    look: {
      vars: themes.css.base, scheme: 'dark', motion: 'none', effects, checks: [], notices: [],
      appearance: { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects },
    },
  };
  useLanguage('en');
  api.state = async () => initial;
  api.setClock = async () => {};
  api.open = async (id) => ({ id, title: 'A chat', area: 'chat', sessions: {}, createdAt: 0, updatedAt: 1, messages: [{ id: 'q', role: 'user', text: 'Hello', at: 0 }] });
  api.commands = async () => [{ name: 'review', description: 'Review the changes', skill: false, vendor: 'claude' }];
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat' }));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0';
  root.dataset.motion = 'none';
  root.dataset.base = root.dataset.ground = 'sala';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
  try {
    await settle(80);
    const seen = () => ['.home-heading', '.home-resume', '.side', '.composer'].map((part) => Number(getComputedStyle(root.querySelector(part)!).opacity));
    const lit = [1, 1, 1, 1];
    // The sidebar keeps its light under 900 px, where it is a drawer.
    const dim = [0.42, 0.42, innerWidth >= 900 ? 0.78 : 1, 1];
    const field = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
    deepEqual(seen(), lit, 'at rest');
    const model = root.querySelector<HTMLButtonElement>('.composer .model-chip')!;
    model.click();
    await settle();
    deepEqual(seen(), dim, 'the model menu');
    model.click();
    await settle();
    deepEqual(seen(), lit, 'the model menu closed');
    const access = root.querySelector<HTMLButtonElement>('.composer .permission-chip [role=combobox]')!;
    access.click();
    await settle();
    deepEqual(seen(), dim, 'the access menu');
    access.click();
    await settle();
    deepEqual(seen(), lit, 'the access menu closed');
    const write = async (text: string) => {
      field.focus();
      field.value = text;
      field.setSelectionRange(text.length, text.length);
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      for (let i = 0; i < 40 && !!root.querySelector('.mention-head') !== text.startsWith('/'); i++) await settle();
    };
    await write('/rev');
    deepEqual(seen(), dim, 'the / menu');
    await write('');
    deepEqual(seen(), lit, 'the / menu closed');
    // The conversation opened from the sidebar takes the box and its menu with it: nothing stays dim on the way back.
    model.click();
    await settle();
    deepEqual(seen(), dim, 'the model menu again');
    root.querySelector<HTMLButtonElement>('.side .crow .item')!.click();
    await settle(120);
    ok(root.querySelector('.shell[data-screen="chat.thread"]'), 'the conversation is on the screen');
    equal(getComputedStyle(root.querySelector('.side')!).opacity, '1');
    root.querySelector<HTMLButtonElement>('.side .newchat')!.click();
    await settle(120);
    deepEqual(seen(), lit, 'the Chat home again');
  } finally {
    dispose();
    root.remove();
    Object.assign(api, original);
    if (place === null) localStorage.removeItem('faber.place');
    else localStorage.setItem('faber.place', place);
  }
});
