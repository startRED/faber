// Which way this process speaks: over the desktop's ports when Electron started it, else in lines.
import { isAbsolute } from 'node:path';
import { Fail } from '../shared/failure.ts';
import { leftOfAgent } from '../store/local_models.ts';
import { parentPort, serveDesktop } from './electron.ts';
import { serveLines } from './lines.ts';
import type { HostParts } from './run.ts';

export const serve = async (parts: HostParts): Promise<void> => {
  // An error nobody caught ends one piece of work, never the engine with every conversation in it.
  process.on('unhandledRejection', (e) => console.error('faber: a promise nobody waited for failed:', e instanceof Error ? e.stack : 'unknown'));
  process.on('uncaughtException', (e) => console.error('faber: an error nobody caught:', e.stack));
  // Before anything reads the environment or starts a program with it.
  for (const name of leftOfAgent(process.env)) delete process.env[name];
  if (parentPort) return serveDesktop(parentPort, parts);
  const dataDir = process.env.FABER_DATA_DIR;
  // Without a folder of its own, a run by hand would open the installed Faber's.
  if (!dataDir || !isAbsolute(dataDir)) {
    console.error('faber: set FABER_DATA_DIR to an absolute folder');
    process.exit(1);
  }
  // Closing waits on timers and threads that hold no process: without this, Node ends halfway with code 13.
  setInterval(() => {}, 2 ** 30);
  try {
    await serveLines({ dataDir, test: true, version: process.env.FABER_VERSION ?? '0.1.0', installedDataDir: null }, parts);
  } catch (e) {
    console.error('faber: the engine did not start or close well:', e instanceof Fail ? `${e.key} ${e.detail ?? ''}` : e instanceof Error ? e.stack : 'unknown');
    process.exit(1);
  }
  process.exit(0);
};
