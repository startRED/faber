import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type AppEvent, type McpAppView, type Message } from '../../ui/api.ts';
import { Thread } from '../../ui/Thread.tsx';
import { OFFER_SETTLES } from '../../ui/ShowView.tsx';
import { timeline } from '../../ui/timeline.ts';
import { t } from '../../ui/i18n.ts';
import { setAppsOff } from '../../ui/McpApp.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
async function until(test: () => unknown, what: string) {
  const end = performance.now() + 15000;
  while (!test() && performance.now() < end) await wait(30);
  ok(test(), what);
}
const reply: Message = { id: 'a', role: 'assistant', text: '', at: 1, status: 'done', tools: [
  { id: 'c', name: 'mcpToolCall', input: {}, ok: true, at: 0, app: { server: 'own-maps', tool: 'show', uri: 'ui://maps/show' } },
] };

// An app that reports what the host tells it through the one thing the screen shows of its words: the offer.
const page = (then: string) => `<p>app</p><script>
let n = 0; const seen = [];
const send = (m) => parent.postMessage({ jsonrpc: '2.0', ...m }, '*');
const ask = (method, params) => send({ id: ++n, method, params });
const say = (text) => ask('ui/message', { role: 'user', content: { type: 'text', text } });
addEventListener('message', (e) => {
  const m = e.data;
  if (m.id === 1) { seen.push('host ' + m.result.protocolVersion); send({ method: 'ui/notifications/initialized' }); }
  if (m.method === 'ui/notifications/tool-input') seen.push('input ' + m.params.arguments.city);
  if (m.method === 'ui/notifications/tool-result') { seen.push('result ' + m.params.structuredContent.n); ${then} }
  if (m.id === 2) say(seen.join(', ') + ', answered ' + JSON.stringify(m.error ? m.error.code : m.result));
});
ask('ui/initialize', { protocolVersion: '2026-01-26' });
</script>`;

function mount(html: string, call: typeof api.mcpAppCall = async () => ({ ask: false, result: {} }), messages = [reply]) {
  const before = { ...api };
  const view: McpAppView = { html, connect: [], resource: [], arguments: { city: 'Lima' }, result: { content: [], structuredContent: { n: 7 } }, tool: { name: 'show' }, source: 'project', network: true, tools: true };
  api.mcpApp = async () => view;
  api.mcpAppCall = call;
  const hear = new Set<(event: AppEvent) => void>();
  api.on = async (listener) => { hear.add(listener); return () => { hear.delete(listener); }; };
  api.mcpAppCheck = async () => true;
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;top:0;left:0;height:600px;overflow:auto;width:720px';
  document.body.append(root);
  const dispose = render(() => createComponent(Thread, { messages, area: 'project', conversationId: 'mcp-apps-test', from: 0, options: [], onBranch: () => {} }), root);
  const offer = () => root.querySelector('.show-view-use span')?.textContent ?? '';
  return { root, offer, tell: (event: AppEvent) => hear.forEach((listener) => listener(event)), close: () => { dispose(); root.remove(); Object.assign(api, before); } };
}

check('mcp apps: the step keeps its row and the app sits after it', () => {
  deepEqual(timeline(reply, '').map((part) => part.kind), ['steps', 'view']);
});

check('mcp apps: the app is initialized, gets the call and its result, and an unknown request is an error', async () => {
  const view = mount(page(`ask('ui/request-display-mode', { mode: 'fullscreen' });`));
  try {
    await until(() => view.offer().includes('answered'), 'the app heard the host');
    equal(view.offer(), 'host 2026-01-26, input Lima, result 7, answered -32601');
    equal(view.root.querySelector('.show-view-frame')!.getAttribute('sandbox'), 'allow-scripts');
  } finally { view.close(); }
});

check('mcp apps: a tool call that may change something waits for the person, one at a time', async () => {
  const sent: boolean[] = [];
  const view = mount(page(`ask('tools/call', { name: 'add', arguments: { a: 1 } }); ask('tools/call', { name: 'add', arguments: {} });`),
    async (_id, _call, _name, _args, approved) => { sent.push(approved); return approved ? { ask: false, result: { done: true } } : { ask: true, result: null }; });
  try {
    await until(() => view.root.querySelector('[data-app-allow]'), 'the card');
    ok(view.root.querySelector('.app-ask')!.textContent!.includes(t('app.ask', { server: 'maps' })), 'names the server');
    equal(view.root.querySelector('[data-app-tool]')!.textContent, 'add');
    equal(view.root.querySelector('[data-app-source]')!.textContent, t('set.mcp.source.project'));
    ok(view.root.querySelector('.app-ask pre')!.textContent!.includes('"a": 1'), 'shows the arguments');
    deepEqual(sent, [false]);
    await wait(OFFER_SETTLES + 50);
    view.root.querySelector<HTMLButtonElement>('[data-app-allow]')!.click();
    await until(() => view.offer().includes('{"done":true}'), 'the result reaches the app');
    deepEqual(sent, [false, true]);
    equal(view.root.querySelector('.app-ask'), null);
  } finally { view.close(); }
});

