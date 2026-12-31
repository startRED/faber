import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { App } from '../../ui/App.tsx';
import { applyLook } from '../../ui/appearance.ts';
import { api, type AppState, type Area, type ChatGroup, type Summary } from '../../ui/api.ts';
import { LANGUAGES, t, useLanguage } from '../../ui/i18n.ts';
import { Running } from '../../ui/Running.tsx';
import { store } from '../../ui/running.ts';
import { Sidebar } from '../../ui/Sidebar.tsx';
import { agentSteps } from '../../ui/worklog.ts';
import { atSize } from './at-size.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';

const look = {
  vars: {}, scheme: 'dark', motion: 'none', checks: [], notices: [], effects: { ambient: false, texture: false, glow: false },
  appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } },
};

check('sidebar: arrows move through visible rows without opening or deleting them', async () => {
  // Untouched, every project shows its conversations (the boards); this check walks folded ones, so it starts from a list left folded.
  const layout = localStorage.getItem('faber.layout');
  localStorage.setItem('faber.layout', JSON.stringify({ open: [] }));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0;width:288px';
  root.dataset.motion = 'none';
  document.body.append(root);
  const now = 1_800_000_000_000;
  const [area, setArea] = createSignal<Area>('chat');
  const [groups, setGroups] = createSignal<ChatGroup[]>([]);
  const [rows, setRows] = createSignal<Summary[]>([
    { id: 'a', title: 'Aleksandra Wiśniewska-Kowalczyk', area: 'chat', updatedAt: now },
    { id: 'b', title: 'Jo', area: 'chat', updatedAt: now - 1 },
    { id: 'c', title: 'A project conversation', area: 'project', projectId: 'p', updatedAt: now },
    { id: 'd', title: 'Another project conversation', area: 'project', projectId: 'q', updatedAt: now },
  ]);
  let opened = 0;
  let removed = 0;
  const dispose = render(() => createComponent(Sidebar, {
    get conversations() { return rows(); }, get groups() { return groups(); },
    projects: [{ id: 'p', name: 'First project', path: 'C:/project' }, { id: 'q', name: 'Second project', path: 'C:/other' }],
    vendors: [], version: '1', get place() { return { area: area() }; }, running: [], quotas: {}, now,
    onNew: () => {}, onArea: setArea, onProject: () => { opened++; }, onNewIn: () => {}, onAddProject: () => {},
    onOpen: () => { opened++; }, onRemove: () => { removed++; }, onSettings: () => {},
  }), root);
  const key = (node: Element, value: string, extra: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...extra });
    node.dispatchEvent(e);
    return e;
  };
  const chat = (id: string) => root.querySelector<HTMLButtonElement>(`[data-conversation-id="${id}"] .item`)!;
  const project = (id: string) => root.querySelector<HTMLButtonElement>(`[data-project-id="${id}"] > .prow > .item`)!;
  try {
    await frames();
    useLanguage('en');
    setArea('project');
    await frames();
    equal(root.querySelector('.project-count')!.getAttribute('aria-label'), '1 conversation', 'a screen reader hears the singular');
    setArea('chat');
    await frames();
    chat('a').focus();
    ok(key(chat('a'), 'ArrowDown').defaultPrevented, 'handled arrows do not scroll the page');
    equal(document.activeElement, chat('b'));
    key(chat('b'), 'ArrowDown');
    equal(document.activeElement, chat('b'), 'the last row does not wrap');
    key(chat('b'), 'Home');
    equal(document.activeElement, chat('a'));
    key(chat('a'), 'End');
    equal(document.activeElement, chat('b'));
    key(chat('b'), 'ArrowUp');
    equal(document.activeElement, chat('a'));
    ok(!key(chat('a'), 'ArrowDown', { altKey: true }).defaultPrevented, 'Alt+Down belongs to the existing global shortcut');
    equal(document.activeElement, chat('a'));
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.focus();
    ok(!key(search, 'Home').defaultPrevented, 'editing keys stay with the search field');
    search.value = 'Jo';
    search.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await frames();
    chat('b').focus();
    key(chat('b'), 'ArrowUp');
    equal(document.activeElement, chat('b'), 'filtered-out rows are not focus targets');
    search.value = '';
    search.dispatchEvent(new InputEvent('input', { bubbles: true }));
    setArea('project');
    await frames();
    project('p').focus();
    key(project('p'), 'ArrowDown');
    equal(document.activeElement, project('q'), 'collapsed conversations are skipped');
    key(project('q'), 'ArrowUp');
    key(project('p'), 'ArrowRight');
    await frames();
    equal(project('p').getAttribute('aria-expanded'), 'true');
    equal(document.activeElement, project('p'), 'expanding does not activate the project');
    key(project('p'), 'ArrowRight');
    equal(document.activeElement, chat('c'), 'Right enters an expanded project');
    key(chat('c'), 'ArrowLeft');
    equal(document.activeElement, project('p'), 'Left returns to the parent');
    key(project('p'), 'ArrowLeft');
    equal(project('p').getAttribute('aria-expanded'), 'false');
    key(project('p'), 'ArrowDown');
    equal(document.activeElement, project('q'), 'departing rows are skipped before their exit animation ends');
    setGroups([{ id: 'g', name: 'A Chat group', instructions: '', files: [], conversationIds: ['a'] }]);
    setArea('chat');
    await frames();
    const group = root.querySelector<HTMLButtonElement>('[data-chat-group-id="g"] > .prow > .item')!;
    group.focus();
    key(group, 'ArrowRight');
    await frames();
    key(group, 'ArrowRight');
    equal(document.activeElement, chat('a'), 'Chat groups use the same parent/child navigation');
    key(chat('a'), 'ArrowLeft');
    equal(document.activeElement, group);
    key(group, 'ArrowLeft');
    key(group, 'ArrowDown');
    equal(document.activeElement, chat('b'), 'collapsed group children are skipped');
    equal(opened, 0, 'navigation moves focus, Enter and Space still open');
    equal(removed, 0, 'row actions are never triggered by arrows');
    setRows([]);
    setArea('chat');
    await frames();
    ok(!key(search, 'ArrowDown').defaultPrevented, 'an empty list keeps input keys native');
  } finally {
    dispose(); root.remove();
    if (layout === null) localStorage.removeItem('faber.layout'); else localStorage.setItem('faber.layout', layout);
  }
});

