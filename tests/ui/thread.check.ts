import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import { Composer } from '../../ui/Composer.tsx';
import { App } from '../../ui/App.tsx';
import { ChildCard, Thread } from '../../ui/Thread.tsx';
import { api, type AppState, type Conversation, type Message, type RewindRequest } from '../../ui/api.ts';
import { LANGUAGES, t, templates, useLanguage } from '../../ui/i18n.ts';
import { renderMarkdown } from '../../ui/markdown.tsx';
import { followTail, readingPoint, restoreReading } from '../../ui/reading.ts';
import { helpersAtWork } from '../../ui/worklog.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';
import { closeMenu, menu } from '../../ui/contextmenu.ts';
import { applyLook } from '../../ui/appearance.ts';

export async function measureFirstMessageWithSearch(root: ParentNode) {
  const thread = root.querySelector<HTMLElement>('.thread')!;
  const message = thread.querySelector('.mine .you')!;
  ok(thread.scrollHeight > thread.clientHeight, 'the transcript can scroll');
  thread.scrollTop = 0;
  thread.dispatchEvent(new Event('scroll'));
  await frames();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }));
  await frames(3);
  const bar = root.querySelector<HTMLElement>('.find')!;
  ok(bar, 'the real search bar opens');
  const messageTop = message.getBoundingClientRect().top;
  const barBottom = bar.getBoundingClientRect().bottom;
  return { messageTop, barBottom, clearance: messageTop - barBottom, scrollTop: thread.scrollTop };
}

check('thread: search leaves the first message clear at both minimum heights in dark and light looks', async () => {
  const original = { ...api };
  const previousPlace = localStorage.getItem('faber.place');
  const previousReading = localStorage.getItem('faber.reading');
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:720px;z-index:100';
  document.body.append(root);
  const id = 'thread-search-first';
  const conversation: Conversation = { id, title: 'Search at the top', area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1,
    messages: [{ id: 'first', role: 'user', at: 1, text: 'Find this first message.' },
      { id: 'answer', role: 'assistant', at: 2, status: 'done', text: 'A line in a long answer.\n\n'.repeat(32) }] };
  let dispose = () => {};
  try {
    const base = await original.state();
    for (const baseName of ['sala', 'manha'] as const) {
      const look = { ...base.look, vars: { ...themes.css.base, ...(baseName === 'manha' ? themes.css.presets.manha : themes.css.themes.sala) },
        scheme: baseName === 'sala' ? 'dark' as const : 'light' as const, motion: 'none' as const,
        effects: { ambient: false, texture: false, glow: false }, appearance: { ...base.look.appearance, base: baseName, motion: 'none' as const } };
      const initial: AppState = { ...base, look, vendors: ['claude'], projects: [], groups: [],
        conversations: [{ id, title: conversation.title, area: 'chat', updatedAt: 1 }],
        settings: { ...base.settings, appearance: look.appearance, language: 'en', setup: 'done', tutorialDone: true } };
      Object.assign(api, { state: async () => initial, open: async () => conversation, versions: async () => [], visualAnswers: async () => [],
        rewindRedos: async () => [], rewindPoints: async () => [], commands: async () => [], warm: async () => {},
        seen: async () => {}, notesSeen: async () => Number.MAX_SAFE_INTEGER, updateStatus: async () => ({ phase: 'none' }), onUpdate: async () => () => {} });
      applyLook(look, root);
      for (const height of [520, 480]) {
        root.style.height = `${height}px`;
        localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id }));
        localStorage.removeItem('faber.reading');
        dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
        for (let frame = 0; frame < 20 && !root.querySelector('.mine .you'); frame++) await frames(1);
        ok(root.querySelector('.mine .you'), 'the conversation opens');
        const result = await measureFirstMessageWithSearch(root);
        ok(result.clearance >= 4, `${baseName} 720x${height}: ${JSON.stringify(result)}`);
        dispose();
      }
    }
  } finally {
    dispose(); root.remove(); Object.assign(api, original);
    if (previousPlace === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', previousPlace);
    if (previousReading === null) localStorage.removeItem('faber.reading'); else localStorage.setItem('faber.reading', previousReading);
  }
});

check('thread: 300 messages open at the newest 40, prepend without a jump and load message 5 for rewind', async () => {
  const original = { ...api };
  const storage = new Map(['faber.place', 'faber.reading'].map((key) => [key, localStorage.getItem(key)]));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0;z-index:100';
  document.body.append(root);
  let dispose = () => {};
  const id = 'paged-300';
  let messages: Message[] = Array.from({ length: 300 }, (_, i) => ({
    id: `paged-${i}`, role: i % 2 ? 'assistant' : 'user', at: i + 1,
    text: `Message ${i + 1}. ` + 'Words that stay at the same reading position. '.repeat(10),
    ...(i % 2 ? { status: 'done' as const,
      tools: [{ id: `paged-tool-${i}`, name: 'Read', input: { file_path: `file-${i}.txt` }, ok: true, output: 'Saved output.' }] } : {}),
  }));
  const page = (): Conversation => ({ id, title: 'Paged conversation', area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1,
    earlier: Math.max(0, messages.length - 40), messages: messages.slice(-40) });
  const requests: string[] = [];
  let redoReads = 0;
  const restored: RewindRequest[] = [];
  let release: (() => void) | undefined;
  const waitFor = async (ready: () => boolean, why: string) => {
    for (let i = 0; i < 100 && !ready(); i++) await new Promise((done) => setTimeout(done, 20));
    ok(ready(), why);
    await frames();
  };
  try {
    const base = await original.state();
    const initial: AppState = { ...base, conversations: [{ id, title: 'Paged conversation', area: 'chat', updatedAt: 1 }],
      groups: [], projects: [], vendors: ['claude'], running: { revision: 0, items: [] }, background: { revision: 0, items: [] }, quotas: [], usage: [],
      look: { ...base.look, motion: 'none' },
      settings: { ...base.settings, appearance: { ...base.look.appearance, motion: 'none' }, language: 'en', setup: 'done', tutorialDone: true } };
    Object.assign(api, {
      state: async () => initial, open: async () => page(), versions: async () => [], visualAnswers: async () => [],
      rewindRedos: async () => { redoReads++; return []; }, rewindPoints: async () => [], commands: async () => [],
      warm: async () => {}, seen: async () => {}, notesSeen: async () => Number.MAX_SAFE_INTEGER,
      updateStatus: async () => ({ phase: 'none' }), onUpdate: async () => () => {},
    });
    api.messagesBefore = async (conversationId, first) => {
      equal(conversationId, id);
      requests.push(first);
      if (requests.length === 1) await new Promise<void>((done) => { release = done; });
      const at = messages.findIndex((m) => m.id === first);
      return messages.slice(Math.max(0, at - 40), at);
    };
    api.searchMessages = async () => ({ ready: true, hits: [{ conversationId: id, area: 'chat', title: 'Paged conversation',
      messageIndex: 4, snippet: 'Fifth message needle', highlights: [] }] });
    api.rewindPreview = async (request) => ({ files: [], replacements: 0, recreations: 0, removals: 0, conflicts: 0,
      messages: messages.length - 4, coverage: { saved: 0, skipped: 0, unavailable: true, incomplete: false },
      running: [], recovery: false, redoExpiresAt: null, notice: request.messageId });
    api.rewindRestore = async (request) => {
      restored.push(request);
      messages = messages.slice(0, 4);
      return { id: 'restored', restored: [], kept: [], failed: [], partial: false, recovery: false, notice: null };
    };
    localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id }));
    localStorage.removeItem('faber.reading');
    dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
    await waitFor(() => !!root.querySelector('[data-message-index="299"]'), 'the newest message opens');
    const thread = root.querySelector<HTMLDivElement>('.thread')!;
    equal(thread.querySelectorAll('[data-message-index]').length, 40, 'only the newest 40 are drawn');
    equal(thread.querySelector('[data-message-index]')?.getAttribute('data-message-index'), '260', 'indices retain the unloaded offset');
    ok(thread.scrollHeight - thread.scrollTop - thread.clientHeight < 3, 'opening starts at the actual tail');
    equal(requests.length, 0, 'opening never requests the old history');
    const redosBeforePaging = redoReads;
    thread.scrollTop = 1;
    thread.dispatchEvent(new Event('scroll'));
    thread.dispatchEvent(new Event('scroll'));
    await waitFor(() => !!release, 'scrolling to the first drawn message requests one page');
    equal(requests.length, 1, 'overlapping scrolls share one request');
    const mine = thread.querySelector('[data-message-index="260"]')!;
    const answer = thread.querySelector('[data-message-index="261"]')!;
    const step = answer.querySelector('.steps.one')!;
    const paragraph = answer.querySelector('.md p')!;
    const words = paragraph.firstChild!;
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.setStart(words, 0); range.setEnd(words, 7);
    selection.removeAllRanges(); selection.addRange(range);
    const before = thread.querySelector<HTMLElement>('[data-message-index="260"]')!.getBoundingClientRect().top;
    const computedStyle = window.getComputedStyle;
    let rowStyles = 0;
    window.getComputedStyle = (element, pseudo) => {
      if (element.parentElement?.parentElement === thread && element.hasAttribute('data-message-index')) rowStyles++;
      return computedStyle.call(window, element, pseudo);
    };
    try {
      release!();
      await waitFor(() => !!thread.querySelector('[data-message-index="220"]'), 'the previous 40 are prepended');
    } finally { window.getComputedStyle = computedStyle; }
    equal(rowStyles, 0, 'paging does not inspect every message style for list animation');
    equal(thread.querySelectorAll('[data-message-index]').length, 80, 'loaded messages are retained');
    equal(redoReads, redosBeforePaging, 'loading earlier messages never rereads rewind history');
    const after = thread.querySelector<HTMLElement>('[data-message-index="260"]')!.getBoundingClientRect().top;
    ok(Math.abs(after - before) < 3, `prepending keeps the reading position: ${before} -> ${after}`);
    equal(thread.querySelector('[data-message-index="260"]'), mine, 'prepending retains the user message node');
    equal(thread.querySelector('[data-message-index="261"]'), answer, 'prepending retains the answer node');
    equal(answer.querySelector('.md p'), paragraph, 'prepending does not parse an existing answer again');
    equal(answer.querySelector('.steps.one'), step, 'prepending retains the existing tool group');
    equal(thread.querySelectorAll('.ai .steps.one').length, 40, 'a complete history page keeps every mounted tool group');
    equal(paragraph.firstChild, words, 'prepending retains the selected text node');
    equal(selection.toString(), 'Message', 'prepending preserves the selected words');
    const hitTest = document.elementsFromPoint;
    let lookups = 0;
    document.elementsFromPoint = (x, y) => { lookups++; return hitTest.call(document, x, y); };
    try { thread.dispatchEvent(new Event('scroll')); }
    finally { document.elementsFromPoint = hitTest; }
    equal(lookups, 0, 'the scroll from a restored viewport never rereads the known anchor');
    selection.removeAllRanges();
    root.querySelector<HTMLButtonElement>('.side-search > .iconbtn')!.click();
    const search = root.querySelector<HTMLInputElement>('.search input')!;
    search.value = 'needle'; search.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await waitFor(() => !!root.querySelector('.message-hits button'), 'search provides a link to an unloaded message');
    root.querySelector<HTMLButtonElement>('.message-hits button')!.click();
    await waitFor(() => !!thread.querySelector('[data-message-index="4"].search-focus'), 'the jump loads all pages needed for message 5');
    const fifth = thread.querySelector<HTMLElement>('[data-message-index="4"]')!;
    ok(fifth.textContent?.includes('Message 5.'), 'the global index names the correct message');
    fifth.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 100, clientY: 100 }));
    const rewind = menu()?.items.find((item) => item.id === 'rewind');
    ok(rewind, 'the loaded old message offers rewind');
    closeMenu();
    rewind!.run();
    await waitFor(() => !!document.querySelector('.rewind-confirm .primary:not(:disabled)'), 'the rewind preview is ready');
    const conversation = document.querySelector<HTMLInputElement>('.rewind-confirm input[value="conversation"]')!;
    conversation.click();
    await frames();
    document.querySelector<HTMLButtonElement>('.rewind-confirm .primary')!.click();
    await waitFor(() => restored.length === 1 && !!thread.querySelector('[data-message-index="3"]') && !thread.querySelector('[data-message-index="4"]'), 'rewind refreshes the shortened conversation');
    equal(restored[0]!.messageId, 'paged-4', 'rewind reaches message 5 rather than page position 5');
  } finally {
    release?.(); closeMenu(); dispose(); root.remove(); Object.assign(api, original);
    for (const [key, value] of storage) { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }
  }
});

