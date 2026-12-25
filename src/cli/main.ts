// `faber`, the local command line: the installed Electron started as plain Node on this file (installer/cli/faber.c), or
// `node src/cli/main.ts` in the repository. It imports only what a command needs: most of its time is the start.
import { REFUSED, STOPPED } from './out.ts';
import { run } from './run.ts';
import { stdioMode } from '../drivers/agy/stdio.ts';

// Said to this process alone: a Faber started from here with it would open no window.
delete process.env.ELECTRON_RUN_AS_NODE;

// Started by Antigravity as the tool server of one conversation: it joins this program to that Faber and does nothing else.
const server = stdioMode(process.argv.slice(2), { env: (name) => process.env[name], stdin: process.stdin, stdout: process.stdout });
if (server) {
  const code = await server;
  // What was said last still leaves, unless nobody reads it any more.
  process.stdout.on('error', () => process.exit(code));
  await new Promise<void>((done) => void process.stdout.write('', () => done()));
  process.exit(code);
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
