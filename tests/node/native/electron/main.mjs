// Proves the addon inside an Electron utilityProcess, where the engine lives: `electron tests/node/native/electron/main.mjs`.
// Not part of the test run, because Electron is a large download; run it when Electron or the addon changes.
import path from 'node:path';
import { app, utilityProcess } from 'electron';

app.disableHardwareAcceleration();
await app.whenReady();
const probe = utilityProcess.fork(path.join(import.meta.dirname, 'probe.ts'), [], { stdio: 'inherit' });
const slow = setTimeout(() => { console.error('the probe never answered'); app.exit(2); }, 30_000);
probe.on('exit', (code) => { clearTimeout(slow); app.exit(code); });