check('thread: reading 400 messages from the first and back keeps at most 120 drawn, and the view never jumps', async () => {
  const original = { ...api };
  const storage = new Map(['faber.place', 'faber.reading'].map((key) => [key, localStorage.getItem(key)]));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0;z-index:100';
  document.body.append(root);
  let dispose = () => {};
  const id = 'window-400';
  const messages: Message[] = Array.from({ length: 400 }, (_, i) => ({
    id: `window-${i}`, role: i % 2 ? 'assistant' : 'user', at: i + 1,
    text: `Message ${i + 1}. ` + 'Words that stay at the same reading position. '.repeat(6),
    ...(i % 2 ? { status: 'done' as const } : {}),
  }));
  const waitFor = async (ready: () => boolean, why: string) => {
    for (let i = 0; i < 150 && !ready(); i++) await new Promise((done) => setTimeout(done, 20));
    ok(ready(), why);
    await frames();
  };
  try {
    const base = await original.state();
    const initial: AppState = { ...base, conversations: [{ id, title: 'Long conversation', area: 'chat', updatedAt: 1 }],
      groups: [], projects: [], vendors: ['claude'], running: { revision: 0, items: [] }, background: { revision: 0, items: [] }, quotas: [], usage: [],
      look: { ...base.look, motion: 'none' },
      settings: { ...base.settings, appearance: { ...base.look.appearance, motion: 'none' }, language: 'en', setup: 'done', tutorialDone: true } };
    Object.assign(api, {
      state: async () => initial, versions: async () => [], visualAnswers: async () => [],
      open: async (): Promise<Conversation> => ({ id, title: 'Long conversation', area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1,
        earlier: messages.length - 40, messages: messages.slice(-40) }),
      rewindRedos: async () => [], rewindPoints: async () => [], commands: async () => [],
      warm: async () => {}, seen: async () => {}, notesSeen: async () => Number.MAX_SAFE_INTEGER,
      updateStatus: async () => ({ phase: 'none' }), onUpdate: async () => () => {},
      messagesBefore: async (_: string, first: string) => {
        const at = messages.findIndex((m) => m.id === first);
        return messages.slice(Math.max(0, at - 40), at);
      },
    });
    localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id }));
    localStorage.removeItem('faber.reading');
    dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
    await waitFor(() => !!root.querySelector('[data-message-index="399"]'), 'the newest message opens');
    const thread = root.querySelector<HTMLDivElement>('.thread')!;
    const drawn = () => [...thread.querySelectorAll<HTMLElement>('[data-message-index]')].map((node) => Number(node.dataset.messageIndex));
    let most = 0;
    // Up to the first message, one page at a time, as a person scrolling to the top does.
    for (let step = 0; step < 200 && !drawn().includes(0); step++) {
      const first = drawn()[0]!;
      // A page still settling answers the scroll that asked for it; the next scroll asks for the page above.
      for (let i = 0; i < 150 && drawn()[0]! >= first; i++) {
        thread.scrollTop = 1;
        thread.dispatchEvent(new Event('scroll'));
        await new Promise((done) => setTimeout(done, 20));
      }
      await waitFor(() => drawn()[0]! < first, `scrolling up from message ${first} draws earlier ones`);
      most = Math.max(most, drawn().length);
    }
    ok(drawn().includes(0), 'the first message is reached');
    ok(most <= 120, `at most 120 messages drawn on the way up: ${most}`);
    ok(!drawn().includes(399), 'the newest message is let go far above it');
    // Back down to the newest in half-screen steps, as a person scrolls: the earliest drawn messages go, and at every step,
    // including the ones that let messages go, the row at the top of the view moves exactly as far as the scroll.
    const atTop = () => [...thread.querySelectorAll<HTMLElement>('[data-message-index]')]
      .find((node) => node.getBoundingClientRect().bottom > thread.getBoundingClientRect().top + 1)!;
    let trimmed = 0;
    for (let step = 0; step < 600 && !drawn().includes(399); step++) {
      const row = atTop();
      const index = row.dataset.messageIndex;
      const before = row.getBoundingClientRect().top;
      const first = drawn()[0];
      const top = thread.scrollTop;
      thread.scrollTop = top + Math.round(thread.clientHeight / 2);
      const moved = thread.scrollTop - top;
      thread.dispatchEvent(new Event('scroll'));
      await new Promise((done) => requestAnimationFrame(done));
      await new Promise((done) => requestAnimationFrame(done));
      if (drawn()[0] !== first) trimmed++;
      const after = thread.querySelector<HTMLElement>(`[data-message-index="${index}"]`)!.getBoundingClientRect().top;
      ok(Math.abs(after - (before - moved)) < 3, `scrolling ${moved} px keeps message ${index} in step: ${before} -> ${after}`);
      most = Math.max(most, drawn().length);
    }
    ok(trimmed >= 5, `earlier messages were let go on the way down: ${trimmed} times`);
    ok(drawn().includes(399), 'the newest message is reached again');
    ok(most <= 120, `at most 120 messages drawn on the way down: ${most}`);
  } finally {
    dispose(); root.remove(); Object.assign(api, original);
    for (const [key, value] of storage) { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }
  }
});

