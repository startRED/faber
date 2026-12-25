// node --test scripts: the mirror reads its options strictly, answers only loopback pages and copies only allow-listed,
// non-secret records from the real data folder.

import assert from 'node:assert/strict';
import test from 'node:test';
import { loopbackRequest, parseArgs } from './mirror.mjs';

test('options: defaults, the CLI forms and every bad value refused', () => {
  assert.deepEqual(parseArgs([]), { cmd: 'serve', files: [], seed: 'work', port: 4320, lang: 'pt-BR', size: { w: 1440, h: 900 }, build: true });
  const o = parseArgs(['--seed', 'empty', '--port', '5000', '--lang', 'en', '--size', '720x480', '--no-build']);
  assert.deepEqual([o.seed, o.port, o.lang, o.size, o.build], ['empty', 5000, 'en', { w: 720, h: 480 }, false]);
  assert.deepEqual(parseArgs(['shot', 'a.png']).files, ['a.png']);
  assert.equal(parseArgs(['compare', 'b.png', 'o.png', '--port', '4321']).cmd, 'compare');
  assert.equal(parseArgs(['--recording', 'mirror/run.jsonl']).recording, 'mirror/run.jsonl');
  for (const bad of [['--seed', 'real'], ['--port', '80'], ['--port', 'x'], ['--size', '1440'], ['--lang', 'pt;rm'], ['--wat'], ['shot'],
    ['compare', 'b.png'], ['--seed'], ['extra.png'], ['--recording', '../secret.jsonl'], ['--recording', 'claude/a.json']]) {
    assert.throws(() => parseArgs(bad), undefined, bad.join(' '));
  }
});

test('loopback only: the Host and any Origin must be this PC at the mirror port', () => {
  assert.equal(loopbackRequest({ host: '127.0.0.1:4320' }, 4320), true);
  assert.equal(loopbackRequest({ host: 'localhost:4320', origin: 'http://localhost:4320' }, 4320), true);
  assert.equal(loopbackRequest({ host: '127.0.0.1:4320', origin: 'http://127.0.0.1:4320' }, 4320), true);
  assert.equal(loopbackRequest({ host: 'evil.example:4320' }, 4320), false, 'DNS rebinding');
  assert.equal(loopbackRequest({ host: '192.168.0.2:4320' }, 4320), false);
  assert.equal(loopbackRequest({}, 4320), false);
  assert.equal(loopbackRequest({ host: '127.0.0.1:4320', origin: 'https://evil.example' }, 4320), false, 'another site');
  assert.equal(loopbackRequest({ host: '127.0.0.1:4320', origin: 'null' }, 4320), false);
  assert.equal(loopbackRequest({ host: '127.0.0.1:9999' }, 4320), false);
});

test("the person's own data is no seed: there is no way to point the mirror at it", () => {
  for (const argv of [['--seed', 'copy'], ['--seed', 'data'], ['--data', 'x'], ['--exe', 'x']]) assert.throws(() => parseArgs(argv), argv.join(' '));
});
