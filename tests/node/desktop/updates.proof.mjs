// An update is asked for in the real Electron, with the screen's guard up: the screen's own session reaches nothing, and the
// update's does, by the proxy the environment names when it names one. No window and no network beyond this computer. Run by
// hand: `node tests/node/desktop/updates.proof.mjs`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as plain } from 'node:http';
import { createServer } from 'node:https';
import path from 'node:path';
import { selfSigned } from './certificate.mjs';

const place = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'updates');
if (!process.versions.electron) {
  rmSync(place, { recursive: true, force: true });
  mkdirSync(place, { recursive: true });
  selfSigned(place);
  const { SystemRoot = 'C:\\Windows' } = process.env;
  const child = spawn(path.resolve(import.meta.dirname, '../../../node_modules/electron/dist/electron.exe'), [import.meta.filename], {
    stdio: 'inherit', env: { SystemRoot, PATH: path.join(SystemRoot, 'System32'), TEMP: place, TMP: place, FABER_PROOF_DIR: path.dirname(place) },
  });
  const late = setTimeout(() => child.kill(), 60_000);
  const code = await new Promise((done) => child.once('exit', done));
  clearTimeout(late);
  rmSync(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  process.exit(code ?? 1);
}

const { app, session } = await import('electron');
const { installScreen, registerSchemes } = await import('../../../src/desktop/screen.ts');
const { createPages } = await import('../../../src/desktop/visual-page.ts');
const { fetchUpdate, UPDATES } = await import('../../../src/desktop/update/session.ts');
app.setPath('userData', path.join(place, 'profile'));
registerSchemes();

async function proof() {
  const asked = [];
  const server = createServer({ key: readFileSync(path.join(place, 'key.pem')), cert: readFileSync(path.join(place, 'cert.pem')) }, (request, response) => {
    asked.push(request.url);
    response.end('the feed');
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const url = `https://127.0.0.1:${server.address().port}/feed`;
  installScreen(path.join(import.meta.dirname, 'fixture-screen'), createPages(), () => Promise.resolve({ error: 'none', length: null }), () => null);
  for (const own of [session.defaultSession, session.fromPartition(UPDATES)]) own.setCertificateVerifyProc((_request, answer) => answer(0));
  const init = { headers: {}, signal: AbortSignal.timeout(20_000), redirect: 'follow' };

  await assert.rejects(session.defaultSession.fetch(url, init), /ERR_BLOCKED_BY_CLIENT/);
  assert.equal(await (await fetchUpdate(url, init)).text(), 'the feed');
  assert.deepEqual(asked, ['/feed'], 'the screen\'s own session reached nothing');

  // A proxy named in the environment hears of the same request.
  const tunnels = [];
  const proxy = plain().on('connect', (request, socket) => {
    tunnels.push(request.url);
    socket.end('HTTP/1.1 502 no\r\n\r\n');
  });
  await new Promise((ready) => proxy.listen(0, '127.0.0.1', ready));
  process.env.HTTPS_PROXY = `http://127.0.0.1:${proxy.address().port}`;
  await assert.rejects(fetchUpdate('https://updates.example/feed', init));
  assert.deepEqual(tunnels, ['updates.example:443']);
  console.log('updates: ok');
}
void app.whenReady().then(proof).then(() => 0, (error) => {
  console.error(error);
  return 1;
}).then((code) => app.exit(code));
