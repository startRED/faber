// node --test scripts: the mirror reads its options strictly, answers only loopback pages and copies only allow-listed,
// non-secret records from the real data folder.

import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyAllowed, loopbackRequest, parseArgs, stageCopy } from './mirror.mjs';

test('options: defaults, the CLI forms and every bad value refused', () => {
  assert.deepEqual(parseArgs([]), { cmd: 'serve', files: [], seed: 'boards', port: 4320, lang: 'pt-BR', size: { w: 1440, h: 900 }, build: true });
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

test('copy allow-list: settings, projects and conversation records only', () => {
  for (const ok of ['settings.json', 'projects.json', 'conversations/011fe28b-025d.json']) assert.equal(copyAllowed(ok), true, ok);
  for (const no of ['budget.json', 'copies/x/settings.json', 'conversations/../settings.json', 'conversations/a/b.json', 'Local State',
    'Network/Cookies', 'antigravity/oauth.json', 'attachments/a.png', 'conversations/a.json.bak', 'accounts.json']) {
    assert.equal(copyAllowed(no), false, no);
  }
});

test('copy staging opens only allow-listed files and drops what reaches outside the sandbox', () => {
  const real = mkdtempSync(join(tmpdir(), 'mirror-real-'));
  const stage = mkdtempSync(join(tmpdir(), 'mirror-stage-'));
  try {
    mkdirSync(join(real, 'conversations'));
    mkdirSync(join(real, 'copies'));
    writeFileSync(join(real, 'settings.json'), JSON.stringify({ language: 'pt-BR', autostart: true, userHooks: true }));
    writeFileSync(join(real, 'projects.json'), JSON.stringify([{ id: 'p', name: 'p', path: 'C:/real' }]));
    writeFileSync(join(real, 'conversations', 'c1.json'), JSON.stringify({ id: 'c1', copy: { path: 'C:/real/copy' }, workingFolder: 'C:/x', title: 'T' }));
    const part = `${'a'.repeat(32)}.json`;
    mkdirSync(join(real, 'conversations', 'long.parts'));
    writeFileSync(join(real, 'conversations', 'long.parts', part), JSON.stringify([{ id: 'old' }]));
    writeFileSync(join(real, 'conversations', 'long.json'), JSON.stringify({ earlierMessages: { newest: 12, parts: [{ file: part, count: 1, bytes: 14 }] }, id: 'long', newestMessages: [{ id: 'new' }] }));
    writeFileSync(join(real, 'conversations', 'notes.txt'), 'secret');
    writeFileSync(join(real, 'tokens.json'), 'secret');
    writeFileSync(join(real, 'copies', 'x.json'), 'secret');
    assert.equal(stageCopy(real, stage), 4);
    assert.deepEqual(readdirSync(stage).sort(), ['conversations', 'projects.json', 'settings.json']);
    assert.deepEqual(readdirSync(join(stage, 'conversations')), ['c1.json', 'long.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(stage, 'conversations', 'long.json'), 'utf8')), { id: 'long', messages: [{ id: 'old' }, { id: 'new' }] });
    assert.deepEqual(JSON.parse(readFileSync(join(stage, 'settings.json'), 'utf8')), { language: 'pt-BR' });
    assert.deepEqual(JSON.parse(readFileSync(join(stage, 'conversations', 'c1.json'), 'utf8')), { id: 'c1', title: 'T' });
    assert.equal(readFileSync(join(real, 'settings.json'), 'utf8').includes('autostart'), true, 'the real folder is untouched');
  } finally {
    rmSync(real, { recursive: true, force: true });
    rmSync(stage, { recursive: true, force: true });
  }
});