check('sidebar: at 720x480 three conversations are still in sight above the foot (F47)', async () => {
  const before = { state: api.state, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts };
  const storage = localStorage.getItem('faber.place');
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth')!;
  const revision = store.list().revision;
  // What the finder saw: something waiting for the person, one account with a reading and one that has none yet.
  const items = [{ conversationId: 'c0', turnId: 'waiting', title: 'Conversation 0', area: 'chat', state: 'needsYou', since: 0, permissions: [{ requestId: 'pending', tool: 'Bash', input: {} }] }];
  const initial = {
    conversations: Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, title: `Conversation ${i}`, area: 'chat', updatedAt: Date.now() - i })),
    projects: [], vendors: ['claude', 'codex'], settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    running: { revision: revision + 1, items }, quotas: [{ vendor: 'claude', window: 'weekly', used: 0.4, resetsAt: Math.round(Date.now() / 1000) + 90_000 }], usage: [], models: [], version: 'test', look,
  } as unknown as AppState;
  api.warm = async () => {}; api.routeDraft = async () => {}; api.setClock = async () => {}; api.setShellTexts = async () => {};
  localStorage.removeItem('faber.place');
  store.offer({ revision: revision + 1, items: initial.running.items });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 720 });
  window.dispatchEvent(new Event('resize'));
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code);
      const spoken = { ...initial, settings: { ...initial.settings, language: code } } as AppState;
      api.state = async () => spoken;
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;width:720px;height:480px';
      host.dataset.motion = 'none';
      document.body.append(host);
      applyLook(spoken.look, host);
      const dispose = render(() => createComponent(App, { initial: spoken, inbox: { take: () => {} } }), host);
      try {
        await frames(3);
        host.querySelector<HTMLButtonElement>('.side-toggle')!.click();
        await frames(3);
        ok(host.querySelector('.side.shown'), `${code}: the sidebar is open`);
        await atSize(720, 480, host.outerHTML, (page) => {
          const list = page.querySelector('.side-scroll')!.getBoundingClientRect();
          const foot = page.querySelector('.side-foot')!.getBoundingClientRect();
          const seen = [...page.querySelectorAll('.side-scroll .crow')].filter((row) => { const r = row.getBoundingClientRect(); return r.height > 0 && r.top >= list.top - 1 && r.bottom <= list.bottom + 1; });
          ok(seen.length >= 3, `${code}: ${seen.length} conversations fit in ${Math.round(list.height)} px, the foot takes ${Math.round(foot.height)} px; ${[...page.querySelectorAll('.side > *, .side-scroll .crow, .side-scroll .group-h, .side-foot > *')].map((e) => { const r = e.getBoundingClientRect(); return `${e.className.split(' ')[0]} ${Math.round(r.top)}-${Math.round(r.bottom)}`; }).join(', ')}`);
          ok(page.querySelector('.foot-row .meter')!.getBoundingClientRect().width > 0, `${code}: the quota bar stays`);
        });
      } finally { dispose(); host.remove(); }
    }
  } finally {
    Object.assign(api, before);
    useLanguage('en');
    Object.defineProperty(window, 'innerWidth', width);
    window.dispatchEvent(new Event('resize'));
    store.offer({ revision: store.list().revision + 1, items: [] });
    if (storage === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', storage);
  }
});