check('thread: restoring a known reading anchor measures only that row and still skips hidden or removed messages', () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;z-index:9999;top:50px;left:300px;width:300px;height:100px;overflow:auto';
  document.body.append(root);
  const messages: Message[] = Array.from({ length: 80 }, (_, i) => ({ id: `anchor-${i}`, role: 'user', text: 'Words', at: 0 }));
  const measured: number[] = [];
  const rows = messages.map((message, i) => {
    const row = document.createElement('div');
    row.dataset.messageIndex = String(i); row.style.height = '20px'; row.textContent = message.text;
    const rectangles = row.getClientRects;
    row.getClientRects = () => { measured.push(i); return rectangles.call(row); };
    root.append(row);
    return row;
  });
  const space = document.createElement('div'); space.style.height = '100px'; root.append(space);
  try {
    const point = { id: 'anchor-50', index: 50, offset: 0 };
    restoreReading(root, point, messages);
    deepEqual(measured, [50], 'restoring one known row never measures all eighty messages');
    ok(Math.abs(rows[50]!.getBoundingClientRect().top - root.getBoundingClientRect().top) < 1, 'the known row keeps its offset');
    const inspected = new Set<number>();
    for (const [i, row] of rows.entries()) {
      const rectangle = row.getBoundingClientRect;
      row.getBoundingClientRect = () => { inspected.add(i); return rectangle.call(row); };
    }
    equal(readingPoint(root, messages)?.id, 'anchor-50', 'hit testing keeps the first visible logical message');
    ok(inspected.size < 8, `finding the visible anchor never measures all earlier rows: ${inspected.size}`);
    const position = root.scrollTop;
    let writes = 0;
    Object.defineProperty(root, 'scrollTop', { configurable: true, get: () => position, set: () => { writes++; } });
    try {
      restoreReading(root, point, messages);
      equal(writes, 0, 'an unchanged reading anchor never sends a redundant scroll to the compositor');
    } finally { Reflect.deleteProperty(root, 'scrollTop'); }
    rows[50]!.style.display = 'none';
    restoreReading(root, point, messages);
    ok(Math.abs(rows[51]!.getBoundingClientRect().top - root.getBoundingClientRect().top) < 1, 'a hidden anchor uses its visible neighbour');
    restoreReading(root, { ...point, id: 'removed', index: 500 }, messages);
    ok(Math.abs(rows[79]!.getBoundingClientRect().top - root.getBoundingClientRect().top) < 1, 'a missing anchor beyond the end uses the last visible row');
  } finally { root.remove(); }
});

check('thread: cached message timestamps keep native date and time words in every language', () => {
  const root = document.createElement('div'); document.body.append(root);
  const [at, setAt] = createSignal(1);
  const dispose = render(() => createComponent(Thread, {
    get messages() { return [{ id: 'stamp', role: 'user' as const, text: 'Words', at: at() }]; },
    from: 0, conversationId: 'stamp', options: [], onBranch: () => {},
  }), root);
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code);
      for (const value of [1, 1700000123456, 1741503600000]) {
        setAt(value);
        const date = new Date(value);
        equal(root.querySelector('time')!.textContent, date.toLocaleTimeString(code, { hour: 'numeric', minute: '2-digit' }));
        equal(root.querySelector('.when')!.getAttribute('title'), date.toLocaleString(code, { dateStyle: 'full', timeStyle: 'medium' }));
        equal(root.querySelector('time')!.getAttribute('datetime'), date.toISOString());
      }
    }
    setAt(0);
    equal(root.querySelector('time'), null, 'an absent timestamp remains hidden');
  } finally { dispose(); root.remove(); useLanguage('en'); }
});

check('thread: a dead helper leaves the live count and keeps an uncertain cost while its caller continues', () => {
  for (const vendor of ['claude', 'codex'] as const) {
    for (const partial of ['', 'Keep these partial words.']) {
      const root = document.createElement('div');
      document.body.append(root);
      const call = { id: 'helper', name: 'Helper', input: { title: 'Check', brief: 'Check the files.' } };
      const [message, setMessage] = createSignal<Message>({ id: 'helper-exit', role: 'assistant', at: 0,
        status: 'streaming', vendor, text: 'Waiting for the helper.', tools: [call], costUsd: 0.01 });
      const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0,
        conversationId: 'helper-exit', options: [], onBranch: () => {} }), root);
      try {
        equal(helpersAtWork([message()]), 1);
        equal(root.querySelector<HTMLElement>('.agents .agent')?.dataset.state, 'running');
        setMessage({ ...message(), incomplete: true, tools: [{ ...call, ok: false, ended: 2,
          output: `${partial}\nThe helper process ended before reporting its result.` }] });
        equal(helpersAtWork([message()]), 0, 'the caller can continue without a ghost helper');
        equal(root.querySelector<HTMLElement>('.agents .agent')?.dataset.state, 'failed');
        ok(!root.querySelector('.agents .st-working'), 'an exited helper has no live mark');
        equal(message().status, 'streaming', 'the caller remains free to continue its own reply');
        setMessage({ ...message(), status: 'done', text: 'The caller continued after the helper failed.' });
        ok(root.querySelector('.cost')?.textContent?.startsWith('≈'), 'known caller spend remains visibly uncertain');
        equal(message().tools?.[0]?.output?.includes(partial), true, 'partial words remain in the report');
      } finally { dispose(); root.remove(); }
    }
  }
});

check('thread: streaming preserves the open paragraph, selection, code scroll and safe link updates', () => {
  const root = document.createElement('div'); root.className = 'md'; document.body.append(root);
  try {
    renderMarkdown(root, 'A readable answer');
    const paragraph = root.firstChild!;
    const words = paragraph.firstChild!;
    const selection = window.getSelection()!;
    const range = document.createRange(); range.setStart(words, 2); range.setEnd(words, 10);
    selection.removeAllRanges(); selection.addRange(range);
    renderMarkdown(root, 'A readable answer grows naturally.');
    equal(root.firstChild, paragraph, 'the live paragraph does not disappear between deltas');
    equal(paragraph.firstChild, words, 'appending words preserves their text node');
    equal(selection.toString(), 'readable', 'new words do not clear the selected words');
    renderMarkdown(root, 'A readable answer grows naturally.\n\n```text\n' + 'wide '.repeat(100));
    const box = root.querySelector<HTMLElement>('.codeblock')!;
    const pre = box.querySelector('pre')!; pre.style.width = '120px'; pre.style.overflow = 'auto';
    pre.scrollLeft = 80;
    const copy = box.querySelector('button')!; copy.focus();
    renderMarkdown(root, 'A readable answer grows naturally.\n\n```text\n' + 'wide '.repeat(101));
    equal(root.querySelector('.codeblock'), box, 'the streaming code block is retained');
    equal(pre.scrollLeft, 80, 'the reader keeps their horizontal position');
    equal(document.activeElement, copy, 'streaming does not discard keyboard focus');
    renderMarkdown(root, 'Read [docs][d]\n\n[d]: https://example.com/one');
    const link = root.querySelector('a')!;
    renderMarkdown(root, 'Read [docs][d]\n\n[d]: https://example.com/two');
    equal(root.querySelector('a'), link);
    equal(link.getAttribute('href'), 'https://example.com/two');
    renderMarkdown(root, 'Read [docs][d]\n\n[d]: javascript:alert(1)');
    equal(root.querySelector('a')?.getAttribute('href'), null, 'removed unsafe attributes never survive reconciliation');
    renderMarkdown(root, '<span class="cb-copy">First answer</span>');
    renderMarkdown(root, '<span class="cb-copy">Corrected answer</span>');
    equal(root.textContent?.trim(), 'Corrected answer', 'answer HTML cannot impersonate a generated copy button');
    renderMarkdown(root, 'Short.');
    equal(root.textContent?.trim(), 'Short.', 'shorter replies release obsolete blocks');
  } finally { window.getSelection()?.removeAllRanges(); root.remove(); }
});

