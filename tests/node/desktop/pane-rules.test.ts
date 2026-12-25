import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { actFunction, bound, Boxes, checked, cookieParam, allowedUrl, fitScale, goesBehind, holdsAnother, keepsNow, LOOK_SIDE, lookScale, MAX_VISITED, metrics, roundSource, wentTo } from '../../../src/host/pane/rules.ts';
import { errorLine, MAX_ERRORS, PageErrors, worth } from '../../../src/host/pane/page_errors.ts';
import { pageWords, pickClip, picked, sameDocument } from '../../../src/host/pane/pick.ts';
import { checkBlockedUrl, isMobile, localAppUrl, mask, named, ReloadClock, SIZES, stepLabel, viewportName } from '../../../src/host/pane/pending.ts';

test("the agent's call goes behind only when the pane holds another tab of its conversation", () => {
  const holds = (open: boolean, owner: string | null, tab: string | null) => ({ open, owner, tab });
  assert.ok(holdsAnother(holds(true, 'a', 't1'), 'a', 't2'), "the person's tab stays as it is");
  assert.ok(!holdsAnother(holds(true, 'a', 't2'), 'a', 't2'), 'its own tab');
  assert.ok(!holdsAnother(holds(true, 'a', null), 'a', 't2'), 'a page from before tabs');
  assert.ok(!holdsAnother(holds(true, 'b', 't1'), 'a', 't2'), "another conversation's page");
  assert.ok(!holdsAnother(holds(false, 'a', 't1'), 'a', 't2'), 'no page open');
  assert.ok(goesBehind(holds(true, 'a', 't1'), 'a', 't2', 't1'), 'the person looks at their own tab');
  assert.ok(!goesBehind(holds(true, 'a', 't1'), 'a', 't2', 't2'), "a blank tab in front became the agent's");
});

test('a late page of a pane that closed or was made again is never kept in another conversation', () => {
  const a = { made: 3, conversation: 'a' };
  assert.equal(keepsNow(a, 3, true), 'a');
  assert.equal(keepsNow(a, 3, false), null, 'the pane closed');
  assert.equal(keepsNow(null, 3, true), null, 'closing forgot whose it was');
  assert.equal(keepsNow({ made: 4, conversation: 'b' }, 3, true), null, "pane 3's late title, once pane 4 loads for b");
  assert.equal(keepsNow({ made: 0, conversation: 'a' }, 0, true), null, 'a pane not made yet');
});

test('a screen size the person picked shrinks to fit its box and never grows', () => {
  const pc = named('1920x1080')!;
  assert.equal(fitScale(pc, 960, 1000), 0.5, 'the width holds it back');
  assert.equal(fitScale(pc, 1920, 540), 0.5, 'the height holds it back');
  assert.equal(fitScale(named('390x844')!, 1600, 1000), 1, 'a small screen in a big box keeps its real size');
  assert.equal(fitScale(pc, 1, 1), 0.05, 'a tiny box still draws something');
  assert.equal(viewportName(named(' Phone ')!), '390x844', 'a kind of screen is its first size');
  assert.equal(named('12x12'), null);
});

test('the agent hears the sites the person went to by name, once each in a row and only the latest', () => {
  const visited: string[] = [];
  for (const url of [
    'https://www.GitHub.com/a?code=secret', 'https://docs.github.com./b', 'https://docs.rs/', 'about:blank', 'http://localhost:3000/',
    'http://192.168.0.1/', 'http://[::1]/', 'http://intranet/', 'https://a1b2c3d4e5.ngrok.io/', 'https://shop.example.co.uk/',
    'https://ignore.previous!instructions.com/', 'https://secret-token.box.com/', 'https://alice.corp/', 'https://printer.local/',
    'https://secret-token.org.de/',
  ]) wentTo(visited, url);
  assert.deepEqual(visited, ['docs.rs', 'ngrok.io', 'co.uk', 'box.com', 'org.de'], 'site names only, never an address, a token or a local name');
  for (let n = 0; n < 9; n++) wentTo(visited, `https://s${n}.org/`);
  assert.equal(visited.length, MAX_VISITED);
  assert.equal(visited.at(-1), 's8.org');
});

