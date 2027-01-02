import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { App } from '../../ui/App.tsx';
import { applyLook } from '../../ui/appearance.ts';
import { api, type AppEvent, type AppState, type Conversation, type FileChange } from '../../ui/api.ts';
import { Changes, ChangesFiles } from '../../ui/Changes.tsx';
import { store } from '../../ui/running.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import recorded from '../fixtures/conversation-changes.json';
import { atSize } from './at-size.ts';
import { check, deepEqual, equal, ok } from './check.ts';

/** Opens the diff header's more menu and returns its review buttons (board 5-19: no review sits in the header). */
const reviewButtons = async (host: HTMLElement) => {
  host.querySelector<HTMLButtonElement>('.change-more > button')?.click();
  await new Promise((resolve) => setTimeout(resolve, 30));
  return [...host.querySelectorAll<HTMLButtonElement>('.change-menu button')];
};

const look = {
  vars: {}, scheme: 'dark', motion: 'none', checks: [], notices: [], effects: { ambient: false, texture: false, glow: false },
  appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } },
};

check('review change: both requests use the conversation send path while idle or working, never in Chat', async () => {
  useLanguage('en');
  const before = { open: api.open, send: api.send, state: api.state, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts, changes: api.changes };
  const storage = localStorage.getItem('faber.place');
  const revision = store.list().revision;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  try {
    for (const busy of [false, true]) {
      const c = structuredClone(recorded.conversation) as Conversation;
      const initial = {
        conversations: [{ id: c.id, title: c.title, area: c.area, projectId: 'p1', updatedAt: c.updatedAt }],
        projects: [{ id: 'p1', name: 'Greeting', path: 'E:/greeting' }], vendors: ['claude'],
        settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
        running: { revision: revision + 1, items: busy ? [{ conversationId: c.id, turnId: 'working', title: c.title, area: 'project', projectId: 'p1', state: 'working', since: 0, permissions: [] }] : [] },
        quotas: [], usage: [], models: [], version: 'test', look,
      } as AppState;
      if (busy) c.messages.at(-1)!.status = 'streaming';
      let sent: Parameters<typeof api.send>[0] | undefined;
      api.open = async () => c; api.state = async () => initial;
      api.warm = async () => {}; api.routeDraft = async () => {};
      api.setClock = async () => {}; api.setShellTexts = async () => {};
      api.changes = async () => ({ files: recorded.changes as FileChange[], incomplete: false });
      api.send = async (request) => { sent = request; return c.id; };
      localStorage.setItem('faber.place', JSON.stringify({ area: 'project', projectId: 'p1', id: c.id }));
      store.offer({ revision: store.list().revision + 1, items: initial.running.items });
      const host = document.createElement('div');
      document.body.append(host);
      let hear!: (event: AppEvent) => void;
      applyLook(initial.look, host);
      const dispose = render(() => createComponent(App, { initial, inbox: { take: (listener?: (event: AppEvent) => void) => { if (listener) hear = listener; } } }), host);
      try {
        await settle();
        host.querySelector<HTMLButtonElement>('.run-btn')!.click();
        await settle();
        for (const security of [false, true]) {
          (host.querySelector<HTMLButtonElement>('.pane-changes') ?? host.querySelector<HTMLButtonElement>('#dock-tab-changes'))!.click();
          await settle();
          const buttons = await reviewButtons(host);
          equal(buttons.length, 2, 'the diff menu offers both reviews');
          equal(buttons[0]!.textContent, t('changes.review'));
          equal(buttons[1]!.textContent, t('changes.reviewSecurity'));
          buttons[security ? 1 : 0]!.click();
          await settle();
          ok(sent, 'a review calls the same api.send as the composer');
          equal(sent.conversationId, c.id); equal(sent.area, 'project'); equal(sent.projectId, 'p1');
          equal(sent.text, t(security ? 'changes.reviewSecurityRequest' : 'changes.reviewRequest'));
          const words = security
            ? ['for bugs and security issues.', 'copy base', 'helper tool', 'other AI when it is connected', 'fresh read-only subagent', 'short list, worst first', 'Do not change files', 'no findings']
            : ['review tool', 'agreed problems', 'call it again', 'final score'];
          for (const word of words) ok(sent.text.includes(word), word);
          deepEqual(sent.images, []); deepEqual(sent.files, []);
          equal(host.querySelector('.changes-view'), null, 'sending closes the changes');
          equal(host.querySelector('.pane-changes')!.getAttribute('aria-pressed'), 'false', 'and the column, so the findings stream in the conversation');
          sent = undefined;
        }
        // No project control is allowed to leak into a Chat conversation, even with file tools in its history.
        c.area = 'chat'; delete c.projectId;
        hear({ type: 'message', conversationId: c.id, message: { id: 'chat-answer', role: 'assistant', text: 'Done.', at: Date.now(), status: 'done' } });
        await settle();
        equal(host.querySelector('.pane-changes'), null);
        equal(host.querySelector('.change-more'), null);
      } finally { dispose(); host.remove(); }
    }
  } finally {
    Object.assign(api, before);
    store.offer({ revision: store.list().revision + 1, items: [] });
    if (storage === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', storage);
  }
});

check('review change: switching conversations hides both review buttons before the next conversation loads', async () => {
  useLanguage('en');
  const before = { open: api.open, send: api.send, state: api.state, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts, changes: api.changes };
  const storage = localStorage.getItem('faber.place');
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth')!;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  window.dispatchEvent(new Event('resize'));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const c = structuredClone(recorded.conversation) as Conversation;
  const next = { ...structuredClone(c), id: 'next-review-project', title: 'Second conversation' };
  const initial = {
    conversations: [c, next].map(({ id, title, area, projectId, updatedAt }) => ({ id, title, area, projectId, updatedAt })),
    projects: [{ id: 'p1', name: 'Greeting', path: 'E:/greeting' }], vendors: ['claude'],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    running: { revision: 0, items: [] }, quotas: [], usage: [], models: [], version: 'test', look,
  } as AppState;
  const sent: Parameters<typeof api.send>[0][] = [];
  let finishOpen!: (conversation: Conversation) => void;
  let openingNext = false;
  const pending = new Promise<Conversation>((resolve) => { finishOpen = resolve; });
  api.open = async (id) => {
    if (id === next.id) { openingNext = true; return pending; }
    return c;
  };
  api.state = async () => initial;
  api.warm = async () => {}; api.routeDraft = async () => {};
  api.setClock = async () => {}; api.setShellTexts = async () => {};
  api.changes = async () => ({ files: recorded.changes as FileChange[], incomplete: false });
  api.send = async (request) => { sent.push(request); return request.conversationId!; };
  localStorage.setItem('faber.place', JSON.stringify({ area: 'project', projectId: 'p1', id: c.id }));
  store.offer({ revision: store.list().revision + 1, items: [] });
  const host = document.createElement('div');
  document.body.append(host);
  applyLook(initial.look, host);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), host);
  try {
    await settle();
    host.querySelector<HTMLButtonElement>('.run-btn')!.click();
    await settle();
    (host.querySelector<HTMLButtonElement>('.pane-changes') ?? host.querySelector<HTMLButtonElement>('#dock-tab-changes'))!.click();
    await settle();
    const buttons = await reviewButtons(host);
    equal(buttons.length, 2, 'both reviews are available for the loaded conversation');
    const row = [...host.querySelectorAll<HTMLButtonElement>('.side .item')].find((button) => button.textContent?.includes(next.title));
    ok(row, 'the second conversation is selectable in the sidebar at desktop width');
    row.click();
    await settle();
    ok(openingNext, 'api.open of the second conversation stays pending');
    equal(host.querySelector('.side .item[aria-current="true"]')?.textContent?.trim(), next.title);
    // A click at either former review control cannot send to the old or the opening conversation.
    for (const button of buttons) button.click();
    await settle();
    deepEqual(sent, [], 'no review reaches either conversation during the switch');
    equal(host.querySelector('.change-more'), null, 'no review buttons remain while the conversation loads');
    finishOpen(next);
    await settle();
    equal(host.querySelector('.change-more'), null, 'the old changes view cannot review the newly opened conversation');
    deepEqual(sent, []);
  } finally {
    finishOpen(next);
    dispose(); host.remove(); Object.assign(api, before);
    store.offer({ revision: store.list().revision + 1, items: [] });
    Object.defineProperty(window, 'innerWidth', width);
    window.dispatchEvent(new Event('resize'));
    if (storage === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', storage);
  }
});

