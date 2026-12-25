// `faber`, the local command line: the installed Electron started as plain Node on this file (installer/cli/faber.c), or
// `node src/cli/main.ts` in the repository. It imports only what a command needs: most of its time is the start.
import { REFUSED, STOPPED } from './out.ts';
import { run } from './run.ts';

// Said to this process alone: a Faber started from here with it would open no window.
delete process.env.ELECTRON_RUN_AS_NODE;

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
