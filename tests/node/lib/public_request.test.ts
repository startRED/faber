// Every request of the product: through the proxy the environment names, only to a host whose certificate is trusted, and with
// nothing left open behind it. All on this computer: a proxy, and a TLS server it leads to whatever host was asked.
import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { type AddressInfo, connect, type Server, type Socket } from 'node:net';
import { type TestContext, test } from 'node:test';
import { createSecureContext } from 'node:tls';
import { systemProxy } from '../../../src/desktop/proxy.ts';
import { realNet } from '../../../src/engine/media/web.ts';
import { publicNet } from '../../../src/host/net.ts';
import { askSystem, type PublicAsk, proxyFor, publicFetch } from '../../../src/lib/public_request.ts';
import { defaultDownload, defaultFetch, type DownloadError, requestOf } from '../../../src/store/install.ts';
import { temporaryFolder } from '../temp.ts';
import { certificateFor } from './support/certificate.ts';

const HOST = 'host.example';
const own = certificateFor(HOST, 'localhost');
const trusts = async () => createSecureContext({ ca: own.cert });

/** Only these variables, in either spelling, until the test ends. */
const environment = (t: TestContext, given: Record<string, string>): void => {
  const all = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'].flatMap((name) => [name, name.toLowerCase()]).concat('NODE_TLS_REJECT_UNAUTHORIZED');
  const before = all.map((name) => [name, process.env[name]] as const);
  for (const name of all) delete process.env[name];
  Object.assign(process.env, given);
  t.after(() => {
    for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
};
/** Listens, and knows which connections are still open. */
const listening = async (t: TestContext, server: Server) => {
  const open = new Set<Socket>();
  server.on('connection', (socket) => {
    open.add(socket);
    socket.on('error', () => {}).on('close', () => open.delete(socket));
  });
  await new Promise<void>((done) => void server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.close();
    for (const socket of open) socket.destroy();
  });
  return { open, port: (server.address() as AddressInfo).port };
};
const emptied = async (open: ReadonlySet<unknown>, what: string): Promise<void> => {
  for (const end = Date.now() + 5000; open.size > 0; await new Promise((wake) => setTimeout(wake, 10))) assert.ok(Date.now() < end, `${open.size} open: ${what}`);
};
/** The host itself, answering by path, and a proxy that behaves as `manner` says. */
const world = async (t: TestContext) => {
  const got: string[] = [];
  const host = await listening(t, httpsServer(own, (request, response) => {
    got.push(`${request.url} ${request.headers['user-agent'] ?? ''}`.trimEnd());
    if (request.url === '/moved') response.writeHead(302, { location: 'https://elsewhere.example/' }).end();
    else if (request.url === '/empty') response.writeHead(204).end();
    else if (request.url === '/switch') response.socket!.write('HTTP/1.1 101 Switching Protocols\r\nconnection: upgrade\r\nupgrade: x\r\n\r\n');
    else if (request.url === '/informed') response.socket!.write('HTTP/1.1 103 Early Hints\r\n\r\n'.repeat(50));
    else if (request.url === '/mute') return;
    else if (request.url === '/cut') {
      response.writeHead(200, { 'content-length': 100 }).write('half');
      setTimeout(() => response.destroy(), 20);
    } else response.end('whole');
  }));
  const asked: string[] = [];
  const manner = { now: 'opens' as 'opens' | 'mute' | 'mute after 200' | 'refuses' };
  const server = httpServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    response.end('direct');
  });
  server.on('connect', (request, socket: Socket) => {
    asked.push(`CONNECT ${request.url} ${request.headers['proxy-authorization'] ?? ''}`.trimEnd());
    socket.on('error', () => {});
    if (manner.now === 'refuses') socket.write('HTTP/1.1 407 Proxy Authentication Required\r\ncontent-length: 0\r\n\r\n');
    if (manner.now === 'mute after 200' || manner.now === 'opens') socket.write('HTTP/1.1 200 OK\r\n\r\n');
    // It says no more, and closes only once the other side did.
    if (manner.now !== 'opens') return void socket.resume().on('end', () => socket.destroy());
    const on = connect(host.port, '127.0.0.1');
    on.on('error', () => socket.destroy()).on('close', () => socket.destroy());
    socket.on('close', () => on.destroy());
    socket.pipe(on).pipe(socket);
  });
  const proxy = await listening(t, server);
  return { got, host, asked, manner, proxy, at: `127.0.0.1:${proxy.port}` };
};
const get = (path: string, ask: PublicAsk = {}) => publicFetch(`https://${HOST}${path}`, { signal: AbortSignal.timeout(5000), ...ask }, trusts);

