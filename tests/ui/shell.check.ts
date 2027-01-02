import { createComponent, createRoot } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import { api, type AppState, type Conversation } from '../../ui/api.ts';
import { agentWide, showAgent } from '../../ui/AgentChat.tsx';
import { showSite } from '../../ui/Site.tsx';
import { App } from '../../ui/App.tsx';
import { attempt } from '../../ui/refused.ts';
import { closeMenu } from '../../ui/contextmenu.ts';
import { LANGUAGES, t, useLanguage, type Lang } from '../../ui/i18n.ts';
import { store } from '../../ui/running.ts';
import { ASIDE, autoRun, dockable, fit, KINDS, limitsOf, PANE_SHARE, paneUsual, RUN, savedWidths, SIDE, STAGE_MIN } from '../../ui/layout.ts';
import { check, deepEqual, equal, ok } from './check.ts';

// Arranging the shell by hand: the edges of the sidebar and the running column, focus mode (Ctrl+B) and a file over the window.

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

check('layout: a dragged width keeps the stage 440 px wide, and what storage holds is repaired', () => {
  deepEqual(limitsOf('side', 1280, 248, true), SIDE);
  equal(limitsOf('side', 1100, 288, true).max, 1100 - RUN.min - STAGE_MIN, 'at 1,100 px the sidebar leaves the docked column and the stage their minimums');
  equal(limitsOf('side', 1100, 288, false).max, SIDE.max, 'with the column over the stage it has its whole range');
  // The docked column gives up room before the stage does; over the stage it may take all of its range.
  equal(limitsOf('run', 1280, 248, true).max, 1280 - 248 - STAGE_MIN, 'a docked column may take everything but the stage minimum');
  equal(limitsOf('run', 1920, 288, true).max, 1920 - 288 - STAGE_MIN, 'far past the usual 560 px on a wide window');
  equal(limitsOf('run', 1100, 340, true).max, 1100 - 340 - STAGE_MIN);
  equal(limitsOf('run', 1100, 360, true).max, RUN.min, 'where the stage would take more than the room, the column keeps its own minimum');
  equal(limitsOf('run', 1000, 360, true).max, RUN.min, 'never under its own minimum');
  equal(limitsOf('run', 1000, 360, false).max, 1000, 'over the stage it may take the whole window, no more');
  equal(fit(5000, SIDE), 420);
  equal(fit(10, SIDE), 200);
  equal(fit(250.6, SIDE), 251);
  deepEqual(savedWidths(null), { side: 264, panes: {} });
  deepEqual(savedWidths({ side: 'wide', panes: { list: NaN, browser: 'x' } }), { side: 264, panes: {} });
  deepEqual(savedWidths({ side: 9999, panes: { list: 1, browser: 5000, nonsense: 400 } }), { side: 420, panes: { list: 300, browser: 4000 } });
  deepEqual(savedWidths({ side: 300, panes: { aside: 400 } }), { side: 300, panes: { aside: 400 } });
  // The one width of earlier versions becomes the width of every kind, once; a stored object of kinds wins over it.
  const old = Object.fromEntries(KINDS.map((k) => [k, 400]));
  deepEqual(savedWidths({ side: 300, run: 400 }), { side: 300, panes: old });
  deepEqual(savedWidths({ side: 300, run: 400, panes: { browser: 700 } }), { side: 300, panes: { browser: 700 } });
});

check('layout: every kind of view has its own usual width, and the column docks by room', () => {
  equal(paneUsual('browser', 1920, 288), Math.round(PANE_SHARE * (1920 - 288)), 'a page opens at its share of the work area (board 5-15: 64%)');
  for (const kind of ['changes', 'visual', 'file'] as const) equal(paneUsual(kind, 1600, 288), paneUsual('browser', 1600, 288), kind + ' opens as wide as a page');
  equal(paneUsual('aside', 1920, 288), ASIDE.max, 'a side conversation has the room of a chat');
  equal(paneUsual('aside', 1280, 288), ASIDE.min, 'and keeps it in a small window, where the stage still has more');
  equal(paneUsual('list', 1920, 288), 560, 'the running list keeps the room beside the reading column');
  equal(paneUsual('list', 1920, 288), autoRun(1920, 288));
  ok(paneUsual('browser', 1920, 288) > paneUsual('list', 1920, 288) + 300, 'the browser and the running list no longer share a width');
  ok(!dockable(1000, 288) && dockable(1100, 288), 'the column docks whenever the stage keeps 440 px beside it');
  ok(dockable(1015, 288) && !dockable(1014, 288), 'the dock uses the new default as the sidebar cap');
  ok(!dockable(899, 200), 'under 900 px the sidebar is an overlay and the column covers the stage');
  ok(dockable(1050, 420), 'a wide stored sidebar gives way instead of keeping the column from docking');
});

check('layout: the running column takes the room beside the reading column, 360 to 560 px, and never the thread’s own width', () => {
  equal(autoRun(1920, 248), 560, 'a 1,920 px window gives it the most');
  equal(autoRun(1600, 248), 552);
  equal(autoRun(1440, 248), 392);
  equal(autoRun(1280, 248), 360);
  equal(autoRun(1100, 248), 360, 'a window that is nearly full keeps the least');
  for (const win of [1100, 1280, 1366, 1440, 1600, 1920, 2560]) {
    const run = Math.min(autoRun(win, 248), limitsOf('run', win, 248, true).max);
    ok(win - 248 - run >= 440, `${win} px keeps the stage`);
    if (win >= 1440) ok(win - 248 - run >= 760, `${win} px keeps the thread its 760 px`);
  }
});

const talk: Conversation = {
  id: 'shell-chat', title: 'Shell chat', area: 'chat', sessions: {}, createdAt: 0, updatedAt: 1,
  messages: [{ id: 'q', role: 'user', text: 'Hello', at: 0 }, { id: 'a', role: 'assistant', text: 'Hi.', at: 1, status: 'done', vendor: 'claude' }],
};

/** The whole shell, mounted in a box that fills the window. `motion` is the level the page runs at; `stored` is the layout
 * that an earlier run of the window left in storage. */
async function shell(vendors: AppState['vendors'], motion: 'full' | 'none', run: (root: HTMLElement) => Promise<void> | void, stored?: unknown, convo: Conversation = talk, projects: AppState['projects'] = [], language: Lang = 'en', others: AppState['conversations'] = [], live: AppState['running']['items'] = []) {
  const originalOpen = api.open;
  const originalClock = api.setClock;
  const place = localStorage.getItem('faber.place');
  const layout = localStorage.getItem('faber.layout');
  const effects = { ambient: false, texture: false, glow: false };
  const initial: AppState = {
    vendors, models: [], quotas: [], projects, version: '0.0.0', running: { revision: 0, items: live },
    conversations: [{ id: convo.id, title: convo.title, area: convo.area, projectId: convo.projectId, updatedAt: 1 }, ...others],
    settings: { setup: 'done', tutorialDone: true, language, appearance: { base: 'sala' } },
    look: {
      vars: themes.css.base, scheme: 'dark', motion, effects, checks: [], notices: [],
      appearance: { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion, effects },
    },
  };
  api.open = async () => convo;
  api.setClock = async () => {};
  // The running list is the app's one store, offered by the boot in the real app.
  if (live.length) store.offer({ revision: store.list().revision + 1, items: live });
  localStorage.setItem('faber.place', JSON.stringify(convo.area === 'project' ? { area: 'project', projectId: convo.projectId, id: convo.id } : { area: 'chat', id: convo.id }));
  if (stored === undefined) localStorage.removeItem('faber.layout');
  else localStorage.setItem('faber.layout', JSON.stringify(stored));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0';
  root.dataset.motion = motion;
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
  const background = document.getElementById('root');
  const backgroundInert = background?.inert ?? false;
  try {
    // The test app owns keyboard focus; the booted app must not trap it in its first-run dialog.
    if (background) background.inert = true;
    await settle(60);
    await run(root);
  } finally {
    dispose();
    root.remove();
    if (background) background.inert = backgroundInert;
    api.open = originalOpen;
    api.setClock = originalClock;
    if (live.length) store.offer({ revision: store.list().revision + 1, items: [] });
    for (const [key, value] of [['faber.place', place], ['faber.layout', layout]] as const) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  }
}

const pointer = (type: string, x: number) => new PointerEvent(type, { clientX: x, pointerId: 7, isPrimary: true, button: 0, bubbles: true, cancelable: true });
const key = (name: string, extra: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra }));
const firstTrack = (shellEl: Element) => parseFloat(getComputedStyle(shellEl).gridTemplateColumns.split(' ')[0]!);

