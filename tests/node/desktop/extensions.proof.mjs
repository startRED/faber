// What the Electron in use gives an extension, held to what the screen says it has not (`NOT_HERE`): an extension that asks for
// everything a browser may give is loaded, and Chromium names what it does not know. Off-screen, with a profile of its own. Run
// by hand, and with every new Electron: `node tests/node/desktop/extensions.proof.mjs`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const place = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'extensions');
if (!process.versions.electron) {
  rmSync(place, { recursive: true, force: true });
  mkdirSync(place, { recursive: true });
  const { SystemRoot = 'C:\\Windows' } = process.env;
  const child = spawn(createRequire(import.meta.url)('electron'), [import.meta.filename], {
    stdio: 'inherit', env: { SystemRoot, PATH: path.join(SystemRoot, 'System32'), TEMP: place, TMP: place, FABER_PROOF_DIR: path.dirname(place) },
  });
  const late = setTimeout(() => child.kill(), 60_000);
  const code = await new Promise((done) => child.once('exit', done));
  clearTimeout(late);
  await wait(1000);
  rmSync(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  process.exit(code ?? 1);
}

const { app, session } = await import('electron');
const { NOT_HERE } = await import('../../../src/host/pane/extensions.ts');
/** What Electron is known to have, and what no extension does anything visible with or 2.0 did not give either. */
const HERE = ['activeTab', 'alarms', 'clipboardRead', 'clipboardWrite', 'declarativeNetRequest', 'idle', 'management', 'nativeMessaging', 'offscreen', 'power', 'scripting', 'storage', 'tabs', 'unlimitedStorage', 'webRequest'];
/** Known to Chromium here, and refused at the call. */
const REFUSED = ['proxy'];

app.setPath('userData', path.join(place, 'profile'));
app.whenReady().then(async () => {
  const folder = path.join(place, 'asks');
  mkdirSync(folder);
  writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Asks', version: '1', permissions: [...NOT_HERE, ...HERE] }));
  const warned = new Promise((done) => process.on('warning', ({ message }) => done(message)));
  await session.fromPath(path.join(place, 'developer')).extensions.loadExtension(folder);
  const unknown = [...String(await Promise.race([warned, wait(5000, '')])).matchAll(/Permission '(\w+)' is unknown/g)].map(([, name]) => name);
  assert.deepEqual(unknown.toSorted(), [...NOT_HERE].filter((name) => !REFUSED.includes(name)).toSorted());
  console.log(`the screen names what Electron ${process.versions.electron} has not (${unknown.length}): ok`);
}).then(() => 0, (error) => {
  console.error(error);
  return 1;
}).then((code) => app.exit(code));
