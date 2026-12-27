// What the browser's views may load and be asked, and the rules of an agent's own view of the app.
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { agentCommandName, appInput, cleanBetween, disjoint, eventAllowed, eventFinishes, isolatedData, MOUNTED, pointOf, SNAPSHOT } from '../../../src/desktop/pane/app-rules.ts';
import { mayCall, mayCapture, mayNavigate, mayRequest, plainAgent, type PressedKey, refusedLine, siteKey, whole } from '../../../src/desktop/pane/policy.ts';
import { temporaryFolder } from '../temp.ts';

test('a view goes to web pages that are not blocked, and nowhere of Faber', () => {
  assert.ok(mayNavigate('https://example.org/a', ['other.org']));
  assert.ok(mayNavigate('http://localhost:5173/', []));
  for (const url of ['https://example.org/', 'https://docs.example.org/']) assert.equal(mayNavigate(url, ['example.org']), false, url);
  for (const url of ['file:///C:/x', 'faber://app/', 'faber-media://localhost/x', 'http://tauri.localhost/', 'javascript:1', 'data:text/html,x', 'about:blank', 'chrome://gpu', '']) {
    assert.equal(mayNavigate(url, []), false, url);
  }
});

test('a page asks the web and its own data only', () => {
  for (const url of ['https://example.org/x.js', 'wss://example.org/', 'ws://localhost:5173/', 'data:image/png;base64,x', 'blob:https://example.org/1']) assert.ok(mayRequest(url), url);
  for (const url of ['file:///C:/x', 'faber://app/index.html', 'chrome-extension://abc/x.js', 'wss://ipc.localhost/', 'http://ipc.localhost/', 'ftp://example.org/']) assert.equal(mayRequest(url), false, url);
});

test('the capture view reaches unblocked pages of this PC only', () => {
  assert.ok(mayCapture('http://localhost:3000/a.css', []));
  assert.equal(mayCapture('http://localhost:3000/', ['localhost']), false);
  for (const url of ['https://example.org/', 'http://user:word@localhost/', 'file:///C:/x', 'http://10.0.0.1/']) assert.equal(mayCapture(url, []), false, url);
});

test('only the DevTools calls the pane makes reach a page', () => {
  assert.ok(mayCall('Runtime.evaluate', false));
  assert.ok(mayCall('Network.setCookies', false));
  assert.equal(mayCall('Network.setCookies', true), false, 'no sign-in enters the extension profile');
  for (const method of ['Page.navigate', 'Target.createTarget', 'Browser.close', 'Network.getAllCookies', 'Storage.getCookies', 'Page.setDownloadBehavior']) assert.equal(mayCall(method, false), false, method);
});

test('the browser keys are named as the screen knows them, with exact modifiers', () => {
  const press = (key: string, held = '', code = '') => siteKey({ type: 'keyDown', key, code, control: held.includes('c'), shift: held.includes('s'), alt: held.includes('a'), meta: held.includes('m') } satisfies PressedKey);
  const named: [string, string, string, string?][] = [
    ['new', 't', 'c'], ['reopen', 'T', 'cs'], ['close', 'w', 'c'], ['next', 'Tab', 'c'], ['previous', 'Tab', 'cs'], ['address', 'l', 'c'],
    ['reload', 'r', 'c'], ['back', 'ArrowLeft', 'a'], ['forward', 'ArrowRight', 'a'], ['tab1', '1', 'c', 'Digit1'], ['tab9', '&', 'c', 'Digit9'],
    ['new', 'е', 'c', 'KeyT'], ['close', 'ς', 'c', 'KeyW'], ['close', "'", 'c', 'KeyW'], ['address', 'م', 'c', 'KeyL'], ['reload', 'ר', 'c', 'KeyR'], ['reopen', 'Е', 'cs', 'KeyT'],
  ];
  for (const [name, key, held, code] of named) assert.equal(press(key, held, code), name);
  for (const [key, held] of [['t', ''], ['t', 'ca'], ['t', 'cm'], ['w', 'cs'], ['c', 'c'], ['Tab', ''], ['ArrowLeft', 'c']]) assert.equal(press(key!, held), null, `${held} ${key}`);
  assert.equal(siteKey({ type: 'keyUp', key: 't', code: 'KeyT', control: true, shift: false, alt: false, meta: false }), null);
  assert.equal(press('0', 'c', 'Digit0'), null);
  assert.equal(press(',', 'c', 'KeyW'), null, 'a Latin layout means what it types');
});

test('a refused window or download is told without its query', () => {
  assert.equal(refusedLine('a new window', 'https://example.org/login?token=abc#x'), 'a new window was not opened: example.org/login');
  assert.equal(refusedLine('a download', 'data:text/plain,secret'), 'a download was not opened: ?');
});

