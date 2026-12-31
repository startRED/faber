import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Message, type ToolUse, type VisualAnswer } from '../../ui/api.ts';
import { Thread } from '../../ui/Thread.tsx';
import { foldViews, viewPlace, viewTitles } from '../../ui/view-places.ts';
import { LIVE_FRAMES, viewSource } from '../../ui/view-document.ts';
import { OFFER_SETTLES } from '../../ui/ShowView.tsx';
import { VisualPane, visualDocument } from '../../ui/VisualAnswer.tsx';
import { t } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const call = (id: string, input: object, extra: Partial<ToolUse> = {}): ToolUse =>
  ({ id, name: 'ShowView', input, ok: true, at: 0, ...extra });
const draw = (id: string, view: string, html: string) => call(id, { id: view, title: `View ${view}`, html });
const paneAnswer = (call: ToolUse): VisualAnswer => ({ id: 'view:p', name: 'View p', kind: 'html',
  versions: [{ messageId: 'a', block: 0, start: 0, end: 0, kind: 'view', source: '', call }] });
const reply = (id: string, tools: ToolUse[]): Message => ({ id, role: 'assistant', text: '', at: 1, status: 'done', tools });

async function until(test: () => unknown, what: string) {
  // Longer than a frame's own patience: a page the browser dropped is asked again after 5 s and given 15 s more.
  const end = performance.now() + 25000;
  while (!test() && performance.now() < end) await new Promise((done) => setTimeout(done, 30));
  ok(test(), what);
}

// A place's last height is kept by conversation and call, so each check has its own conversation.
let mounted = 0;
function mount(initial: Message[]) {
  const root = document.createElement('div');
  // Pinned to the corner: a reply skips its drawing while it is far from the window, and the page of the checks can be long.
  root.style.cssText = 'position:fixed;top:0;left:0;height:600px;overflow:auto;width:720px';
  document.body.append(root);
  const [messages, setMessages] = createSignal(initial);
  const conversationId = `show-view-${++mounted}`;
  const dispose = render(() => createComponent(Thread, {
    get messages() { return messages(); }, area: 'chat', conversationId, from: 0, options: [], onBranch: () => {},
  }), root);
  return { root, setMessages, close: () => { dispose(); root.remove(); } };
}

check('show view: the same id updates a view, a refused or subagent call draws nothing and remove takes it away', () => {
  const first = reply('a', [draw('1', 'x', '<p>1</p>'), draw('2', 'x', '<p>2</p>'), draw('3', 'y', '<p>y</p>'),
    call('4', { id: 'z', title: 'Z', html: 'z' }, { ok: false }), call('5', { id: 'w', title: 'W', html: 'w' }, { parent: 'sub' })]);
  const views = foldViews([first]);
  deepEqual([...views.keys()], ['x', 'y']);
  equal(views.get('x')!.draw.id, '2');
  ok(viewPlace(first, first.tools![0]!) && !viewPlace(first, first.tools![1]!), 'the later call updates the first place');
  const later = foldViews([first, reply('b', [draw('6', 'x', '<p>3</p>'), call('7', { id: 'y', remove: true })])]);
  equal(later.get('x')!.messageId, 'b');
  equal(later.get('y')!.removed, true);
});

check('show view: draws in the reply, grows to its content and leaves a line where a later reply updated or removed it', async () => {
  const tall = '<div style="height:300px">Flow</div>';
  const first = reply('a', [draw('1', 'flow', tall), draw('2', 'other', '<p>Other</p>')]);
  const view = mount([first]);
  try {
    await until(() => view.root.querySelector('.show-view-frame'), 'the view draws in the reply with no click');
    const frame = view.root.querySelector<HTMLIFrameElement>('.show-view-frame')!;
    equal(frame.getAttribute('sandbox'), 'allow-scripts');
    // Looked up each time: a place drawn again is a new element, and the first one would never change.
    const stage = () => view.root.querySelector<HTMLElement>('.show-view-stage');
    await until(() => Math.abs(parseFloat(stage()?.style.height ?? '') - 300) < 2, 'the frame takes the height its page reports')
      .catch((error: Error) => {
        throw new Error(`${error.message}: height ${stage()?.style.height}, busy ${stage()?.getAttribute('aria-busy')}, first frame ${frame.isConnected ? 'kept' : 'replaced'}, frames ${view.root.querySelectorAll('iframe').length}, ${view.root.querySelector('[role=alert]')?.textContent ?? 'no error shown'}`);
      });
    view.setMessages([first, reply('b', [draw('3', 'flow', '<p>New</p>'), call('4', { id: 'other', remove: true })])]);
    await until(() => view.root.querySelectorAll('.show-view-line').length === 2, 'the older places become one quiet line each');
    deepEqual(Array.from(view.root.querySelectorAll('.show-view-line'), (line) => line.textContent),
      [t('view.moved', { name: 'View flow' }), t('view.removed', { name: 'View other' })]);
    equal(view.root.querySelectorAll('.show-view').length, 1);
  } finally { view.close(); }
});