check('mcp apps: a call allowed that does not come through says why, to the person and to the app', async () => {
  const view = mount(page(`ask('tools/call', { name: 'add', arguments: {} });`).replace('m.error ? m.error.code', 'm.error ? m.error.message'),
    async (_id, _call, _name, _args, approved) => { if (approved) throw 'error.app.unknown'; return { ask: true, result: null }; });
  try {
    await until(() => view.root.querySelector('[data-app-allow]'), 'the card');
    await wait(OFFER_SETTLES + 50);
    view.root.querySelector<HTMLButtonElement>('[data-app-allow]')!.click();
    await until(() => view.root.querySelector('[data-app] [role="alert"]'), 'the line');
    equal(view.root.querySelector('[data-app] [role="alert"]')!.textContent, t('error.app.unknown'));
    await until(() => view.offer().includes('no result came back'), 'the app hears plain English');
  } finally { view.close(); }
});

check('mcp apps: the card names a tool without direction characters, and a huge message is an error', async () => {
  const view = mount(page(`ask('tools/call', { name: 'del\\u202eeta', arguments: {} });`), async () => ({ ask: true, result: null }));
  try {
    await until(() => view.root.querySelector('[data-app-tool]'), 'the card');
    equal(view.root.querySelector('[data-app-tool]')!.textContent, 'deleta');
  } finally { view.close(); }
  const big = mount(page(`ask('ui/message', { role: 'user', content: { type: 'text', text: 'x'.repeat(300000) } });`));
  try {
    await until(() => big.offer().includes('answered'), 'the app hears');
    ok(big.offer().endsWith('answered -32600'), big.offer());
  } finally { big.close(); }
});

check('mcp apps: no card and no offer while the reply waits for a permission', async () => {
  const asked: boolean[] = [];
  const waiting: Message = { ...reply, id: 'b', status: 'streaming', tools: [{ id: 'd', name: 'Bash', input: {}, at: 0 }],
    permissions: [{ requestId: 'r', tool: 'Bash', input: { command: 'ls' }, askedAt: 1 }] as Message['permissions'] };
  const view = mount(page(`ask('tools/call', { name: 'add', arguments: {} });`),
    async (_id, _call, _name, _args, approved) => { asked.push(approved); return { ask: true, result: null }; }, [reply, waiting]);
  try {
    await until(() => asked.length, 'the call');
    await wait(300);
    equal(view.root.querySelector('.app-ask'), null);
    equal(view.offer(), '');
    deepEqual(asked, [false]);
  } finally { view.close(); }
});

for (const [what, event] of [
  ['its server is removed', { type: 'catalog' }],
  ['the conversation leaves Full access', { type: 'access', conversationId: 'mcp-apps-test', level: 'ask', own: true }],
] as [string, AppEvent][]) {
  check(`mcp apps: a drawn app is let go when ${what}`, async () => {
    const view = mount('<p>app</p>');
    try {
      await until(() => view.root.querySelector('[data-app] iframe'), 'drawn');
      api.mcpAppCheck = async () => { throw 'error.app.server'; };
      view.tell(event);
      await until(() => !view.root.querySelector('[data-app] iframe'), 'the frame goes');
      ok(view.root.querySelector('[data-app] .show-view-line')!.textContent!.includes(t('app.needsServer', { name: 'maps' })));
    } finally { view.close(); }
  });
}

check('mcp apps: turning apps off takes a drawn one down', async () => {
  const view = mount('<p>app</p>');
  try {
    await until(() => view.root.querySelector('[data-app] iframe'), 'drawn');
    setAppsOff(true);
    equal(view.root.querySelector('[data-app]'), null);
  } finally { setAppsOff(false); view.close(); }
});

check('mcp apps: a link shows its whole address and opens only on the click', async () => {
  const view = mount(page(`ask('ui/open-link', { url: 'https://example.com/a?b=1' });`));
  const opened: string[] = [];
  api.openLink = async (url) => { opened.push(url); };
  try {
    await until(() => view.root.querySelector('[data-app-open]'), 'the card');
    equal(view.root.querySelector('.app-ask pre')!.textContent, 'https://example.com/a?b=1');
    deepEqual(opened, []);
    await wait(OFFER_SETTLES + 50);
    view.root.querySelector<HTMLButtonElement>('[data-app-open]')!.click();
    await until(() => view.offer().includes('answered {}'), 'the app hears it opened');
    deepEqual(opened, ['https://example.com/a?b=1']);
  } finally { view.close(); }
});

check('mcp apps: without its server the place is one quiet line', async () => {
  const view = mount('');
  api.mcpApp = async () => { throw 'error.app.server'; };
  try {
    await until(() => view.root.querySelector('[data-app] .show-view-line'), 'the line');
    ok(view.root.querySelector('[data-app] .show-view-line')!.textContent!.includes(t('app.needsServer', { name: 'maps' })));
    equal(view.root.querySelector('.show-view-frame'), null);
  } finally { view.close(); }
});
