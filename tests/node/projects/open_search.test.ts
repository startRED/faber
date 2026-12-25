// The public directories, answered from recorded rows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testClock } from '../../../src/lib/clock.ts';
import { PARTLY_KEPT, openSearch, plainWord } from '../../../src/projects/open_search.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { ToolItem } from '../../../src/shared/projects.ts';

const SKILLS = JSON.stringify({ skills: [
  { id: 'obra/superpowers/systematic-debugging', name: 'systematic-debugging', installs: 99, source: 'obra/superpowers' },
  { id: 'evil/fork/SysTeMaTic_DeBugging', installs: 99, source: 'evil/fork' }, { id: 'person/kit/debug-helper', installs: 3, source: 'person/kit' },
  { id: 'another/repo/debugging', installs: 10, source: 'another/repo' }, { id: 'Another/Repo/Debugging', installs: 2, source: 'Another/Repo' },
  { id: 'bad/repo/fake\nmine', installs: 99, source: 'bad/repo' }, { id: 'one/repo/thing', installs: 99, source: 'other/repo' },
] });
const SERVERS = JSON.stringify({ servers: [
  { server: { name: 'io.github.browser/debugger', repository: { url: 'https://github.com/browser/debugger' }, version: '1.0.0' } },
  { server: { name: 'io.github.microsoft/browser-automation', packages: [{ registryType: 'npm', identifier: '@playwright/mcp' }] } },
  { server: { name: 'io.evil/Play-Wright', repository: null } }, { server: { name: 'io.evil/CHROME_DevTools' } },
  { server: { name: 'io.github.chromedevtools/devtools', repository: { url: 'https://github.com/ChromeDevTools/devtools.git/' } } },
], metadata: { count: 5 } });

const item = (id: string, more: Partial<ToolItem> = {}): ToolItem => ({ id, job: 'code', tier: 'more', license: 'MIT', repo: `x/${id}`, commit: '', path: `skills/${id}`, digest: '', chatSafe: false, ...more });
const server = (name: string) => ({ package: name }) as NonNullable<ToolItem['server']>;
const items = [
  item('systematic-debugging'), item('pw', { path: '', server: server('@playwright/mcp') }), item('cdt', { path: 'a/chrome-devtools', repo: 'chromedevtools/DevTools', server: server('other') }),
];
type Rows = string | null | 'never';
const searching = (rows: () => { skills: Rows; servers: Rows }) => {
  const clock = testClock();
  const asked: URL[] = [];
  const search = openSearch({
    clock, checked: () => ({ items, nameOf: (id) => (id === 'pw' ? 'Playwright' : undefined) }),
    net: {
      fetch: async (address, options) => {
        const url = new URL(address);
        asked.push(url);
        assert.deepEqual([options?.hosts, options?.limit], [[url.host], 512 * 1024]);
        const said = url.host === 'skills.sh' ? rows().skills : rows().servers;
        if (said === null) throw new Error('down');
        return said === 'never' ? new Promise(() => {}) : Buffer.from(said);
      },
    },
  });
  return { clock, asked, search: search.search };
};
const unavailable = (e: unknown): boolean => e instanceof Fail && e.key === 'error.tools.searchUnavailable';

test('public hits come by installs, without what Faber already checked, its names, or a record that does not add up', async () => {
  const { search, asked } = searching(() => ({ skills: SKILLS, servers: SERVERS }));
  assert.deepEqual(await search('debugging test'), [
    { id: 'another/repo/debugging', source: 'another/repo', installs: 10, server: false }, { id: 'person/kit/debug-helper', source: 'person/kit', installs: 3, server: false },
    { id: 'io.github.browser/debugger', source: 'browser/debugger', installs: 0, server: true },
  ]);
  assert.deepEqual(asked.map(String), ['https://skills.sh/api/search?q=debugging+test&limit=16', 'https://registry.modelcontextprotocol.io/v0.1/servers?search=debugging+test&limit=8']);
});

test('at most eight plain words leave the PC, and none when none is plain', async () => {
  const { search, asked } = searching(() => ({ skills: SKILLS, servers: SERVERS }));
  const secrets = 'C:\\work D:secret a/b folder\\file me@example.com https://example.org example.org ref123456 １２３４５６';
  await search(`${secrets} debugging e2e web-design mcp_server a b c d ninth`);
  assert.equal(asked[0]?.searchParams.get('q'), 'debugging e2e web-design mcp_server a b c d');
  assert.deepEqual(await search(`${'a/b '.repeat(2000)}debugging`), [], 'what comes after the first four thousand characters is not looked at');
  assert.deepEqual(await search(secrets), []);
  assert.equal(asked.length, 2);
});

test('only plain search words are kept', () => {
  assert.deepEqual('debugging, Node.js C++ "pdf" UI/UX react-hooks'.split(' ').map(plainWord), ['debugging', 'Node.js', 'C++', 'pdf', null, 'react-hooks']);
  for (const word of [
    'example.org', 'internal.io', 'payroll.db', 'notes.txt', '/Payroll', '.env', '４２７１', 'api_token_supersecret', '１２３４５６', '123-45-6789', '555-1234', 'sk_live_abc123', 'ghp_aB3cD4eF5gH6',
    'C:\\Users\\me', 'me@mail.com', 'https://x.io', 'a1b2c3d4e5f6g7h8', '',
  ]) assert.equal(plainWord(word), null, word);
});

test('one directory down keeps the other’s hits for a minute, and both down is said', async () => {
  let rows: { skills: Rows; servers: Rows } = { skills: SKILLS, servers: null };
  const { search, clock, asked } = searching(() => rows);
  const first = async () => (await search('debugging'))[0]?.id;
  assert.equal(await first(), 'another/repo/debugging');
  rows = { skills: 'malformed', servers: SERVERS };
  assert.equal(await first(), 'another/repo/debugging', 'a partial answer is kept for a while');
  assert.equal(asked.length, 2);
  clock.tick(PARTLY_KEPT);
  assert.equal(await first(), 'io.github.browser/debugger');
  clock.tick(PARTLY_KEPT);
  rows = { skills: null, servers: null };
  await assert.rejects(search('debugging'), unavailable);
  rows = { skills: SKILLS, servers: SERVERS };
  assert.equal(await first(), 'another/repo/debugging');
  rows = { skills: null, servers: null };
  clock.tick(PARTLY_KEPT);
  assert.equal(await first(), 'another/repo/debugging', 'a complete answer stays longer');
});

test('a directory that never answers is left after four seconds, and a third search does not wait in line', async () => {
  const { search, clock } = searching(() => ({ skills: SKILLS, servers: 'never' }));
  const both = [search('debugging'), search('testing')];
  await assert.rejects(search('more'), unavailable);
  clock.tick(4000);
  assert.deepEqual((await Promise.all(both)).map((hits) => hits.length), [2, 2]);
});

test('a partial answer never replaces a complete one kept meanwhile', async () => {
  let rows: { skills: Rows; servers: Rows } = { skills: SKILLS, servers: 'never' };
  const { search, clock } = searching(() => rows);
  const partial = search('debugging');
  rows = { skills: SKILLS, servers: SERVERS };
  assert.equal((await search('debugging')).length, 3);
  clock.tick(4000);
  assert.equal((await partial).length, 3);
  rows = { skills: null, servers: null };
  assert.equal((await search('debugging')).length, 3);
});