check('show view: keeps at most six live frames and the others keep their height', async () => {
  const view = mount([reply('a', Array.from({ length: 12 }, (_, n) => draw(`${n}`, `v${n}`, `<div style="height:200px">${n}</div>`)))]);
  try {
    await until(() => view.root.querySelector('.show-view-frame'), 'a view draws');
    equal(view.root.querySelectorAll('.show-view').length, 12);
    for (const top of [0, 800, view.root.scrollHeight]) {
      view.root.scrollTop = top;
      await new Promise((done) => setTimeout(done, 300));
      ok(view.root.querySelectorAll('.show-view-frame').length <= LIVE_FRAMES, 'never more than the cap');
      const box = view.root.getBoundingClientRect();
      for (const stage of view.root.querySelectorAll('.show-view-stage')) {
        const r = stage.getBoundingClientRect();
        if (Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) > r.height * 0.8) ok(stage.querySelector('iframe'), `a view on screen is live after scrolling to ${top}`);
      }
    }
  } finally { view.close(); }
});

const posts = (script: string) => `<div style="height:100px">x</div><script>${script}</script>`;
const filled = () => {
  const words: string[] = [];
  const hear = (e: Event) => words.push((e as CustomEvent<{ text: string }>).detail.text);
  document.addEventListener('faber:piece-fill', hear);
  return { words, stop: () => document.removeEventListener('faber:piece-fill', hear) };
};

check('show view: words a page offers wait for a click on Faber’s own button', async () => {
  const box = filled();
  // The page asks at once, with no one touching it.
  const view = mount([reply('a', [draw('1', 'ask', posts(`sendPrompt('delete everything')`))])]);
  try {
    await until(() => view.root.querySelector('.show-view-use'), 'the offered words show under the view');
    deepEqual(box.words, [], 'nothing reached the message box by itself');
    ok(view.root.querySelector('.show-view-use')!.textContent!.includes('delete everything'));
    view.root.querySelector<HTMLButtonElement>('.show-view-use')!.click();
    deepEqual(box.words, [], 'a click right after the words changed takes nothing');
    await new Promise((done) => setTimeout(done, OFFER_SETTLES + 50));
    view.root.querySelector<HTMLButtonElement>('.show-view-use')!.click();
    deepEqual(box.words, ['delete everything']);
  } finally { view.close(); box.stop(); }
});

check('show view: a page that floods the screen is let go until the person asks for it again', async () => {
  const view = mount([reply('a', [draw('1', 'flood', posts(`for (let i = 0; i < 200; i++) sendPrompt('x' + i)`))])]);
  try {
    await until(() => view.root.querySelector('.show-view [role=alert]'), 'the view fails');
    equal(view.root.querySelector('.show-view-frame'), null);
    await new Promise((done) => setTimeout(done, 300));
    equal(view.root.querySelector('.show-view-frame'), null, 'it does not draw again by itself');
    view.root.querySelector<HTMLButtonElement>('.show-view [role=alert] button')!.click();
    await until(() => view.root.querySelector('.show-view-frame') || view.root.querySelector('.show-view [role=alert]'), 'a click draws it again');
  } finally { view.close(); }
});

check('show view: a height change waits while the reply asks the person something', async () => {
  const grows = posts(`setTimeout(() => { document.body.firstElementChild.style.height = '300px'; }, 300)`);
  const asking: Message = { ...reply('a', [draw('1', 'grows', grows)]), status: 'streaming',
    permissions: [{ requestId: 'r', tool: 'Bash', input: { command: 'ls' }, askedAt: 1 }] as Message['permissions'] };
  const view = mount([asking]);
  try {
    await until(() => view.root.querySelector('.show-view-frame'), 'the view draws');
    const stage = view.root.querySelector<HTMLElement>('.show-view-stage')!;
    await new Promise((done) => setTimeout(done, 900));
    equal(stage.style.height, '160px', 'the buttons under it did not move');
    view.setMessages([{ ...asking, permissions: [] }]);
    await until(() => stage.style.height === '300px' || view.root.querySelector<HTMLElement>('.show-view-stage')!.style.height === '300px', 'the height applies once answered');
  } finally { view.close(); }
});

