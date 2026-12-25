// `faber`, the local command line: the installed Electron started as plain Node on this file (installer/cli/faber.c), or
// `node src/cli/main.ts` in the repository. It imports only what a command needs: most of its time is the start.
import { createWriteStream } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Writable } from 'node:stream';
import { dataOf, editionAt, namedData } from '../edition.ts';
import { REFUSED, STOPPED } from './out.ts';
import { run } from './run.ts';
import { FLAG, stdioMode } from '../drivers/agy/stdio.ts';

// Said to this process alone: a Faber started from here with it would open no window.
delete process.env.ELECTRON_RUN_AS_NODE;

// The test edition's command line speaks to the test edition alone, and starts no Faber over the installed one's data.
const edition = editionAt(path.resolve(import.meta.dirname, '..', '..'));
if (edition) {
  try {
    const config = process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming');
    process.env.FABER_DATA_DIR = dataOf(edition, process.env, config);
    for (const told of namedData(process.argv)) dataOf(edition, { ...process.env, FABER_DATA_DIR: path.resolve(told) }, config);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(REFUSED);
  }
}

/**
 * The output of the tool server. On Windows Node's own `process.stdout` stops the whole program while nobody reads the pipe:
 * no timer runs and no end is seen, so the server would outlive its owner. Written as a file, only that write waits.
 */
const serverOutput = (): Writable => (process.platform === 'win32' ? createWriteStream('', { fd: 1 }) : process.stdout);

// Started by Antigravity as the tool server of one conversation: it joins this program to that Faber and does nothing else.
if (process.argv[2] === FLAG) {
  const stdout = serverOutput();
  const code = (await stdioMode(process.argv.slice(2), { env: (name) => process.env[name], stdin: process.stdin, stdout })) ?? REFUSED;
  // What was said last still leaves, unless nobody reads it any more: after a second it is given up. This process then ends
  // itself by force, since an ordinary exit waits for the write.
  stdout.on('error', () => process.exit(code));
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), 1_000);
  stdout.write('', () => process.exit(code));
  await new Promise(() => {});
}

const writer = (stream: NodeJS.WriteStream) => {
  // Whoever read this is gone, and nobody waits for the rest.
  stream.on('error', () => process.exit(REFUSED));
  return (text: string): Promise<void> => new Promise((done) => void stream.write(text, () => done()));
};
const print = writer(process.stdout);
const warn = writer(process.stderr);
process.on('SIGINT', () => process.exit(STOPPED));
// The timers of a wait keep no process alive by themselves.
const alive = setInterval(() => {}, 1 << 30);
try {
  const code = await run(process.argv.slice(2), {
    env: process.env,
    stdin: process.stdin,
    terminal: process.stdout.isTTY === true,
    print,
    warn,
    // Installed, this very program is Faber.
    app: process.versions.electron === undefined ? undefined : process.execPath,
  });
  process.exit(code);
} finally {
  clearInterval(alive);
}
