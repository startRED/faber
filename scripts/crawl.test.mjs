// node --test scripts: the crawler reads its options strictly, knows every translation key, folds repeats into one finding and
// writes the report; the page probe is valid page code that names the shell commands it keeps inside the sandbox.

import assert from 'node:assert/strict';
import test from 'node:test';
import { collect, keysOfEnglish, parseArgs, renderMarkdown } from './crawl.mjs';
import { BLOCKED_COMMANDS, probeSource } from './crawl-page.mjs';

test('options: defaults, every flag and every bad value refused', () => {
  const d = parseArgs([]);
  assert.deepEqual([d.seed, d.size, d.port, d.journeys, d.crawl, d.attach, d.strict], ['boards', { w: 1920, h: 1080 }, 4341, true, true, false, false]);
  const o = parseArgs(['--seed', 'copy', '--size', '720x900', '--port', '4350', '--only', 'settings,palette', '--no-journeys', '--attach', '--strict', '--out', 'x']);
  assert.deepEqual([o.seed, o.size, o.port, o.only, o.journeys, o.attach, o.strict, o.out], ['copy', { w: 720, h: 900 }, 4350, ['settings', 'palette'], false, true, true, 'x']);
  for (const bad of [['--seed', 'real'], ['--port', '80'], ['--port', '4320'], ['--size', '1920'], ['--lang', 'pt;rm'], ['--wat'], ['--seed']]) {
    assert.throws(() => parseArgs(bad), undefined, bad.join(' '));
  }
});

test('translation keys are read from the English file, one per quoted name', () => {
  const keys = keysOfEnglish('export const en = {\n  "set.language": "Language",\n  "notes.version": "Version {version}",\n  // "gone.key": "a comment"\n} as const;');
  assert.deepEqual(keys, ['set.language', 'notes.version']);
});

test('the same finding found again is one row that says where else it shows', () => {
  const f = (screen, detail = 'x') => ({ kind: 'clipped', detail, screen, step: 's', shot: '' });
  const list = collect([f('home'), f('home'), f('settings'), f('home', 'other'), { ...f('home', 'boom'), kind: 'error' }, { ...f('home', 'idle'), kind: 'dead-click' }]);
  assert.equal(list.length, 4);
  const first = list.find((x) => x.detail === 'x');
  assert.deepEqual([first.count, first.also, first.severity], [3, ['settings'], 'medium']);
  assert.equal(list.find((x) => x.kind === 'error').severity, 'high');
  assert.equal(list.find((x) => x.kind === 'dead-click').severity, 'low');
});

test('the markdown report lists the worst first and links each picture', () => {
  const findings = collect([
    { kind: 'clipped', detail: 'a | b', screen: 'home', step: 'click', shot: 'shots/001-clipped.png' },
    { kind: 'error', detail: 'boom', screen: 'settings', step: '', shot: 'shots/002-error.png' },
  ]);
  const md = renderMarkdown({ seed: 'boards', size: '1920x1080', clicks: 7, screens: [{ name: 'home', controls: 9, clicked: 7, skipped: 2, note: '' }], journeys: [{ name: 'double send', ok: false, note: 'stopped' }], findings });
  assert.ok(md.indexOf('| error |') < md.indexOf('| clipped |'), 'high before medium');
  assert.match(md, /\[shots\/001-clipped\.png\]\(shots\/001-clipped\.png\)/);
  assert.match(md, /a \/ b/, 'a pipe in a detail cannot break the table');
  assert.match(md, /7 controls clicked on 1 screens, 1 journeys, 2 findings \(1 high, 1 medium, 0 low\)/);
  assert.match(md, /double send: FAILED \(stopped\)/);
});

test('the page probe is valid page code and keeps windows, folders, links, sign-in and installs out of the sandbox', () => {
  const source = probeSource(['set.language', 'notes.version']);
  assert.doesNotThrow(() => new Function(source));
  assert.match(source, /"prefixes":\["set","notes"\]/);
  const block = new RegExp(BLOCKED_COMMANDS);
  for (const cmd of ['plugin:window|close', 'plugin:dialog|open', 'open_link', 'open_folders', 'add_project', 'setup_sign_in', 'tools_install', 'update_restart', 'storage_move_request']) {
    assert.equal(block.test(cmd), true, cmd);
  }
  for (const cmd of ['state', 'send', 'save_settings', 'open', 'plugin:event|listen', 'rename', 'remove']) assert.equal(block.test(cmd), false, cmd);
});