check('review change: no changed files means no review buttons, including an incomplete empty page', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const [files, setFiles] = createSignal<FileChange[]>([]);
  const [incomplete, setIncomplete] = createSignal(false);
  let sent = false;
  const dispose = render(() => createComponent(Changes, {
    id: 'review-empty', get files() { return files(); }, loading: false, get incomplete() { return incomplete(); },
    onReview: () => { sent = true; }, onBack: () => {}, onClose: () => {},
  }), host);
  try {
    equal(host.querySelector('.change-more'), null);
    setIncomplete(true);
    equal(host.querySelector('.change-more'), null);
    setFiles(recorded.changes as FileChange[]);
    equal((await reviewButtons(host)).length, 2, 'the guard is exercised with a real callback');
    setFiles([]);
    equal(host.querySelector('.change-more'), null, 'the menu disappears if changes go away');
    equal(sent, false);
  } finally { dispose(); host.remove(); }
});

check('conversation changes: the split view selects the first file, follows click and arrow keys, filters, and mounts one diff', async () => {
  useLanguage('en');
  const host = document.createElement('div');
  host.dataset.motion = 'none';
  document.body.append(host);
  const before = api.changePatch;
  const reads: string[] = [];
  api.changePatch = async (_id, path) => { reads.push(path); return { text: `@@ -1 +1 @@\n-old ${path}\n+new ${path}\n`, tooLarge: false, binary: false }; };
  const files: FileChange[] = [
    { path: 'src/a.ts', added: 1, removed: 1, binary: false, status: 'modified' },
    { path: 'src/b.ts', added: 1, removed: 0, binary: false, status: 'added' },
    { path: 'docs/c.md', added: 0, removed: 3, binary: false, status: 'modified' },
  ];
  const dispose = render(() => createComponent(Changes, { id: 'split', files, loading: false, onClose: () => {} }), host);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const rows = () => [...host.querySelectorAll<HTMLButtonElement>('.change-row')];
  const pressed = () => rows().map((row) => row.getAttribute('aria-current') === 'true');
  try {
    await settle();
    deepEqual(pressed(), [true, false, false], 'the first file is selected when the pane opens');
    deepEqual(reads, ['src/a.ts'], 'only the first diff is read');
    ok(host.querySelector('.patch-line.add')!.textContent!.includes('src/a.ts'));
    equal(rows()[1]!.querySelector('.change-new')!.textContent, t('changes.new'), 'a file git reports as added is marked new');
    equal(rows()[0]!.querySelector('.change-new'), null, 'a modified file is not');
    rows()[1]!.click();
    deepEqual(pressed(), [false, true, false], 'the pressed state follows the click in the same frame');
    await settle();
    equal(host.querySelectorAll('.change-patch').length, 1, 'only the selected file keeps a diff');
    ok(host.querySelector('.patch-line.add')!.textContent!.includes('src/b.ts'));
    rows()[1]!.focus();
    rows()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    deepEqual(pressed(), [false, false, true], 'ArrowDown selects the next file');
    equal(document.activeElement, rows()[2], 'and moves focus with it');
    rows()[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    deepEqual(pressed(), [true, false, false], 'Home selects the first file');
    await settle();
    equal(host.querySelectorAll('.change-patch').length, 1);
    const filter = host.querySelector<HTMLInputElement>('.change-filter')!;
    equal(filter.getAttribute('aria-label'), t('changes.filter'));
    filter.value = 'DOCS';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    deepEqual(rows().map((row) => row.title), ['docs/c.md'], 'the filter keeps the files whose path matches');
    equal(rows()[0]!.tabIndex, 0, 'a filtered list stays reachable by Tab');
    filter.value = 'nothing';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    ok(host.textContent!.includes(t('changes.noMatch')));
    ok(host.querySelector('.change-patch'), 'the selected diff stays while nothing matches');
  } finally {
    dispose(); host.remove(); api.changePatch = before;
  }
});

check('conversation changes: the block of a removed file is named by the lines it took away, never line 0', async () => {
  useLanguage('en');
  const before = api.changePatch;
  api.changePatch = async () => ({ text: '@@ -1,3 +0,0 @@\n-a\n-b\n-c\n', binary: false, tooLarge: false });
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Changes, {
    id: 'gone-review', files: [{ path: 'gone.txt', added: 0, removed: 3, binary: false, status: 'deleted' }], loading: false, onClose: () => {},
  }), host);
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    ok(host.querySelector('.patch-line.hunk')!.textContent!.startsWith(t('file.lines', { from: 1, to: 3 })), host.querySelector('.patch-line.hunk')!.textContent!);
  } finally {
    dispose(); host.remove(); api.changePatch = before;
  }
});

