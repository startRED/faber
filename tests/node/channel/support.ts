import { type Duplex, duplexPair } from 'node:stream';
import type { Clock } from '../../../src/lib/clock.ts';
import { systemClock } from '../../../src/lib/clock.ts';
import { type Client, clientOver, type Greeting } from '../../../src/channel/client.ts';
import { turnGuard } from '../../../src/channel/guard.ts';
import { roomFor } from '../../../src/channel/room.ts';
import { freshSecret, type Secret } from '../../../src/channel/secret.ts';
import { type Backend, type Channel, type Heard, serveConnection } from '../../../src/channel/server.ts';
import { Fail } from '../../../src/shared/failure.ts';

export const secretOfTests = (): Secret => freshSecret(Buffer.alloc(32, 0x11));

/** Echoes its arguments, refuses `refuse` with a key, starts a turn on `send`, and never answers `never`. */
export const fakeBackend = () => {
  const all = new Set<(event: Heard) => void>();
  const states = new Set<(event: Heard) => void>();
  const asked: string[] = [];
  let missed = 0;
  const backend: Backend = {
    version: '9.9.9',
    commands: () => [{ name: 'send', args: [['req', 'SendRequest']], kind: 'startsTurn' }],
    startsTurn: (command) => command === 'send',
    async dispatch(_who, cmd, args) {
      asked.push(cmd);
      if (cmd === 'refuse') throw new Fail('error.test.refused', 'why', { request: 'r1' });
      if (cmd === 'broken') throw new TypeError('a defect');
      if (cmd === 'slow') await new Promise((done) => setTimeout(done, 60));
      if (cmd === 'huge') return 'x'.repeat(1 << 20);
      if (cmd === 'never') await new Promise(() => {});
      return { cmd, args };
    },
    subscribe(heard, stateOnly) {
      const listeners = stateOnly ? states : all;
      listeners.add(heard);
      return () => void listeners.delete(heard);
    },
    missed: () => void missed++,
    watchRunning: () => () => {},
  };
  const say = (listeners: Set<(event: Heard) => void>, event: { type: string }): void => listeners.forEach((heard) => heard({ type: event.type, text: () => JSON.stringify(event) }));
  return { backend, asked, all, states, missed: () => missed, say: (event: { type: string }) => say(all, event), sayState: (event: { type: string }) => say(states, event) };
};

export interface Served extends Channel {
  /** Our end of a new connection, the promise of its end, and what a pipe does as its client goes. */
  open(atLeast?: number): { readonly stream: Duplex; readonly ended: Promise<void>; leave(): void };
  greet(greeting?: Partial<Greeting>, atLeast?: number): Promise<Client>;
}
export const channelOver = (backend: Backend, clock: Clock = systemClock, secret = secretOfTests(), log: Channel['log'] = () => {}): Served => {
  const channel: Channel = { backend, clock, secret, guard: turnGuard(), room: roomFor(), log };
  const open: Served['open'] = (atLeast) => {
    const [ours, theirs] = duplexPair();
    return { stream: ours, ended: serveConnection(theirs, channel, atLeast), leave: () => void theirs.destroy() };
  };
  return { ...channel, open, greet: (greeting, atLeast) => clientOver(open(atLeast).stream, { client: 'test', secret: secret.hex, ...greeting }) };
};

export const settled = async (rounds = 40): Promise<void> => {
  for (let i = 0; i < rounds; i++) await new Promise((done) => setImmediate(done));
};
/** Everything a stream still says, until it ends. */
export const rest = async (stream: Duplex): Promise<string> => {
  let said = '';
  try {
    for await (const part of stream) said += String(part);
  } catch {}
  return said;
};