check('thread: ten tool steps fold while all words stay visible', async () => {
  const root = document.createElement('div');
  root.className = 'col';
  document.body.append(root);
  const narration = 'Checking the files.\n\nRunning the checks.\n\n';
  const final = 'The requested change is complete.\n\nAll checks passed.';
  const [message, setMessage] = createSignal<Message>({
    id: 'activity-check', role: 'assistant', at: 0, status: 'streaming', text: narration + final,
    textBreaks: ['Checking the files.\n\n'.length, narration.length], activityEnd: narration.length, thinking: 'Consider the simplest change.',
    tools: Array.from({ length: 10 }, (_, i) => ({ id: String(i), name: 'Bash', input: { command: `check ${i}` }, ok: i < 9 ? true : undefined })),
  });
  const dispose = render(() => createComponent(Thread, {
    get messages() { return [message()]; }, from: 0, conversationId: 'activity-check', options: [], onBranch: () => {},
  }), root);
  try {
    const head = root.querySelector<HTMLButtonElement>('.steps-head')!;
    equal(head.getAttribute('aria-expanded'), 'true', 'at work the steps are open');
    equal(root.querySelectorAll('.steps-list .step').length, 10);
    head.click();
    equal(head.getAttribute('aria-expanded'), 'false', 'a click folds them');
    ok(head.textContent!.includes('check 9'), 'the running command remains visible');
    const words = () => [...root.querySelectorAll('.ai > .md')].map((part) => part.textContent).join('');
    ok(words().includes('Checking the files') && words().includes('The requested change is complete.') && words().includes('All checks passed.'), 'all words remain visible');
    setMessage({ ...message(), status: 'done' });
    equal(head.getAttribute('aria-expanded'), 'false');
    head.click();
    equal(root.querySelectorAll('.steps-list .step').length, 10, 'all ten commands are inspectable');
    ok(root.querySelector('.thought'), 'thinking stays visible in its own row');
    equal(getComputedStyle(root.querySelector('.thought .step-line b')!).fontWeight, '400', 'thoughts retain their quiet weight');
    setMessage({ ...message(), textBreaks: undefined, activityEnd: undefined });
    ok(words().includes('Checking the files'), 'older replies keep their words');
  } finally {
    dispose();
    root.remove();
  }
});

check('thread: with Auto the model name shows as soon as it is chosen, while the answer streams, and stays the same at the end; its effort shows beside it', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [message, setMessage] = createSignal<Message>({ id: 'auto-name', role: 'assistant', at: 0, status: 'streaming', text: '', reason: 'reason.routing' });
  const dispose = render(() => createComponent(Thread, {
    get messages() { return [message()]; }, from: 0, conversationId: 'auto-name', options: [], onBranch: () => {},
  }), root);
  const header = () => root.querySelector<HTMLElement>('.model')!;
  const name = () => header().querySelector('b')!.textContent;
  try {
    equal(name(), 'Auto');
    // Erick, 2026-11-12: the choice shows happening in the answer, never as a blank wait.
    const live = () => root.querySelector<HTMLElement>('.faber-act.choosing');
    equal(live()?.textContent, `${t('act.faber')} · ${t('act.choosing')}`, 'while Auto chooses, a live row says so at once');
    equal(live()!.getAttribute('role'), 'status', 'and screen readers hear it');
    equal(header().querySelector('em'), null, 'the header does not say it a second time');
    equal(header().querySelectorAll(':scope > :not(.answer-header-actions)').length, 1, 'the header is the mark with its name, beside Copy and More');
    const choosing = header().getBoundingClientRect().height;
    setMessage({
      ...message(), vendor: 'claude', model: 'claude-haiku-5-5', effort: 'medium',
      acts: [{ kind: 'route', actor: { who: 'faber' }, what: 'act.route.chose', params: { model: 'claude-haiku-5-5', effort: 'medium' } }],
    });
    equal(name(), 'Haiku 5.5', 'the name shows before the first word');
    equal(live(), null, 'once chosen the live row is gone');
    ok(root.querySelector('.faber-act')!.textContent!.includes('Haiku 5.5'), 'and the pick takes its place');
    equal(header().querySelector('em'), null, 'after choosing the reason is the tooltip');
    equal(header().textContent, `Haiku 5.5· ${t('effort.medium')}${t('answer.effort.medium')}`, 'the header is the mark, the model and its effort');
    ok(header().title.includes(t('reason.routing')), `the reason is in the tooltip: ${header().title}`);
    equal(header().getBoundingClientRect().height, choosing, 'and the header keeps its height');
    setMessage({ ...message(), text: 'Sunlight cont' });
    equal(name(), 'Haiku 5.5', 'and stays while the words arrive');
    setMessage({ ...message(), status: 'done' });
    equal(name(), 'Haiku 5.5', 'and is the same when the answer ends');
  } finally {
    dispose();
    root.remove();
  }
});

check('thread: an answer cut while Auto was choosing no longer says it is choosing', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const messages: Message[] = [{ id: 'cut', role: 'assistant', at: 0, status: 'stopped', closed: true, text: '', reason: 'reason.routing' }];
  const dispose = render(() => createComponent(Thread, { messages, from: 0, conversationId: 'cut', options: [], onBranch: () => {} }), root);
  try {
    const header = root.querySelector<HTMLElement>('.model')!;
    equal(header.querySelector('b')!.textContent, 'Auto');
    ok(!header.textContent!.includes(t('reason.routing')), header.textContent!);
    equal(header.title, '', 'nor in the tooltip');
  } finally { dispose(); root.remove(); }
});

check('thread: a model the CLI never named reads the same while streaming and at the end, and never as "Codex Codex"', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [message, setMessage] = createSignal<Message>({ id: 'codex-name', role: 'assistant', at: 0, status: 'streaming', text: 'The', vendor: 'codex' });
  const dispose = render(() => createComponent(Thread, {
    get messages() { return [message()]; }, from: 0, conversationId: 'codex-name', options: [], onBranch: () => {},
  }), root);
  const name = () => root.querySelector<HTMLElement>('.model b')!.textContent;
  try {
    equal(name(), 'Codex', 'a model the CLI never named reads as its vendor');
    setMessage({ ...message(), model: 'codex' });
    equal(name(), 'Codex', "the engine's stand-in id is no name");
    setMessage({ ...message(), status: 'done' });
    equal(name(), 'Codex', 'and the end changes nothing');
    setMessage({ ...message(), model: 'gpt-6-luna' });
    equal(name(), 'GPT-6 Luna');
  } finally {
    dispose();
    root.remove();
  }
});

check('thread: the last answer and its actions leave 40px above either composer height', async () => {
  for (const [width, height] of [[1440, 900], [1000, 700]]) {
    const root = document.createElement('div');
    root.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
    root.dataset.motion = 'none';
    for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
    root.innerHTML = '<div class="main" style="height:100%"><div class="topbar"></div><div class="work"><div class="thread"><div class="col"></div></div><div class="dock"></div></div></div>';
    document.body.append(root);
    const messages: Message[] = Array.from({ length: 30 }, (_, i) => ({
      id: String(i), role: i % 2 ? 'assistant' : 'user', text: 'A long thread with enough text to scroll. '.repeat(10),
      at: 0, finishedAt: 1, status: 'done', vendor: 'codex', model: 'gpt-6',
    }));
    let fill!: (text: string) => void;
    const disposeThread = render(() => createComponent(Thread, {
      messages, from: 0, conversationId: 'gap-check', options: [], onBranch: () => {},
    }), root.querySelector('.col')!);
    const disposeComposer = render(() => createComponent(Composer, {
      vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
      onChoice: () => {}, onSend: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {},
      onReady: (ready) => { fill = ready; },
    }), root.querySelector('.dock')!);
    try {
      for (const text of ['', 'A very long prompt. '.repeat(500)]) {
        fill(text);
        await new Promise((resolve) => setTimeout(resolve, 40));
        const thread = root.querySelector<HTMLElement>('.thread')!;
        thread.scrollTop = thread.scrollHeight;
        ok(thread.scrollTop > 0, 'the thread must actually overflow');
        const last = root.querySelector('.col')!.lastElementChild!;
        ok(last.querySelector('.actions'), 'the measured answer includes its action row');
        const status = last.querySelector('.actions .foot');
        const prose = last.querySelector('.md');
        ok(status && prose && Math.abs(status.getBoundingClientRect().left - prose.getBoundingClientRect().left) < 1,
          'the finished status starts at the answer column');
        ok(getComputedStyle(root.querySelector('.topbar')!).backgroundColor.startsWith('rgb('), 'the header covers the scrolling transcript');
        ok(getComputedStyle(root.querySelector('.work')!, '::after').backgroundImage.includes('linear-gradient'),
          'the top of the scrolling transcript softens partially clipped text');
        const gap = root.querySelector('.dock')!.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
        ok(Math.abs(gap - 40) <= 1, `${width}x${height}: gap ${gap}px with ${text ? 'expanded' : 'empty'} composer`);
      }
    } finally {
      disposeThread();
      disposeComposer();
      root.remove();
    }
  }
});

