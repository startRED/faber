import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { browser, shell, summary } from './ui-check.mjs';

test('the browser named by hand comes first, then an installed one, and none is said', () => {
  const env = { ProgramFiles: 'P', LOCALAPPDATA: 'L', FABER_BROWSER: 'mine' };
  const edge = join('P', 'Microsoft/Edge/Application/msedge.exe');
  assert.equal(browser(env, () => true), 'mine');
  assert.equal(browser(env, (file) => file === edge), edge);
  assert.equal(browser(env, () => false), undefined);
});

test('the stand-in answers the start, keeps the report and refuses what only the app can do', async () => {
  const heard = [];
  const window = { addEventListener: (name, listener) => heard.push([name, listener]) };
  vm.runInNewContext(`(${shell})(look)`, { window, look: { base: 'sala' }, String, Error });
  const { invoke } = window.__TAURI_INTERNALS__;
  assert.equal((await invoke('state')).look.base, 'sala');
  await invoke('checks_progress', { note: '1/2 a check' });
  await invoke('report_checks', { json: '[]' });
  assert.deepEqual({ ...window.__uiCheck }, { note: '1/2 a check', report: '[]' });
  await assert.rejects(invoke('save_settings', {}), /save_settings needs the real app/);
  // A refusal nobody awaited is stopped before the page takes it for a crash; any other rejection still is one.
  const stopped = (message) => { let hit = false; heard[0][1]({ reason: new Error(message), stopImmediatePropagation: () => { hit = true; } }); return hit; };
  assert.equal(heard[0][0], 'unhandledrejection');
  assert.equal(stopped('site_place needs the real app'), true);
  assert.equal(stopped('boom'), false);
});

test('a failure and an empty run are never a pass', () => {
  const pass = { name: 'a', ok: true, message: '', ms: 1 };
  assert.deepEqual(summary([pass]), { code: 0, text: '1 passed, 0 failed' });
  assert.equal(summary([pass, { name: 'b', ok: false, message: 'why', ms: 2 }]).code, 1);
  assert.match(summary([{ name: 'b', ok: false, message: 'why', ms: 2 }]).text, /FAIL {2}ui {6}b \(2 ms\)\n {10}why/);
  assert.equal(summary([]).code, 1);
});
