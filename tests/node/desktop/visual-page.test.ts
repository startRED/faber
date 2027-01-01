import assert from 'node:assert/strict';
import test from 'node:test';
import { respondMedia } from '../../../src/desktop/media.ts';
import { appPolicy, createPages, LIVE, LOADER, OFFLINE, SESSIONS } from '../../../src/desktop/visual-page.ts';

const frame = (url: string) => ({ url, method: 'GET', dest: 'iframe' as string | null });

test('an app reaches no network unless it declares exact https origins', () => {
  const none = appPolicy({});
  assert.ok(!none.live && none.policy.includes("connect-src 'none'") && !none.policy.includes('https:'));
  const bad = [
    '*', 'https://*', 'https://*.com', 'http://a.example.com', 'wss://a.example.com', 'https:', 'data:', 'https://a.example.com/path',
    'https://a.example.com; script-src *', "https://a.example.com 'unsafe-eval'", "'unsafe-eval'", 'https://a.example.com,x', 'https://localhost',
    'https://ipc.localhost', 'https://user@example.com', 'https://a..com', 'https://a.example.com:0', 'https://a.example.com:70000', 'https://127.0.0.1',
    'https://192.168.1.1', 'https://10.0.0.1:8443', 'https://printer.local', 'https://*.corp.internal', 'https://a.example.com\n',
  ];
  assert.deepEqual(appPolicy({ connect: bad, resource: bad }), none);
  const declared = { connect: ['https://api.example.com:8443'], resource: ['https://*.cdn.example.com/'] };
  const { policy, live } = appPolicy(declared);
  assert.ok(live && policy.includes('connect-src https://api.example.com:8443;'));
  assert.ok(policy.includes("script-src 'unsafe-inline' https://*.cdn.example.com;"));
  assert.ok(policy.includes("frame-src 'none'") && !policy.includes('unsafe-eval'));
  const pages = createPages();
  const page = pages.prepareApp(pages.open(), 1, 'app', declared);
  assert.equal(pages.respond(frame(page.url)).headers['Content-Security-Policy'], `${policy}, ${LOADER}`);
});

test('a page is served once, with both policies, to a frame alone', () => {
  const pages = createPages();
  const id = pages.open();
  for (const live of [false, true]) {
    const page = pages.prepare(id, live ? 2 : 1, '<form name=documentElement>private page</form>', live);
    const refused = [
      { ...frame(page.url), method: 'POST' }, { ...frame(page.url), dest: 'empty' }, { ...frame(page.url), dest: 'image' }, { ...frame(page.url), dest: 'document' },
      frame(`${page.url}?q=x`), frame('faber-visual://localhost/'), frame('faber-visual://localhost/%2e%2e/settings.json'), frame('faber-visual://localhost/other.html'),
    ];
    for (const request of refused) assert.equal(pages.respond(request).status, 403, JSON.stringify(request));
    const answer = pages.respond({ ...frame(page.url), dest: live ? null : 'iframe' });
    assert.equal(answer.status, 200, 'and what was refused did not use it up');
    assert.equal(answer.body, '<form name=documentElement>private page</form>');
    assert.equal(answer.headers['Content-Security-Policy'], `${live ? LIVE : OFFLINE}, ${LOADER}`);
    assert.equal(answer.headers['Cache-Control'], 'no-store');
    assert.equal(answer.headers['X-DNS-Prefetch-Control'], 'off');
    assert.equal(answer.headers['Permissions-Policy'], 'microphone=(), camera=()');
    assert.equal(pages.respond(frame(page.url)).status, 403, 'consumed pages cannot be read again');
  }
});

test('a newer page or a closed frame releases the old one and refuses late ones', () => {
  const pages = createPages();
  const first = pages.open();
  const old = pages.prepare(first, 1, 'old', false);
  const now = pages.prepare(first, 2, 'new', true);
  assert.equal(pages.respond(frame(old.url)).status, 403);
  assert.throws(() => pages.prepare(first, 1, 'late', true), { message: 'error.messageGone' });
  assert.throws(() => pages.prepare(first, 2, 'again', true), { message: 'error.messageGone' });
  assert.throws(() => pages.prepare(first, 3, 'x'.repeat(8 * 1024 * 1024 + 1), true), { message: 'error.messageGone' });
  assert.equal(pages.respond(frame(now.url)).body, 'new');
  pages.close(first);
  assert.throws(() => pages.prepare(first, 9, 'late', true));
  assert.equal(pages.held(), 0);
});

test('each frame keeps its own page and the oldest make room', () => {
  const pages = createPages();
  const [first, second] = [pages.open(), pages.open()];
  const [one, two] = [pages.prepare(first, 1, 'one', false), pages.prepare(second, 1, 'two', false)];
  assert.equal(pages.respond(frame(two.url)).body, 'two');
  assert.equal(pages.respond(frame(one.url)).body, 'one');
  for (let i = 0; i < SESSIONS; i++) pages.open();
  assert.equal(pages.held(), SESSIONS);
  assert.throws(() => pages.prepare(first, 2, 'late', false));
});

test('media is read by token, in pieces, and every refusal has its own answer', async () => {
  const token = 'a'.repeat(32);
  const url = `faber-media://localhost/${token}`;
  const read = async (asked: string, range: string | null) => {
    assert.equal(asked, token);
    return range === null ? { bytes: new Uint8Array([1, 2, 3]), type: 'image/png', range: null } : { bytes: new Uint8Array([2]), type: 'video/mp4', range: 'bytes 1-1/3' };
  };
  const whole = await respondMedia(new Request(url), read);
  assert.deepEqual([whole.status, whole.headers.get('content-length'), whole.headers.get('accept-ranges')], [200, '3', 'bytes']);
  assert.equal(whole.headers.get('access-control-allow-origin'), 'faber://app', 'only the screen may read the pixels');
  const piece = await respondMedia(new Request(url, { headers: { range: 'bytes=1-1' } }), read);
  assert.deepEqual([piece.status, piece.headers.get('content-range'), [...new Uint8Array(await piece.arrayBuffer())]], [206, 'bytes 1-1/3', [2]]);
  assert.match(piece.headers.get('content-security-policy') ?? '', /sandbox/);
  const never = async () => assert.fail('the engine was asked');
  for (const request of [new Request(url, { method: 'POST' }), new Request(`${url}?x`), new Request(`${url}0`), new Request('faber-media://app/x')]) {
    assert.equal((await respondMedia(request, never)).status, 403);
  }
  for (const [error, length, status] of [['error.media.closed', null, 403], ['error.media.limit', null, 413], ['error.media.gone', null, 404], ['error.media.range', 9, 416]] as const) {
    const refused = await respondMedia(new Request(url), async () => ({ error, length }));
    assert.deepEqual([refused.status, refused.headers.get('x-faber-media-error'), refused.headers.get('content-range')], [status, error, length && `bytes */${length}`]);
  }
  assert.equal((await respondMedia(new Request(url), () => Promise.reject(new Error('gone')))).status, 404);
});