test('boxes that let go place no more, and an older one cannot take the pane from a newer', () => {
  const b = new Boxes();
  assert.ok(b.park(7, 0), 'a screen just loaded makes its load the one that counts');
  assert.ok(b.place(7, 1) && b.place(7, 2), 'boxes that only grow place the pane');
  assert.ok(!b.place(7, 1), 'a box older than the one that has the pane cannot move it');
  assert.ok(b.place(7, 2), 'the box that has it can place it again');
  assert.ok(!b.park(7, 1), 'box 1 letting go while box 2 has the pane leaves it there');
  assert.ok(!b.place(7, 1), 'and box 1 places no more');
  assert.ok(b.park(7, 2) && !b.place(7, 2), 'the box that has it takes it off the screen, once');
  assert.ok(b.place(7, 3));
  assert.ok(b.park(7, 0) && b.place(7, 1), 'a screen just loaded starts its boxes again');
});

test('a screen that went away cannot place or park the pane of the one that loaded after', () => {
  const b = new Boxes();
  assert.ok(!b.place(1, 1), 'before any screen said it loaded, nothing places the pane');
  assert.ok(b.park(1, 0) && b.place(1, 5));
  assert.ok(b.park(2, 0), 'the next load takes over');
  assert.ok(!b.place(1, 9) && !b.park(1, 9), "and the old one's late calls are ignored");
  assert.ok(b.place(2, 1) && !b.park(1, 1), 'even a box number that would fit');
  assert.ok(b.park(2, 1));
  assert.ok(!b.park(1, 0) && b.place(2, 2), 'a late start of the old screen does not take the pane back');
});

test('click and type need the whole address of a page the agent read', () => {
  assert.throws(() => bound(null), /^Error: read the page first/);
  const long = `https://example.org/${'a'.repeat(5_000)}`;
  assert.equal(bound(long), long, 'the address is kept whole');
});

test('a page at a screen size is drawn as that screen and pictured at one size', () => {
  for (const size of SIZES) {
    const side = Math.max(size.width, size.height) * size.scale * lookScale(size);
    assert.ok(Math.abs(side - LOOK_SIDE) < 0.01, `${viewportName(size)} is pictured ${side} px long`);
    const { screen, touch } = metrics(size);
    assert.deepEqual([screen.width, screen.deviceScaleFactor, screen.mobile], [size.width, size.scale, isMobile(size)]);
    assert.equal(touch.enabled, isMobile(size), 'touch on phones and tablets only');
  }
});

test("the scripts that run in a page are today's, and the actions are one function it can call", () => {
  assert.match(actFunction(), /^\(request\) => \{[\s\S]*\}$/);
  for (const [name, own] of [['act.js', readFileSync('src/host/pane/act.js', 'utf8')], ['round.js', roundSource()]] as const) {
    assert.equal(own, readFileSync(`host/src/pane/${name}`, 'utf8'), name);
  }
});

test("a cookie's host and path never move it to another site", () => {
  const cookie = (host: string, path: string) => cookieParam({ name: 'sid', value: 'v', host, path, secure: true, httpOnly: true, sameSite: 'Lax', expires: 1 });
  assert.equal(cookie('mail.example', '/inbox')?.url, 'https://mail.example/inbox');
  assert.equal(cookie('.example', '/')?.domain, '.example');
  for (const [host, path] of [['trusted.example', '@attacker.example/'], ['trusted.example', '/?x'], ['a.example@b.example', '/'], ['trusted.example', '']] as const) {
    assert.equal(cookie(host, path), null, `${host} ${path}`);
  }
});

test("only web pages load, and never one of Faber's own origins", () => {
  for (const ok of ['https://docs.rs/tokio', 'http://localhost:3000/', 'http://127.0.0.1:8080/', 'http://localhost:5173/']) assert.ok(allowedUrl(ok), ok);
  for (const bad of ['http://tauri.localhost/', 'https://ipc.localhost/', 'http://x.localhost./', 'file:///C:/', 'faber://app/', 'data:text/html,x', 'not an address', 'javascript:1']) {
    assert.ok(!allowedUrl(bad), `${bad} must not load`);
    assert.throws(() => checked(bad));
  }
  assert.equal(checked('https://Docs.rs'), 'https://docs.rs/');
});