check('thread: a Codex work log reads cleanly: titles on their own lines, tidy command rows, the status sentence once', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const status = 'The window control did not connect.';
  const exe = '"C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe"';
  const inner = "Set-Content -LiteralPath 'a.txt' -Value 'one' -NoNewline";
  const [message, setMessage] = createSignal<Message>({
    id: 'worklog', role: 'assistant', at: 0, status: 'streaming', text: `${status}\n\n${status}\n\nI checked the files instead.`,
    textBreaks: [status.length + 2], activityEnd: status.length + 2,
    thinking: '**Minimizing output verbosity****Assessing time budget and test approach****Preparing for final retry**',
    tools: [{ id: 'c1', name: 'commandExecution', input: `${exe} -Command "${inner}"`, at: 0, ok: true }],
  });
  const dispose = render(() => createComponent(Thread, {
    get messages() { return [message()]; }, from: 0, conversationId: 'worklog', options: [], onBranch: () => {},
  }), root);
  try {
    // The steps before its latest words are one click away.
    root.querySelector<HTMLButtonElement>('.steps-head')!.click();
    root.querySelector<HTMLButtonElement>('.thought .step-line')!.click();
    const shown = () => root.textContent ?? '';
    ok(!shown().includes('**') && !shown().includes('commandExecution'));
    const titles = [...root.querySelectorAll('.thought-text p')].map((p) => p.textContent);
    equal(titles.join('|'), 'Minimizing output verbosity|Assessing time budget and test approach|Preparing for final retry');
    const row = root.querySelector<HTMLElement>('.step:not(.thought) .step-line')!;
    equal(row.querySelector('b')!.textContent, t('step.edit'));
    equal(row.querySelector('i')!.textContent, 'a.txt', 'a command that writes a file names the file');
    equal(row.title, inner);
    equal(shown().split(status).length - 1, 2);
    setMessage({ ...message(), status: 'done' });
    equal(shown().split(status).length - 1, 2, 'completion preserves the words');
  } finally {
    dispose();
    root.remove();
  }
});

check('thread: a step by itself shows its whole file name while there is room for it', () => {
  const root = document.createElement('div');
  root.className = 'col';
  root.style.width = '720px';
  document.body.append(root);
  const message: Message = { id: 'one', role: 'assistant', at: 0, status: 'done', text: 'Done.', activityEnd: 0, tools: [{ id: 'r', name: 'Read', input: { file_path: 'b41x7wiwt.output' }, ok: true, at: 0 }] };
  const dispose = render(() => createComponent(Thread, { messages: [message], from: 0, conversationId: 'one', options: [], onBranch: () => {} }), root);
  try {
    const name = root.querySelector<HTMLElement>('.steps.one .step-line i')!;
    equal(name.textContent, 'b41x7wiwt.output');
    ok(name.scrollWidth <= name.clientWidth, `cut at ${name.clientWidth} of ${name.scrollWidth} px`);
  } finally { dispose(); root.remove(); }
});

check('thread: a step being read stays open when the reply goes on, and the steps before new words fold', () => {
  const root = document.createElement('div'); document.body.append(root);
  const step = (id: string, at: number) => ({ id, name: 'Bash', input: { command: `check ${id}` }, ok: true, output: `answer ${id}`, at });
  const [message, setMessage] = createSignal<Message>({ id: 'reading', role: 'assistant', at: 0, status: 'streaming', text: '', tools: [step('a', 0), step('b', 0)] });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'reading', options: [], onBranch: () => {} }), root);
  try {
    const head = () => root.querySelector<HTMLButtonElement>('.steps-head')!;
    equal(head().getAttribute('aria-expanded'), 'true');
    const line = root.querySelector<HTMLButtonElement>('.steps-list .step-line')!;
    line.click();
    setMessage({ ...message(), text: 'The first part is ready.' });
    equal(root.querySelector('.steps-list .step-line'), line, 'the row the person opened is still there');
    equal(line.getAttribute('aria-expanded'), 'true');
    setMessage({ ...message(), id: 'reading', text: 'The first part is ready.', tools: [...message().tools!, step('c', 24), step('d', 24)] });
    equal(root.querySelectorAll('.steps-head').length, 2);
    setMessage({ ...message(), text: 'The first part is ready. So is the second.' });
    equal(root.querySelectorAll('.steps-head')[1]!.getAttribute('aria-expanded'), 'false', 'a run nobody touched folds into its count');
  } finally { dispose(); root.remove(); }
});

check('thread: running steps stay visible alone and in a fold', () => {
  const root = document.createElement('div'); document.body.append(root);
  const running = (id: string, command: string) => ({ id, name: 'Bash', input: { command }, ok: undefined });
  const [message, setMessage] = createSignal<Message>({ id: 'once', role: 'assistant', at: 0, status: 'streaming', text: '', tools: [running('a', 'cargo build')] });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'once', options: [], onBranch: () => {} }), root);
  try {
    ok(root.querySelector('.steps.one .step[data-state="running"] .step-icon .st-working svg'));
    ok(root.querySelector('.step-line')!.textContent!.includes('cargo build'));
    setMessage({ ...message(), tools: [{ ...running('a', 'cargo build'), ok: true }, running('b', 'cargo test')] });
    const head = root.querySelector<HTMLButtonElement>('.steps-head')!;
    equal(root.querySelectorAll('.steps-list .step').length, 2, 'at work the steps are open');
    ok(root.querySelector('.steps-list .step[data-state="running"]')!.textContent!.includes('cargo test'));
    ok(root.querySelector('.steps-list .step[data-state="running"] .step-icon .st-working svg'));
    head.click();
    ok(head.textContent!.includes('cargo test'), 'folded, the head names the running step');
    equal(root.querySelector('.activity-latest'), null);
  } finally { dispose(); root.remove(); }
});

check('thread: sent attachments lead the text inside the same bubble, including attachment-only messages', () => {
  const root = document.createElement('div');
  root.className = 'col';
  root.style.width = '760px';
  document.body.append(root);
  const messages: Message[] = [
    { id: 'with-text', role: 'user', at: 0, text: 'Read this first.', attachments: ['reading.md'] },
    { id: 'file-only', role: 'user', at: 1, text: '', attachments: ['notes.txt'] },
  ];
  const queued = [{ id: 'waiting', at: 2, text: 'Next task', attachments: ['next.txt'], choice: { vendor: 'claude' as const } }];
  const dispose = render(() => createComponent(Thread, { messages, queued, temporary: true, from: 0, conversationId: 'sent-attachments', options: [], onBranch: () => {} }), root);
  try {
    const [withText, fileOnly] = root.querySelectorAll('.mine > .you');
    equal(withText?.firstElementChild?.className, 'thumbs');
    equal(withText?.lastElementChild?.textContent, 'Read this first.');
    equal(fileOnly?.querySelector('.thumb-text b')?.textContent, 'notes.txt');
    const queueBubble = root.querySelector('.you.queued')!;
    equal(queueBubble.firstElementChild?.className, 'thumbs', 'attachments in the queue also lead the bubble');
    equal(queueBubble.querySelector('.thumb-text b')?.textContent, 'next.txt');
    root.querySelector<HTMLButtonElement>('.mine button.edit')!.click();
    const edit = root.querySelector('form.you.editing')!;
    equal(edit.getBoundingClientRect().width, 560, 'editing uses the sent bubble width cap');
  } finally {
    dispose();
    root.remove();
  }
});

check('thread: the final answer is never cut, a long command wraps inside a 720 px column, and a command that looks like markup stays text', () => {
  const root = document.createElement('div');
  root.style.width = '720px';
  document.body.append(root);
  const long = `START ${'x'.repeat(200)} END`;
  const markup = '<img src=x onerror=alert(1)> **not bold** & <b>raw</b>';
  const narration = 'Check\n\n';
  const answer = 'Checking files.';
  const [message] = createSignal<Message>({
    id: 'worklog-edges', role: 'assistant', at: 0, status: 'done', text: narration + answer, textBreaks: [narration.length], activityEnd: narration.length,
    tools: [
      { id: 'l', name: 'Bash', input: { command: long }, ok: true },
      { id: 'm', name: 'Bash', input: { command: markup }, ok: true },
    ],
  });
  const dispose = render(() => createComponent(Thread, {
    get messages() { return [message()]; }, from: 0, conversationId: 'worklog-edges', options: [], onBranch: () => {},
  }), root);
  try {
    const words = [...root.querySelectorAll('.ai > .md')].map((part) => part.textContent).join('');
    ok(words.includes(narration.trim()) && words.includes(answer), 'all words stay visible');
    root.querySelector<HTMLButtonElement>('.steps-head')!.click();
    const [first, second] = [...root.querySelectorAll<HTMLElement>('.steps-list .step-line')];
    ok(first!.querySelector('i')!.textContent!.includes('START') && first!.querySelector('i')!.textContent!.includes('END'));
    first!.click();
    equal(first!.parentElement!.querySelector('.step-what')!.textContent, long, 'the full command is available');
    ok(first!.getBoundingClientRect().right <= root.getBoundingClientRect().right + 0.5, 'fits the column');
    equal(first!.title, long);
    ok(second!.querySelector('i')!.textContent!.includes('<img src=x onerror=alert(1)> **not bold**') && second!.querySelector('i')!.textContent!.includes('<b>raw</b>'));
    equal(second!.title, markup);
    equal(second!.querySelectorAll('img, b i, i b').length, 0);
  } finally {
    dispose();
    root.remove();
  }
});

