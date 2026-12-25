// Makes the file calls of this worker happen on the worker itself. Windows gives a thread, not a process, its place in the
// queue for the disk, and `node:fs/promises` works on threads the whole engine shares: from a worker in background mode it
// would still read and delete at normal priority. Only for a worker of its own: each call holds it until the disk answered.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

type Call = (...args: never[]) => unknown;
const now = (call: Call): Call => async (...args) => call(...args);

/** An open file, with the calls the background jobs make. */
class HeldFile {
  readonly fd: number;
  constructor(fd: number) {
    this.fd = fd;
  }
  async stat(options?: fs.StatSyncOptions): Promise<unknown> {
    return fs.fstatSync(this.fd, options as fs.BigIntOptions);
  }
  async read<T extends NodeJS.ArrayBufferView>(buffer: T, offset: number, length: number, position: number | null): Promise<{ bytesRead: number; buffer: T }> {
    return { bytesRead: fs.readSync(this.fd, buffer, offset, length, position), buffer };
  }
  async readFile(options?: BufferEncoding): Promise<string | Buffer> {
    return options === undefined ? fs.readFileSync(this.fd) : fs.readFileSync(this.fd, options);
  }
  async close(): Promise<void> {
    fs.closeSync(this.fd);
  }
}

/** What has no equal on the thread is refused: done at normal priority, nobody would notice it. */
export const onThisThread = (): void => {
  const calls = fs.promises as unknown as Record<string, unknown>;
  const direct = fs as unknown as Record<string, unknown>;
  for (const [name, call] of Object.entries(calls)) {
    if (typeof call !== 'function') continue;
    const same = direct[`${name}Sync`];
    calls[name] = now(typeof same === 'function' ? (same as Call) : () => {
      throw new Error(`${name} has no equal on the thread itself`);
    });
  }
  calls.open = async (path: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => new HeldFile(fs.openSync(path, flags ?? 'r', mode));
  // The other one resolves names by itself, and answers another spelling for a short Windows name.
  calls.realpath = now(fs.realpathSync.native as Call);
  syncBuiltinESMExports();
};