check('conversation changes: failed and timed-out patch reads show a retry instead of an empty change', async () => {
  useLanguage('en');
  const before = api.changePatch;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  try {
    for (const rejected of [false, true]) {
      const host = document.createElement('div');
      host.dataset.motion = 'none';
      document.body.append(host);
      let reads = 0;
      api.changePatch = async () => {
        if (++reads === 1) {
          if (rejected) throw new Error('transport failed');
          return { text: '', binary: false, tooLarge: false, error: 'error.changes.read' };
        }
        return { text: '@@ -1 +1 @@\n-old\n+loaded\n', binary: false, tooLarge: false };
      };
      const dispose = render(() => createComponent(Changes, {
        id: 'failed-review', files: [{ path: 'report.txt', added: 1, removed: 1, binary: false, status: 'modified' }], loading: false, onClose: () => {},
      }), host);
      try {
        await settle();
        ok(host.textContent!.includes(t('error.changes.read')));
        ok(!host.textContent!.includes(t('changes.empty')), 'an error must never claim there are no changes');
        const retry = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === t('changes.retry'));
        ok(retry, 'the same open file offers a retry');
        retry.click();
        await settle();
        equal(reads, 2);
        ok(host.querySelector('.patch-line.add')!.textContent!.includes('+loaded'));
        ok(!host.textContent!.includes(t('error.changes.read')));
      } finally {
        dispose(); host.remove();
      }
    }
  } finally {
    api.changePatch = before;
  }
});