check('sidebar: the words in both search boxes are whole in every language (F8, F13)', async () => {
  const cut: string[] = [];
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code);
      // The command search of the sidebar, at its usual width, with room for its key hint too.
      const side = document.createElement('aside');
      side.className = 'side';
      side.style.cssText = 'position:fixed;left:0;top:0;width:264px;height:600px';
      document.body.append(side);
      const dispose = render(() => createComponent(Sidebar, {
        conversations: [], groups: [], projects: [], vendors: [], version: '1', place: { area: 'chat' }, running: [], quotas: {}, now: 0,
        onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {}, onOpen: () => {}, onRemove: () => {}, onSettings: () => {}, onPalette: () => {},
      }), side);
      try {
        await document.fonts.ready;
        await frames(3);
        const trigger = side.querySelector<HTMLElement>('.palette-trigger')!;
        const words = trigger.querySelector('span')!;
        if (words.scrollWidth > words.clientWidth || trigger.classList.contains('tight')) cut.push(`${code} "${t('side.commandSearch')}": ${words.scrollWidth} px in ${words.clientWidth}`);
        // At the largest text size the history heading makes room for its two buttons instead of running under them.
        side.style.setProperty('--fs-note', '17.3px');
        side.style.setProperty('--fs-body', '18px');
        await frames(4);
        // The size changed with the button the same: the hint still gives way to a label that no longer fits.
        const fresh = side.querySelector<HTMLElement>('.newchat')!;
        const label = fresh.querySelector('span')!;
        if (label.scrollWidth > label.clientWidth && !fresh.classList.contains('tight')) cut.push(`${code} new conversation cut beside its hint`);
        const heading = side.querySelector('#side-chat-groups')!.getBoundingClientRect();
        const button = side.querySelector('.chat-groups .group-h .list-view')!.getBoundingClientRect();
        if (heading.right > button.left) cut.push(`${code} heading under its buttons by ${Math.round(heading.right - button.left)} px`);
      } finally { dispose(); side.remove(); }
      // The Settings search, where the settings column is narrow.
      for (const width of [1024, 720]) {
        await atSize(width, 700, `<div class="settings" style="position:fixed;inset:0"><nav class="s-nav nav"><button class="item s-back tight" style="--fs-ui:18px"><svg class="i"></svg><span>${t('set.back')}</span></button><div class="s-search-box"><input type="search" class="field s-search" placeholder="${t('set.search.field')}"></div></nav></div>`, (page) => {
          const input = page.querySelector('input')!;
          const back = page.querySelector('.s-back span')!;
          if (back.scrollWidth > back.clientWidth) cut.push(`${code} "${t('set.back')}" at ${width}: ${back.scrollWidth} px in ${back.clientWidth}`);
          const style = page.defaultView!.getComputedStyle(input);
          // The words typed into the field take the room the placeholder has, and the field itself says whether they overflow.
          input.value = t('set.search.field');
          if (input.scrollWidth > input.clientWidth) cut.push(`${code} "${t('set.search.field')}" at ${width}: ${input.scrollWidth} px in ${input.clientWidth}`);
          equal(style.textOverflow, 'ellipsis', 'a longer word ends in an ellipsis, never mid-letter');
        });
      }
    }
    equal(cut.join('; '), '', 'every search box says its words whole');
  } finally { useLanguage('en'); }
});

