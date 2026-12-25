// Loaded before `src/host/main.ts` in a plain Node process: it has what Electron gives a utility process (`parentPort`, and the
// port of a screen), over the fork's own channel, and the catalog of the folder named as the first argument.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';

type Heard = (event: { data: unknown; ports: unknown[] }) => void;
const say = (from: 'shell' | 'screen', message: unknown): void => void process.send?.({ from, message });

let toEngine: Heard = () => {};
let toScreen: Heard = () => {};
const screen = { postMessage: (message: unknown) => say('screen', message), on: (name: string, heard: Heard) => void (name === 'message' && (toScreen = heard)) };
Object.assign(process, { parentPort: { postMessage: (message: unknown) => say('shell', message), on: (_name: string, heard: Heard) => void (toEngine = heard) } });
process.on('message', ({ to, message }: { to: 'engine' | 'screen'; message: { k?: string } }) => {
  if (to === 'screen') toScreen({ data: message, ports: [] });
  else toEngine({ data: message, ports: message.k === 'screen' ? [screen] : [] });
});

const folder = process.argv[2] as string;
const real = fs.readFileSync;
fs.readFileSync = ((path: string, ...rest: []) => real(/[\\/]src[\\/]projects[\\/]tools[\\/].*(?:tools|bundles)\.json$/.test(String(path)) ? join(folder, basename(path)) : path, ...rest)) as typeof real;
syncBuiltinESMExports();