test('a box is whole pixels and never empty; a page is not told the shell', () => {
  assert.deepEqual(whole({ x: 1.4, y: 2.6, width: 0, height: 10.5 }), { x: 1, y: 3, width: 1, height: 11 });
  assert.throws(() => whole({ x: NaN, y: 0, width: 1, height: 1 }));
  assert.equal(plainAgent('Mozilla/5.0 (X) Chrome/140 Faber/2.1.0 Electron/45.8.2 Safari/537.36'), 'Mozilla/5.0 (X) Chrome/140 Safari/537.36');
});

test('an app request is refused with other authority or wrong input', () => {
  assert.equal(appInput({ app: 'faber-live', action: 'read' }, false).action, 'read');
  assert.deepEqual(appInput({ app: 'faber-live', size: '390x844' }, false).size, { width: 390, height: 844 });
  const refused = [
    { app: 'faber-test' }, { app: 'faber-live', conversation: 'other' }, { app: 'faber-live', action: 'type', ref: 1 }, { app: 'faber-live', action: 'click', ref: 'button' },
    { app: 'faber-live', size: '1x1' }, { app: 'faber-live', size: '400' }, { app: 'faber-live', action: 'evaluate' }, { app: 'faber-live', action: 'type', ref: 1, text: 'x'.repeat(2001) },
    { app: 'faber-live', action: 'click', ref: 'r1;evil()' }, { app: 'faber-live', action: 'click', ref: 1.5 }, { app: 'faber-live', action: 'click', ref: 0 },
    { app: 'faber-live', up: 'yes' }, { app: 'faber-live', by: 'person' }, { app: 'faber-live', action: 'mic' }, null, [],
  ];
  for (const given of refused) assert.throws(() => appInput(given, false), JSON.stringify(given));
  assert.equal(appInput({ app: 'faber-test', action: 'mic' }, true).action, 'mic');
  assert.throws(() => appInput({ app: 'faber-live' }, true));
});

test('app events never leak other conversations', () => {
  assert.ok(eventAllowed({ type: 'message', conversationId: 'own' }, 'own'));
  assert.ok(eventAllowed({ type: 'list' }, 'own'));
  for (const event of [{ type: 'message', conversationId: 'other' }, { type: 'message' }, { type: 'running', items: [{ id: 'other' }] }, { type: 'asks', asks: [{ by: 'other' }] }, { type: 'list', conversationId: 'other' }, null, 'list']) {
    assert.equal(eventAllowed(event, 'own'), false, JSON.stringify(event));
  }
});

test('only the end of the owner\'s own answer closes its view', () => {
  const event = (status: string, type = 'message') => ({ type, conversationId: 'own', message: { status } });
  for (const status of ['done', 'stopped', 'error']) {
    assert.ok(eventFinishes(event(status), 'own'));
    assert.equal(eventFinishes(event(status), 'sibling'), false);
  }
  assert.equal(eventFinishes(event('streaming'), 'own'), false);
  assert.equal(eventFinishes(event('done', 'running'), 'own'), false);
});

test('test data must be apart from the person\'s, links followed', () => {
  const folder = temporaryFolder('app-data');
  const base = path.join(folder, 'faber');
  mkdirSync(path.join(base, 'child'), { recursive: true });
  for (const other of [base, folder, path.join(base, 'child')]) assert.equal(disjoint(other, base), false, other);
  assert.ok(isolatedData(path.join(folder, 'faber-test', 'new'), base));
  symlinkSync(base, path.join(folder, 'link'), 'junction');
  assert.equal(isolatedData(path.join(folder, 'link', 'new'), base), false, 'a junction into the person\'s data');
});

test('an agent\'s page asks for the state it may see, and its scripts are whole', () => {
  assert.deepEqual(['state', 'open', 'send'].map(agentCommandName), ['app_control_state', 'app_control_open', 'send']);
  for (const script of [SNAPSHOT, pointOf(3, true)]) assert.doesNotThrow(() => new Function(`return ${script}`));
  assert.match(pointOf(3, true), /nodes\.get\(3\)/);
});

test('a view\'s data that could not be cleared is cleared again before the next one opens, and no one opens before that', async () => {
  let fails = 2;
  let tries = 0;
  const data = cleanBetween(async () => {
    tries += 1;
    if (fails-- > 0) throw new Error('in use');
  });
  await data.clean();
  assert.equal(tries, 0);
  data.dirty();
  await assert.rejects(data.clean(), /in use/);
  await data.clean();
  await data.clean();
  assert.equal(tries, 3);
});

test("the agent's view of the app waits for the first drawing, and says when it never came", async () => {
  const drawn = (after: number) => {
    let [looks, now] = [0, 0];
    const up = () => looks > after;
    const document = { querySelector: () => (looks += 1, { children: { length: up() ? 1 : 0 } }), getElementById: () => (up() ? null : {}) };
    return runInNewContext(MOUNTED, { document, Date: { now: () => now }, setTimeout: (go: () => void, ms: number) => ((now += ms), setImmediate(go)) }) as Promise<boolean>;
  };
  assert.equal(await drawn(0), true);
  assert.equal(await drawn(5), true);
  assert.equal(await drawn(Infinity), false);
});