check('side panel: with Activity open at its usual width the tabs stay on one row, in every language (F15)', async () => {
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code);
      const host = document.createElement('div');
      host.dataset.motion = 'none';
      // The list column at a 1440 px window (ui/layout.ts autoRun).
      host.style.cssText = 'position:fixed;left:0;top:0;width:376px;height:500px;display:flex;flex-direction:column';
      document.body.append(host);
      const none = () => {};
      const dispose = render(() => createComponent(Running, {
        items: [], projects: [], onOpen: none, onClose: none, modal: false, ref: none,
        onBrowserTab: none, onChangesTab: none, onPrTab: none, onTerminalTab: none, onRunningTab: none,
      }), host);
      try {
        await document.fonts.ready;
        await frames(3);
        const tabs = [...host.querySelectorAll<HTMLElement>('.dock-tab')];
        equal(tabs.length, 5, code);
        equal(new Set(tabs.map((tab) => tab.offsetTop)).size, 1, `${code}: one row`);
        const head = host.querySelector('.dock-head')!.getBoundingClientRect();
        ok([...tabs, host.querySelector('.dock-close')!].every((el) => { const r = el.getBoundingClientRect(); return r.width >= 24 && r.right <= head.right + 1; }), `${code}: every tab and the close button are inside the head`);
        const open = host.querySelector<HTMLElement>('[aria-selected="true"] .dock-tab-label')!;
        ok(open.clientWidth > 1 && open.scrollWidth <= open.clientWidth, `${code}: the open tab keeps its whole name (${open.scrollWidth} px in ${open.clientWidth})`);
        for (const tab of tabs) ok(tab.textContent!.trim() && tab.title, `${code}: a tab with no words on it still has its name`);
      } finally { dispose(); host.remove(); }
    }
  } finally { useLanguage('en'); }
});

check('side panel: a tab name is whole or is its icon at any width, with or without a helper open, in every language', async () => {
  const bad: string[] = [];
  const title = 'Investigate why the login with Google fails';
  const step = agentSteps([{ id: 'a', name: 'Task', input: {}, detail: title as never }])[0]!;
  const none = () => {};
  try {
    for (const { code } of LANGUAGES) for (const helper of [true, false]) {
      useLanguage(code);
      const host = document.createElement('div');
      host.dataset.motion = 'none';
      host.style.cssText = 'position:fixed;left:0;top:0;width:376px;height:500px;display:flex;flex-direction:column';
      document.body.append(host);
      // Every mark a tab can carry at once, so the widths hold in the fullest row. Without a helper the longest name is the open one.
      const dispose = render(() => createComponent(Running, {
        items: [], projects: [], onOpen: none, onClose: none, modal: false, ref: none, onWide: none,
        onBrowserTab: none, onChangesTab: none, onPrTab: none, onTerminalTab: none, onRunningTab: none,
        agent: helper ? { step: { ...step, title }, streaming: false, helpable: false } : undefined,
        runningCount: 12, changeCount: 34, prFailing: 2, needsCount: 1, terminalOpen: true,
      }), host);
      try {
        await document.fonts.ready;
        for (const width of [300, 376, 420, 480, 560, 580, 600, 620, 660, 700, 760, 780, 800, 820, 900, 1100]) {
          host.style.width = `${width}px`;
          await frames(3);
          const at = `${code} at ${width}${helper ? ' with a helper' : ''}`;
          const tabs = [...host.querySelectorAll<HTMLElement>('.dock-tab')];
          equal(tabs.length, helper ? 6 : 5, at);
          if (new Set(tabs.map((tab) => tab.offsetTop)).size !== 1) bad.push(`${at}: two rows`);
          const head = host.querySelector('.dock-head')!.getBoundingClientRect();
          for (const el of host.querySelectorAll<HTMLElement>('.dock-head button')) {
            const r = el.getBoundingClientRect();
            if (r.width < 24 || r.right > head.right + 1) bad.push(`${at}: ${el.id || el.className} is ${Math.round(r.width)} px, ends ${Math.round(r.right - head.right)} px past the head`);
          }
          for (const tab of tabs.filter((one) => one.getAttribute('aria-selected') !== 'true')) {
            const label = tab.querySelector<HTMLElement>('.dock-tab-label')!;
            if (label.clientWidth > 1 && label.scrollWidth > label.clientWidth) bad.push(`${at}: ${label.textContent} ${label.clientWidth}/${label.scrollWidth}`);
            if (tab.scrollWidth > tab.clientWidth + 1) bad.push(`${at}: ${tab.id} overflows ${tab.clientWidth}/${tab.scrollWidth}`);
          }
          // The open tab says its name: a helper's free title may end in an ellipsis, a fixed name is whole from the usual width.
          const open = host.querySelector<HTMLElement>('[aria-selected="true"] .dock-tab-label')!;
          if (width >= 376 && (helper ? open.clientWidth < 40 : open.scrollWidth > open.clientWidth)) bad.push(`${at}: the open tab's name has ${open.clientWidth} of ${open.scrollWidth} px`);
        }
      } finally { dispose(); host.remove(); }
    }
    equal(bad.join('; '), '', 'every tab is whole and reachable');
  } finally { useLanguage('en'); }
});

