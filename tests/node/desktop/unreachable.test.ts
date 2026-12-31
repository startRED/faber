// What a page that did not open says, with no window: its words, when it stays quiet, and that no real page is ever touched.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { wordsIn } from '../../../src/desktop/pane/question-rules.ts';
import { tellUnreachable, unreachableScript } from '../../../src/desktop/pane/unreachable.ts';

interface Line { tag: string; textContent: string; style: { cssText: string } }

/** Runs the script in a page at `href` that holds `already` elements, and gives the lines it wrote. */
function written(script: string, href = 'chrome-error://chromewebdata/', already = 0): Line[] {
  const lines: Line[] = [];
  runInNewContext(script, {
    location: { href },
    document: {
      documentElement: { style: {} },
      body: { childElementCount: already, style: {}, append: (line: Line) => void lines.push(line) },
      createElement: (tag: string) => ({ tag, textContent: '', style: { cssText: '' } }),
    },
  });
  return lines;
}

test('an address where nothing answers says so, with what to look at, in the language of the screen', () => {
  const said = written(unreachableScript(wordsIn('pt-BR'), 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/')!).map((line) => line.textContent);
  assert.deepEqual(said, ['Esta página não abriu', 'http://localhost:3000/', 'Nada responde neste endereço. Se for o seu app, veja se ele está rodando.', 'Recarregue para tentar de novo.', 'ERR_CONNECTION_REFUSED']);
  const other = written(unreachableScript(wordsIn('en'), 'ERR_CERT_INVALID', 'https://a.example/')!).map((line) => line.textContent);
  assert.deepEqual(other, ['This page did not open', 'https://a.example/', 'Reload to try again.', 'ERR_CERT_INVALID'], 'a reason it does not know adds no guess');
});

test('a stopped load and one Faber refused say nothing', () => {
  for (const code of ['', 'ERR_ABORTED', 'ERR_BLOCKED_BY_CLIENT', 'ERR_BLOCKED_BY_RESPONSE']) assert.equal(unreachableScript(wordsIn('en'), code, 'https://a.example/'), null, code);
});

test('a page that came meanwhile is never touched, and an address is only ever text', () => {
  const address = 'https://a.example/?q=</script><b>"\'\u2028${1}';
  const script = unreachableScript(wordsIn('en'), 'ERR_NAME_NOT_RESOLVED', address)!;
  assert.deepEqual(written(script, 'https://b.example/'), []);
  assert.deepEqual(written(script, undefined, 1), [], 'nor one that already says something');
  assert.equal(written(script)[1]!.textContent, address);
  assert.ok(!script.includes('</script'));
});

test('a second address typed at once is never told with the failure of the first', () => {
  const ran: string[] = [];
  let loading = false;
  const page = Object.assign(new EventEmitter(), { isLoading: () => loading, executeJavaScript: async (script: string) => void ran.push(script) });
  tellUnreachable(page as unknown as Parameters<typeof tellUnreachable>[0], () => wordsIn('en'));
  const start = (isMainFrame = true) => void page.emit('did-start-navigation', { isMainFrame, isSameDocument: false });
  const fail = (code: string, url: string, isMainFrame = true) => void page.emit('did-fail-load', {}, -1, code, url, isMainFrame);
  start();
  fail('ERR_CONNECTION_REFUSED', 'http://localhost:1/');
  loading = true;
  start();
  page.emit('did-stop-loading');
  assert.equal(ran.length, 0, 'the first is over before it was said');
  fail('ERR_EMPTY_RESPONSE', 'http://localhost:2/');
  start(false);
  fail('ERR_FAILED', 'https://ad.example/', false);
  loading = false;
  page.emit('did-stop-loading');
  assert.deepEqual(written(ran[0]!).map((line) => line.textContent)[1], 'http://localhost:2/');
  page.emit('did-stop-loading');
  assert.equal(ran.length, 1, 'and it is said once');
});