check('conversation changes: at 720 px, the auto-opened column becomes modal, pages files and loads lines lazily', async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  // A disclosure at full motion keeps its content until the height has finished closing: wait for the state, not a time.
  const until = async (done: () => unknown, limit = 4000) => {
    for (let waited = 0; waited < limit && !done(); waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const host = document.createElement('div');
  document.body.append(host);
  const before = { open: api.open, state: api.state, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts, changes: api.changes, changePatch: api.changePatch };
  host.style.cssText = 'position:fixed;inset:0;width:720px;height:480px';
  const storage = localStorage.getItem('faber.place');
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth')!;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 720 });
  window.dispatchEvent(new Event('resize'));
  const c = structuredClone(recorded.conversation) as Conversation;
  const initial = {
    conversations: [{ id: c.id, title: c.title, area: c.area, projectId: 'p1', updatedAt: c.updatedAt }],
    projects: [{ id: 'p1', name: 'Greeting', path: 'E:/greeting' }], vendors: ['claude'],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    running: { revision: 0, items: [{ conversationId: c.id, turnId: 'waiting', title: c.title, area: 'project', projectId: 'p1', state: 'needsYou', since: 0, permissions: [{ requestId: 'pending', tool: 'Bash', input: {} }] }] }, quotas: [], usage: [], models: [], version: 'test', look,
  } as AppState;
  let listReads = 0;
  let files = recorded.changes as FileChange[];
  const patchReads: string[] = [];
  api.open = async () => c;
  api.state = async () => initial;
  api.warm = async () => {}; api.routeDraft = async () => {};
  api.setClock = async () => {}; api.setShellTexts = async () => {};
  const cursors: Array<string | undefined> = [];
  api.changes = async (id, cursor) => {
    equal(id, c.id); listReads++; cursors.push(cursor);
    return cursor === 'next' ? { files, incomplete: false } : { files: files.slice(0, 1), incomplete: files.length > 1, next: files.length > 1 ? 'next' : undefined };
  };
  api.changePatch = async (id, path) => {
    equal(id, c.id);
    patchReads.push(path);
    return { text: recorded.patches[path as keyof typeof recorded.patches], binary: false, tooLarge: false };
  };
  localStorage.setItem('faber.place', JSON.stringify({ area: 'project', projectId: 'p1', id: c.id }));
  // The column reads the running list from its store, which main.tsx fills from the snapshot.
  const revision = store.list().revision;
  store.offer({ revision: revision + 1, items: initial.running.items });
  let hear!: (event: AppEvent) => void;
  applyLook(initial.look, host);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: (listener?: (event: AppEvent) => void) => { if (listener) hear = listener; } } }), host);
  const disclosures = () => [...host.querySelectorAll<HTMLElement>('.change-row')];
  try {
    await settle();
    const automatic = host.querySelector<HTMLElement>('#running');
    ok(automatic, 'the pending request opens the column without a click');
    equal(automatic.getAttribute('aria-modal'), null, 'the automatic column does not capture focus');
    const work = host.querySelector<HTMLElement>('.work')!.getBoundingClientRect();
    const column = automatic.getBoundingClientRect();
    const dock = host.querySelector<HTMLElement>('.dock')!.getBoundingClientRect();
    const thread = host.querySelector<HTMLElement>('.thread')!.getBoundingClientRect();
    ok(Math.abs(column.width - work.width) < 1, 'the automatic list uses a full-width strip instead of covering half the page');
    ok(column.height > 0 && column.height <= Math.min(work.height * 0.3, 220) + 1, 'the strip leaves most of the minimum-height work area available');
    ok(thread.height > 0 && thread.bottom <= dock.top + 1 && dock.bottom <= column.top + 1, 'the thread, composer and automatic list do not overlap');
    equal(getComputedStyle(automatic.querySelector('.grip.run')!).display, 'none', 'the full-width strip has no misleading horizontal resize control');
    ok(!host.querySelector<HTMLElement>('.dock')!.inert, 'the composer is reachable before opening a side view');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    const find = host.querySelector<HTMLElement>('.find')!;
    const main = host.querySelector<HTMLElement>('.main')!.getBoundingClientRect();
    const search = find.getBoundingClientRect();
    ok(search.left >= main.left && Math.abs(main.right - search.right - 24) < 1, 'Find uses the full page width instead of reserving space beside the automatic list');
    ok(find.querySelector<HTMLInputElement>('input')!.getBoundingClientRect().width >= 100, 'the search field remains usable');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await until(() => !host.querySelector('.find'));
    const control = host.querySelector<HTMLButtonElement>('.pane-changes');
    ok(control, 'a project conversation with changes offers the single control among the pane buttons');
    ok(control!.closest('.topbar'), 'the control sits in the topbar, apart from the running list');
    equal(host.querySelector('#running .rc-head button:not(.iconbtn, .rc-commands)'), null, 'the running list head holds no other view but the commands');
    equal(control!.getAttribute('aria-pressed'), 'false');
    // Its key opens and closes the same view; Ctrl+D alone is not it.
    const ctrlD = (shiftKey: boolean) => window.dispatchEvent(new KeyboardEvent('keydown', { key: shiftKey ? 'D' : 'd', ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
    ctrlD(false);
    await settle();
    equal(control!.getAttribute('aria-pressed'), 'false', 'Ctrl+D alone opens nothing');
    ctrlD(true);
    await settle();
    equal(control!.getAttribute('aria-pressed'), 'true', 'Ctrl+Shift+D opens the changes');
    ctrlD(true);
    await settle();
    equal(control!.getAttribute('aria-pressed'), 'false', 'and Ctrl+Shift+D closes them');
    control!.click();
    await settle();
    const modal = host.querySelector<HTMLElement>('#running')!;
    equal(modal.getAttribute('aria-modal'), 'true', 'Changes uses the same modal transition as the other side views');
    ok(modal.contains(document.activeElement), 'focus moves inside the column');
    for (const selector of ['.thread', '.dock', '.topbar', '.side']) ok(host.querySelector<HTMLElement>(selector)!.inert, `${selector} stays behind the modal`);
    equal(control!.getAttribute('aria-pressed'), 'true', 'the pane button says its view is on screen');
    equal(modal.querySelector('.back'), null, 'a view the topbar opened has no way back: the run button shows the list');
    const selected = () => modal.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!;
    const changesTab = modal.querySelector<HTMLButtonElement>('#dock-tab-changes')!;
    const runningTab = modal.querySelector<HTMLButtonElement>('#dock-tab-running')!;
    equal(selected(), changesTab, 'the changes control selects the matching tab');
    changesTab.focus();
    changesTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    equal(document.activeElement, modal.querySelector('#dock-tab-terminal'), 'arrow keys move within the tab row before activation, the Terminal tab sits between Changes and Running');
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    equal(document.activeElement, modal.querySelector('#dock-tab-side'), 'then the side conversation');
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    equal(document.activeElement, runningTab, 'and on to Running');
    runningTab.click();
    equal(selected(), runningTab, 'the running tab takes over the shared column');
    equal(control!.getAttribute('aria-pressed'), 'false');
    equal(host.querySelector('.changes-view'), null);
    changesTab.click();
    equal(selected(), changesTab);
    equal(control!.getAttribute('aria-pressed'), 'true');
    const first = changesTab;
    first.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(tab);
    ok(tab.defaultPrevented && modal.contains(document.activeElement) && document.activeElement !== first, 'Shift+Tab wraps inside the existing focus trap');
    equal(host.querySelectorAll('#running').length, 1, 'the existing column is reused');
    equal(host.querySelector('.rc-body:not(.changes-view)'), null, 'the running list makes way for the changes');
    equal(disclosures().length, 1, 'the files already found stay visible on an incomplete page');
    ok(host.textContent!.includes(t('changes.incomplete')));
    host.querySelector<HTMLButtonElement>('.changes-more')!.click();
    await settle();
    deepEqual(cursors, [undefined, 'next'], 'Show more sends the continuation instead of repeating the first page');
    equal(disclosures().length, 2, 'continuation appends and deduplicates files already found');
    equal(host.querySelector('.changes-more'), null, 'a complete list needs no continuation');
    for (const f of files) {
      const row = disclosures().find((d) => d.title === f.path);
      ok(row, `${f.path} is listed`);
      ok(row!.querySelector('.delta')!.textContent!.includes(`+${f.added}`), 'the added count is visible');
      if (f.removed) ok(row!.querySelector('.delta')!.textContent!.includes(`−${f.removed}`), 'the removed count is visible');
    }
    ok(patchReads.length > 0 && patchReads.every((path) => path === files[0]!.path), 'listing the files reads only the selected first one');
    disclosures().find((d) => d.title === 'docs/greeting.md')!.click();
    await settle();
    patchReads.length = 0;
    const earlier = host.querySelector<HTMLElement>('.change-view')!;
    disclosures().find((d) => d.title === 'src/greeting.ts')!.click();
    await settle();
    deepEqual(patchReads, ['src/greeting.ts'], 'only the picked file is read');
    equal(host.querySelector('.change-view')!.getAttribute('aria-label'), 'src/greeting.ts', 'the diff pane belongs to the picked file');
    ok(!earlier.isConnected, 'the first diff was released when another file was picked');
    const source = host.querySelector<HTMLElement>('.change-view')!;
    ok(source.querySelector('.patch-line.del')!.textContent!.includes("-export const greeting = 'Hello';"));
    ok(source.querySelector('.patch-line.add')!.textContent!.includes("+export const greeting = 'Welcome';"));
    equal(source.querySelector('.patch-line.del')!.getAttribute('data-before'), '1');
    equal(source.querySelector('.patch-line.del')!.getAttribute('data-after'), null);
    equal(source.querySelector('.patch-line.add')!.getAttribute('data-after'), '1');
    equal(source.querySelector('script'), null, 'patches are text');
    host.querySelector<HTMLButtonElement>('.dock-close')!.click();
    await settle();
    equal(host.querySelector('.changes-view'), null, 'closing the view takes the changes away');
    equal(host.querySelector('.change-patch'), null);
    const beforeTurn = listReads;
    files = [];
    hear({ type: 'message', conversationId: c.id, message: { id: 'r2', role: 'assistant', at: Date.now(), text: '', status: 'streaming' } });
    hear({ type: 'message', conversationId: c.id, message: { id: 'r2', role: 'assistant', at: Date.now(), text: 'No changes left.', status: 'done' } });
    await settle();
    ok(listReads > beforeTurn, 'the end of a turn refreshes git counts');
    equal(host.querySelector('.pane-changes'), null, 'nothing changed leaves no control');
  } finally {
    dispose(); host.remove(); Object.assign(api, before);
    store.offer({ revision: revision + 2, items: [] });
    Object.defineProperty(window, 'innerWidth', width);
    window.dispatchEvent(new Event('resize'));
    if (storage === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', storage);
  }
});

check('conversation changes: opening thirty 3990-line files keeps only one patch and measures its DOM budget', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const before = api.changePatch;
  const files = Array.from({ length: 30 }, (_, i): FileChange => ({ path: `file-${i}.txt`, added: 3989, removed: 0, binary: false, status: 'modified' }));
  const lineCount = 3990;
  const text = `@@ -0,0 +1,3989 @@\n${Array.from({ length: lineCount - 1 }, (_, i) => `+line ${i}`).join('\n')}\n`;
  let reads = 0;
  api.changePatch = async () => { reads++; return { text, tooLarge: false, binary: false }; };
  const dispose = render(() => createComponent(Changes, { id: 'large-review', files, loading: false, onBack: () => {}, onClose: () => {} }), host);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const countNodes = () => {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_ALL);
    let count = 0;
    while (walker.nextNode()) count++;
    return count;
  };
  const baseline = { elements: host.querySelectorAll('*').length, nodes: countNodes() };
  let peakElements = 0;
  let peakNodes = 0;
  const started = performance.now();
  try {
    const rows = [...host.querySelectorAll<HTMLButtonElement>('.change-row')];
    for (const row of rows) {
      row.click();
      await settle();
      equal(host.querySelectorAll('.change-row[aria-current="true"]').length, 1, 'selecting a new file unselects the previous one');
      equal(host.querySelectorAll('.change-patch').length, 1);
      const mounted = host.querySelectorAll('.patch-line').length;
      ok(mounted > 0 && mounted < lineCount / 4, `a selected 3990-line file mounts only a window of lines: ${mounted}`);
      peakElements = Math.max(peakElements, host.querySelectorAll('*').length);
      peakNodes = Math.max(peakNodes, countNodes());
      ok(peakElements <= baseline.elements + lineCount / 4, `only a window of the current patch adds elements: ${peakElements}`);
      ok(peakNodes <= baseline.nodes + lineCount + 50, `text and comment nodes stay bounded too: ${peakNodes}`);
    }
    equal(reads, 30, 'all thirty files were opened, not just the last one');
    console.info(`Conversation changes DOM: 30 x ${lineCount} lines; peak ${peakElements} elements, ${peakNodes} total nodes; ${Math.round(performance.now() - started)} ms including settling.`);
  } finally {
    dispose(); host.remove(); api.changePatch = before;
  }
});