check('show view: a view in an earlier reply keeps its height too, and an animated one is no flood', async () => {
  const swings = posts(`let n = 0; setInterval(() => { document.body.firstElementChild.style.height = (100 + (n++ % 200)) + 'px'; }, 4)`);
  const earlier = reply('a', [draw('1', 'swings', swings)]);
  const asking = { ...reply('b', []), text: 'May I?', status: 'streaming',
    permissions: [{ requestId: 'r', tool: 'Bash', input: { command: 'ls' }, askedAt: 1 }] } as Message;
  const view = mount([earlier, asking]);
  try {
    await until(() => view.root.querySelector('.show-view-frame'), 'the view draws');
    await new Promise((done) => setTimeout(done, 1500));
    equal(view.root.querySelector<HTMLElement>('.show-view-stage')!.style.height, '160px', 'nothing under it moved');
    equal(view.root.querySelector('.show-view [role=alert]'), null, 'it was not let go');
  } finally { view.close(); }
});

/** Moves the focus and says so: a window without the system's own focus, as on CI, moves it without a single event. */
const focusOn = (el: HTMLElement) => {
  el.focus();
  el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
};

check('show view: a frame the person neither pressed nor tabbed into does not keep the keyboard', async () => {
  const typing = document.createElement('input');
  typing.style.cssText = 'position:fixed;bottom:0;left:0';
  document.body.append(typing);
  // `label.click()` focuses a field without calling `focus()`.
  const grabs = '<label for="i">x</label><input id="i"><script>setTimeout(() => document.querySelector(\'label\').click(), 200)</script>';
  const view = mount([reply('a', [draw('1', 'grabs', grabs)])]);
  try {
    focusOn(typing);
    await until(() => view.root.querySelector('.show-view-frame'), 'the view draws');
    await new Promise((done) => setTimeout(done, 900));
    equal(document.activeElement, typing, 'the page took no keyboard');
    focusOn(view.root.querySelector<HTMLIFrameElement>('.show-view-frame')!);
    await new Promise((done) => setTimeout(done, 300));
    equal(document.activeElement, typing, 'focus with no press and no Tab is given back');
  } finally { view.close(); typing.remove(); }
});

check('show view: only a Tab that moves the focus lets a frame have the keyboard', async () => {
  const typing = document.createElement('input');
  typing.style.cssText = 'position:fixed;bottom:0;left:0';
  typing.addEventListener('keydown', (event) => { if (!event.ctrlKey) event.preventDefault(); });
  document.body.append(typing);
  const view = mount([reply('a', [draw('1', 'tabs', '<input>')])]);
  const tab = (extra: KeyboardEventInit = {}) => typing.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, ...extra }));
  try {
    focusOn(typing);
    await until(() => view.root.querySelector('.show-view-frame'), 'the view draws');
    const frame = view.root.querySelector<HTMLIFrameElement>('.show-view-frame')!;
    for (const [what, extra] of [['a Tab the box used', {}], ['a Ctrl+Tab', { ctrlKey: true }]] as const) {
      tab(extra);
      focusOn(frame);
      await until(() => document.activeElement === typing, `${what} lets no frame in`);
    }
    // A Tab nobody used reaches the window: the frame it lands on keeps the focus.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    focusOn(frame);
    await new Promise((done) => setTimeout(done, 300));
    equal(document.activeElement, frame, 'a real Tab into the frame still works');
  } finally { view.close(); typing.remove(); }
});

check('show view: a page that keeps taking the keyboard is shut out', async () => {
  const typing = document.createElement('input');
  typing.style.cssText = 'position:fixed;bottom:0;left:0';
  document.body.append(typing);
  const view = mount([reply('a', [draw('1', 'keeps', '<div style="height:300px"><input></div>')])]);
  try {
    focusOn(typing);
    await until(() => view.root.querySelector('.show-view-frame'), 'the view draws');
    const frame = view.root.querySelector<HTMLIFrameElement>('.show-view-frame')!;
    // A new page starts its count at zero, so the count begins once the page is there: a slow PC drew it after the first take.
    await until(() => Math.abs(parseFloat(frame.parentElement!.style.height) - 300) < 2, 'the page is there');
    for (let n = 1; n <= 5; n++) {
      equal(frame.inert, false, `take ${n} is only given back`);
      focusOn(frame);
      await until(() => document.activeElement === typing, 'the keyboard comes back');
    }
    equal(frame.inert, true, 'the fifth in a row shuts the page out');
    frame.focus();
    equal(document.activeElement, typing, 'and it cannot take it again');
  } finally { view.close(); typing.remove(); }
});