check('shell: the sidebar edge is a separator that a drag, the arrow keys and a double click move, and its width is kept', async () => {
  useLanguage('en');
  await shell(['claude'], 'none', async (root) => {
    const frame = root.querySelector<HTMLElement>('.shell')!;
    const grip = root.querySelector<HTMLElement>('.grip.side');
    ok(grip, 'the sidebar has an edge to drag');
    equal(grip.getAttribute('role'), 'separator');
    equal(grip.getAttribute('aria-orientation'), 'vertical');
    equal(grip.getAttribute('aria-label'), t('side.resize'));
    equal(grip.tabIndex, 0, 'the keyboard reaches it');
    equal(grip.getAttribute('aria-valuenow'), '264', 'the usual width');
    equal(grip.getAttribute('aria-valuemin'), String(SIDE.min));
    equal(grip.getAttribute('aria-valuemax'), String(SIDE.max));
    equal(firstTrack(frame), 264);

    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    equal(firstTrack(frame), 280, 'an arrow key moves it by 16 px');
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, cancelable: true }));
    equal(firstTrack(frame), 232, 'with Shift, by 48 px');
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    equal(firstTrack(frame), SIDE.max);
    equal(grip.getAttribute('aria-valuenow'), String(SIDE.max));

    // A drag: the pointer goes 400 px past the limit and the edge stops at it; the width is stored when it is let go.
    grip.dispatchEvent(pointer('pointerdown', SIDE.max));
    ok(document.documentElement.classList.contains('sizing'), 'a drag in progress says so to the page');
    window.dispatchEvent(pointer('pointermove', SIDE.max - 100));
    window.dispatchEvent(pointer('pointerup', SIDE.max - 100));
    ok(!document.documentElement.classList.contains('sizing'));
    equal(firstTrack(frame), SIDE.max - 100, 'the sidebar follows the pointer');
    equal(JSON.parse(localStorage.getItem('faber.layout')!).side, SIDE.max - 100, 'and the width is kept');
    grip.dispatchEvent(pointer('pointerdown', 260));
    window.dispatchEvent(pointer('pointermove', 900));
    window.dispatchEvent(pointer('pointerup', 900));
    equal(firstTrack(frame), SIDE.max, 'the sidebar stops at its limit');

    grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    // It glides there (under 300 ms) unless motion is off.
    await settle(450);
    equal(firstTrack(frame), SIDE.fallback, 'a double click puts the usual width back');
    equal(JSON.parse(localStorage.getItem('faber.layout')!).side, SIDE.fallback);
  });
});

check('shell: the running column has an edge of its own, and a stored width is the one that comes back', async () => {
  useLanguage('en');
  // The room the stored 420 px needs beside the stage does not depend on the runner's own window.
  await atWidth(1600, () => shell(['claude'], 'none', async (root) => {
    equal(root.querySelector<HTMLElement>('.grip.side')!.getAttribute('aria-valuenow'), '300', 'the sidebar comes back as it was left');
    root.querySelector<HTMLButtonElement>('.run-btn')!.click();
    await settle(60);
    const column = root.querySelector<HTMLElement>('.runcol');
    ok(column, 'the column is open');
    const grip = column.querySelector<HTMLElement>('.grip.run');
    ok(grip, 'with an edge to drag');
    equal(grip.getAttribute('role'), 'separator');
    equal(grip.getAttribute('aria-label'), t('run.resize'));
    const before = Number(grip.getAttribute('aria-valuenow'));
    equal(before, 420, 'the column comes back as it was left');
    // The column's edge is on its left, so the left arrow makes it wider.
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    equal(Number(grip.getAttribute('aria-valuenow')), before + 16);
    equal(JSON.parse(localStorage.getItem('faber.layout')!).panes.list, before + 16);
    ok(column.getBoundingClientRect().width > 0 && column.getBoundingClientRect().width <= before + 16, 'the column is drawn at that width, less the frame');
  }, { side: 300, run: 420 }));
});

/** The window as `px` wide for what `run` does, put back after. The shell reads the width when it mounts and at every resize. */
async function atWidth(px: number, run: () => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(window, 'innerWidth')!;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: px });
  window.dispatchEvent(new Event('resize'));
  try {
    await run();
  } finally {
    Object.defineProperty(window, 'innerWidth', original);
    window.dispatchEvent(new Event('resize'));
  }
}

check('shell: until it is dragged the running column follows the window, and a double click gives that back', async () => {
  useLanguage('en');
  await atWidth(1920, () =>
    shell(['claude'], 'none', async (root) => {
      const frame = root.querySelector<HTMLElement>('.shell')!;
      root.querySelector<HTMLButtonElement>('.run-btn')!.click();
      await settle(60);
      const grip = root.querySelector<HTMLElement>('.runcol .grip.run')!;
      equal(grip.getAttribute('aria-valuenow'), '560', 'a 1,920 px window gives the column 560 px, not the old 352');
      equal(frame.style.getPropertyValue('--run-w'), '560px');
      equal(localStorage.getItem('faber.layout'), null, 'nothing is stored for a width nobody chose');
      await atWidth(1280, async () => {
        await settle(60);
        equal(grip.getAttribute('aria-valuenow'), '360', 'a smaller window gives it less');
        equal(frame.style.getPropertyValue('--run-w'), '360px');
      });
      await settle(60);
      equal(grip.getAttribute('aria-valuenow'), '560', 'and a bigger one gives it more again');

      grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      equal(JSON.parse(localStorage.getItem('faber.layout')!).panes.list, 544, 'a drag is the person’s width and is kept');
      await atWidth(1280, async () => {
        await settle(60);
        equal(grip.getAttribute('aria-valuenow'), '544', 'a chosen width stays whatever the window does');
      });
      grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      await settle(450);
      equal(grip.getAttribute('aria-valuenow'), '560');
      equal(JSON.parse(localStorage.getItem('faber.layout')!).panes.list, undefined, 'a double click goes back to following the window');
    }),
  );
});

check('shell: a stored width that happens to equal the usual one still goes back to following the window on a double click', async () => {
  useLanguage('en');
  await atWidth(1920, () =>
    shell(['claude'], 'none', async (root) => {
      root.querySelector<HTMLButtonElement>('.run-btn')!.click();
      await settle(60);
      const grip = root.querySelector<HTMLElement>('.runcol .grip.run')!;
      grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      await settle(450);
      equal(JSON.parse(localStorage.getItem('faber.layout')!).panes.list, undefined, 'the stored 560 px is let go');
    }, { side: 248, run: 560 }),
  );
});

const agentCall = { id: 'a1', name: 'Agent', input: { description: 'Find file defining load_config', subagent_type: 'Explore', prompt: 'Search the folder.' }, ok: true, output: 'It is config.rs.' };
const withAgent: Conversation = {
  ...talk,
  id: 'shell-agent',
  messages: [talk.messages[0]!, { id: 'a', role: 'assistant', text: 'Done.', at: 1, status: 'done', vendor: 'claude', tools: [agentCall, { id: 'g1', name: 'Grep', input: { pattern: 'load_config' }, parent: 'a1', ok: true }] }],
};

check('shell: an opened subagent can fill the stage as a full thread, with the composer below, and the same button returns it to the column', async () => {
  useLanguage('en');
  await atWidth(1920, () =>
    shell(['claude'], 'none', async (root) => {
      const frame = root.querySelector<HTMLElement>('.shell')!;
      showAgent({ conversationId: withAgent.id, messageId: 'a', callId: 'a1' });
      await settle(80);
      ok(root.querySelector('.shell > .runcol') && frame.classList.contains('docked'), 'the subagent opens beside the stage');
      const button = () => root.querySelector<HTMLButtonElement>('.runcol .agent-wide')!;
      equal(button().getAttribute('aria-label'), t('agent.widen'));
      button().click();
      await settle(60);
      const over = root.querySelector<HTMLElement>('.work > .runcol');
      ok(over && over.classList.contains('wide'), 'now it sits over the work area');
      equal(root.querySelector('.shell > .runcol'), null);
      ok(!frame.classList.contains('docked'), 'and the stage has the whole width');
      equal(over.getBoundingClientRect().width, root.querySelector<HTMLElement>('.work')!.getBoundingClientRect().width, 'as wide as the stage');
      ok(root.querySelector<HTMLElement>('.thread')!.inert, 'the conversation under it cannot be reached');
      ok(root.querySelector('.dock .composer') && !root.querySelector<HTMLElement>('.dock')!.inert, 'the box stays for Tell it');
      equal(root.querySelector('.runcol .grip'), null, 'a full thread has no edge to drag');
      equal(button().getAttribute('aria-label'), t('agent.narrow'));
      equal(document.activeElement, button(), 'focus stays on the button that was pressed');
      button().click();
      await settle(60);
      ok(root.querySelector('.shell > .runcol') && frame.classList.contains('docked'), 'back in the column');
      equal(root.querySelector('.work > .runcol'), null);
      ok(!root.querySelector<HTMLElement>('.thread')!.inert);
      equal(document.activeElement, button());

      // Closing from the full thread leaves nothing wide behind: the next subagent opens in the column.
      button().click();
      await settle(60);
      root.querySelector<HTMLButtonElement>('.runcol .rc-head button:last-child')!.click();
      await settle(60);
      equal(root.querySelector('.runcol'), null);
      ok(!agentWide(), 'closing the column ends the full thread');
      showAgent({ conversationId: withAgent.id, messageId: 'a', callId: 'a1' });
      await settle(80);
      ok(root.querySelector('.shell > .runcol'), 'a subagent opened again is in the column');
      showAgent(undefined);
    }, undefined, withAgent),
  );
});