check('thread: words remain visible in order between steps while streaming and after completion', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const said = ['Sigo no código.', 'Corrigindo a parte 2.', 'Parte 2 pronta.', 'Atualizando o mapa do produto.'];
  const before = said.join('\n\n') + '\n\n';
  const tools = [{ id: '1', name: 'Bash', input: { command: 'one' }, ok: true, at: before.length }];
  const reply = (text: string, status: Message['status'] = 'streaming'): Message => ({ id: 'streamed', role: 'assistant', at: 0, status, text, tools });
  const [message, setMessage] = createSignal<Message>(reply(before + 'All done.'));
  const dispose = render(() => createComponent(Thread, {
    get messages() { return [message()]; }, from: 0, conversationId: 'streamed', options: [], onBranch: () => {},
  }), root);
  try {
    const answer = root.querySelector('.ai')!;
    for (const status of ['streaming', 'done'] as const) {
      setMessage(reply(before + 'All done.', status));
      equal(root.querySelector('.ai'), answer, 'a new object for the same message keeps its answer node');
      const parts = [...root.querySelectorAll('.ai > .md, .ai > .steps')];
      deepEqual(parts.map((part) => part.classList.contains('md') ? 'words' : 'steps'), ['words', 'steps', 'words']);
      const words = parts.map((part) => part.textContent ?? '').join(' ');
      const phrases = [...said, 'All done.'];
      for (let i = 0; i < phrases.length; i++) {
        ok(words.includes(phrases[i]!), phrases[i]);
        if (i) ok(words.indexOf(phrases[i - 1]!) < words.indexOf(phrases[i]!), 'the words keep their order');
      }
    }
  } finally {
    dispose();
    root.remove();
  }
});

check('thread: a held-back command says what it would have done, and Got it on the latest reply takes it off the needs-you list', async () => {
  const original = api.parkedSeen;
  const calls: [string, string][] = [];
  api.parkedSeen = async (id, turn) => void calls.push([id, turn]);
  const root = document.createElement('div');
  document.body.append(root);
  const held = (id: string, over: Partial<Message> = {}): Message => ({
    id, role: 'assistant', at: 1, status: 'done', text: 'Done.',
    parked: [{ toolUseId: `t-${id}`, tool: 'Bash', kind: 'command', label: '', does: 'delete', at: 1 }], ...over,
  });
  const [messages, setMessages] = createSignal<Message[]>([held('older'), held('latest')]);
  const dispose = render(() => createComponent(Thread, {
    get messages() { return messages(); }, from: 0, conversationId: 'held', options: [], onBranch: () => {},
  }), root);
  try {
    const cards = () => [...root.querySelectorAll('.ask.parked')];
    equal(cards().length, 2);
    ok(cards()[0]!.textContent?.includes(t('parked.does.delete')), 'the kind of command, never its words');
    equal(cards()[0]!.querySelector('button'), null, 'an older reply is only a record');
    const got = cards()[1]!.querySelector('button')!;
    equal(got.textContent, t('parked.seen'));
    got.click();
    await Promise.resolve();
    deepEqual(calls, [['held', 'latest']]);
    setMessages([held('older'), held('latest', { parkedSeen: true })]);
    equal(cards()[1]!.querySelector('button'), null, 'once read, the note stays without the button');
    setMessages([held('latest', { parked: [{ toolUseId: 't', tool: 'Bash', kind: 'command', label: '', at: 1 }] })]);
    ok(cards()[0]!.textContent?.includes(t('parked.command')), 'a command with no known kind keeps the plain words');
  } finally {
    dispose(); root.remove(); api.parkedSeen = original;
  }
});

check('thread: a reply Faber was closed under says so, offers Continue on the newest one, and the person’s own Stop stays "Stopped."', async () => {
  const user = { id: 'u', role: 'user', text: 'go', at: 1 } as Message;
  const reply = (closed: boolean) => ({ id: 'reply', role: 'assistant', text: 'Partial', at: 2, status: 'stopped', vendor: 'claude', closed }) as Message;
  const before = api.continueClosed;
  const asked: string[][] = [];
  let followed = 0;
  api.continueClosed = async (id, turn) => { asked.push([id, turn]); };
  try {
    for (const area of ['chat', 'project'] as const) {
      // Attached, so the click reaches Solid's delegated handler.
      const host = document.createElement('div');
      document.body.append(host);
      const dispose = render(() => createComponent(Thread, { conversationId: 'c', area, messages: [user, reply(true)], from: 0, options: [], onBranch: () => {}, onFollow: () => { followed++; } }), host);
      try {
        ok(host.textContent!.includes(t('answer.closed')), area + ': the close is said');
        ok(!host.textContent!.includes(t('answer.stopped')), area + ': in place of "Stopped."');
        equal(host.textContent!.includes(t('answer.closedFiles')), area === 'project', area + ': the files line only in a project');
        const button = [...host.querySelectorAll('button')].find((b) => b.textContent === t('answer.closedContinue'));
        ok(button, area + ': the newest such reply offers Continue');
        button!.click();
        ok(button!.disabled, 'Continue disables before the engine answers');
        equal(button!.textContent, t('feedback.continuing'));
      } finally { dispose(); host.remove(); }
    }
    equal(followed, 2, 'the view goes along with the answer it asked for');
    deepEqual(asked, [['c', 'reply'], ['c', 'reply']], 'Continue names the conversation and the cut reply');
    // An older cut reply says it, without the button; the person's own Stop says "Stopped." as before.
    const later = [{ id: 'u2', role: 'user', text: 'more', at: 3 } as Message, { ...reply(false), id: 'reply2', at: 4 }];
    const host = document.createElement('div');
    const dispose = render(() => createComponent(Thread, { conversationId: 'c', messages: [user, reply(true), ...later], from: 0, options: [], onBranch: () => {} }), host);
    try {
      ok(host.textContent!.includes(t('answer.closed')));
      ok(![...host.querySelectorAll('button')].some((b) => b.textContent === t('answer.closedContinue')), 'no Continue once the reply is not the newest');
      ok(host.textContent!.includes(t('answer.stopped')), 'the person’s Stop is still said');
    } finally { dispose(); }
  } finally { api.continueClosed = before; }
});

check('thread: the answer area speaks plain words, never git, cache or CLI words', () => {
  // The engineering words each language used for these texts before (the locale audit of 2026-10-29).
  // Whole words only: "programa" holds "rama" and "cliquez" holds "cli".
  const words = (list: string) => new RegExp(`(^|[^\\p{L}])(${list})($|[^\\p{L}])`, 'iu');
  const jargon: Record<string, RegExp> = {
    en: words('branch|cache|CLI|session|assistant'),
    'pt-BR': words('galho|cache|CLI|sessão|assistente'),
    es: words('rama|caché|CLI|sesión|asistente'),
    fr: words('branche|cache|CLI|session|assistant'),
    de: words('Abzweig\\p{L}*|Cache|CLI|Sitzung|Assistent'),
  };
  ok(jargon.es!.test('Crear rama desde aquí') && !jargon.es!.test('el programa de la IA'), 'a word inside another word is not jargon');
  const keys = ['answer.branchHere', 'mine.sendBranch', 'answer.cacheWarm', 'answer.terminalHint', 'kit.details', 'kit.line', 'error.driverStopped', 'error.sessionLost', 'note.historyResent', 'ask.question.label', 'projects.chat.lead'] as const;
  for (const { code } of LANGUAGES) {
    for (const key of keys) {
      const text = templates(key, code).other;
      ok(!jargon[code]!.test(text), `${code} ${key} reads plainly: ${text}`);
    }
  }
});

check('thread: prepending a message never rewrites an existing answer', async () => {
  const messages: Message[] = Array.from({ length: 6 }, (_, i) => ({
    id: `retained-${i}`, role: i % 2 ? 'assistant' : 'user', text: `Unique message ${i}`, at: 1,
    ...(i % 2 ? { status: 'done' as const } : {}),
  }));
  const [page, setPage] = createSignal(messages.slice(2));
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Thread, {
    get messages() { return page(); }, from: 0, conversationId: 'retained', options: [], onBranch: () => {},
  }), root);
  const answer = root.querySelector('.ai')!;
  const mutations: MutationRecord[] = [];
  const observer = new MutationObserver((records) => mutations.push(...records));
  observer.observe(answer.querySelector('.md')!, { subtree: true, childList: true, characterData: true });
  try {
    setPage(messages.slice(1));
    await Promise.resolve();
    equal(root.querySelector('[data-message-index="2"]'), answer, 'the same logical answer keeps its row');
    equal(mutations.length, 0, 'an earlier message never makes an existing answer display another message temporarily');
  } finally { observer.disconnect(); dispose(); root.remove(); }
});