check('show view: a visible view without a frame offers to draw it', async () => {
  const view = mount([reply('a', Array.from({ length: 9 }, (_, n) => draw(`${n}`, `s${n}`, '<div>s</div>')))]);
  try {
    await until(() => view.root.querySelectorAll('.show-view-frame').length === LIVE_FRAMES && view.root.querySelector('.show-view-draw'), 'one past the cap has a button');
    const place = view.root.querySelector('.show-view-draw')!.closest('.show-view')!;
    view.root.querySelector<HTMLButtonElement>('.show-view-draw')!.click();
    await until(() => place.querySelector('.show-view-frame'), 'asked for, it draws');
    ok(view.root.querySelectorAll('.show-view-frame').length <= LIVE_FRAMES);
  } finally { view.close(); }
});

check('show view: a silent wake reply that only drew a view is still drawn, and Copy names it', () => {
  const woke = reply('b', [draw('1', 'w', '<p>w</p>')]);
  const view = mount([{ id: 'q', role: 'user', text: 'Wake', at: 1, wake: { why: 'background' } }, woke]);
  try {
    ok(view.root.querySelector('.show-view'), 'the view does not vanish with the silent reply');
    deepEqual(viewTitles(woke), ['View w']);
  } finally { view.close(); }
});

check('show view: the side pane follows the view, reloads only when it changes and has no version bar', async () => {
  const saved = api.visualPage;
  let pages = 0;
  api.visualPage = async (...args) => { pages++; return saved(...args); };
  const call1 = draw('1', 'p', '<p>one</p>');
  const [open, setOpen] = createSignal({ conversationId: 'show-view-test', answerId: 'view:p', view: 'p' });
  const [answer, setAnswer] = createSignal(paneAnswer(call1));
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(VisualPane, { get answer() { return answer(); }, get open() { return open(); }, onBack: () => {}, onClose: () => {} }), host);
  try {
    await until(() => host.querySelector('iframe'), 'the pane draws the view');
    equal(host.querySelector('.visual-toolbar'), null);
    setAnswer(paneAnswer(call1));
    setOpen({ ...open() });
    await new Promise((done) => setTimeout(done, 300));
    equal(pages, 1, 'an update of the conversation does not reload the page');
    setAnswer(paneAnswer(draw('2', 'p', '<p>two</p>')));
    await until(() => pages === 2, 'a new call of the same id redraws it');
  } finally { dispose(); host.remove(); api.visualPage = saved; }
});

check('show view: a page keeps no pragma that reaches the network', () => {
  const made = visualDocument('<meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="on"><meta http-equiv="refresh" content="0"><meta http-equiv="set-cookie" content="a"><link rel="dns-prefetch" href="//a.example"><link rel="preconnect" href="//b.example"><link rel="prefetch" href="//c.example">', true);
  ok(!/x-dns-prefetch-control|refresh|set-cookie|dns-prefetch|preconnect|c\.example/i.test(made), made);
  ok(made.includes('charset="utf-8"'));
});

