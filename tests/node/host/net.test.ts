// The way to the catalog's public directories: https to a host that was named, no redirect, and no answer without an end.
import assert from 'node:assert/strict';
import { createServer, request as plain } from 'node:http';
import type { request } from 'node:https';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { publicNet } from '../../../src/host/net.ts';

test('only the named host is asked, over https; a redirect, an error and too long an answer are refused', async (t) => {
  const asked: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url, req.headers['user-agent']);
    if (req.url === '/moved') res.writeHead(302, { location: 'https://elsewhere.example/' }).end();
    else if (req.url === '/broken') res.writeHead(500).end('no');
    else if (req.url === '/never') res.write('{');
    else res.end('{"skills":[]}');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close().closeAllConnections());
  const { port } = server.address() as AddressInfo;
  // The address stays https for the rules; only the connection goes to this server.
  const send = ((url: URL, options: object) => plain({ ...options, host: '127.0.0.1', port, path: url.pathname })) as unknown as typeof request;
  const net = publicNet(send);
  const hosts = ['directory.example'];
  assert.equal(String(await net.fetch('https://directory.example/api', { hosts })), String(Buffer.from('{"skills":[]}')));
  assert.deepEqual(asked, ['/api', 'Faber catalog search']);
  for (const [address, options] of [
    ['http://directory.example/api', {}],
    ['https://elsewhere.example/api', {}],
    ['https://directory.example/moved', {}],
    ['https://directory.example/broken', {}],
    ['https://directory.example/api', { limit: 5 }],
    ['https://directory.example/never', { stop: AbortSignal.timeout(100) }],
  ] as const) await assert.rejects(net.fetch(address, { hosts, ...options }), address);
  assert.ok(!asked.includes('elsewhere.example'));
});
