// Proves the addon inside an Electron utilityProcess, where the engine lives: `electron tests/node/native/electron/main.mjs`.
// Not part of the test run, because Electron is a large download; run it when Electron or the addon changes.
import path from 'node:path';
import { app, utilityProcess } from 'electron';

app.disableHardwareAcceleration();
// Not awaited: Electron is only ready once this module has finished loading.
app.whenReady().then(() => {
  const probe = utilityProcess.fork(path.join(import.meta.dirname, 'probe.ts'), [], { stdio: 'pipe' });
  // Forwarded by hand: a window program on Windows has no console to inherit.
  probe.stdout.pipe(process.stdout);
  probe.stderr.pipe(process.stderr);
  const slow = setTimeout(() => { console.error('the probe never answered'); app.exit(2); }, 30_000);
  // Only the last line proves every check ran: the code alone is 0 too when the probe runs out of things to wait for.
  let said = '';
  probe.stdout.on('data', (data) => { said += data; });
  const drained = Promise.all([probe.stdout, probe.stderr].map((stream) => new Promise((done) => { stream.once('close', done); })));
  probe.on('exit', async (code) => {
    await Promise.race([drained, new Promise((done) => { setTimeout(done, 2000); })]);
    clearTimeout(slow);
    const finished = said.includes('the addon works');
    if (!finished) console.error(`the probe ended with ${code} before its last check`);
    app.exit(finished ? code : code || 3);
  });
});
