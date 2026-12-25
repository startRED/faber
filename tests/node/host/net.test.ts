// The way to the catalog's public directories: https to a host that was named, no redirect, and no answer without an end.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicNet } from '../../../src/host/net.ts';
import type { PublicAsk } from '../../../src/lib/public_request.ts';

test('only the named host is asked, over https; a redirect, an error and too long an answer are refused', async () => {
  const asked: unknown[] = [];
  let left = 0;
  const body = (text: string, ends = true) => new ReadableStream<Uint8Array>({
    start(to) {
      to.enqueue(Buffer.from(text));
      if (ends) to.close();
    },
    cancel: () => void left++,
  });
  const answers: Record<string, () => Response> = {
    '/api': () => new Response(body('{"skills":[]}')),
    '/moved': () => new Response(body('', false), { status: 302, headers: { location: 'https://elsewhere.example/' } }),
    '/broken': () => new Response(body('no', false), { status: 500 }),
    '/long': () => new Response(body('too long', false)),
    '/none': () => new Response(null, { status: 204 }),
  };
  const net = publicNet(async (url: string, ask: PublicAsk = {}) => {
    asked.push(url, ask.headers?.['user-agent'], ask.signal instanceof AbortSignal);
    return answers[new URL(url).pathname]!();
  });
  const hosts = ['directory.example'];
  assert.equal(String(await net.fetch('https://directory.example/api', { hosts })), '{"skills":[]}');
  assert.deepEqual(asked, ['https://directory.example/api', 'Faber catalog search', true], 'it always has an end');
  assert.equal((await net.fetch('https://directory.example/none', { hosts })).length, 0);
  for (const address of ['http://directory.example/api', 'https://elsewhere.example/api', 'https://directory.example:8443/api']) await assert.rejects(net.fetch(address, { hosts }), /not an address/);
  assert.equal(asked.length, 6);
  for (const path of ['/moved', '/broken', '/long']) await assert.rejects(net.fetch(`https://directory.example${path}`, { hosts, limit: 5 }), path);
  assert.equal(left, 3, 'what was not read is given up');
});