check('shell: over the stage, an opened subagent as a full thread is no dialog: the box and the topbar stay in reach', async () => {
  useLanguage('en');
  await atWidth(1000, () =>
    shell(['claude'], 'none', async (root) => {
      showAgent({ conversationId: withAgent.id, messageId: 'a', callId: 'a1' });
      await settle(80);
      equal(root.querySelector('.work > .runcol')!.getAttribute('aria-modal'), 'true', 'beside the thread it is a dialog over the stage');
      root.querySelector<HTMLButtonElement>('.runcol .agent-wide')!.click();
      await settle(60);
      const column = root.querySelector('.work > .runcol.wide')!;
      equal(column.getAttribute('aria-modal'), null, 'as a full thread it is not');
      ok(!root.querySelector<HTMLElement>('.dock')!.inert && !root.querySelector<HTMLElement>('.topbar')!.inert, 'so the box and the topbar can be reached');
      showAgent(undefined);
    }, undefined, withAgent),
  );
});

check('shell: empty Projects keeps one explanation on its home and exposes Add at 720 by 480', async () => {
  const originalAdd = api.addProject;
  let additions = 0;
  api.addProject = async () => { additions++; return null; };
  try {
    for (const { code } of LANGUAGES) {
      await atWidth(720, () => shell(['claude'], 'none', async (root) => {
        root.style.width = '720px';
        root.style.height = '480px';
        root.querySelector<HTMLButtonElement>('.top .side-toggle')!.click(); await settle();
        const side = root.querySelector<HTMLElement>('.side')!;
        side.querySelectorAll<HTMLButtonElement>('.areas .area')[1].click(); await settle();
        const purpose = side.querySelector<HTMLElement>('.projects .side-empty p');
        ok(purpose, `${code}: the existing sidebar markup is retained`);
        equal(getComputedStyle(purpose).display, 'none', 'the home owns the explanation; the sidebar does not repeat it');
        equal(getComputedStyle(side.querySelector('.projects .side-empty .peek')!).display, 'none', 'the duplicate illustration is absent from layout and accessibility');
        equal(side.querySelector('.projects .side-empty span')!.textContent, t('side.noProjects'), 'the quiet list status stays');
        const row = side.querySelector('.projects .side-empty')!.getBoundingClientRect();
        ok(row.left - side.getBoundingClientRect().left < 40, `${code}: it starts where the list starts, not at the far edge of the sidebar (${row.left})`);
        const home = root.querySelector<HTMLElement>('.projects-stage.home .empty p')!;
        equal(home.textContent, t('empty.openProjectBody'), 'Projects home still explains the folder action');
        ok(home.getBoundingClientRect().height > 0, 'the main explanation is visible');
        const view = side.querySelector('.side-scroll')!.getBoundingClientRect();
        const add = side.querySelector<HTMLButtonElement>('.projects .group-h .plus')!;
        equal(getComputedStyle(add).opacity, '1', 'the existing Add control does not require hover');
        equal(add.getAttribute('aria-label'), t('side.addProject'));
        const bounds = add.getBoundingClientRect();
        ok(bounds.width > 0 && bounds.top >= view.top && bounds.bottom <= view.bottom, 'Add stays inside the list viewport');
        add.focus(); equal(document.activeElement, add, 'the keyboard can reach Add');
        const before = additions;
        add.click(); await settle();
        equal(additions, before + 1, 'the existing folder action is used once');
      }, undefined, talk, [], code));
    }
  } finally {
    api.addProject = originalAdd;
  }
});

check('shell: with projects in the list and none open, the home says to pick one instead of adding the first', async () => {
  await shell(['claude'], 'none', async (root) => {
    root.querySelectorAll<HTMLButtonElement>('.side .areas .area')[1]!.click(); await settle();
    equal(root.querySelector('.projects-stage.home .empty p')?.textContent, t('empty.pickProjectBody'));
  }, undefined, talk, [{ id: 'p', name: 'bakery', path: 'X:/bakery' }]);
});

