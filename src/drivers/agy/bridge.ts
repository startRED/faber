// The one local MCP connection owned by an Antigravity process: agy starts Faber's own program as a tool server
// (`stdio.ts`), which connects back here and first says the secret only that process was given.
import { timingSafeEqual } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { newEpoch } from '../../lib/ids.ts';
import { parse } from '../json.ts';
import { LineSplitter } from '../process.ts';
import { systemTimers, type Timers } from '../runner.ts';
import type { RelayReply } from './calls.ts';

/** How the tool server gets the secret. */
export const SECRET_VARIABLE = 'FABER_AGY_MCP_SECRET';
export const SECRET_LENGTH = 64;
export const LOCALHOST = '127.0.0.1';
const MAX_REQUEST = 1024 * 1024;
const MAX_UNSENT = 32;
const MAX_HANDSHAKES = 16;
const MAX_WAITING = 128;
const HANDSHAKE_LIMIT = 1_000;
const LF = 10;

export type RelayInput = { readonly kind: 'request'; readonly message: unknown } | { readonly kind: 'lost' };
const LOST: RelayInput = { kind: 'lost' };
/** The connection as the driver sees it. */
export interface Relay {
  /** The next message, or that none will come. Never rejects. */
  next(): Promise<RelayInput>;
  /** False when it could not be taken: the connection is of no more use. */
  reply(reply: RelayReply): boolean;
  close(): void;
}
export interface Bridge extends Relay {
  readonly port: number;
  readonly secret: string;
}

/** The first bytes of a connection: whether they are the secret, and what came right behind it. */
const authenticate = (socket: Socket, secret: Buffer, timers: Timers, done: (rest: Buffer | undefined) => void): void => {
  let heard = Buffer.alloc(0);
  const settle = (rest: Buffer | undefined): void => {
    cancel();
    socket.off('data', read).off('close', gone).pause();
    done(rest);
  };
  const gone = (): void => settle(undefined);
  const read = (chunk: Buffer): void => {
    heard = Buffer.concat([heard, chunk]);
    if (heard.length < secret.length) return;
    settle(timingSafeEqual(heard.subarray(0, secret.length), secret) ? heard.subarray(secret.length) : undefined);
  };
  const cancel = timers.after(HANDSHAKE_LIMIT, gone);
  socket.on('close', gone).on('data', read);
};

/** The messages of the authenticated connection, handed out one by one: the socket is read only while nobody is behind. */
class Connection implements Relay {
  readonly #lines = new LineSplitter();
  /** Bytes of the line that has not ended yet. */
  #held = 0;
  #inbox: unknown[] = [];
  #waiting: ((input: RelayInput) => void) | undefined;
  #socket: Socket | undefined;
  #unsent = 0;
  #lost = false;
  readonly #onLost: () => void;
  constructor(onLost: () => void) {
    this.#onLost = onLost;
  }

  get lost(): boolean {
    return this.#lost;
  }
  attach(socket: Socket, first: Buffer): void {
    this.#socket = socket;
    socket.on('data', (chunk: Buffer) => this.#read(chunk));
    socket.on('end', () => this.close());
    socket.on('close', () => this.close());
    if (first.length > 0) this.#read(first);
    this.#flow();
  }
  next(): Promise<RelayInput> {
    return new Promise((resolve) => {
      this.#waiting = resolve;
      this.#hand();
    });
  }
  reply({ value, ack }: RelayReply): boolean {
    const socket = this.#socket;
    if (this.#lost || !socket || this.#unsent >= MAX_UNSENT) {
      ack?.drop();
      return false;
    }
    // Whoever asked gave up: there is nobody to answer.
    if (ack?.closed) return true;
    this.#unsent++;
    socket.write(`${JSON.stringify(value)}\n`, (error) => {
      this.#unsent--;
      if (error) ack?.drop();
      else ack?.send('delivered');
    });
    return true;
  }
  close(): void {
    if (this.#lost) return;
    this.#lost = true;
    this.#inbox = [];
    this.#socket?.destroy();
    this.#hand();
    this.#onLost();
  }

  #hand(): void {
    if (!this.#waiting) return;
    const waiting = this.#waiting;
    if (this.#lost) {
      this.#waiting = undefined;
      waiting(LOST);
    } else if (this.#inbox.length > 0) {
      this.#waiting = undefined;
      waiting({ kind: 'request', message: this.#inbox.shift() });
    }
    this.#flow();
  }
  #flow(): void {
    if (this.#inbox.length > 0) this.#socket?.pause();
    else this.#socket?.resume();
  }
  #read(chunk: Buffer): void {
    if (this.#lost) return;
    const end = chunk.indexOf(LF);
    // A message that is too long, not JSON or not text ends the connection.
    if (this.#held + (end < 0 ? chunk.length : end) >= MAX_REQUEST) return this.close();
    this.#held = end < 0 ? this.#held + chunk.length : chunk.length - chunk.lastIndexOf(LF) - 1;
    try {
      for (const line of this.#lines.feed(chunk)) {
        const message = parse(line);
        if (!message) return this.close();
        this.#inbox.push(message.value);
      }
    } catch {
      return this.close();
    }
    this.#hand();
  }
}

const listening = (server: Server): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOCALHOST, () => {
      server.removeListener('error', reject);
      const address = server.address();
      if (typeof address === 'object' && address) resolve(address.port);
      else reject(new Error('the relay has no port'));
    });
  });

/** Waits on a port of this PC alone for one connection that knows the secret. */
export const bindBridge = async (timers: Timers = systemTimers): Promise<Bridge> => {
  const secret = newEpoch();
  const trying = new Set<Socket>();
  const waiting: Socket[] = [];
  const server = createServer({ pauseOnConnect: true });
  const connection = new Connection(() => stopListening());
  const stopListening = (): void => {
    server.close();
    for (const socket of [...trying, ...waiting.splice(0)]) socket.destroy();
    trying.clear();
  };
  const attempt = (socket: Socket): void => {
    trying.add(socket);
    authenticate(socket, Buffer.from(secret), timers, (rest) => {
      trying.delete(socket);
      if (rest === undefined || connection.lost) {
        socket.destroy();
        const next = connection.lost ? undefined : waiting.shift();
        return next && attempt(next);
      }
      // One authenticated connection spends the secret, even if two attempts raced.
      stopListening();
      connection.attach(socket, rest);
    });
    socket.resume();
  };
  server.on('connection', (socket) => {
    socket.on('error', () => {});
    // A legitimate child waits behind slow peers instead of being dropped.
    if (trying.size < MAX_HANDSHAKES) attempt(socket);
    else if (waiting.length < MAX_WAITING) waiting.push(socket);
    else socket.destroy();
  });
  const port = await listening(server);
  server.on('error', () => connection.close());
  return {
    port,
    secret,
    next: () => connection.next(),
    reply: (reply) => connection.reply(reply),
    close: () => connection.close(),
  };
};
