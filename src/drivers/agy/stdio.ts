// Faber's own program as the tool server agy starts: it joins its standard streams to the relay of the running Faber.
// The command line answers to it (src/cli/main.ts), so this file imports nothing more: its start is all agy waits for.
import { connect, type Socket } from 'node:net';
import type { Readable, Writable } from 'node:stream';

export const FLAG = '--faber-conversation-mcp';
/** How the tool server gets the secret. */
export const SECRET_VARIABLE = 'FABER_AGY_MCP_SECRET';
export const LOCALHOST = '127.0.0.1';

export const validSecret = (secret: string): boolean => /^[0-9a-f]{64}$/.test(secret);

export interface StdioWorld {
  readonly env: (name: string) => string | undefined;
  readonly stdin: Readable;
  readonly stdout: Writable;
}

const connected = (port: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = connect({ port, host: LOCALHOST });
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.removeListener('error', reject);
      resolve(socket);
    });
  });
/** Answers waiting for an agy that stopped reading. */
const MAX_UNREAD = 16 * 1024 * 1024;
/** Whether everything of one stream reached the other. */
const copied = (from: Readable, to: Writable): Promise<boolean> =>
  new Promise((resolve) => {
    from.on('end', () => resolve(true));
    for (const stream of [from, to]) stream.on('error', () => resolve(false));
    from.on('close', () => resolve(false));
    from.pipe(to, { end: false });
  });

/**
 * The answers, read as they come even when agy does not read them: a connection nobody reads never says that the other end is
 * gone, and this program would outlive its Faber.
 */
const answered = (from: Socket, to: Writable): Promise<boolean> =>
  new Promise((resolve) => {
    from.on('end', () => resolve(true));
    from.on('close', () => resolve(false));
    for (const stream of [from, to]) stream.on('error', () => resolve(false));
    from.on('data', (chunk) => {
      to.write(chunk);
      if (to.writableLength > MAX_UNREAD) resolve(false);
    });
  });

const relay = async (port: number, { env, stdin, stdout }: StdioWorld): Promise<number> => {
  const secret = env(SECRET_VARIABLE) ?? '';
  if (!validSecret(secret)) return 1;
  let socket: Socket;
  try {
    socket = await connected(port);
  } catch {
    return 1;
  }
  socket.write(secret);
  // Either side ending ends the server.
  const whole = await Promise.race([copied(stdin, socket), answered(socket, stdout)]);
  socket.destroy();
  return whole ? 0 : 1;
};

/**
 * The exit code to end with, when the program was started as a tool server; undefined for every other start. Asked before
 * the app is set up or a window is made. `args` are the program's own.
 */
export const stdioMode = (args: readonly string[], world: StdioWorld): Promise<number> | undefined => {
  if (args[0] !== FLAG) return undefined;
  const port = /^\d{1,5}$/.test(args[1] ?? '') ? Number(args[1]) : 0;
  return args.length === 2 && port > 0 && port < 65_536 ? relay(port, world) : Promise.resolve(1);
};