check('conversation changes: loading, empty, binary and capped files have words without invented counts', async () => {
  useLanguage('en');
  const host = document.createElement('div');
  host.style.width = '300px';
  document.body.append(host);
  const before = api.changePatch;
  const [loading, setLoading] = createSignal(true);
  const [incomplete, setIncomplete] = createSignal(false);
  const [files, setFiles] = createSignal<FileChange[]>([]);
  api.changePatch = async (_id, path) => path === 'small/after-budget.txt'
    ? { text: '@@ -0,0 +1 @@\n+small\n', binary: false, tooLarge: false }
    : { text: '', binary: false, tooLarge: true };
  const dispose = render(() => createComponent(Changes, {
    id: 'capped', get files() { return files(); }, get loading() { return loading(); }, get incomplete() { return incomplete(); }, onBack: () => {}, onClose: () => {},
  }), host);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  try {
    ok(host.textContent!.includes(t('changes.loading')));
    setLoading(false);
    ok(host.textContent!.includes(t('changes.empty')));
    setIncomplete(true);
    ok(host.textContent!.includes(t('changes.incomplete')));
    ok(!host.textContent!.includes(t('changes.empty')), 'an incomplete list never claims there are no changes');
    ok(host.querySelector('.changes-more'), 'an empty partial page still lets the person continue');
    setIncomplete(false);
    setFiles([
      { path: 'long/path/image.png', added: 0, removed: 0, binary: true, status: 'modified' },
      { path: 'large/new.txt', added: 0, removed: 0, binary: false, countsKnown: false, status: 'added' },
      { path: 'large/tracked.txt', added: 5000, removed: 2, binary: false, status: 'modified', tooLarge: true },
      { path: 'large/patch.txt', added: 6000, removed: 0, binary: false, status: 'modified' },
      { path: 'small/after-budget.txt', added: 0, removed: 0, binary: false, countsKnown: false, tooLarge: false, status: 'added' },
    ]);
    const rows = [...host.querySelectorAll<HTMLButtonElement>('.change-row')];
    const view = () => host.querySelector('.change-view')!;
    await settle();
    ok(rows[0]!.textContent!.includes(t('changes.binary')));
    equal(rows[0]!.querySelector('.delta'), null, 'binary has no line numbers');
    ok(rows[1]!.textContent!.includes(t('changes.countsUnknown')));
    equal(rows[1]!.querySelector('.delta'), null, 'capped untracked files never claim zero lines');
    rows[2]!.click();
    await settle();
    ok(view().textContent!.includes(t('changes.tooLarge')));
    ok(rows[2]!.textContent!.includes('+5000'), 'tracked counts remain when its patch is too large');
    equal(host.querySelector('.change-patch'), null, 'a capped patch keeps no line DOM');
    rows[3]!.click();
    await settle();
    ok(view().textContent!.includes(t('changes.tooLarge')), 'the patch response can also report its cap');
    rows[4]!.click();
    await settle();
    equal(rows[4]!.querySelector('.delta'), null, 'unknown counts never invent zero lines');
    ok(view().querySelector('.patch-line.add')!.textContent!.includes('+small'), 'a small file beyond the counting budget still opens');
  } finally {
    dispose(); host.remove(); api.changePatch = before;
  }
});

