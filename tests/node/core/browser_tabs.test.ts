import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '../../../src/core/browser/tabs.ts';
import { MAX_TITLE, MAX_URL } from '../../../src/core/browser.ts';
import { decode, encode } from '../../../src/shared/codec/json.ts';
import { siteTabs } from '../../../src/shared/codec/model.ts';
import type { SiteTabs } from '../../../src/shared/model.ts';

const empty = (): SiteTabs => ({ tabs: [] });
const front = (s: SiteTabs) => t.frontTab(s);

test('a first load makes the front tab and a new address forgets the old title', () => {
  const s = empty();
  assert.ok(t.record(s, null, 'https://example.org/a', 'A'));
  assert.deepEqual(front(s), { id: 't1', url: 'https://example.org/a', title: 'A' });
  assert.equal(t.record(s, null, 'https://example.org/a', 'A'), false);
  assert.ok(t.record(s, null, 'https://example.org/b', null));
  assert.equal(front(s)?.title, undefined);
  assert.equal(s.tabs.length, 1);
});

test('only web pages are kept and titles are one short line', () => {
  const s = empty();
  for (const url of ['file:///C:/x', 'javascript:alert(1)', 'https://tauri.localhost/', 'https://me:pw@example.org/', 'about:blank']) {
    assert.equal(t.record(s, null, url, null), false, url);
  }
  assert.equal(t.record(s, null, `https://example.org/${'a'.repeat(MAX_URL)}`, null), false);
  t.record(s, null, 'http://localhost:3000/', `Line\none\t${'x'.repeat(MAX_TITLE)}`);
  const title = front(s)?.title ?? '';
  assert.ok(title.startsWith('Line one x') && title.length === MAX_TITLE, title);
  assert.equal(t.keptTitle('Safe\u202etxt.exe\u200b page'), 'Safetxt.exe page');
  assert.equal(t.keptUrl('https://example.org/back#access_token=x'), 'https://example.org/back');
});

test("tab ids only grow and the front and agent's tabs outlive the cap", () => {
  const s = empty();
  t.record(s, null, 'https://example.org/0', null);
  s.agent = t.add(s, 'https://example.org/agent', '');
  for (let n = 0; n < t.MAX_TABS + 3; n++) t.add(s, `https://example.org/${n}`, '');
  assert.equal(s.tabs.length, t.MAX_TABS);
  assert.ok(t.getTab(s, 't1') && t.getTab(s, 't2'));
  assert.equal(t.add(s, 'https://example.org/next', ''), `t${t.MAX_TABS + 6}`);
  assert.equal(t.record(s, 't3', 'https://example.org/gone', null), false);
  s.tabs.pop();
  assert.equal(t.add(s, '', ''), `t${t.MAX_TABS + 7}`);
});

test("the agent opens its own tab unless the front one is blank and never takes the person's", () => {
  const s = empty();
  const first = t.agentTab(s);
  assert.deepEqual([s.front, s.agent], [first, first]);
  t.record(s, first, 'https://example.org/agent', null);
  assert.equal(t.agentTab(s), first);
  const mine = t.newTab(s);
  t.record(s, mine, 'https://example.org/mine', null);
  assert.equal(t.agentTab(s), first);
  t.close(s, first);
  const next = t.agentTab(s);
  assert.ok(next !== mine && next !== first);
  assert.equal(s.front, mine);
  delete s.agent;
  const blank = t.newTab(s);
  assert.equal(t.agentTab(s), blank);
});

test('closing moves the front to the next tab and a closed page comes back once', () => {
  const s = empty();
  const ids = [0, 1, 2].map((n) => {
    const id = t.newTab(s);
    t.record(s, id, `https://example.org/${n}`, `Page ${n}`);
    return id;
  }) as [string, string, string];
  t.bring(s, ids[1]);
  assert.ok(t.close(s, ids[1]));
  assert.equal(s.front, ids[2]);
  t.close(s, ids[2]);
  assert.equal(s.front, ids[0]);
  const again = t.reopen(s);
  assert.deepEqual([front(s)?.url, front(s)?.title], ['https://example.org/2', 'Page 2']);
  assert.notEqual(again, ids[2]);
  assert.equal(t.getTab(s, t.reopen(s) ?? '')?.url, 'https://example.org/1');
  assert.equal(t.reopen(s), null);
  t.closeOthers(s, ids[0]);
  assert.equal(s.tabs.length, 1);
  assert.ok(!t.close(s, 't99') && !t.bring(s, 't99'));
  t.close(s, t.newTab(s));
  assert.ok(!(s.closed ?? []).some((c) => c.url === ''));
});

test("a card's page shows in its own tab when one has it", () => {
  const s = empty();
  const agent = t.agentTab(s);
  t.record(s, agent, 'https://example.org/guide', null);
  const mine = t.newTab(s);
  t.record(s, mine, 'https://example.org/mine', null);
  assert.equal(t.show(s, 'https://example.org/guide'), agent);
  assert.equal(s.front, agent);
  const other = t.show(s, 'https://example.org/other');
  assert.ok(other !== agent && other !== mine);
});

test('a saved record reads back the same and an old one goes on from its tabs', () => {
  const s = empty();
  t.record(s, null, 'https://example.org/', 'Example');
  const text = '{"tabs":[{"id":"t1","url":"https://example.org/","title":"Example"}],"front":"t1","next":1}';
  assert.equal(encode(siteTabs, s), text);
  assert.equal(t.add(decode(siteTabs, '{"tabs":[{"id":"t4","url":"https://example.org/"}]}'), '', ''), 't5');
});
