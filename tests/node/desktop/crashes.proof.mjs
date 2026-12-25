// The desktop's own crashes reach the record in the real Electron, whose main process treats them its own way. It opens no
// window. Run by hand: `node tests/node/desktop/crashes.proof.mjs`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const place = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'crashes');
if (!process.versions.electron) {
  rmSync(place, { recursive: true, force: true });
  mkdirSync(place, { recursive: true });
  const { SystemRoot = 'C:\\Windows' } = process.env;
  const child = spawn(path.resolve(import.meta.dirname, '../../../node_modules/electron/dist/electron.exe'), [import.meta.filename], {
    stdio: 'inherit', env: { SystemRoot, PATH: path.join(SystemRoot, 'System32'), TEMP: place, TMP: place, FABER_PROOF_DIR: path.dirname(place) },
  });
  const late = setTimeout(() => child.kill(), 60_000);
  assert.equal(await new Promise((done) => child.once('exit', done)), 0, 'no box held it');
  clearTimeout(late);
  const lines = readFileSync(path.join(place, 'crashes.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map(({ message, version, commit }) => [message, version, commit]).sort(), [['Error: left', '3.0.0', 'abc'], ['Error: thrown', '3.0.0', 'abc']]);
  rmSync(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  console.log('crashes: ok');
} else {
  const { app } = await import('electron');
  const { hearErrors, recordCrashes } = await import('../../../src/desktop/crashes.ts');
  app.setPath('userData', path.join(place, 'profile'));
  // Without it Electron opens a box of its own and waits for a click.
  hearErrors();
  recordCrashes(place, '3.0.0', 'abc');
  void app.whenReady().then(() => {
    setTimeout(() => { throw new Error('thrown'); }, 10);
    void Promise.reject(new Error('left'));
    setTimeout(() => app.exit(0), 1000);
  });
}