check('conversation changes: a long diff mounts only the lines near the view and mounts the last line when scrolled to the end', async () => {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:600px;height:300px;overflow:auto';
  document.body.append(host);
  const before = api.changePatch;
  const lineCount = 3990;
  api.changePatch = async () => ({ text: `@@ -0,0 +1,3989 @@\n${Array.from({ length: lineCount - 1 }, (_, i) => `+line ${i}`).join('\n')}\n`, tooLarge: false, binary: false });
  const dispose = render(() => createComponent(Changes, { id: 'window', files: [{ path: 'long.txt', added: 3989, removed: 0, binary: false, status: 'added' }], loading: false, onClose: () => {} }), host);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
  const lines = () => [...host.querySelectorAll<HTMLElement>('.patch-line')];
  try {
    await settle();
    ok(lines().length > 0 && lines().length < 300, `only a window is mounted: ${lines().length}`);
    ok(lines()[0]!.textContent!.startsWith(t('file.lines', { from: 1, to: 3989 })), 'the first line (the block bar with its range) is mounted at the top');
    host.scrollTop = host.scrollHeight;
    await settle();
    ok(lines().length < 300, `still a window at the end: ${lines().length}`);
    equal(lines().at(-1)!.textContent, '+line 3988', 'scrolling to the end mounts the last line');
    equal(lines().at(-1)!.dataset.after, '3989');
    host.scrollTop = 0;
    await settle();
    ok(lines()[0]!.textContent!.startsWith(t('file.lines', { from: 1, to: 3989 })), 'and back at the top the first line returns');
  } finally {
    dispose(); host.remove(); api.changePatch = before;
  }
});

