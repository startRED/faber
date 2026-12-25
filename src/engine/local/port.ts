// Who listens on a port of this PC. The engine of the models binds the port Faber picked a moment before, and any other program may
// take it first: nothing is said to it, the server's key least of all, before the system names the engine's own process.
import path from 'node:path';
import type { Programs } from '../../contract/ports.ts';

const WITHIN = 10_000;
/** The addresses a request to 127.0.0.1 can end at. */
const HERE = ['127.0.0.1', '0.0.0.0'];

/** The processes `netstat -ano` shows listening on the port. Its words are in the system's language, so only the numbers are read:
 * nobody is on the other side of one that listens. */
export const listenersIn = (table: string, port: number): number[] =>
  table.split('\n').flatMap((line) => {
    const [protocol, local, other, ...rest] = line.trim().split(/\s+/);
    const pid = Number(rest.at(-1));
    return protocol === 'TCP' && other === '0.0.0.0:0' && HERE.some((host) => local === `${host}:${port}`) && Number.isInteger(pid) ? [pid] : [];
  });

/** Rejects when the system cannot say: nobody is then taken for the engine. */
export const portHolders =
  (programs: Programs, cwd: string) =>
  async (port: number): Promise<readonly number[]> => {
    const windows = process.platform === 'win32';
    // The one of the system itself, never one a folder of PATH brings.
    const [file, args] = windows
      ? [path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'netstat.exe'), ['-ano', '-p', 'TCP']]
      : [process.platform === 'darwin' ? '/usr/sbin/lsof' : '/usr/bin/lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']];
    const { code, stdout, cut } = await programs.run({ file, args, cwd, withinMs: WITHIN });
    const text = new TextDecoder().decode(stdout);
    // `lsof` ends with 1 when nobody listens.
    if (cut || (windows && code !== 0)) throw new Error('the system does not say who listens');
    return windows ? listenersIn(text, port) : text.split('\n').map(Number).filter((pid) => pid > 0);
  };