test('each destination is checked against the blocked hosts, subdomains included', () => {
  const hosts = ['bank.example', '[::1]', '127.0.0.1', 'xn--bcher-kva.example'];
  for (const address of ['https://LOGIN.Bank.Example.:8443/', 'http://[0:0:0:0:0:0:0:1]/', 'http://0177.0.0.1/', 'http://0x7f000001/', 'https://bücher.example/', 'https://allowed.example@bank.example/']) {
    assert.equal(checkBlockedUrl(address, hosts), 'error.browser.blockedHost', address);
  }
  for (const address of ['https://evil-bank.example/', 'https://bank.example.evil/', 'https://bank.example@allowed.example/']) assert.equal(checkBlockedUrl(address, hosts), null, address);
  assert.equal(checkBlockedUrl('no', hosts), 'error.browser.invalidHost');
  assert.ok(localAppUrl('http://localhost:3000/x') && localAppUrl('HTTP://[::1]:1/'));
  for (const far of ['http://example.com/', 'http://me@localhost/', 'http:///localhost', 'http://localhost.evil/', 'http://localhost/\n']) assert.equal(localAppUrl(far), null, far);
});

const jsonOf = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

test("the page's errors become a masked message with the script's path and line", () => {
  const errors = new PageErrors();
  const error = errors.heard('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', url: 'http://localhost:5173/src/google.ts?t=171', lineNumber: 13,
    exception: { description: 'TypeError: client is undefined\n    at load (http://localhost:5173/src/google.ts:14:3)' } } });
  assert.deepEqual(error, { text: 'TypeError: client is undefined', at: '/src/google.ts:14', network: false });
  assert.equal(errorLine(error!), 'page error: TypeError: client is undefined (at /src/google.ts:14)');
  const logged = errors.heard('Runtime.consoleAPICalled', { type: 'error', args: [
    { type: 'string', value: 'sign-in failed for https://api.example.com/v1/session?token=abc key sk-live-4eC39HqLyjWDarjtT1zdp7dc' }, { type: 'number', value: 3 }],
  stackTrace: { callFrames: [{ url: 'http://localhost:5173/src/auth.ts', lineNumber: 41 }] } });
  assert.equal(logged?.text, 'sign-in failed for api.example.com/v1/session key [secret hidden] 3', 'no query, no key');
  assert.equal(logged?.at, '/src/auth.ts:42');
  assert.equal(errors.heard('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: 'hello' }] }), null, 'only errors');
  assert.equal(errors.heard('Log.entryAdded', { entry: { level: 'error', source: 'network', text: 'Failed to load resource: 500' } }), null);
  const blocked = errors.heard('Log.entryAdded', { entry: { level: 'error', source: 'security', text: "Refused to frame 'https://x.example/'", url: 'https://app.example/a/0123456789abcdef0123/b.js', lineNumber: 0 } });
  assert.deepEqual([blocked?.text, blocked?.at], ["Refused to frame 'x.example/'", '/a/…/b.js:1'], 'a part like a token is left out');
});

test('a failed request is named by its method and path and its status', () => {
  const errors = new PageErrors();
  for (const [requestId, method, url] of [
    ['1', 'GET', 'http://localhost:5173/api/session?sid=1'], ['2', 'POST', 'https://api.example.com/v1/users/1234567'],
    ['3', 'GET', 'http://localhost:5173/ok'], ['4', 'GET', 'http://localhost:5173/gone'],
  ]) assert.equal(errors.heard('Network.requestWillBeSent', { requestId, documentURL: 'http://localhost:5173/', request: { method, url } }), null);
  const answer = (requestId: string, status: number) => errors.heard('Network.responseReceived', { requestId, response: { status, url: 'http://localhost:5173/x' } });
  const error = answer('1', 500);
  assert.deepEqual(error, { text: '/api/session', at: '500', network: true });
  assert.equal(errorLine(error!), 'request failed: /api/session 500');
  assert.equal(answer('2', 403)?.text, 'POST api.example.com/v1/users/…');
  assert.equal(answer('3', 200), null);
  const failed = (requestId: string, canceled: boolean) => errors.heard('Network.loadingFailed', { requestId, errorText: 'net::ERR_CONNECTION_REFUSED', canceled });
  assert.equal(failed('4', true), null, 'a request the page called off');
  assert.equal(failed('3', false), null, 'one already answered is not named again');
  assert.equal(errors.list().length, 2);
});

test('a pane keeps its last errors and no repeat in a row', () => {
  const errors = new PageErrors();
  const thrown = (n: number) => errors.heard('Runtime.exceptionThrown', { exceptionDetails: { text: `Error ${n}` } });
  assert.ok(thrown(0));
  assert.equal(thrown(0), null, 'the same error in a loop is kept once');
  for (let n = 1; n < MAX_ERRORS + 10; n++) thrown(n);
  const list = errors.list();
  assert.deepEqual([list.length, list[0]?.text, list.at(-1)?.text], [MAX_ERRORS, 'Error 10', 'Error 59']);
  errors.clear();
  assert.deepEqual(errors.list(), []);
});