check('thread: offscreen prompt containment preserves the full action hit target', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;top:100px;left:300px;width:400px;z-index:9999';
  document.body.append(root);
  const dispose = render(() => createComponent(Thread, {
    messages: [{ id: 'prompt', role: 'user', text: 'A prompt with actions', at: 1 }],
    from: 0, conversationId: 'prompt', options: [], onBranch: () => {},
  }), root);
  try {
    const button = root.querySelector<HTMLButtonElement>('.mine-bar button')!;
    button.focus();
    await frames();
    const box = button.getBoundingClientRect();
    ok(document.elementsFromPoint((box.left + box.right) / 2, box.bottom - 1).some((node) => node === button || button.contains(node)),
      'native containment never clips the bottom of the focusable action');
  } finally { dispose(); root.remove(); }
});
check('thread: the files button of a project message never leaves the column', async () => {
  for (const width of [760, 597, 392]) {
    const root = document.createElement('div');
    root.className = 'col';
    root.style.cssText = `position:fixed;left:400px;top:100px;width:${width}px;z-index:9999`;
    document.body.append(root);
    const dispose = render(() => createComponent(Thread, {
      messages: [{ id: 'prompt', role: 'user', text: 'A question long enough to fill the whole bubble of the message, twice over', at: 1 }],
      from: 0, conversationId: 'prompt', options: [], onBranch: () => {}, onDeliveries: () => {},
    }), root);
    try {
      await frames();
      const bubble = root.querySelector('.mine .you')!.getBoundingClientRect();
      const bar = root.querySelector('.mine-bar')!.getBoundingClientRect();
      ok(bar.left >= root.getBoundingClientRect().left - 1, `${width}: the bar starts inside the column (${bar.left})`);
      ok(bar.right <= bubble.left + 1 || bar.top >= bubble.bottom - 1, `${width}: the bar stands beside the bubble or under it`);
      ok(bubble.width >= 290, `${width}: the bubble keeps a readable width (${bubble.width})`);
    } finally { dispose(); root.remove(); }
  }
});
check('thread: in a narrow reply the cost gives way and the time is read whole, on one line', async () => {
  const root = document.createElement('div');
  root.className = 'ai';
  root.style.cssText = 'position:fixed;left:0;top:100px;width:390px;z-index:9999';
  const icons = '<button class="iconbtn" style="width:28px" aria-label="x"></button>'.repeat(3);
  root.innerHTML = `<div class="actions"><span class="foot">Fertig · gerade aktualisiert</span>${icons}<button class="nudge">Nächstes Mal genauso</button><span class="when num"><time>10:35</time></span><span class="cost num">0,0006 US$</span></div>`;
  document.body.append(root);
  try {
    await frames();
    const middles = [...root.querySelectorAll('.when, .iconbtn')].map((el) => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; });
    ok(Math.max(...middles) - Math.min(...middles) <= 3, `nothing wraps: ${middles}`);
    for (const part of root.querySelectorAll<HTMLElement>('.when')) {
      ok(part.scrollWidth <= part.clientWidth && part.getBoundingClientRect().width >= part.firstChild!.textContent!.length * 4,
        `${part.className} is read whole (${part.getBoundingClientRect().width})`);
      ok(part.getBoundingClientRect().right <= root.getBoundingClientRect().right + 1, `${part.className} stays inside the reply`);
    }
  } finally { root.remove(); }
});
check('thread: skipped action glyphs reveal on keyboard focus and keep both exit fades', async () => {
  const motion = document.documentElement.dataset.motion;
  document.documentElement.dataset.motion = 'full';
  try {
    for (const role of ['mine', 'ai']) for (const kind of ['swap', 'i']) {
      const root = document.createElement('div');
      root.className = role;
      root.style.cssText = 'position:fixed;top:100px;left:300px;width:400px;z-index:9999;--dur-fast:100ms;--dur-feedback-max:150ms';
      const icon = '<svg class="i" width="14" height="14"></svg>';
      root.innerHTML = `<div class="${role === 'mine' ? 'bar mine-bar' : 'actions'}"><button class="iconbtn" aria-label="Copy">${kind === 'swap' ? `<span class="swap">${icon}${icon}</span>` : icon}</button></div>`;
      document.body.append(root);
      try {
        const button = root.querySelector('button')!;
        const glyph = button.firstElementChild!;
        const bar = role === 'mine' ? button.parentElement! : button;
        const visible = kind === 'swap' ? 'grid' : 'block';
        const touch = matchMedia('(hover: none)').matches;
        const focusState = () => `${role}/${kind}: document.hasFocus()=${document.hasFocus()}, :focus-within=${root.matches(':focus-within')}`;
        equal(getComputedStyle(button).contentVisibility, 'visible', 'the button itself never skips focus or hit testing');
        equal(getComputedStyle(glyph).display, visible, 'the glyph keeps its layout while hidden');
        equal(getComputedStyle(glyph).visibility, touch ? 'visible' : 'hidden', `the hover-free glyph starts hidden (${focusState()})`);
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
        button.focus({ preventScroll: true });
        const hasFocus = document.hasFocus();
        const focusStyles = hasFocus || root.matches(':focus-within');
        ok(document.activeElement === button, `focus reaches the keyboard target (${focusState()})`);
        if (focusStyles) {
          ok(root.matches(':focus-within'), `the row matches keyboard focus (${focusState()})`);
          ok(getComputedStyle(glyph).visibility === 'visible', `focus reveals the glyph before the animation clock advances (${focusState()})`);
        }
        if (!touch) {
          // Hidden WebKit can set activeElement without :focus-within; checking the rule also covers that inactive path.
          const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules])
            .flatMap((rule) => rule instanceof CSSMediaRule ? [...rule.cssRules] : [rule])
            .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
          ok(rules.some((rule) => rule.selectorText.includes(':focus-within')
            && glyph.matches(rule.selectorText.replaceAll(':focus-within', ':is(*)'))
            && rule.style.visibility === 'visible' && rule.style.transitionDuration === '0s'),
          `the glyph has an immediate keyboard focus reveal rule (${focusState()})`);
        }
        await frames();
        ok(document.activeElement === button, `the skipped glyph keeps its keyboard target (${focusState()})`);
        equal(getComputedStyle(glyph).display, visible);
        if (focusStyles) ok(getComputedStyle(glyph).visibility === 'visible', `keyboard focus reveals the glyph (${focusState()})`);
        for (const animation of root.getAnimations({ subtree: true })) animation.finish();
        button.blur();
        void getComputedStyle(glyph).visibility;
        if (!touch) {
          equal(getComputedStyle(glyph).transitionProperty, 'visibility');
          equal(getComputedStyle(bar).transitionProperty, 'opacity');
          ok(parseFloat(getComputedStyle(glyph).transitionDuration) > 0, 'the glyph keeps a nonzero exit fade without window focus');
          equal(getComputedStyle(glyph).transitionDuration, getComputedStyle(bar).transitionDuration, 'glyph visibility and opacity keep equal exit durations');
        }
        if (!touch && focusStyles) {
          const exit = glyph.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === 'visibility');
          const fade = bar.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
          ok(exit && fade, `${role} keeps both glyph visibility and opacity transitions (${focusState()})`);
          equal(exit.effect!.getComputedTiming().duration, fade.effect!.getComputedTiming().duration);
          exit.pause(); exit.currentTime = 50;
          equal(getComputedStyle(glyph).display, visible, 'the glyph survives halfway through the fade');
          equal(getComputedStyle(glyph).visibility, 'visible', 'the glyph stays visible halfway through the fade');
          exit.finish();
        }
        equal(getComputedStyle(glyph).display, visible);
        equal(getComputedStyle(glyph).visibility, touch ? 'visible' : 'hidden', `the glyph returns to its resting visibility (${focusState()})`);
      } finally { root.remove(); }
    }
  } finally {
    if (motion === undefined) delete document.documentElement.dataset.motion;
    else document.documentElement.dataset.motion = motion;
  }
});
check('thread: following the tail writes only when the scroll position changes', () => {
  const thread = document.createElement('div');
  let top = 400, writes = 0;
  Object.defineProperties(thread, {
    scrollHeight: { value: 500 }, clientHeight: { value: 100 },
    scrollTop: { get: () => top, set: (value: number) => { top = value; writes++; } },
  });
  followTail(thread);
  equal(writes, 0);
  top = 20;
  followTail(thread);
  equal(top, 400);
  equal(writes, 1);
  followTail(thread);
  equal(writes, 1);
});

check('a delegated conversation can be stopped without opening it or stopping its parent', async () => {
  const root = document.body.appendChild(document.createElement('div'));
  const stopped: string[] = [];
  const opened: string[] = [];
  const original = api.interrupt;
  api.interrupt = async (id) => { stopped.push(id); };
  const dispose = render(() => createComponent(ChildCard, {
    child: { id: 'child', title: 'Docs', area: 'project', updatedAt: 1, childState: 'working' },
    onOpen: (row) => opened.push(row.id),
  }), root);
  try {
    root.querySelector<HTMLButtonElement>('.child-stop')!.click();
    await Promise.resolve();
    deepEqual(stopped, ['child']);
    deepEqual(opened, []);
    root.querySelector<HTMLButtonElement>('.child-conversation')!.click();
    deepEqual(opened, ['child']);
  } finally {
    dispose();
    root.remove();
    api.interrupt = original;
  }
});

