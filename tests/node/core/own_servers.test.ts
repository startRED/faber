import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as o from '../../../src/core/own_servers.ts';
import type { OwnServer } from '../../../src/shared/model.ts';

const program = (name: string): OwnServer => ({ name, revision: '', command: 'npx', env: { TOKEN: 's3cret' } });
const web = (url: string): OwnServer => ({ name: 'docs', revision: '', url });
const error = (draft: OwnServer, saved: OwnServer[] = [], edit = false) => {
  const r = o.save(saved, draft, edit, '1');
  return r.ok ? null : r.error;
};
const saved = (draft: OwnServer, before: OwnServer[] = [], edit = false): OwnServer[] => {
  const r = o.save(before, draft, edit, edit ? '2' : '1');
  assert.ok(r.ok);
  return r.servers;
};

test('only plain names and safe addresses are saved', () => {
  for (const bad of ['', 'Docs', '-docs', 'a b', 'a_b', 'faber.x', 'a'.repeat(33)]) assert.equal(error(program(bad)), 'error.ownServer.name', bad);
  for (const good of ['https://example.com/mcp', 'http://localhost:3000/mcp', 'http://127.0.0.1/mcp', 'http://[::1]:8/x']) {
    assert.equal(error(web(good)), null, good);
  }
  for (const bad of ['http://example.com/mcp', 'http://localhost.example.com', 'file:///c', 'ws://localhost', 'https://u:p@example.com', 'no']) {
    assert.equal(error(web(bad)), 'error.ownServer.address', bad);
  }
  assert.equal(error(web('')), 'error.ownServer.command');
  assert.equal(error({ ...web('https://example.com'), headers: { 'X-Key': 'a\r\nX-Other: b' } }), 'error.ownServer.header');
  assert.equal(error({ ...program('x'), env: { '1A': 'v' } }), 'error.ownServer.variable');
});

test('an edit keeps the values the screen never got and a name is taken once', () => {
  const first = saved(program('docs'));
  assert.equal(error(program('docs'), first), 'error.ownServer.exists');
  assert.equal(error(program('other'), first, true), 'error.ownServer.gone');
  const next = saved({ ...program('docs'), env: { TOKEN: '', NEW: 'n' } }, first, true);
  assert.deepEqual(next[0], { name: 'docs', revision: '2', command: 'npx', env: { TOKEN: 's3cret', NEW: 'n' } });
  const shown = JSON.stringify(o.view(next[0] as OwnServer));
  assert.ok(shown.includes('TOKEN') && !shown.includes('s3cret'), shown);
  assert.equal(o.fullName(next[0] as OwnServer), 'own-docs');
});

test('a web server drops what only a program has, and the limits hold', () => {
  assert.deepEqual(saved({ ...web(' https://x.com '), command: 'npx', args: ['a'], env: { A: 'b' } })[0], { name: 'docs', revision: '1', url: 'https://x.com' });
  const big = (name: string): OwnServer => ({ ...program(name), args: ['x'.repeat(9000)] });
  assert.equal(error(big('two'), [big('one')]), 'error.ownServer.tooMuch');
  assert.equal(o.withinLimits([big('one'), big('two'), program('three')]).length, 1);
  assert.equal(o.withinLimits(Array.from({ length: 30 }, (_, i) => program(`s${i}`))).length, o.MAX_SERVERS);
});
