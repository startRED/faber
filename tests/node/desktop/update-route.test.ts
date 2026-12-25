import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateFetch } from '../../../src/desktop/update/route.ts';

const init = { headers: { Accept: 'x' }, signal: new AbortController().signal, redirect: 'follow' as const };
const moved = (to: string) => new Response(null, { status: 302, headers: { location: to } });
/** `says`: what the environment says of each host; `answers`: what each address gives by the named way. */
function ways(says: Record<string, unknown>, answers: Record<string, () => Response> = {}) {
  const asked: string[] = [];
  const get = updateFetch({
    said: (host) => says[host],
    named: async (url) => { asked.push(`named ${url}`); return (answers[url] ?? (() => new Response('file')))(); },
    system: async (url) => { asked.push(`system ${url}`); return new Response('file'); },
  });
  return { get, asked };
}

test('with nothing in the environment, Windows says the way and follows the redirects', async () => {
  const { get, asked } = ways({});
  await get('https://a.test/feed', init);
  assert.deepEqual(asked, ['system https://a.test/feed']);
});

test('a proxy the environment names is used at every hop, and a host kept direct is too', async () => {
  const { get, asked } = ways({ 'a.test': new URL('http://proxy:8080'), 'b.test': null }, { 'https://a.test/one': () => moved('/two'), 'https://a.test/two': () => moved('https://b.test/file') });
  assert.equal(await (await get('https://a.test/one', init)).text(), 'file');
  assert.deepEqual(asked, ['named https://a.test/one', 'named https://a.test/two', 'named https://b.test/file']);
});

test('NO_PROXY alone: only the host it names leaves the way of Windows', async () => {
  const { get, asked } = ways({ 'a.test': null }, { 'https://a.test/one': () => moved('https://b.test/file') });
  await get('https://a.test/one', init);
  assert.deepEqual(asked, ['named https://a.test/one', 'system https://b.test/file']);
});

test('a redirect never leaves https, and never goes on for ever', async () => {
  const down = ways({ 'a.test': null }, { 'https://a.test/one': () => moved('http://a.test/two') });
  await assert.rejects(down.get('https://a.test/one', init), /not https/);
  const round = ways({ 'a.test': null }, { 'https://a.test/one': () => moved('/one') });
  await assert.rejects(round.get('https://a.test/one', init), /place to place/);
  assert.equal(round.asked.length, 11);
});