check('thread: a screen reader hears once that the reply is ready, stopped or failed, from one status that stays', async () => {
  const user = (id: string): Message => ({ id, role: 'user', text: 'go', at: 1 });
  const reply = (id: string, over: Partial<Message> = {}): Message => ({ id, role: 'assistant', text: '', at: 2, status: 'streaming', vendor: 'claude', ...over });
  const [messages, setMessages] = createSignal<Message[]>([user('u0'), reply('a0', { status: 'done', text: 'Old answer' })]);
  const [conversation, setConversation] = createSignal('said');
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Thread, { get messages() { return messages(); }, get conversationId() { return conversation(); }, from: 0, options: [], onBranch: () => {} }), root);
  try {
    const status = root.querySelector('.reply-said')!;
    ok(status, 'the status is there before anything runs');
    equal(status.getAttribute('role'), 'status');
    equal(status.textContent, '', 'an answer that was already there is not announced');
    const ends = [['done', 'answer.said.ready'], ['stopped', 'answer.said.stopped'], ['error', 'answer.said.failed'], ['done', 'answer.said.ready']] as const;
    for (const [at, [end, words]] of ends.entries()) {
      const before = messages();
      setMessages([...before, user(`u${at + 1}`), reply(`a${at + 1}`)]);
      await frames();
      equal(status.textContent, '', `${end}: a reply at work says nothing here`);
      setMessages([...before, user(`u${at + 1}`), reply(`a${at + 1}`, { text: 'A long streamed answer that is never read out' })]);
      await frames();
      equal(status.textContent, '', `${end}: the streamed words are not announced`);
      setMessages([...before, user(`u${at + 1}`), reply(`a${at + 1}`, { status: end, text: 'A long streamed answer that is never read out' })]);
      await frames();
      ok(root.querySelector('.reply-said') === status, 'the same node speaks');
      equal(status.textContent, t(words));
    }
    // A waiting message starts its reply in the same update that ends the one before it.
    setMessages([user('q'), reply('b1')]);
    await frames();
    setMessages([user('q'), reply('b1', { status: 'done' }), user('q2'), reply('b2')]);
    await frames();
    equal(status.textContent, t('answer.said.ready'));
    const spoken = status.firstChild;
    setMessages([user('q'), reply('b1', { status: 'done' }), user('q2'), reply('b2', { status: 'done' })]);
    await frames();
    ok(status.firstChild !== spoken, 'the second ending is spoken too, though its words are the same');
    setConversation('another');
    setMessages([user('z'), reply('c1', { status: 'done' })]);
    await frames();
    equal(status.textContent, '', 'opening another conversation says nothing');
  } finally { dispose(); root.remove(); }
});

check('thread: a focused Stop button that goes away hands the keyboard to the message field', async () => {
  const [busy, setBusy] = createSignal(true);
  const [stopping, setStopping] = createSignal(false);
  const [helpers, setHelpers] = createSignal(0);
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, get busy() { return busy(); }, get stopping() { return stopping(); },
    get helpers() { return helpers(); }, placeholder: '', onChoice: () => {}, onSend: () => {}, onStop: () => setStopping(true), onWarm: () => {}, onPause: () => {},
  }), root);
  const field = () => root.querySelector('textarea');
  const stop = () => root.querySelector<HTMLButtonElement>('button.send.stop')!;
  const reset = async () => { setBusy(false); setStopping(false); setHelpers(0); await frames(); setBusy(true); await frames(); };
  try {
    await frames();
    stop().focus();
    stop().click();
    await frames();
    ok(document.activeElement === field(), 'pressed: the disabled button does not drop focus on the page');
    await reset();
    stop().focus();
    setBusy(false);
    await frames();
    ok(document.activeElement === field(), 'the reply ended under the focused button');
    await reset();
    setHelpers(2);
    stop().focus();
    stop().click();
    await frames();
    [...root.querySelectorAll<HTMLButtonElement>('.stop-ask button')].find((b) => b.textContent === t('composer.stopAll'))!.click();
    await frames();
    ok(document.activeElement === field(), 'Stop all lands in the field too');
    await reset();
    const attach = root.querySelector<HTMLButtonElement>(`button[aria-label="${t('composer.attach')}"]`)!;
    attach.focus();
    setBusy(false);
    await frames();
    ok(document.activeElement === attach, 'focus somewhere else is never taken');
  } finally { dispose(); root.remove(); }
});

check('thread: every sent message is an article named for the person, still reachable by keyboard', () => {
  const root = document.createElement('div');
  const messages: Message[] = [{ id: 'u1', role: 'user', text: 'first', at: 1 }, { id: 'a1', role: 'assistant', text: 'answer', at: 2, status: 'done' }, { id: 'u2', role: 'user', text: 'second', at: 3 }];
  const dispose = render(() => createComponent(Thread, { messages, from: 0, conversationId: 'named', options: [], onBranch: () => {} }), root);
  try {
    const sent = [...root.querySelectorAll<HTMLElement>('.mine')];
    equal(sent.length, 2);
    for (const message of sent) {
      equal(message.getAttribute('role'), 'article');
      equal(message.getAttribute('aria-label'), t('mine.label'));
      equal(message.tabIndex, 0);
    }
  } finally { dispose(); }
});

check('thread: Save, Show, Open in terminal and a link that fail say why, over whatever is on screen', async () => {
  const before = { open: api.open, setClock: api.setClock, setShellTexts: api.setShellTexts, saveFile: api.saveFile, showFile: api.showFile, openTerminal: api.openTerminal, openLink: api.openLink };
  const place = localStorage.getItem('faber.place');
  const convo = { id: 'refused-clicks', title: 'Budget', area: 'chat', sessions: {}, createdAt: 0, updatedAt: 1, queued: [], messages: [
    { id: 'q', role: 'user', text: 'Make the budget', at: 0 },
    { id: 'a', role: 'assistant', text: 'Done. See [the source](https://example.com/budget).', at: 1, status: 'done', vendor: 'claude', files: [{ path: 'budget.csv', size: 2048 }] },
  ] } as unknown as Conversation;
  const effects = { ambient: false, texture: false, glow: false };
  const initial = {
    vendors: ['claude'], models: [], quotas: [], usage: [], projects: [], version: '0.0.0', running: { revision: 0, items: [] },
    conversations: [{ id: convo.id, title: convo.title, area: 'chat', updatedAt: 1 }],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    look: { vars: themes.css.base, scheme: 'dark', motion: 'none', effects, checks: [], notices: [],
      appearance: { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects } },
  } as unknown as AppState;
  const refuse = (key: string) => async () => { throw key; };
  let saved: () => Promise<boolean> = refuse('error.file.save');
  Object.assign(api, { open: async () => convo, setClock: async () => {}, setShellTexts: async () => {}, saveFile: () => saved(),
    showFile: refuse('error.file.show'), openTerminal: refuse('error.terminal.open'), openLink: refuse('error.link.open') });
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id: convo.id }));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0';
  root.dataset.motion = 'none';
  for (const [name, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${name}`, value);
  document.body.append(root);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
  const said = () => [...root.querySelectorAll<HTMLElement>('[role=alert]')];
  const viewer = document.createElement('div');
  viewer.className = 'viewer';
  try {
    await settle();
    const file = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('.file .btn')].find((b) => b.textContent!.trim() === label)!;
    const cases = [
      [file(t('files.save')), 'error.file.save'],
      [file(t('files.show')), 'error.file.show'],
      [root.querySelector<HTMLElement>(`button[aria-label="${t('answer.terminal')}"]`)!, 'error.terminal.open'],
      [root.querySelector<HTMLElement>('.md a[href^="https://example.com"]')!, 'error.link.open'],
    ] as const;
    for (const [target, key] of cases) {
      ok(target, `${key}: its control is on screen`);
      target.click(); await settle();
      equal(said().length, 1, `${key}: one alert`);
      ok(said()[0]!.textContent!.includes(t(key)), `${key}: the reason is written, got ${said()[0]!.textContent}`);
    }
    // The picture viewer covers the window and holds a link of its own: the reason is drawn over it.
    root.append(viewer);
    const box = said()[0]!.getBoundingClientRect();
    ok(said()[0]!.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)), 'the reason stays over the picture viewer');
    viewer.remove();
    saved = async () => false;
    file(t('files.save')).click(); await settle();
    equal(said().length, 0, 'a save dialog the person closes is quiet, and an old reason does not stay beside it');
  } finally {
    viewer.remove(); dispose(); root.remove(); Object.assign(api, before);
    if (place === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', place);
  }
});