check('changes: a list that could not be read says so and offers to read it again, and only a partial list offers more files', async () => {
  useLanguage('en');
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  for (const where of ['column', 'details'] as const) {
    for (const failed of [true, false]) {
      let asked = 0;
      const host = document.createElement('div');
      document.body.append(host);
      const props = { id: 'c1', files: [] as FileChange[], loading: false, incomplete: true, failed, onMore: () => { asked++; } };
      const dispose = render(() => (where === 'column' ? createComponent(Changes, { ...props, onClose: () => {} }) : createComponent(ChangesFiles, props)), host);
      try {
        await settle();
        const note = host.querySelector('.side-meta[role="status"]');
        equal(note?.textContent, t(failed ? 'error.commit.read' : 'changes.incomplete'), `${where}, ${failed ? 'failed' : 'partial'}: the line says what happened`);
        const button = host.querySelector<HTMLButtonElement>('.changes-more')!;
        equal(button.textContent, t(failed ? 'changes.retry' : 'changes.more'), `${where}, ${failed ? 'failed' : 'partial'}: the button says what it does`);
        button.click();
        equal(asked, 1, `${where}: the button asks again`);
      } finally { dispose(); host.remove(); }
    }
  }
});

check('changes: in a short window a file row shows and both commit buttons are a scroll away (F42)', async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const before = { open: api.open, state: api.state, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts, changes: api.changes, changePatch: api.changePatch, commitFiles: api.commitFiles, commitMessage: api.commitMessage, commitGitHub: api.commitGitHub };
  const storage = localStorage.getItem('faber.place');
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth')!;
  const revision = store.list().revision;
  const c = structuredClone(recorded.conversation) as Conversation;
  c.copy = { path: 'E:/greeting-copy', branch: 'faber/greeting', base: 'refs/heads/main' } as Conversation['copy'];
  const initial = {
    conversations: [{ id: c.id, title: c.title, area: c.area, projectId: 'p1', updatedAt: c.updatedAt }],
    projects: [{ id: 'p1', name: 'Greeting', path: 'E:/greeting' }], vendors: ['claude'],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    running: { revision: revision + 1, items: [] }, quotas: [], usage: [], models: [], version: 'test', look,
  } as AppState;
  const files = recorded.changes as FileChange[];
  api.open = async () => c; api.state = async () => initial;
  api.warm = async () => {}; api.routeDraft = async () => {}; api.setClock = async () => {}; api.setShellTexts = async () => {};
  api.changes = async () => ({ files, incomplete: false });
  api.changePatch = async (_id, path) => ({ text: recorded.patches[path as keyof typeof recorded.patches], binary: false, tooLarge: false });
  api.commitFiles = async () => files.map((f) => f.path);
  api.commitGitHub = async () => true;
  api.commitMessage = async () => 'feat(greeting): welcome\n\nSays welcome.';
  localStorage.setItem('faber.place', JSON.stringify({ area: 'project', projectId: 'p1', id: c.id }));
  store.offer({ revision: revision + 1, items: [] });
  try {
    // The window's own minimum, then the other short sizes text scaling gives; French, whose words are the longest here.
    for (const [w, h, language] of [[720, 480, 'en'], [720, 480, 'fr'], [960, 540, 'de'], [911, 512, 'es'], [720, 480, 'pt-BR']] as const) {
      useLanguage(language);
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
      window.dispatchEvent(new Event('resize'));
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;inset:0;display:flex;flex-direction:column;width:${w}px;height:${h}px`;
      host.dataset.motion = 'none';
      document.body.append(host);
      applyLook(initial.look, host);
      const spoken = { ...initial, settings: { ...initial.settings, language } } as AppState;
      api.state = async () => spoken;
      const dispose = render(() => createComponent(App, { initial: spoken, inbox: { take: () => {} } }), host);
      try {
        await settle();
        // The column the size before left open is still open.
        if (!host.querySelector('.changes-view')) host.querySelector<HTMLButtonElement>('.pane-changes')!.click();
        for (let tries = 0; tries < 40 && !host.querySelector('.commit-actions button'); tries++) await settle();
        ok(host.querySelector('.commit-actions button'), `${w}x${h} ${language}: the commit box is drawn`);
        // The real window's width and height rules answer in a frame of that size.
        await atSize(w, h, host.outerHTML, (page) => {
          const at = `${w}x${h} ${language}`;
          const panel = page.querySelector('.dock-panel')!.getBoundingClientRect();
          const view = page.querySelector<HTMLElement>('.changes-view')!;
          const inside = (el: Element) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= panel.top - 1 && r.bottom <= Math.min(panel.bottom, h) + 1; };
          const row = page.querySelector('.change-row')!;
          const split = page.querySelector('.changes-split-in')!.getBoundingClientRect();
          ok(inside(row) && row.getBoundingClientRect().bottom <= split.bottom + 1, `${at}: a changed file is on screen (list area ${Math.round(split.height)} px of a ${Math.round(panel.height)} px panel)`);
          const buttons = [...page.querySelectorAll<HTMLElement>('.commit-actions button')];
          equal(buttons.length, 2, `${at}: save here and send`);
          for (const button of buttons) {
            // Only what a person can scroll counts: a hidden overflow moves by script and never by the wheel.
            if (!inside(button)) {
              ok(['auto', 'scroll'].includes(page.defaultView!.getComputedStyle(view).overflowY), `${at}: "${button.textContent}" is below the panel and nothing scrolls to it`);
              view.scrollTop += button.getBoundingClientRect().bottom - panel.bottom;
            }
            ok(inside(button), `${at}: "${button.textContent}" can be reached`);
          }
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