test('the search, the installers and every download go through the proxy; a test\'s own server is asked directly', async (t) => {
  const { asked, got, at, proxy } = await world(t);
  environment(t, { HTTPS_PROXY: `http://ana:s%40y@${at}` });
  const signIn = `Basic ${Buffer.from('ana:s@y').toString('base64')}`;
  const answer = await get('/file', { headers: { 'user-agent': 'Faber/1' } });
  assert.deepEqual([answer.status, await answer.text(), got], [200, 'whole', ['/file Faber/1']]);
  const fault = await defaultDownload('https://github.com/x.zip', `${temporaryFolder('proxy')}/x`, { version: '1' }).then(() => 'none', (error: DownloadError) => error.fault);
  assert.equal(fault, 'connection', 'its certificate is not trusted');
  await assert.rejects(publicNet().fetch('https://registry.example/x'));
  assert.deepEqual(asked, [`CONNECT ${HOST}:443 ${signIn}`, `CONNECT github.com:443 ${signIn}`, `CONNECT registry.example:443 ${signIn}`]);
  assert.equal(got.length, 1);
  await emptied(proxy.open, 'after an answer and after a refusal');

  asked.length = 0;
  Object.assign(process.env, { HTTPS_PROXY: at, HTTP_PROXY: at, ALL_PROXY: at });
  const origin = `http://${at}`;
  assert.equal(String(await defaultFetch(`${origin}/latest`, { version: '1', loopback: origin })), 'direct');
  assert.deepEqual(asked, ['GET /latest'], 'asked itself, not through the proxy');
  assert.equal(requestOf({ version: '1' }), publicFetch);
});

test('the proxy the system is set to is asked for each request, after the environment and never waited for long', async (t) => {
  const { asked, at, host, got } = await world(t);
  const questions: string[] = [];
  let answer: () => Promise<string | null> = async () => `http://${at}`;
  askSystem((url) => (questions.push(url), answer()));
  t.after(() => askSystem(undefined));
  environment(t, {});
  const origin = `https://localhost:${host.port}`;
  const text = async (path: string): Promise<string> => (await publicFetch(origin + path, { signal: AbortSignal.timeout(10_000) }, trusts)).text();
  assert.equal(await text('/file?secret'), 'whole');
  assert.deepEqual([questions, asked.length], [[`${origin}/`], 1], 'and it hears only the host');
  process.env['HTTPS_PROXY'] = at;
  assert.equal(await text('/'), 'whole');
  process.env['NO_PROXY'] = 'localhost';
  assert.equal(await text('/'), 'whole');
  assert.deepEqual([questions.length, asked.length], [1, 2], 'what the environment says wins');
  environment(t, {});
  for (const silent of [async () => null, () => Promise.reject(new Error('gone')), () => new Promise<never>(() => {})]) {
    answer = silent;
    assert.equal(await text('/'), 'whole');
  }
  assert.deepEqual([questions.length, asked.length, got.length], [4, 2, 6], 'then it goes direct');
});

test('the system\'s answer is read as HTTPS_PROXY would say it', async () => {
  const of = (said: string): Promise<string | null> => systemProxy({ resolveProxy: async () => said }, 'https://x.example/');
  for (const [said, proxy] of [
    ['DIRECT', null], ['', null], ['PROXY proxy.example:8080', 'http://proxy.example:8080'], ['HTTPS proxy.example:443;DIRECT', 'https://proxy.example:443'],
    ['SOCKS5 a:1080; PROXY [::1]:80; DIRECT', 'http://[::1]:80'], ['DIRECT; PROXY a:1', null], ['SOCKS a:1080', null],
  ] as const) assert.equal(await of(said), proxy, said);
});