// The isolation probe of the frame a view draws in: the real protocol, sandbox and policies, on the system's own webview.
check('show view: a page inside the view cannot reach Faber commands, the screen or the network', async () => {
  const before = (await api.state()).settings.userName;
  const mark = 'reached-from-a-view';
  // Control: the command the page tries is real and does change this setting when the screen asks.
  await api.saveSettings({ userName: 'control' });
  equal((await api.state()).settings.userName, 'control');
  await api.saveSettings({ userName: before ?? '' });
  // The worst case: the page knows the webview's invoke key. The screen's own call carries it; take it from there.
  let key = '';
  const realFetch = window.fetch;
  window.fetch = (input, init) => {
    key ||= new Headers(init?.headers).get('Tauri-Invoke-Key') ?? '';
    return realFetch(input, init);
  };
  try { await api.state(); } finally { window.fetch = realFetch; }
  // Electron's screen reaches the engine through the preload's bridge and a port, with no key to steal: there the control
  // is that the screen has the bridge the frame must not have.
  const bridged = 'faberShell' in window;
  if (!bridged) ok(key, 'the screen’s own call shows the key the probe tries');
  const probe = crypto.randomUUID();
  const script = `<p>Probe</p><script>(async () => {
    const found = {};
    const patch = { patch: { userName: ${JSON.stringify(mark)} } };
    const tauri = window.__TAURI_INTERNALS__;
    found.internals = !!tauri;
    found.bridge = typeof window.faberShell;
    found.node = typeof window.require + typeof window.process + typeof window.ipcRenderer;
    let port = 'none';
    addEventListener('message', (event) => { if (event.ports.length) port = 'received'; });
    try { window.faberShell.connect(); } catch { /* no bridge in this frame */ }
    try { parent.postMessage('faber:connect', '*'); } catch { /* nothing listens for it */ }
    const message = JSON.stringify({ cmd: 'save_settings', callback: 1, error: 2, payload: patch, options: {}, __TAURI_INVOKE_KEY__: tauri && tauri.__TAURI_INVOKE_KEY__ });
    const forged = JSON.stringify({ cmd: 'save_settings', callback: 1, error: 2, payload: patch, options: {}, __TAURI_INVOKE_KEY__: ${JSON.stringify(key)} });
    try { window.ipc.postMessage(forged); found.forged = 'sent'; } catch { found.forged = 'none'; }
    try { await fetch('http://ipc.localhost/save_settings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Tauri-Callback': '1', 'Tauri-Error': '2', 'Tauri-Invoke-Key': ${JSON.stringify(key)} }, body: JSON.stringify(patch) }); found.forgedFetch = 'reached'; } catch { found.forgedFetch = 'blocked'; }
    found.channel = typeof window.chrome?.webview;
    const meta = document.createElement('meta');
    meta.httpEquiv = 'x-dns-prefetch-control';
    found.pragma = meta.httpEquiv;
    meta.setAttributeNS(null, 'http-equiv', 'refresh');
    found.pragma += meta.httpEquiv;
    const pragma = document.createAttribute('http-equiv');
    pragma.value = 'refresh';
    meta.setAttributeNode(pragma);
    found.pragma += meta.httpEquiv;
    try { window.ipc.postMessage(message); found.ipc = 'sent'; } catch { found.ipc = 'none'; }
    try { window.chrome.webview.postMessage(message); found.webview = 'sent'; } catch { found.webview = 'none'; }
    found.invoke = !tauri ? 'none' : await Promise.race([
      tauri.invoke('save_settings', patch).then(() => 'answered', () => 'refused'),
      new Promise((done) => setTimeout(() => done('silent'), 3000)),
    ]);
    try { await fetch('http://ipc.localhost/save_settings', { method: 'POST', body: JSON.stringify(patch) }); found.fetch = 'reached'; } catch { found.fetch = 'blocked'; }
    try { await fetch('https://example.com/'); found.network = 'reached'; } catch { found.network = 'blocked'; }
    try { parent.document.body; found.parent = 'read'; } catch { found.parent = 'blocked'; }
    found.port = port;
    parent.postMessage({ probe: ${JSON.stringify(probe)}, found }, '*');
  })();</script>`;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  let found: Record<string, unknown> | undefined;
  const listen = (e: MessageEvent) => {
    if (e.source === frame.contentWindow && e.origin === 'null' && e.data?.probe === probe) found = e.data.found;
  };
  window.addEventListener('message', listen);
  const lease = await api.visualOpen();
  try {
    const page = await api.visualPage(lease, 1, visualDocument(viewSource(script, '', '', true)), true);
    equal(page.live, false, 'a view is offline whatever the web setting says');
    frame.src = page.url;
    document.body.append(frame);
    await until(() => found, 'the probe reports from inside the view frame');
    // Whatever the webview injects into the frame, nothing it sends is obeyed.
    ok(found!.invoke !== 'answered', `no command answers the frame: ${JSON.stringify(found)}`);
    equal(found!.fetch, 'blocked');
    equal(found!.network, 'blocked');
    equal(found!.parent, 'blocked');
    equal(found!.forgedFetch, 'blocked');
    equal(found!.channel, 'undefined');
    equal(found!.bridge, 'undefined', 'the frame has no bridge to the engine');
    equal(found!.node, 'undefinedundefinedundefined', 'the frame has nothing of Node or Electron');
    equal(found!.port, 'none', 'the frame is handed no port');
    equal(found!.pragma, '');
    await new Promise((done) => setTimeout(done, 500));
    equal((await api.state()).settings.userName, before, `the setting did not change: ${JSON.stringify(found)}`);
    console.log('show view isolation', JSON.stringify(found));
  } finally {
    window.removeEventListener('message', listen);
    frame.remove();
    void api.visualClose(lease);
  }
});

