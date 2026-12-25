import assert from 'node:assert/strict';
import test from 'node:test';
import { bounds, CHUNK, kind, MediaError } from '../../../src/engine/media/kind.ts';
import { type Answer, fetchWith, isPublic, ITEM_LIMIT, type Net, policy, sniff } from '../../../src/engine/media/web.ts';

const png = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const answer = (status: number, headers: Record<string, string>, body: Buffer = Buffer.alloc(0)): Answer => {
  let left: Buffer | null = body;
  return {
    status,
    header: (name) => headers[name],
    chunk: async () => {
      const piece = left;
      left = null;
      return piece;
    },
    close: () => {},
  };
};
const partial = (body: Buffer, total = body.length): Answer => answer(206, { 'content-range': `bytes 0-${body.length - 1}/${total}` }, body);
const net = (send: Net['send'], addresses: string[] = ['8.8.8.8']): Net & { lookups: number } => {
  const made = {
    lookups: 0,
    send,
    resolve: async () => {
      made.lookups += 1;
      return addresses;
    },
  };
  return made;
};
const open = (url: string, given: Net, range?: string, probe = false, blocked: string[] = []) =>
  fetchWith(new URL(url), range, probe, (u) => policy('live', blocked, u), given, new AbortController().signal);
const key = async (work: Promise<unknown>): Promise<string> => work.then(() => 'accepted', (e: unknown) => (e as MediaError).key);

test('local and reserved addresses are not public', () => {
  for (const address of ['0.0.0.0', '10.5.4.3', '100.127.0.1', '127.0.0.1', '169.254.169.254', '172.31.9.2', '192.0.2.1', '192.168.0.1', '198.19.0.1', '198.51.100.80', '203.0.113.1', '224.0.0.1', '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', 'fd01::1', 'fe80::1', 'ff02::1', '2001:db8::1', '2002:7f00:1::1', '3fff::1']) {
    assert.equal(isPublic(address), false, address);
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(isPublic(address), true, address);
});

test('refused settings and addresses never reach the resolver, and a mixed answer is refused', async () => {
  const given = net(async () => assert.fail('nothing is sent'));
  for (const [web, url, expected] of [['off', 'https://p.invalid/x', 'webOff'], ['cached', 'https://p.invalid/x', 'webCached'], ['live', 'http://p.invalid/x', 'webHttps'], ['live', 'https://u:p@p.invalid/x', 'webHttps'], ['live', 'https://cdn.blocked.invalid/x', 'webBlocked'], ['live', 'https://127.0.0.1/x', 'webPrivate'], ['live', 'https://[::1]/x', 'webPrivate']] as const) {
    const found = await key(fetchWith(new URL(url), undefined, false, (u) => policy(web, ['blocked.invalid'], u), given, new AbortController().signal));
    assert.equal(found, `error.media.${expected}`, url);
  }
  assert.equal(given.lookups, 0);
  assert.equal(await key(open('https://p.invalid/x', net(async () => assert.fail('nothing'), ['8.8.8.8', '10.0.0.1']))), 'error.media.webPrivate');
});

test('a redirect is judged like the first address, and resolved again', async () => {
  for (const [location, expected, lookups] of [['http://fixture.invalid/d', 'webHttps', 1], ['https://127.0.0.1/s', 'webPrivate', 1], ['https://sub.blocked.invalid/s', 'webBlocked', 1]] as const) {
    const given = net(async () => answer(302, { location }));
    assert.equal(await key(open('https://fixture.invalid/x', given, undefined, false, ['blocked.invalid'])), `error.media.${expected}`);
    assert.equal(given.lookups, lookups);
  }
});

test('the pin holds for the second request, and a choice taken back discards the reply', async () => {
  const video = Buffer.alloc(6000);
  video.set([0x1a, 0x45, 0xdf, 0xa3]);
  video.write('\x42\x82\x84webm', 4, 'latin1');
  const asked: string[] = [];
  const given = net(async (_, range) => {
    asked.push(range);
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(range)!.map(Number) as unknown as [number, number, number];
    const end = Math.min(to, 5999);
    return answer(206, { 'content-range': `bytes ${from}-${end}/6000` }, video.subarray(from, end + 1));
  });
  const chunk = await open('https://fixture.invalid/v', given, 'bytes=5000-5009');
  assert.deepEqual([chunk.type, chunk.bytes.length, chunk.contentRange, given.lookups], ['video/webm', 10, 'bytes 5000-5009/6000', 1]);
  assert.deepEqual(asked, ['bytes=0-4095', 'bytes=5000-5009']);
  let revoked = false;
  const late = net(async () => {
    revoked = true;
    return partial(png);
  });
  const check = (u: URL): void => {
    if (revoked) throw new MediaError('error.media.closed');
    policy('live', [], u);
  };
  assert.equal(await key(fetchWith(new URL('https://fixture.invalid/p'), undefined, false, check, late, new AbortController().signal)), 'error.media.closed');
});

test('size, kind, extra bytes and a busy host have their own keys', async () => {
  assert.equal(await key(open('https://f.invalid/a', net(async () => partial(Buffer.alloc(4096), ITEM_LIMIT + 1)))), 'error.media.webSize');
  assert.equal(await key(open('https://f.invalid/a', net(async () => partial(Buffer.from('<html></html>'))))), 'error.media.webKind');
  const longer = answer(206, { 'content-range': 'bytes 0-5999/6000' }, Buffer.alloc(6001));
  assert.equal(await key(open('https://f.invalid/a', net(async () => longer), 'bytes=0-')), 'error.media.webUnreachable');
  for (const [status, header, expected, delay] of [[429, '11', 'webBusy', 11], [429, '0', 'webBusy', undefined], [429, '16', 'webBusy', undefined], [503, '11', 'webUnreachable', undefined]] as const) {
    const refusal = await open('https://f.invalid/a', net(async () => answer(status, { 'retry-after': header })), undefined, true).then(() => assert.fail('accepted'), (e: MediaError) => e);
    assert.deepEqual([refusal.key, refusal.retryAfter], [`error.media.${expected}`, delay]);
  }
});

test('a file is what its bytes say, and a range is at most one chunk', () => {
  assert.equal(sniff(png), 'image/png');
  assert.equal(sniff(Buffer.from('RIFF\0\0\0\0WAVE', 'latin1')), 'audio/wav');
  assert.equal(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'image/svg+xml');
  assert.equal(sniff(Buffer.from('<!DOCTYPE html><html><svg>')), undefined);
  assert.equal(kind('a.jpg', png), undefined);
  assert.deepEqual(bounds('bytes=0-', 3 * CHUNK), [0, CHUNK - 1]);
  assert.deepEqual(bounds('bytes=-10', 100), [90, 99]);
  assert.equal(bounds('bytes=100-', 100), undefined);
  assert.equal(bounds('bytes=0-1,3-4', 100), undefined);
});