check('sidebar: news of a conversation draws its row again in place, and no title shows twice', async () => {
  const layout = localStorage.getItem('faber.layout');
  localStorage.removeItem('faber.layout');
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:288px;height:700px';
  root.dataset.motion = 'full';
  document.body.append(root);
  const now = 1_800_000_000_000;
  const [groups] = createSignal<ChatGroup[]>([{ id: 'g', name: 'Trips', conversationIds: ['grouped'] } as ChatGroup]);
  const [rows, setRows] = createSignal<Summary[]>([
    { id: 'parent', title: 'Build the shop', area: 'project', projectId: 'p', updatedAt: now },
    { id: 'helper', title: 'Read the notes', area: 'project', projectId: 'p', startedBy: 'parent', updatedAt: now },
    { id: 'other', title: 'Fix the menu', area: 'project', projectId: 'p', updatedAt: now },
    { id: 'chat', title: 'Weekend ideas', area: 'chat', updatedAt: now },
    { id: 'grouped', title: 'Lisbon', area: 'chat', updatedAt: now },
  ]);
  const [area, setArea] = createSignal<Area>('project');
  const dispose = render(() => createComponent(Sidebar, {
    get conversations() { return rows(); }, get groups() { return groups(); },
    projects: [{ id: 'p', name: 'Shop', path: 'C:/shop' }], vendors: [], version: '1', get place() { return { area: area(), ...(area() === 'project' ? { projectId: 'p' } : { groupId: 'g' }) }; }, running: [], quotas: {}, now,
    onNew: () => {}, onArea: setArea, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {}, onOpen: () => {}, onRemove: () => {}, onSettings: () => {},
  }), root);
  const row = (id: string) => root.querySelector<HTMLElement>(`[data-conversation-id="${id}"]`);
  const copies = () => [...document.querySelector('.motion-exit')?.shadowRoot?.querySelectorAll('.motion-exit') ?? []].map((one) => one.textContent);
  // The area that left fades as a copy of its own (the page's list of animations leaves out the copies').
  const settle = () => [document, document.querySelector('.motion-exit')?.shadowRoot].flatMap((at) => at?.getAnimations() ?? [])
    .forEach((one) => { if (one.effect?.getComputedTiming().iterations !== Infinity) one.finish(); });
  const moving = () => root.getAnimations({ subtree: true }).filter((one) => (one.effect as KeyframeEffect).target?.closest('.crow, .helper-fold')).length;
  const news = async (ids: string[]) => {
    const before = ids.map(row), fold = root.querySelector('.helper-fold');
    ok(before.every(Boolean), 'the rows are there');
    for (const words of ['one', 'two']) {
      setRows((all) => all.map((one) => (one.id === ids[0] ? { ...one, title: `News ${words}`, updatedAt: one.updatedAt + 1 } : one)));
      await Promise.resolve(); await new Promise((done) => setTimeout(done, 0));
      deepEqual(copies(), [], 'no copy of a row fades over the row itself');
      equal(moving(), 0, 'and nothing moves');
      ok(row(ids[0]!)!.textContent!.includes(`News ${words}`), 'the news shows');
      ids.forEach((id, i) => equal(row(id), before[i], `${id} is the row that was there`));
      equal(root.querySelector('.helper-fold'), fold);
    }
  };
  try {
    await frames(2);
    settle();
    await frames(2);
    await news(['parent', 'other']);
    setArea('chat');
    await frames(2);
    if (!row('grouped')) { root.querySelector<HTMLElement>('[data-chat-group-id="g"] .item')!.click(); await frames(2); }
    settle();
    await frames(2);
    await news(['chat', 'grouped']);
    await news(['grouped', 'chat']);
  } finally {
    dispose(); root.remove();
    if (layout === null) localStorage.removeItem('faber.layout'); else localStorage.setItem('faber.layout', layout);
  }
});