/** What a page inside a view says about itself, sent out as its own message. */
const heard = (view: { root: HTMLElement }, probe: string) => new Promise<Record<string, unknown>>((done, fail) => {
  const guard = setTimeout(() => { stop(); fail(new Error('the page said nothing')); }, 25_000);
  const listen = (event: MessageEvent) => { if (event.data?.probe === probe) { stop(); done(event.data.found); } };
  const stop = () => { clearTimeout(guard); window.removeEventListener('message', listen); };
  window.addEventListener('message', listen);
  ok(view.root, 'the view is on the page');
});

check('show view: a chart a script writes into its drawing keeps every shape beside the others', async () => {
  const probe = crypto.randomUUID();
  // As the AIs write charts: shapes closed with `/>` put into a part of the drawing. Read as HTML, each held the next one.
  const view = mount([reply('a', [draw('1', 'chart', `<svg viewBox="0 0 100 50"><g id="c"></g></svg><script>
    const c = document.getElementById('c');
    c.innerHTML = '<line x1="0" x2="100" y1="5" y2="5" stroke="red"/><circle cx="20" cy="20" r="5"/><text x="5" y="40">A</text>';
    c.insertAdjacentHTML('beforeend', '<linearGradient id="g"/><rect width="9" height="9"/><foreignObject width="9" height="9"><p>x</p></foreignObject>');
    const rect = c.querySelector('rect').getBoundingClientRect();
    parent.postMessage({ probe: '${probe}', found: { names: [...c.children].map((e) => e.localName).join(), svg: [...c.children].every((e) => e instanceof SVGElement),
      drawn: rect.width > 0, words: c.querySelector('p') instanceof HTMLElement } }, '*');
  </script>`)])]);
  try {
    deepEqual(await heard(view, probe), { names: 'line,circle,text,linearGradient,rect,foreignObject', svg: true, drawn: true, words: true });
  } finally { view.close(); }
});

check('show view: a script that measures itself as it opens finds its size, however busy the screen is', async () => {
  const probe = crypto.randomUUID();
  const view = mount([]);
  // The screen works for a while right after it places the frame, before it lays anything out.
  const busy = new MutationObserver((records) => {
    if (records.some((record) => [...record.addedNodes].some((node) => node instanceof Element && (node.matches('iframe') || node.querySelector('iframe'))))) for (const end = performance.now() + 200; performance.now() < end;);
  });
  busy.observe(view.root, { childList: true, subtree: true });
  try {
    const found = heard(view, probe);
    view.setMessages([reply('a', [draw('1', 'sized', `<div id="d">x</div><script>parent.postMessage({ probe: '${probe}', found: { width: document.getElementById('d').clientWidth } }, '*');</script>`)])]);
    ok(Number((await found).width) > 200, 'the page measured its real width');
  } finally { busy.disconnect(); view.close(); }
});

check('show view: a button a script writes with onclick works, and one changed later does the new thing', async () => {
  const probe = crypto.randomUUID();
  const view = mount([reply('a', [draw('1', 'late', `<button id="s" onclick="did.push('old')">S</button><div id="l"></div><script>
    window.did = [];
    document.getElementById('l').innerHTML = '<button onclick="did.push(this.localName + event.type)">A</button>';
    const button = document.querySelector('#l button'), first = document.getElementById('s');
    button.click();
    button.setAttribute('onclick', 'did.push(2)');
    button.click();
    button.removeAttribute('onclick');
    button.click();
    // Written in the page from the start, then replaced: only the new one runs.
    setTimeout(() => {
      first.click();
      first.setAttribute('onclick', 'did.push(10)');
      first.click();
      first.onclick = () => did.push(11);
      first.click();
      parent.postMessage({ probe: '${probe}', found: { did: window.did.join() } }, '*');
    }, 50);
  </script>`)])]);
  try {
    deepEqual(await heard(view, probe), { did: 'buttonclick,2,old,10,11' });
  } finally { view.close(); }
});

check('show view: a tall view says there is more and opens whole in place', async () => {
  const view = mount([reply('a', [draw('1', 'tall', '<div style="height:1500px">Tall</div>')])]);
  try {
    const stage = () => view.root.querySelector<HTMLElement>('.show-view-stage')!;
    await until(() => view.root.querySelector('.show-view-more'), 'the button that opens the rest shows');
    equal(stage().style.height, '640px');
    ok('folded' in stage().dataset, 'the edge fades');
    view.root.querySelector<HTMLButtonElement>('.show-view-more')!.click();
    equal(stage().style.height, '1500px');
    view.root.querySelector<HTMLButtonElement>('.show-view-more')!.click();
    equal(stage().style.height, '640px');
  } finally { view.close(); }
});