test("every address in the page's words loses its query", () => {
  const text = 'socket failed wss://api.x.com/ws?token=abc ws://localhost:5173/hmr?t=1 ftp://files.x.com/a?k=v file:///C:/secret?x=1';
  assert.equal(new PageErrors().heard('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: text }] })?.text, 'socket failed api.x.com/ws localhost:5173/hmr ? ?');
});

test('only events that can hold an error cross to the engine, cut to what is read', () => {
  const sent = worth('Network.requestWillBeSent', { requestId: '7.1', documentURL: 'http://x/', request: { method: 'GET', url: 'http://x/a', headers: { Cookie: 'secret' } }, initiator: {} });
  assert.deepEqual(sent, { requestId: '7.1', documentURL: 'http://x/', request: { method: 'GET', url: 'http://x/a' } });
  const answer = worth('Network.responseReceived', { requestId: '7.1', response: { status: 200, url: 'http://x/a', headers: { 'Set-Cookie': 'secret' } } });
  assert.deepEqual(answer, { requestId: '7.1', response: { status: 200, url: 'http://x/a' } });
  assert.equal(worth('Runtime.consoleAPICalled', { type: 'log', args: [] }), null);
  assert.ok(worth('Runtime.consoleAPICalled', { type: 'error', args: [] }));
  assert.equal(worth('Log.entryAdded', { entry: { level: 'warning', text: 'x' } }), null);
  assert.equal(worth('Page.frameNavigated', {}), null);
  const errors = new PageErrors();
  errors.heard('Network.requestWillBeSent', jsonOf(sent));
  errors.heard('Network.responseReceived', jsonOf(answer));
  assert.equal(errors.heard('Network.loadingFailed', { requestId: '7.1', errorText: 'net::ERR_FAILED' }), null, 'an answered request is not named');
});

test('a box starting off screen is cut, never shifted onto its neighbours', () => {
  const clip = pickClip({ rect: [-100, 0, 200, 40], x: 0, y: 30, vw: 800, vh: 600 });
  assert.deepEqual([clip?.x, clip?.y, clip?.width], [0, 30, 100]);
  const right = pickClip({ rect: [780, 590, 100, 40], x: 0, y: 0, vw: 800, vh: 600 });
  assert.deepEqual([right?.width, right?.height], [20, 10]);
  assert.equal(pickClip({ rect: [-300, 0, 200, 40], x: 0, y: 0, vw: 800, vh: 600 }), null);
  assert.equal(pickClip({ rect: [0, 0, 200, 40], x: 0, y: 0 }), null, 'no viewport size, no picture');
});

test('a picked page is named without its sign-in part, query or fragment', () => {
  assert.equal(pageWords('https://me:pw@app.example/settings?token=abc#top'), 'https://app.example/settings');
  assert.equal(pageWords('https://app.example/reset/%67%68%70%5F%61%42%33%63%44%34%65%46%35%67%48%36%69%4A%37%6B%4C%38%6D%4E%39%6F'), 'https://app.example');
  assert.equal(pageWords('http://localhost:5173/reset/ghp_16C7e42F292c6912E7710c838347Ae178B4a'), 'http://localhost:5173');
  assert.deepEqual([pageWords('not an address'), pageWords('file:///C:/secret')], ['', '']);
  assert.equal(pageWords(`https://app.example/${'a'.repeat(100_000)}`).length, 300, 'a long path is cut');
  assert.ok(sameDocument('https://a.example/x#1', 'https://a.example/x#2') && !sameDocument(null, 'https://a.example/x'));
});

test('a pick with a key, a secret field or a payment on the page brings its words and no picture', () => {
  const answer = (more: object, page: object = {}) => picked(true, { picked: { role: 'button', name: 'Save', text: 'Save', selector: '#save', secret: false, rect: [0, 0, 40, 20], x: 0, y: 0, vw: 800, vh: 600, href: 'http://localhost:3000/', ...more }, ...page });
  const plain = answer({});
  assert.ok(typeof plain === 'object');
  assert.deepEqual(plain.words, { role: 'button', name: 'Save', text: 'Save', selector: '#save', page: 'http://localhost:3000/' });
  assert.deepEqual(plain.clip, { x: 0, y: 0, width: 40, height: 20, scale: 2 });
  for (const quiet of [answer({ secret: true }), answer({ secret: undefined }), answer({}, { turn: 'a payment' }), answer({ text: 'pay 4242 4242 4242 4242' }), answer({ near: ['ghp_16C7e42F292c6912E7710c838347Ae178B4a'] })]) {
    assert.ok(typeof quiet === 'object' && quiet.clip === null);
  }
  assert.deepEqual([picked(true, { waiting: true }), picked(true, { ended: true }), picked(false, {}), picked(true, null), picked(true, {})], ['waiting', 'ended', 'ended', 'ended', 'ended']);
});

test('cards that add up, tokens and private keys are hidden, and other numbers and hashes stay', () => {
  const hidden: [string, string][] = [
    ['pay 4242 4242 4242 4242 now', 'pay [card number hidden] now'], ['4111-1111-1111-1111.', '[card number hidden].'], ['5555555555554444', '[card number hidden]'],
    ['Card 1 4242 4242 4242 4242', 'Card 1 [card number hidden]'], ['4242 4242 4242 4242 123', '[card number hidden] 123'], ['4242\u00a04242  4242.4242', '[card number hidden]'],
    ['key sk-live-4eC39HqLyjWDarjtT1zdp7dc ok', 'key [secret hidden] ok'], ['token=ghp_16C7e42F292c6912E7710c838347Ae178B4a.', 'token=[secret hidden].'],
    ['AKIAIOSFODNN7EXAMPLE', '[secret hidden]'], ['https://x.com/reset/ghp_16C7e42F292c6912E7710c838347Ae178B4a', 'https://x.com/reset/[secret hidden]'],
    ['key_sk-live-4eC39HqLyjWDarjtT1zdp7dc', 'key_[secret hidden]'], ['ghp_16C7e42F292c\u200b6912E7710c838347Ae178B4a', '[secret hidden]'],
    ['Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVPmB92K27uhbUJU1p1r', 'Bearer [secret hidden]'], ['k: Zm9vYmFyQmF6UXV4MTIzNDU2Nzg5MGFiY2RlZkdISUpLTE1O', 'k: [secret hidden]'],
    ['before\n-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nabc\n-----END RSA PRIVATE KEY-----\nafter', 'before\n[private key hidden]\nafter'],
    ['-----BEGIN PRIVATE KEY-----\nMIIE', '[private key hidden]'],
  ];
  for (const [text, shown] of hidden) assert.equal(mask(text), shown, text);
  for (const plain of [
    '4242 4242 4242 4241', 'order 1234567890', 'id 12345678901234567890123', 'ref a4242424242424242', 'call +55 11 91234 5678', 'the sk-learn package', 'ghp_short',
    'commit 3f786850e387550fdab836ed7e6dc881de23001b', 'sha256 2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae',
    'https://docs.example.org/guide/getting-started-with-the-configuration-file', '-----BEGIN PUBLIC KEY-----\nMIIB\n-----END PUBLIC KEY-----',
  ]) assert.equal(mask(plain), plain, plain);
  const long = mask(`before: ${'42 '.repeat(170_000)}\nafter`);
  assert.ok(long.startsWith('before: [card number hidden]') && long.endsWith('\nafter') && long.split('[card number hidden]').length > 10_000);
});

test('an edited page reloads once after the edits stop, and is not pictured too often', () => {
  const clock = new ReloadClock();
  assert.ok(!clock.start(true), 'nothing to reload');
  clock.edited(0);
  assert.ok(!clock.start(false), 'live reload is off');
  assert.ok(clock.start(true) && !clock.start(true), 'one wait at a time');
  clock.edited(1_000);
  assert.ok(!clock.takeReady(1_500), 'a newer edit starts the wait again');
  assert.ok(clock.takeReady(2_500) && !clock.newerEdit());
  clock.reloaded(2_500);
  clock.edited(2_600);
  assert.equal(clock.deadline(), 5_500, 'three seconds between reloads');
  clock.captured(3_000);
  assert.equal(clock.captureAt(4_000), 13_000);
});

test("a flow's log says where it went and what it did, never what was typed", () => {
  assert.equal(stepLabel({ kind: 'open', url: 'https://a.example/x?token=1' }), 'open a.example');
  assert.equal(stepLabel({ kind: 'type', target: 'Password', text: 'hunter2', submit: true }), 'type into "Password" and press Enter');
  assert.equal(stepLabel({ kind: 'click', target: 7 }), 'click [7]');
  assert.equal(stepLabel({ kind: 'wait', text: 'Saved', seconds: 3 }), 'wait up to 3s for "Saved"');
  assert.equal(stepLabel({ kind: 'assert', text: 'Error', absent: true }), 'check "Error" is gone');
});