check('shell: New conversation with no project open starts one in the project used last, or adds the first project', async () => {
  const original = { addProject: api.addProject, startCard: api.startCard };
  let additions = 0;
  api.addProject = async () => { additions++; return null; };
  const press = [
    (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.newchat')!.click(),
    () => { key('n', { ctrlKey: true }); },
  ];
  const summary = (id: string, projectId: string, updatedAt: number) => ({ id, title: id, area: 'project' as const, projectId, updatedAt });
  const projects = [{ id: 'old', name: 'bakery', path: 'X:/bakery' }, { id: 'last', name: 'florist', path: 'X:/florist' }, { id: 'lost', name: 'garage', path: 'X:/garage', state: 'missing' as const }];
  const used = [summary('a', 'old', 5), summary('b', 'last', 9), summary('c', 'lost', 20)];
  try {
    for (const act of press) {
      await shell(['claude'], 'none', async (root) => {
        root.querySelectorAll<HTMLButtonElement>('.side .areas .area')[1]!.click(); await settle();
        const before = additions;
        act(root); await settle();
        equal(additions, before + 1, 'with no project it opens the folder picker');
        const catalog = root.querySelector<HTMLButtonElement>('[data-catalog-tab]')!;
        catalog.click(); await settle();
        equal(catalog.getAttribute('aria-pressed'), 'true', 'the Catalog covers the home');
        act(root); await settle();
        equal(catalog.getAttribute('aria-pressed'), 'false', 'from the Catalog, a picker closed without a folder leaves the home');
      });
      await shell(['claude'], 'none', async (root) => {
        root.querySelectorAll<HTMLButtonElement>('.side .areas .area')[1]!.click(); await settle();
        const before = additions;
        act(root); await settle();
        equal(root.querySelector('.crumb-project')?.textContent, 'florist', 'the project worked in last, leaving out one whose folder is gone');
        ok(root.querySelector('.welcome .composer textarea'), 'with its new conversation ready to be written in');
        root.querySelector<HTMLButtonElement>('.newchat')!.focus();
        act(root); await settle();
        equal(document.activeElement, root.querySelector('.welcome .composer textarea'), 'asked for again on its own page, the cursor still goes to the message');
        equal(additions, before, 'and no folder is asked for');
        root.querySelector<HTMLButtonElement>('.crumb .crumb-link')!.click(); await settle();
        ok(root.querySelector('.projects-stage.home'), 'the way back to all projects still goes to all projects');
      }, undefined, talk, projects, 'en', used);
      await shell(['claude'], 'none', async (root) => {
        root.querySelectorAll<HTMLButtonElement>('.side .areas .area')[1]!.click(); await settle();
        act(root); await settle();
        equal(root.querySelector('.crumb-project')?.textContent, 'bakery', 'a project nobody has talked in yet is enough');
      }, undefined, talk, [projects[0]!]);
    }
  } finally {
    Object.assign(api, original);
  }
});

check('shell: Watch the tutorial again, from the Projects home, asks for no folder and opens no project', async () => {
  const original = { addProject: api.addProject, saveSettings: api.saveSettings, setupCheck: api.setupCheck };
  let additions = 0;
  api.addProject = async () => { additions++; return null; };
  const effects = { ambient: false, texture: false, glow: false };
  const look = { vars: themes.css.base, scheme: 'dark' as const, motion: 'none' as const, effects, checks: [], notices: [],
    appearance: { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none' as const, effects } };
  api.saveSettings = async (patch) => ({ settings: { setup: 'done', language: 'en', appearance: { base: 'sala' }, ...patch }, look });
  api.setupCheck = async () => { throw 'not asked here'; };
  try {
    for (const projects of [[], [{ id: 'old', name: 'bakery', path: 'X:/bakery' }]]) {
      await shell(['claude'], 'none', async (root) => {
        root.querySelectorAll<HTMLButtonElement>('.side .areas .area')[1]!.click(); await settle();
        key(',', { ctrlKey: true }); await settle();
        [...root.querySelectorAll<HTMLButtonElement>('.s-nav button')].find((b) => b.textContent!.includes(t('set.nav.about')))!.click(); await settle();
        const again = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.trim() === t('set.tourAgain'))!;
        ok(again, 'About offers the tutorial again');
        again.click(); await settle(60);
        equal(root.querySelector('.s-nav'), null, 'Settings closes');
        equal(additions, 0, 'no folder window opens by itself');
        ok(root.querySelector('.projects-stage.home'), 'and the person stays where they were');
      }, undefined, talk, projects);
    }
  } finally {
    Object.assign(api, original);
  }
});

check('shell: a refused click leaves the screen when the next message goes out, and its notice blocks no click beside it', async () => {
  const send = api.send;
  api.send = async () => talk.id;
  try {
    await shell(['claude'], 'none', async (root) => {
      attempt(() => Promise.reject('error.chat.saveFailed')); await settle();
      attempt(() => Promise.reject('error.link.open')); await settle();
      const boxes = [...root.querySelectorAll<HTMLElement>('.toasts > .toast')];
      equal(boxes.length, 2, 'both notices are on screen');
      const [narrow, wide] = boxes.map((box) => box.getBoundingClientRect()).sort((a, b) => a.width - b.width);
      ok(wide!.left < narrow!.left - 4, 'one is wider than the other');
      const beside = document.elementFromPoint((wide!.left + narrow!.left) / 2, narrow!.top + narrow!.height / 2);
      ok(beside && !beside.closest('.toasts'), 'the empty room beside the narrow one belongs to the page');
      ok(document.elementFromPoint(narrow!.left + narrow!.width / 2, narrow!.top + narrow!.height / 2)?.closest('.toast'), 'the notice itself takes the click');
      const field = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
      field.value = 'go on'; field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
      ok(!root.textContent!.includes(t('error.link.open')), 'the old refusal does not sit over the new message');
      ok(root.textContent!.includes(t('error.chat.saveFailed')), 'work not saved is still said');
    });
  } finally {
    api.send = send;
  }
});

check('shell: with projects in the list, Add, the project menu and the way back to Projects are all on screen', async () => {
  const originalAdd = api.addProject;
  let additions = 0;
  api.addProject = async () => { additions++; return null; };
  try {
    for (const { code } of LANGUAGES) await shell(['claude'], 'none', async (root) => {
      root.querySelectorAll<HTMLButtonElement>('.side .areas .area')[1]!.click(); await settle();
      const heading = root.querySelector<HTMLElement>('#side-projects')!;
      ok(!heading.classList.contains('sr') && heading.textContent === t('side.projectFolders'), `${code}: the list says what it is`);
      const add = root.querySelector<HTMLButtonElement>('[data-action=add-project]')!;
      equal(getComputedStyle(add).opacity, '1', 'Add needs no hover');
      const before = additions;
      add.click(); await settle();
      equal(additions, before + 1, 'and opens the folder picker');
      root.querySelector<HTMLButtonElement>('.prow > .item')!.click(); await settle();
      const more = root.querySelector<HTMLButtonElement>('.prow > .more')!;
      equal(getComputedStyle(more).opacity, '1', 'the open project keeps its menu button out');
      more.click(); await settle();
      const items = [...document.querySelectorAll('[role=menuitem]')].map((el) => el.textContent ?? '');
      for (const key of ['menu.newHere', 'menu.openFolder', 'menu.removeProject'] as const) ok(items.some((text) => text.includes(t(key))), `the menu offers ${key}`);
      ok(!items.some((text) => text.includes(t('menu.openTerminal'))), 'no terminal is offered before the first conversation');
      closeMenu(); await settle();
      const back = root.querySelector<HTMLButtonElement>('.crumb .crumb-link')!;
      equal(back.textContent, t('crumb.project'));
      const named = [...root.querySelectorAll('button')].filter((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() === t('area.projects'));
      equal(named.length, 1, `${code}: only the area switch is called Projects; the crumb, which goes elsewhere, says all projects`);
      back.click(); await settle();
      ok(root.querySelector('.projects-stage.home'), 'the first crumb goes back to all projects');
    }, undefined, talk, [{ id: 'p', name: 'bakery', path: 'X:/bakery' }], code);
  } finally {
    api.addProject = originalAdd;
  }
});

check('shell: a conversation row has a button for its right-click menu, away from Delete', async () => {
  await shell(['claude'], 'none', async (root) => {
    const more = root.querySelector<HTMLButtonElement>('.crow > .more')!;
    equal(more.getAttribute('aria-label'), t('side.actions', { name: talk.title }));
    ok(more.getBoundingClientRect().right <= root.querySelector('.crow > .x')!.getBoundingClientRect().left + 1, 'it does not lie over Delete');
    more.click(); await settle();
    const items = [...document.querySelectorAll('[role=menuitem]')].map((el) => el.textContent ?? '');
    for (const key of ['menu.rename', 'menu.pin', 'menu.archive', 'menu.delete'] as const) ok(items.some((text) => text.includes(t(key))), `the menu offers ${key}`);
    closeMenu(); await settle();
  }, undefined, talk);
});

check('shell: empty Chat names its list Chat history and always shows its creation button', async () => {
  await shell(['claude'], 'none', async (root) => {
    const section = root.querySelector<HTMLElement>('.chat-groups')!;
    const label = section.querySelector<HTMLElement>('#side-chat-groups')!;
    const add = section.querySelector<HTMLButtonElement>('[data-action=new-group]')!;
    ok(!section.classList.contains('empty'), 'the sidebar is not an empty-state container');
    ok(!label.classList.contains('sr') && label.textContent === t('side.chatHistory'), 'the list heading stays visible');
    equal(getComputedStyle(add).opacity, '1', 'New group needs no hover to be found');
    add.focus(); equal(document.activeElement, add, 'the keyboard reaches it');
    const middle = (el: Element) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
    ok(Math.abs(middle(add) - middle(label)) <= 4, 'the button sits on the heading line');
  });
});

check('shell: narrow navigation has a visible close button that returns focus to its menu', async () => {
  for (const { code } of LANGUAGES) {
    await atWidth(720, () => shell(['claude'], 'none', async (root) => {
      const menu = root.querySelector<HTMLButtonElement>('.top .side-toggle')!;
      menu.click(); await settle();
      const side = root.querySelector<HTMLElement>('.side')!;
      side.querySelectorAll<HTMLButtonElement>('.areas .area')[1].click(); await settle();
      ok(side.classList.contains('shown'), 'Projects keeps navigation open');
      const close = side.querySelector<HTMLButtonElement>('.side-close');
      ok(close, `${code}: the empty project drawer has an explicit close control`);
      equal(close.getAttribute('aria-label'), t('side.hide'));
      ok(close.getBoundingClientRect().width > 0 && getComputedStyle(close).opacity === '1', 'closing does not require hover');
      ok(close.tabIndex >= 0, 'close belongs to the normal Tab order');
      const bounds = close.getBoundingClientRect();
      const primary = side.querySelector('.newchat')!.getBoundingClientRect();
      ok(bounds.left >= primary.right && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight, 'close fits beside New conversation in the window');
      close.focus(); equal(document.activeElement, close, 'the keyboard can reach close');
      close.click(); await settle();
      ok(!side.classList.contains('shown') && !root.querySelector<HTMLElement>('.main')!.inert, 'closing exposes the work area');
      equal(document.activeElement, menu, 'focus returns to the menu');
    }, undefined, talk, [], code));
  }
  await atWidth(1280, () => shell(['claude'], 'none', (root) => {
    equal(root.querySelector('.side-close'), null, 'docked navigation needs no overlay close button');
  }));
});

check('shell: changing work area keeps narrow navigation open until a row, Escape or Catalog is chosen', async () => {
  for (const { code } of LANGUAGES) {
    await atWidth(720, () => shell(['claude'], 'none', async (root) => {
      const side = root.querySelector<HTMLElement>('.side')!;
      const menu = () => root.querySelector<HTMLButtonElement>('.top .side-toggle')!;
      const areas = () => side.querySelectorAll<HTMLButtonElement>('.areas .area');
      const open = async () => { menu().click(); await settle(30); };
      await open();
      areas()[1].focus(); areas()[1].click();
      await settle(60);
      ok(side.classList.contains('shown'), `${code}: Projects keeps its list visible`);
      equal(side.getAttribute('aria-modal'), 'true');
      ok(root.querySelector<HTMLElement>('.main')!.inert, 'the work remains behind the modal sidebar');
      equal(areas()[1].getAttribute('aria-pressed'), 'true');
      ok(side.contains(document.activeElement), 'changing area keeps focus in the sidebar');
      const project = side.querySelector<HTMLButtonElement>('.projects .item')!;
      ok(project && project.textContent?.includes('Demo'), 'the saved project is directly reachable');
      ok(!root.querySelector('.fr-stage'), 'the fixture has no connection dialog');
      const stops = [...side.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
        .filter((el) => !el.matches(':disabled') && el.getClientRects().length > 0 && !el.closest('[inert]'));
      const describe = (el: Element | null | undefined) => el ? `${el.tagName}.${el.className} "${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 55)}" visibility=${getComputedStyle(el).visibility} inert=${!!el.closest('[inert]')}` : 'none';
      stops.at(-1)!.focus();
      equal(document.activeElement, stops.at(-1), `the last stop accepts focus before Tab: actual ${describe(document.activeElement)}; last ${describe(stops.at(-1))}`);
      key('Tab');
      equal(document.activeElement, stops[0], `Tab wraps inside the overlay: actual ${describe(document.activeElement)}; first ${describe(stops[0])}; last ${describe(stops.at(-1))}`);
      key('Tab', { shiftKey: true });
      equal(document.activeElement, stops.at(-1), 'Shift+Tab wraps back');
      key('Escape'); await settle(30);
      ok(!side.classList.contains('shown'), 'Escape closes navigation');
      equal(document.activeElement, menu(), 'Escape returns focus to its menu button');
      await open();
      side.querySelector<HTMLButtonElement>('.projects .item')!.click(); await settle(60);
      ok(!side.classList.contains('shown'), 'choosing Demo closes navigation');
      equal(JSON.parse(localStorage.getItem('faber.place')!).projectId, 'demo');
      await open();
      areas()[0].focus(); areas()[0].click(); await settle(60);
      ok(side.classList.contains('shown'), 'Chat also keeps its list open');
      // The existing conversation button has its accessible title even when its group layout changes.
      const chat = [...side.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes(talk.title));
      ok(chat, 'the saved chat is directly reachable');
      chat.click(); await settle(60);
      ok(!side.classList.contains('shown'), 'choosing a chat closes navigation');
      await open();
      side.querySelector<HTMLButtonElement>('[data-catalog-tab]')!.click(); await settle(60);
      ok(!side.classList.contains('shown'), 'Catalog still closes navigation');
    }, undefined, talk, [{ id: 'demo', name: 'Demo', path: '/demo' }], code));
  }
  await atWidth(1440, () => shell(['claude'], 'none', async (root) => {
    const side = root.querySelector<HTMLElement>('.side')!;
    const area = side.querySelector<HTMLButtonElement>('[data-tour="projects"]')!;
    area.focus(); area.click(); await settle(60);
    equal(side.getAttribute('aria-modal'), null, 'wide navigation stays beside the work');
    ok(!side.inert && !root.querySelector<HTMLElement>('.main')!.inert);
    equal(document.activeElement, area, 'wide area switching keeps the focused control');
  }));
});

check('shell: the titlebar holds the breadcrumb and the sidebar opens search and running work', async () => {
  useLanguage('en');
  await atWidth(1440, () => shell(['claude'], 'none', async (root) => {
    const crumb = root.querySelector('.top .crumb');
    ok(crumb?.hasAttribute('data-tauri-drag-region'), 'the breadcrumb is inside the draggable titlebar');
    equal(crumb?.querySelector('b')?.textContent, talk.title);
    equal(root.querySelector('.topbar .crumb'), null);
    equal(root.querySelectorAll('.areas .area').length, 2, 'only Chat and Projects are segments');

    const search = root.querySelector<HTMLButtonElement>('.palette-trigger')!;
    search.focus();
    search.click();
    await settle();
    ok(root.querySelector('.pal-scrim'), 'the search button opens the command palette');
    key('Escape');
    await settle();
    equal(document.activeElement, search, 'the palette returns focus to the search button');

    // Nothing runs, so the footer has no running row (board 1-03): the column opens with its shortcut, Ctrl+., as the palette does.
    equal(root.querySelectorAll('.foot-status').length, 0, 'no running row at zero');
    key('.', { ctrlKey: true });
    await settle();
    ok(root.querySelector('.runcol'), 'the shortcut opens the existing running column');
  }));
});

check('shell: a conversation with a very long name leaves the buttons of the window in the window', async () => {
  useLanguage('en');
  const long: Conversation = { ...talk, title: `Ω${'W'.repeat(300)} ${'supercalifragilistic'.repeat(8)}` };
  await shell(['claude'], 'none', async (root) => {
    const top = root.querySelector<HTMLElement>('.top')!;
    const frame = root.getBoundingClientRect();
    const bar = top.getBoundingClientRect();
    ok(bar.right <= frame.right + 0.5 && bar.width >= frame.width - 2, 'the title bar fits the window (inside its 1px frame), not as wide as the name');
    const last = [...root.querySelectorAll<HTMLElement>('.top .caption button')].pop();
    // macOS has no window-caption buttons.
    if (last) ok(last.getBoundingClientRect().right <= frame.right + 0.5, 'the last button of the window is inside the window');
    const name = root.querySelector<HTMLElement>('.crumb b:last-child')!;
    ok(name.scrollWidth > name.clientWidth, 'the name is cut with an ellipsis, not shown whole');
    ok(document.scrollingElement!.scrollWidth <= innerWidth, 'the page has no sideways room');
  }, undefined, long);
});

check('shell: a conversation whose project is gone opens to be read, with one line where the composer was and focus on its words', async () => {
  const gone: Conversation = { ...talk, id: 'gone-chat', title: 'Old plan', area: 'project', projectId: 'removed' };
  for (const { code } of LANGUAGES) {
    useLanguage(code);
    await shell(['claude'], 'none', async (root) => {
      const frame = root.querySelector<HTMLElement>('.shell')!;
      equal(frame.dataset.screen, 'project.thread', `${code}: the conversation opens, not the page that asks for a project`);
      ok(root.querySelector('.thread')!.textContent!.includes('Hello'), `${code}: its words are there`);
      equal(root.querySelector('.composer'), null, `${code}: there is no box to write in`);
      const line = root.querySelector('.dock .archived-bar');
      equal(line?.textContent, t('thread.folderGone'), `${code}: one line says why`);
      // Only a project removed from Faber leaves a conversation like this; its folder is still on the disk.
      if (code === 'en') ok(line?.textContent?.includes('removed from Faber'), 'the line says what happened, not that the folder is gone');
      equal(line?.querySelector('button'), null, `${code}: with nothing to press`);
      equal(document.activeElement, root.querySelector('.thread'), `${code}: focus is on the words`);
      ok(root.querySelector('.thread')!.getAttribute('aria-label') === 'Old plan', `${code}: and the words have a name`);
    }, undefined, gone, [], code);
  }
  useLanguage('en');
});

check('shell: the separate-copy tag shows its words when they fit and only its icon, named and with a tooltip, when they do not', async () => {
  useLanguage('en');
  const copy: Conversation = { ...talk, id: 'copy-chat', title: 'In a copy', area: 'project', projectId: 'p', copy: { path: 'X:/copy', branch: 'faber/login-with-google' } };
  const projects = [{ id: 'p', name: 'bakery', path: 'X:/bakery' }];
  await shell(['claude'], 'none', async (root) => {
    const tag = root.querySelector<HTMLElement>('.working-copy')!;
    const label = tag.querySelector<HTMLElement>('.working-copy-label')!;
    ok(tag, 'a conversation in a separate copy has the tag');
    equal(tag.getAttribute('aria-label'), t('top.separateCopy'), 'the tag is named with its whole words');
    equal(tag.getAttribute('title'), t('top.separateCopy'), 'and says them as a tooltip');
    ok(getComputedStyle(label).display !== 'none' && label.getBoundingClientRect().width > 0, 'with room, the words show');
    ok(label.scrollWidth <= label.clientWidth + 1, 'whole, not cut');
    // The window shrinks to a width where the line has no room for the words.
    root.style.right = 'auto';
    root.style.width = '480px';
    await settle(60);
    equal(getComputedStyle(label).display, 'none', 'without room, only the icon is left');
    ok(tag.querySelector('svg')!.getBoundingClientRect().width > 0, 'and the icon shows');
    equal(tag.getAttribute('aria-label'), t('top.separateCopy'), 'still named');
  }, undefined, copy, projects);
});

check('shell: in a narrow title bar the name of the conversation is cut first and the project keeps its name', () => {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:420px;display:flex';
  host.innerHTML = `<div class="crumb"><span>Projects</span><span class="sep">/</span><span class="crumb-project">bakery</span><span class="sep">/</span><b>${'W'.repeat(300)}</b></div>`;
  document.body.append(host);
  try {
    const project = host.querySelector<HTMLElement>('.crumb-project')!;
    const name = host.querySelector<HTMLElement>('.crumb b')!;
    ok(name.scrollWidth > name.clientWidth, 'the long name is cut');
    equal(project.clientWidth, project.scrollWidth, 'the project shows its whole name');
  } finally { host.remove(); }
});

check('shell: Ctrl+B steps the sidebar and the column aside and brings them back, and a button says how', async () => {
  useLanguage('en');
  await shell(['claude'], 'none', async (root) => {
    const frame = root.querySelector<HTMLElement>('.shell')!;
    const side = root.querySelector<HTMLElement>('.side')!;
    root.querySelector<HTMLButtonElement>('.run-btn')!.click();
    await settle(60);
    ok(root.querySelector('.runcol'), 'the column is open');
    const exit = root.querySelector<HTMLButtonElement>('.side-toggle')!;
    equal(exit.getAttribute('aria-expanded'), 'true');

    key('b', { ctrlKey: true });
    await settle(60);
    ok(frame.classList.contains('focus'), 'focus mode is on');
    equal(root.querySelector('.runcol'), null, 'the column steps aside');
    equal(firstTrack(frame), 0, 'the sidebar has no room');
    ok(side.inert && side.getAttribute('aria-hidden') === 'true', 'and cannot be reached');
    equal(getComputedStyle(side).opacity, '0');
    ok(!exit.inert, 'the button that brings it back is on');
    equal(exit.getAttribute('aria-label'), t('side.show'));
    ok(frame.querySelector<HTMLElement>('.main')!.getBoundingClientRect().width >= innerWidth - 40, 'the stage takes the window');

    key('b', { ctrlKey: true });
    await settle(60);
    ok(!frame.classList.contains('focus'), 'focus mode is off');
    ok(root.querySelector('.runcol'), 'the column that was open is open again');
    equal(firstTrack(frame), 264);
    // Beside the stage the column leaves the sidebar alone; over it (a window under 1,100 px) the column is modal and keeps it shut.
    equal(side.inert, !dockable(innerWidth, 264), 'the sidebar can be reached again unless the column is a dialog over the stage');

    // The button and the run button leave focus mode too.
    key('b', { ctrlKey: true });
    await settle(60);
    exit.click();
    await settle(60);
    ok(!frame.classList.contains('focus'), 'the button brings the sidebar back');
    key('b', { ctrlKey: true });
    await settle(60);
    root.querySelector<HTMLButtonElement>('.run-btn')!.click();
    await settle(60);
    ok(!frame.classList.contains('focus'), 'the run button shows the column, so focus mode ends');

    // Ctrl+Shift+B is somebody else's.
    key('b', { ctrlKey: true, shiftKey: true });
    await settle(30);
    ok(!frame.classList.contains('focus'));
  });
});

check('shell: focus mode moves with the motion level: the sidebar fades and slides out, and does nothing at all when motion is off', async () => {
  useLanguage('en');
  for (const level of ['full', 'none'] as const) {
    await shell(['claude'], level, async (root) => {
      const side = root.querySelector<HTMLElement>('.side')!;
      key('b', { ctrlKey: true });
      const style = getComputedStyle(side);
      const names = style.transitionProperty.split(', ');
      if (level === 'full' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        ok(names.includes('opacity') && names.includes('transform'), `the sidebar moves by opacity and transform, not layout: ${names}`);
        ok(parseFloat(style.transitionDuration) > 0 && parseFloat(style.transitionDuration) <= 0.32, `in 320 ms or less, the board's panel token: ${style.transitionDuration}`);
        ok(!names.includes('all') && !names.includes('width'));
      } else equal(parseFloat(style.transitionDuration), 0, 'no transition');
    });
  }
});

const dragged = (type: string, ...names: string[]) => {
  const hand = new DataTransfer();
  for (const name of names) hand.items.add(new File(['hello'], name, { type: 'text/plain' }));
  return new DragEvent(type, { dataTransfer: hand, bubbles: true, cancelable: true });
};

check('shell: a file over the window says "Drop to attach" anywhere, and dropping it attaches it through the composer', async () => {
  useLanguage('en');
  await shell(['claude'], 'none', async (root) => {
    equal(document.querySelector('.dropveil'), null, 'nothing to say while no file is over the window');
    // A drag of plain text is not a file.
    const text = new DataTransfer();
    text.setData('text/plain', 'words');
    root.querySelector('.topbar')!.dispatchEvent(new DragEvent('dragenter', { dataTransfer: text, bubbles: true, cancelable: true }));
    equal(document.querySelector('.dropveil'), null);

    // Over the top bar, far from the composer.
    root.querySelector('.topbar')!.dispatchEvent(dragged('dragenter', 'notes.txt'));
    const veil = document.querySelector<HTMLElement>('.dropveil');
    ok(veil, 'the window shows it');
    equal(veil.textContent!.trim(), t('drop.attach'));
    equal(getComputedStyle(veil).pointerEvents, 'none', 'and takes no click');
    ok(veil.getBoundingClientRect().width >= innerWidth - 1 && veil.getBoundingClientRect().height >= innerHeight - 1, 'over the whole window');
    const over = dragged('dragover', 'notes.txt');
    root.querySelector('.topbar')!.dispatchEvent(over);
    ok(over.defaultPrevented, 'the window accepts the drop');

    root.querySelector('.topbar')!.dispatchEvent(dragged('drop', 'notes.txt'));
    await settle(320);
    equal(document.querySelector('.dropveil'), null, 'the notice goes once the file is let go');
    ok([...root.querySelectorAll('.composer .attach-row [title]')].some((el) => el.getAttribute('title')!.includes('notes.txt')), 'the composer holds the file');

    // The pointer leaving the window ends the notice with nothing attached.
    root.querySelector('.topbar')!.dispatchEvent(dragged('dragenter', 'other.txt'));
    ok(document.querySelector('.dropveil'));
    root.querySelector('.topbar')!.dispatchEvent(new DragEvent('dragleave', { dataTransfer: dragged('x', 'other.txt').dataTransfer, bubbles: true, relatedTarget: null }));
    await settle(320);
    equal(document.querySelector('.dropveil'), null);
    ok(![...root.querySelectorAll('.composer .chip')].some((chip) => chip.textContent!.includes('other.txt')));
  });
});

check('shell: with no composer on screen, a file over the window shows no notice', async () => {
  useLanguage('en');
  await shell([], 'none', async (root) => {
    equal(root.querySelector('.composer'), null);
    root.querySelector('.topbar')!.dispatchEvent(dragged('dragenter', 'notes.txt'));
    equal(document.querySelector('.dropveil'), null);
  });
});

check('screen: it reads as an app, with no system scrollbar and no stray selection of its chrome', () => {
  // In WebView2 a scrollbar-width or scrollbar-color anywhere brings back the system bar with its arrows and turns off the
  // screen's own thin one (ui/styles.css), so no rule of the screen may set either.
  const set: string[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule && (rule.style.getPropertyValue('scrollbar-width') || rule.style.getPropertyValue('scrollbar-color'))) set.push(rule.selectorText);
      if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      walk(sheet.cssRules);
    } catch {
      // a sheet of another origin cannot be read, and the screen has none
    }
  }
  deepEqual(set, [], 'rules that set scrollbar-width or scrollbar-color');
  // WebView2 names the property with and without its old prefix, depending on its version.
  const selects = (style: CSSStyleDeclaration) => style.getPropertyValue('user-select') || style.getPropertyValue('-webkit-user-select');
  const html = getComputedStyle(document.documentElement);
  equal(selects(html), 'none', 'the chrome is not selected by a stray drag');
  equal(html.cursor, 'default', 'and keeps the arrow');
  const answer = document.createElement('div');
  answer.className = 'md';
  answer.textContent = 'An answer';
  document.body.append(answer);
  const button = document.createElement('button');
  const clickable = document.createElement('div');
  clickable.innerHTML = '<details><summary>Fold</summary></details><label><input type="checkbox"></label><div role="option">Row</div><button><code>x</code></button>';
  document.body.append(button, clickable);
  try {
    equal(selects(getComputedStyle(answer)), 'text', 'an answer is selectable');
    equal(getComputedStyle(answer).cursor, 'auto', 'with the text cursor');
    equal(getComputedStyle(button).cursor, 'pointer', 'a button shows the hand');
    for (const one of clickable.querySelectorAll('summary, label, input, [role], code'))
      equal(getComputedStyle(one).cursor, 'pointer', `${one.tagName} shows the hand`);
    button.disabled = true;
    equal(getComputedStyle(button).cursor, 'not-allowed', 'a button that is off says so');
  } finally {
    answer.remove();
    button.remove();
    clickable.remove();
  }
});

/** Faber's browser, with the native box stubbed: the page is blank, which is what the column shows for a person's own address. */
async function withBrowser(run: () => Promise<void>) {
  const [siteSize, sitePlace, sitePark, onSite] = [api.siteSize, api.sitePlace, api.sitePark, api.onSite];
  api.siteSize = async () => ({ now: null, sizes: [] });
  api.sitePlace = async () => true;
  api.sitePark = async () => {};
  api.onSite = async () => () => {};
  try {
    await run();
  } finally {
    showSite(undefined);
    Object.assign(api, { siteSize, sitePlace, sitePark, onSite });
  }
}
const openBrowser = () => showSite({ conversationId: talk.id, url: '', title: '' });

check('shell: the browser opens at its share of the work area and the running list at its own width, and a drag on one leaves the other alone', async () => {
  useLanguage('en');
  await withBrowser(() =>
    atWidth(1920, () =>
      shell(['claude'], 'none', async (root) => {
        const frame = root.querySelector<HTMLElement>('.shell')!;
        const grip = () => root.querySelector<HTMLElement>('.runcol .grip.run')!;
        // The browser's usual width: its share of the work area beside the sidebar (board 5-15 draws the column at 918 of 1,422 px).
        const usual = Math.round(PANE_SHARE * (1920 - 264));
        openBrowser();
        await settle(80);
        equal(grip().getAttribute('aria-valuenow'), String(usual), 'the browser opens at its share');
        equal(frame.style.getPropertyValue('--run-w'), `${usual}px`);
        ok(!frame.classList.contains('folded'), 'a 1,920 px window keeps the sidebar beside it');
        showSite(undefined);
        await settle(80);
        equal(grip().getAttribute('aria-valuenow'), '560', 'the running list keeps its own width');
        equal(frame.style.getPropertyValue('--run-w'), '560px');

        // A drag made on the list is the list's only.
        grip().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        let stored = JSON.parse(localStorage.getItem('faber.layout')!);
        equal(stored.panes.list, 544);
        equal(stored.panes.browser, undefined);
        openBrowser();
        await settle(80);
        equal(grip().getAttribute('aria-valuenow'), String(usual), 'the browser is untouched');
        // ... and a drag on the browser is the browser's only.
        grip().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        stored = JSON.parse(localStorage.getItem('faber.layout')!);
        equal(stored.panes.browser, usual - 16);
        equal(stored.panes.list, 544);
        showSite(undefined);
        await settle(80);
        equal(grip().getAttribute('aria-valuenow'), '544', 'the list is where it was left');
        // A double click on the browser's grip gives its usual width back, and only its own.
        openBrowser();
        await settle(80);
        grip().dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
        await settle(450);
        equal(grip().getAttribute('aria-valuenow'), String(usual));
        stored = JSON.parse(localStorage.getItem('faber.layout')!);
        equal(stored.panes.browser, undefined);
        equal(stored.panes.list, 544);
      }),
    ),
  );
});

check('shell: a width kept for the browser survives a restart, and the single width of earlier versions is every view’s', async () => {
  useLanguage('en');
  await withBrowser(() =>
    atWidth(1920, async () => {
      await shell(['claude'], 'none', async (root) => {
        openBrowser();
        await settle(80);
        equal(root.querySelector<HTMLElement>('.runcol .grip.run')!.getAttribute('aria-valuenow'), '800');
        showSite(undefined);
        await settle(80);
        equal(root.querySelector<HTMLElement>('.runcol .grip.run')!.getAttribute('aria-valuenow'), '560', 'the list keeps following the window');
      }, { side: 288, panes: { browser: 800 } });
      await shell(['claude'], 'none', async (root) => {
        openBrowser();
        await settle(80);
        equal(root.querySelector<HTMLElement>('.runcol .grip.run')!.getAttribute('aria-valuenow'), '450', 'the old width, once, for the browser');
        showSite(undefined);
        await settle(80);
        equal(root.querySelector<HTMLElement>('.runcol .grip.run')!.getAttribute('aria-valuenow'), '450', 'and for the list');
      }, { side: 288, run: 450 });
    }),
  );
});

check('shell: a wide view that would squeeze the stage folds the sidebar away until it closes, and nothing is stored', async () => {
  useLanguage('en');
  await withBrowser(() =>
    atWidth(1440, () =>
      shell(['claude'], 'none', async (root) => {
        const frame = root.querySelector<HTMLElement>('.shell')!;
        const side = root.querySelector<HTMLElement>('.side')!;
        equal(firstTrack(frame), 264);
        openBrowser();
        await settle(100);
        ok(frame.classList.contains('folded'), 'the sidebar folds away');
        ok(side.inert && side.getAttribute('aria-hidden') === 'true', 'and cannot be reached while it is');
        equal(firstTrack(frame), 0, 'and takes no room');
        equal(root.querySelector<HTMLElement>('.runcol .grip.run')!.getAttribute('aria-valuenow'), String(Math.round(PANE_SHARE * 1440)), 'its share of the whole window now');
        equal(localStorage.getItem('faber.layout'), null, 'the fold is not stored');
        showSite(undefined);
        await settle(100);
        ok(!frame.classList.contains('folded'), 'the sidebar comes back with the list');
        ok(!side.inert);
        equal(firstTrack(frame), 264);
        equal(root.querySelector<HTMLElement>('.runcol .grip.run')!.getAttribute('aria-valuenow'), String(autoRun(1440, 264)), 'the list at its own width');
      }),
    ),
  );
});

check('shell: the column docks by room, not at a fixed 1,100 px', async () => {
  useLanguage('en');
  for (const [win, docked] of [[1060, true], [1000, false]] as const) {
    await atWidth(win, () =>
      shell(['claude'], 'none', async (root) => {
        root.querySelector<HTMLButtonElement>('.run-btn')!.click();
        await settle(80);
        equal(root.querySelector('.shell')!.classList.contains('docked'), docked, win + ' px');
      }),
    );
  }
});

check('shell: while the sidebar edge is dragged the stage follows the pointer, before the width is stored', async () => {
  useLanguage('en');
  await shell(['claude'], 'none', async (root) => {
    const frame = root.querySelector<HTMLElement>('.shell')!;
    const grip = root.querySelector<HTMLElement>('.grip.side')!;
    grip.dispatchEvent(pointer('pointerdown', SIDE.fallback));
    window.dispatchEvent(pointer('pointermove', 340));
    await frames();
    // It failed in a full run and never alone (2026-12-27), so its message says what the page was then.
    equal(firstTrack(frame), 340, `the grid track moves with the drag, not after it (drag ${document.documentElement.classList.contains('sizing') ? 'under way' : 'never began or over'}, edge ${grip.isConnected ? 'kept' : 'drawn again'}, ${frame.className}, ${frame.style.cssText}, ${innerWidth} px)`);
    window.dispatchEvent(pointer('pointerup', 340));
    equal(firstTrack(frame), 340);
  });
});

// Layers (docs/design/looks.md, "Layers"): what opens beside or over the stage slides over transform and opacity, and the stage settles in one step.
const frames = (n = 2) => new Promise<void>((resolve) => { const next = (left: number) => requestAnimationFrame(() => (left ? next(left - 1) : resolve())); next(n); });
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

check('shell: the sidebar steps aside as a layer: the stage settles in one step and no layout animation runs', async () => {
  useLanguage('en');
  await shell(['claude'], 'full', async (root) => {
    if (reduced()) return;
    const frame = root.querySelector<HTMLElement>('.shell')!;
    const main = frame.querySelector<HTMLElement>('.main')!;
    const wide = main.getBoundingClientRect().width;
    key('b', { ctrlKey: true });
    await frames(1);
    ok(main.getBoundingClientRect().width > wide + 100, 'the stage has its whole width at once');
    equal(main.getAnimations().length, 0, 'the stage is never animated by width or travel');
    const side = frame.querySelector<HTMLElement>('.side')!;
    const names = getComputedStyle(side).transitionProperty.split(', ');
    ok(names.includes('transform') && names.includes('opacity') && !names.includes('width') && !names.includes('grid-template-columns'), `the sidebar moves by transform and opacity: ${names}`);
    equal(getComputedStyle(frame).transitionProperty.includes('grid-template-columns'), false, 'the tracks do not animate');
    key('b', { ctrlKey: true });
    await frames(1);
    equal(main.getAnimations().length, 0, 'nor when the sidebar comes back');
  });
});

check('shell: with the sidebar stepped aside, resting on the left edge floats it over the stage, and Esc, or leaving, puts it away', async () => {
  useLanguage('en');
  for (const level of ['full', 'none'] as const) {
    await shell(['claude'], level, async (root) => {
      const frame = root.querySelector<HTMLElement>('.shell')!;
      const side = frame.querySelector<HTMLElement>('.side')!;
      const main = frame.querySelector<HTMLElement>('.main')!;
      ok(!frame.querySelector('.side-edge'), 'with the sidebar beside the stage there is no edge to rest on');
      key('b', { ctrlKey: true });
      await settle(60);
      const edge = frame.querySelector<HTMLElement>('.side-edge');
      ok(edge, 'the stepped-aside sidebar has an edge');
      const width = main.getBoundingClientRect().width;
      edge.dispatchEvent(new PointerEvent('pointerenter'));
      await settle(40);
      ok(!frame.classList.contains('floated'), 'a pointer passing by does not open it: it must rest a moment');
      edge.dispatchEvent(new PointerEvent('pointerleave'));
      edge.dispatchEvent(new PointerEvent('pointerenter'));
      await settle(160);
      ok(frame.classList.contains('floated'), 'resting on the edge floats the sidebar');
      ok(!side.inert && side.getAttribute('aria-hidden') === null, 'and it is reachable');
      equal(main.getBoundingClientRect().width, width, 'the stage keeps its width: the sidebar lies over it');
      await settle(300);
      equal(getComputedStyle(side).opacity, '1');
      key('Escape');
      await settle(30);
      ok(!frame.classList.contains('floated') && side.inert, 'Esc puts it away');
      edge.dispatchEvent(new PointerEvent('pointerenter'));
      await settle(160);
      ok(frame.classList.contains('floated'));
      edge.dispatchEvent(new PointerEvent('pointerleave'));
      await settle(450);
      ok(!frame.classList.contains('floated'), 'leaving puts it away after a short grace');
      key('b', { ctrlKey: true });
      await settle(60);
      ok(!frame.querySelector('.side-edge'), 'the edge goes with focus mode');
    });
  }
});

check('shell: Settings is a layer over the shell, which stays mounted beneath it', async () => {
  useLanguage('en');
  await shell(['claude'], 'none', async (root) => {
    const frame = root.querySelector<HTMLElement>('.shell')!;
    const thread = frame.querySelector<HTMLElement>('.thread');
    key(',', { ctrlKey: true });
    await settle(80);
    ok(root.querySelector('.settings'), 'Settings is open');
    ok(root.querySelector('.shell') === frame && frame.isConnected, 'the same shell is still mounted');
    ok(frame.classList.contains('under') && frame.inert, 'it waits beneath, out of reach');
    equal(getComputedStyle(frame).visibility, 'hidden', 'and unpainted');
    key('Escape');
    await settle(80);
    equal(root.querySelector('.settings'), null, 'Settings closes');
    ok(root.querySelector('.shell') === frame && !frame.classList.contains('under') && !frame.inert, 'the shell is back as it was');
    ok(thread === null || frame.querySelector('.thread') === thread, 'its thread is the same one, with its scroll');
    equal(getComputedStyle(frame).visibility, 'visible');
  });
});

check('shell: Catalog is a layer over the stage, whose thread stays mounted beneath it', async () => {
  useLanguage('en');
  const list = api.toolsList;
  api.toolsList = async () => [];
  try {
    await shell(['claude'], 'none', async (root) => {
      const frame = root.querySelector<HTMLElement>('.shell')!;
      const main = frame.querySelector<HTMLElement>('.main')!;
      const bar = main.querySelector<HTMLElement>('.topbar')!;
      key('3', { ctrlKey: true });
      await settle(80);
      const layer = main.querySelector<HTMLElement>(':scope > .layer');
      ok(layer && layer.querySelector('.catalog'), 'Catalog is a layer on the stage');
      ok(main.classList.contains('covered') && main.querySelector(':scope > .topbar') === bar, 'the stage bar is the same one, kept beneath');
      equal(getComputedStyle(bar).visibility, 'hidden');
      ok(layer!.querySelector('.catalog-content')?.hasAttribute('data-motion-list'), 'its list and a tool page cross-fade');
      root.querySelector<HTMLButtonElement>('.run-btn')!.click();
      await settle(80);
      equal(main.querySelector(':scope > .layer'), null, 'the layer closes');
      ok(main.querySelector(':scope > .topbar') === bar && getComputedStyle(bar).visibility === 'visible', 'the stage is back as it was');
    });
  } finally { api.toolsList = list; }
});

check('shell: the views of the running column cross-fade instead of swapping', async () => {
  useLanguage('en');
  await shell(['claude'], 'full', async (root) => {
    if (reduced()) return;
    root.querySelector<HTMLButtonElement>('.run-btn')!.click();
    await settle(400);
    const column = root.querySelector<HTMLElement>('.runcol .dock-panel')!;
    ok(column.hasAttribute('data-motion-list'), 'the column watches its own views');
    const before = [...column.children];
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ';', ctrlKey: true, bubbles: true, cancelable: true }));
    await frames(1);
    const arriving = [...column.children].filter((el) => !before.includes(el));
    ok(arriving.length && arriving.every((el) => el.getAnimations().length > 0), 'the new view fades in');
    ok(document.querySelector('.motion-exit')?.shadowRoot?.childElementCount, 'the old one leaves as an inert copy');
    equal(root.querySelector<HTMLElement>('.shell')!.getAnimations().filter((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-columns').length, 0, 'the tracks do not animate');
  });
});

check('shell: the column over the stage has one edge, not a border beside a shadow', () => {
  const work = document.createElement('div');
  work.className = 'work';
  work.innerHTML = '<aside class="runcol" aria-modal="true"></aside>';
  document.body.append(work);
  try {
    const style = getComputedStyle(work.firstElementChild!);
    equal(style.borderLeftColor, 'rgba(0, 0, 0, 0)', 'the line is the look ring in the shadow; the border only keeps forced colours');
    ok(!/-18px/.test(style.boxShadow), 'no second, pasted shadow');
  } finally { work.remove(); }
});

// The review of 2026-12-05: at 720 px the sidebar's "New conver…" and "Search or comman…" were cut while their key hint kept its place.
check('shell: a key hint beside a label hides while the whole label does not fit, and returns when it does', async () => {
  const { fitHint } = await import('../../ui/controls.tsx');
  const box = document.createElement('div');
  box.innerHTML = '<button style="display:flex;gap:8px;width:90px;padding:0"><span style="flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A label that is long</span><kbd style="flex:none">Ctrl N</kbd></button>';
  document.body.append(box);
  const button = box.querySelector('button')!;
  let cleanup = () => {};
  try {
    createRoot((dispose) => { fitHint(button); cleanup = dispose; });
    await frames(3);
    ok(button.classList.contains('tight'), 'too narrow for the label: the hint goes first');
    button.style.width = '400px';
    await frames(3);
    ok(!button.classList.contains('tight'), 'room again: the hint is back');
  } finally { cleanup(); box.remove(); }
});

check('shell: the tray, the pills, the sidebar rows and the palette count the same conversations as needing the person', async () => {
  useLanguage('en');
  // One conversation waiting with nothing running (its run stopped on a question), one waiting through a live run, one at work
  // and one only done: the number in the tray is the number of rows marked, whatever way each one came to wait.
  const quiet = (id: string, title: string, state?: 'waiting' | 'concluded'): AppState['conversations'][number] => ({ id, title, area: 'chat', updatedAt: Date.now(), ...(state ? { state } : {}) });
  const live = (conversationId: string, state: 'needsYou' | 'working') => ({ conversationId, turnId: 't', title: conversationId, area: 'chat' as const, state, since: 0, permissions: [] });
  await shell(['claude'], 'none', async (root) => {
    const marked = root.querySelectorAll('.side .item.needs-you').length;
    equal(marked, 2, 'the stopped one and the live one are marked, the one at work and the finished one are not');
    equal(root.querySelector('.foot-status.needs-you .num')?.textContent, String(marked), 'the tray says as many as the rows marked');
    equal(root.querySelectorAll('.run-btn .seg.ask').length, 1, 'the pill speaks too');
    ok(root.querySelector('.run-btn .seg.ask')?.textContent?.includes(String(marked)), 'and says the same number');
    root.querySelector<HTMLButtonElement>('.palette-trigger')!.click();
    await settle(60);
    equal(root.querySelectorAll('.pal-hint.need').length, marked, 'the palette marks the same conversations in amber');
  }, undefined, talk, [], 'en', [quiet('stopped', 'Stopped on a question', 'waiting'), quiet('asked', 'Asked live'), quiet('busy', 'At work'), quiet('done', 'Finished', 'concluded')], [live('asked', 'needsYou'), live('busy', 'working')]);
});