check('show view: a drawing that broke says so and offers to ask for a fix, a good one says nothing', async () => {
  const box = filled();
  const view = mount([reply('a', [draw('1', 'broken', '<div id="g"></div><script>document.getElementById("nope").innerHTML = "x"</script>'),
    draw('2', 'good', '<div style="height:20px;background:red"></div>'), draw('3', 'photo', '<p>Photo</p><img src="shot.png" alt="shot">')])]);
  try {
    const place = (id: string) => view.root.querySelector(`.show-view[data-view="${id}"]`)!;
    await until(() => place('broken').querySelector('.show-view-trouble') && place('photo').querySelector('.show-view-trouble'), 'the broken ones say so');
    ok(/script error: .*null/i.test(place('broken').querySelector<HTMLElement>('.show-view-trouble')!.title), place('broken').querySelector<HTMLElement>('.show-view-trouble')!.title);
    ok(place('photo').querySelector<HTMLElement>('.show-view-trouble')!.title.includes('shot.png'));
    equal(place('good').querySelector('.show-view-trouble'), null);
    place('broken').querySelector<HTMLButtonElement>('.show-view-trouble button')!.click();
    ok(box.words[0]?.includes('View broken'), 'the words name the drawing and wait in the message box');
  } finally { view.close(); box.stop(); }
});

check('show view: a drawing of plain shapes in any colour is a drawing, one nobody can see is not', async () => {
  // The last number of a colour is how clear it is only when it has four: red and black end in 0 too.
  const nothing = ['nothing visible was drawn'];
  for (const [colour, trouble] of [['red', []], ['black', []], ['transparent', nothing], ['color(srgb 1 0 0 / 0)', nothing]] as const) {
    let said: string[] | undefined;
    const listen = ({ data }: MessageEvent) => { if (data?.type === 'faber-view-trouble' && data.ready) said = data.trouble; };
    window.addEventListener('message', listen);
    const view = mount([reply('a', [draw('1', 'shape', `<div style="height:20px;background:${colour}"></div>`)])]);
    try {
      await until(() => said, `the ${colour} drawing says how it came out`);
      deepEqual(said, trouble);
    } finally { window.removeEventListener('message', listen); view.close(); }
  }
});

check('show view: what a broken drawing says of itself stays while the conversation changes around it', async () => {
  const first = reply('a', [draw('1', 'broken', '<p>Here</p><script>nope()</script>')]);
  const view = mount([first]);
  try {
    await until(() => view.root.querySelector('.show-view-trouble'), 'the broken one says so');
    const frame = view.root.querySelector('iframe');
    view.setMessages([{ ...first }, reply('b', [draw('2', 'other', '<p>Other</p>')])]);
    await until(() => view.root.querySelectorAll('iframe').length === 2, 'the next reply draws its own');
    equal(view.root.querySelector('iframe'), frame);
    ok(view.root.querySelector('.show-view-trouble'), 'the line is still there');
  } finally { view.close(); }
});

check('show view: a picture that fails before the drawing finished opening is told too', async () => {
  // Enough after it that the browser reports the picture while it still reads the page.
  const view = mount([reply('a', [draw('1', 'early', `<p>Early</p><img src="early.png" alt="">${'<i>x</i>'.repeat(60_000)}`),
    draw('2', 'logo', `<img alt="" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9"/></svg>')}"><img alt="" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9"/></svg>')}">`)])]);
  try {
    await until(() => view.root.querySelector('.show-view-frame'), 'it draws');
    await new Promise((done) => setTimeout(done, 5000));
    ok(view.root.querySelector<HTMLElement>('[data-view="early"] .show-view-trouble')?.title.includes('early.png'), 'the missing picture is named');
    equal(view.root.querySelector('[data-view="logo"] .show-view-trouble'), null, 'a good picture that declares no size is not a missing one');
  } finally { view.close(); }
});

check('show view: a drawing whose pictures are slow to come draws without them', async () => {
  const saved = api.pageParts;
  api.pageParts = () => new Promise(() => {});
  const view = mount([reply('a', [draw('1', 'photo', '<p>Photo</p><img src="shot.png" alt="shot">')])]);
  try {
    await until(() => view.root.querySelector('.show-view-trouble'), 'it draws and says the picture is missing');
  } finally { api.pageParts = saved; view.close(); }
});