test('a certificate nobody trusts is refused, also where the environment turns the check off', async (t) => {
  const { got, at, host } = await world(t);
  for (const more of ['', at]) {
    environment(t, { NODE_TLS_REJECT_UNAUTHORIZED: '0', HTTPS_PROXY: more });
    await assert.rejects(publicFetch(`https://localhost:${host.port}/`, { signal: AbortSignal.timeout(5000) }), /certificate/i);
  }
  environment(t, { NODE_TLS_REJECT_UNAUTHORIZED: '0' });
  await assert.rejects(realNet('1').send({ url: new URL(`https://${HOST}:${host.port}/`), addresses: ['127.0.0.1'] }, 'bytes=0-1', AbortSignal.timeout(5000)));
  assert.deepEqual(got, [], 'and nothing was asked of it');
});

test('a proxy that goes mute or refuses leaves nothing open, and the request ends', async (t) => {
  const { manner, proxy, at } = await world(t);
  environment(t, { HTTPS_PROXY: at });
  for (const now of ['mute', 'mute after 200', 'refuses'] as const) {
    manner.now = now;
    await assert.rejects(get('/', { signal: AbortSignal.timeout(300) }), now === 'refuses' ? /refused with 407/ : /abort|time/i, now);
    await emptied(proxy.open, now);
  }
  process.env['HTTPS_PROXY'] = 'socks5://127.0.0.1:9';
  await assert.rejects(get('/'), /not supported/, 'never around a proxy that cannot be used');
});

test('every request ends: a protocol switch, a flood of early answers, a mute host, a body cut or given up', async (t) => {
  const { host, at, proxy } = await world(t);
  environment(t, { HTTPS_PROXY: at });
  const moved = await get('/moved');
  assert.deepEqual([moved.status, moved.headers.get('location')], [302, 'https://elsewhere.example/']);
  await moved.body?.cancel();
  const empty = await get('/empty');
  assert.deepEqual([empty.status, empty.body], [204, null]);
  await assert.rejects(get('/switch'), /changed the protocol/);
  await assert.rejects(get('/informed'), /never answers/);
  await assert.rejects(get('/mute', { signal: AbortSignal.timeout(200) }));
  await assert.rejects((await get('/cut')).text());
  await (await get('/cut')).body?.cancel();
  await assert.rejects(get('/', { signal: AbortSignal.abort() }));
  await assert.rejects(publicFetch(`http://${at}/`), /only https/);
  await emptied(host.open, 'the host');
  await emptied(proxy.open, 'the proxy');
});

test('which proxy is asked, and which hosts stay direct, is what 2.0 read', () => {
  const proxy = 'http://proxy.example:8080';
  const of = (env: Record<string, string>, host = 'github.com'): string | null => proxyFor(host, env)?.origin ?? null;
  assert.equal(of({}), null);
  assert.equal(of({ HTTP_PROXY: proxy }), null, 'it is for http alone');
  assert.equal(of({ HTTPS_PROXY: 'proxy.example:8080' }), proxy, 'without a scheme it is http');
  assert.equal(of({ ALL_PROXY: proxy }), proxy);
  assert.equal(of({ https_proxy: proxy, ALL_PROXY: 'http://other.example' }), proxy);
  assert.equal(of({ HTTPS_PROXY: 'ftp://x' }), null);
  assert.equal(of({ HTTPS_PROXY: '' }), null);
  assert.deepEqual([proxyFor('github.com', {}), proxyFor('github.com', { NO_PROXY: '*' })], [undefined, null], 'the system is asked only when nothing is said');
  assert.equal(proxyFor('github.com', { ALL_PROXY: 'socks5h://x:1' })?.protocol, 'socks5h:');
  for (const direct of ['github.com', '.GitHub.com', 'x.example, github.com', '*']) {
    assert.equal(of({ HTTPS_PROXY: proxy, NO_PROXY: direct }), null, direct);
    assert.equal(of({ HTTPS_PROXY: proxy, no_proxy: direct }, 'api.github.com'), null, `a host under ${direct}`);
  }
  for (const other of ['', 'hub.com', 'api.github.com', 'x.example,']) assert.equal(of({ HTTPS_PROXY: proxy, NO_PROXY: other }), proxy, other);
});