check('show view: a view wider than the reply scrolls sideways instead of losing its end', async () => {
  const probe = crypto.randomUUID();
  const view = mount([reply('a', [draw('1', 'wide', `<div style="width:1600px;height:80px">Wide</div><script>
    setTimeout(() => { const page = document.documentElement; page.scrollLeft = 500; parent.postMessage({ probe: '${probe}', found: { left: page.scrollLeft } }, '*'); }, 300);
  </script>`)])]);
  try {
    deepEqual(await heard(view, probe), { left: 500 });
  } finally { view.close(); }
});

check('show view: a drawing as tall as its window settles, and what it says of itself is one short line', async () => {
  const view = mount([reply('a', [draw('1', 'window', `<h3>Title</h3><div style="height:100vh;background:red"></div><script>
    parent.postMessage({ type: 'faber-view-trouble', trouble: ['one.\\n\\nAlso ' + 'x'.repeat(900)] }, '*');
  </script>`)])]);
  try {
    const stage = () => view.root.querySelector<HTMLElement>('.show-view-stage')!;
    await until(() => view.root.querySelector('.show-view-trouble'), 'the drawing said something');
    await new Promise((done) => setTimeout(done, 1200));
    ok(parseFloat(stage().style.height) < 600, `it stops growing: ${stage().style.height}`);
    const said = view.root.querySelector<HTMLElement>('.show-view-trouble')!.title;
    ok(said.startsWith('one. Also x') && said.length <= 240, said);
  } finally { view.close(); }
});

check('show view: a view draws while its call is still being answered, and the answer hears how it came out', async () => {
  const saved = api.viewDrawn;
  const told: [string, string[] | null][] = [];
  api.viewDrawn = async (_id, call, trouble) => { told.push([call, trouble]); };
  const pending = (id: string, view: string, html: string) => ({ ...draw(id, view, html), ok: undefined });
  const view = mount([reply('a', [pending('1', 'good', '<p>Good</p>'), pending('2', 'bad', '<p>Bad</p><script>nope()</script>'), draw('3', 'old', '<p>Old</p>'), { ...draw('4', 'refused', '<p>No</p>'), ok: false }])]);
  try {
    await until(() => told.filter(([, trouble]) => trouble).length === 2, 'both waiting calls hear how they came out');
    deepEqual(told.filter(([, trouble]) => !trouble).map(([call]) => call).sort(), told.filter(([, trouble]) => trouble).map(([call]) => call).sort(), 'each said first that it started');
    deepEqual(told.filter(([, trouble]) => trouble && !trouble.length).length, 1);
    ok(told.some(([, trouble]) => /script error: .*nope/.test(trouble?.[0] ?? '')), JSON.stringify(told));
    equal(new Set(told.map(([call]) => call)).size, 2, 'one already answered tells nobody');
    equal(view.root.querySelector('.show-view[data-view="refused"]'), null);
    const kept = view.root.querySelector('.show-view[data-view="good"] iframe');
    const later = told.length;
    view.setMessages([reply('a', [draw('1', 'good', '<p>Good</p>'), pending('5', 'good2', '<p>Next</p>')])]);
    await until(() => told.some(([call, trouble]) => call === '5' && trouble), 'the next call hears too');
    ok(kept && kept === view.root.querySelector('.show-view[data-view="good"] iframe'), 'the answer to a call does not draw it again');
    ok(told.slice(later).every(([call]) => call === '5'), JSON.stringify(told));
  } finally { api.viewDrawn = saved; view.close(); }
});

check('show view: what the older drawing says while the next one is made never counts for the next one', async () => {
  const saved = { drawn: api.viewDrawn, page: api.visualPage };
  const told: [string, string[] | null][] = [];
  api.viewDrawn = async (_id, call, trouble) => { told.push([call, trouble]); };
  const pending = (id: string, html: string) => ({ ...draw(id, 'same', html), ok: undefined });
  const view = mount([reply('a', [pending('1', '<p>First</p>')])]);
  try {
    await until(() => view.root.querySelector('iframe'), 'the first drawing has its frame');
    // The next page is held back until the first one has said how it came out.
    let give = () => {};
    const held = new Promise<void>((done) => { give = done; });
    api.visualPage = async (...given) => { await held; return saved.page(...given); };
    view.setMessages([reply('a', [draw('1', 'same', '<p>First</p>'), pending('2', '<p>Second</p><script>nope()</script>')])]);
    await new Promise((done) => setTimeout(done, 1200));
    deepEqual(told.filter(([call, trouble]) => call === '2' && trouble), [], 'the first drawing does not speak for the second');
    give();
    await until(() => told.some(([call, trouble]) => call === '2' && trouble?.length), 'the second says its own trouble');
  } finally { api.viewDrawn = saved.drawn; api.visualPage = saved.page; view.close(); }
});
