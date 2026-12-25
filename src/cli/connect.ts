// Reaching the running Faber, and starting it hidden in the tray when nothing answers.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ChannelError, type Client, connect as connectTo, type Greeting } from '../channel/client.ts';
import { dataFolder } from '../channel/place.ts';
import type { Answer } from '../channel/wire.ts';
import { type Clock, systemClock } from '../lib/clock.ts';
import type { Args } from './args.ts';
import { at, type Io, listOf, Stop, UNREACHED } from './out.ts';

/** How long a Faber started hidden has to open its channel. */
export const START_WAIT = 10_000;
const ASK_AGAIN = 150;

export const version = (): string => {
  const { version } = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')) as { version?: string };
  return version ?? '0.0.0';
};
export const dataOf = (args: Args, { env }: Io): string | undefined => args.value('data') ?? dataFolder(env);
/** How many AI turns sit above this process: Faber says it to every CLI it starts. */
const agentDepth = ({ env }: Io): number => {
  const said = env.FABER_AGENT_DEPTH?.trim() ?? '';
  return /^\+?\d+$/.test(said) && Number(said) <= 0xffff_ffff ? Number(said) : 0;
};
export const greeting = (client: string, io: Io): Greeting & { readonly agentDepth: number } => ({ client: `${client} ${version()}`, agentDepth: agentDepth(io) });

const ignored = (offer: unknown, command: string, args: unknown): string | undefined => {
  const given = (name: string): boolean => (at(args, name) ?? null) !== null;
  const known = (...names: string[]): unknown =>
    at(listOf(at(offer, 'commands')).find((entry) => at(entry, 'name') === command), 'inputSchema', 'properties', ...names);
  if (command === 'conversation' && (given('from') || given('limit'))) return known('from') !== undefined && known('limit') !== undefined ? undefined : 'conversation: from, limit';
  if (command === 'conversation_command_results' && given('runningOnly') && at(args, 'runningOnly') !== false) return known('runningOnly') === undefined ? 'conversation_command_results: runningOnly' : undefined;
  if (command === 'conversations') {
    const listed = ['working', 'waiting', 'idle', 'running', ...listOf(at(known('state', 'items'), 'enum'))];
    return listOf(at(args, 'state')).some((state) => typeof state === 'string' && !listed.includes(state)) ? 'conversations: state' : undefined;
  }
  return undefined;
};
/** Sends one command. An older Faber ignores an argument it does not know and would answer something else: refused here. */
export const call = async (client: Client, command: string, args: unknown): Promise<Answer> => {
  const detail = ignored(client.offer, command, args);
  return detail === undefined ? client.call(command, args) : { error: { key: 'cli.error.refused', detail } };
};

const absent = (e: unknown): boolean => e instanceof ChannelError && e.code === 'NotFound';
/** The new Faber already listens, and the secret on the disk was still the last run's. */
const stale = (e: unknown): boolean => e instanceof ChannelError && e.message === 'error.channel.secret';
const notRunning = (): Stop => new Stop('cli.error.noFaber', UNREACHED);
const broken = (): Stop => new Stop('cli.error.channel', UNREACHED);
const whyNot = (e: unknown): Stop => (e instanceof ChannelError && e.message === 'error.channel.revoked' ? new Stop(e.message, UNREACHED) : broken());

/** Asks until a Faber that was just started answers. The whole start has one limit, a greeting under way included. */
export const waitForStarted = async <T>(dial: () => Promise<T>, clock: Clock = systemClock): Promise<T> => {
  const late = Promise.withResolvers<'late'>();
  const cancel = clock.after(START_WAIT, () => late.resolve('late'));
  try {
    for (;;) {
      const pause = new Promise<void>((done) => void clock.after(ASK_AGAIN, done));
      if ((await Promise.race([late.promise, pause])) === 'late') throw notRunning();
      const tried = await Promise.race([late.promise, dial().then((client) => ({ client }), (e: unknown) => ({ e }))]);
      if (tried === 'late') throw broken();
      if ('client' in tried) return tried.client;
      if (!absent(tried.e) && !stale(tried.e)) throw whyNot(tried.e);
    }
  } finally {
    cancel();
  }
};

/** With no window, detached from this terminal and never through a shell. The identity of an AI is this terminal's, not Faber's. */
const startHidden = async (data: string, { env, app }: Io): Promise<void> => {
  const file = env.FABER_APP === undefined ? app : path.resolve(env.FABER_APP);
  if (!file) throw new Error("Faber's program is not here");
  const { spawnDetached } = await import('../native/index.ts');
  const without = Object.fromEntries(['FABER_AGENT_DEPTH', 'FABER_AGENT_AUTH', 'FABER_AGENT_TOKEN', 'FABER_CONVERSATION', 'ELECTRON_RUN_AS_NODE'].map((name) => [name, null]));
  // Its data folder goes along only when it is not the default one, so a test Faber keeps its own.
  await spawnDetached({ file, args: ['--autostart'], env: { ...without, ...(dataFolder(env) === data ? {} : { FABER_DATA_DIR: data }) } });
};

/** Connects to Faber, started hidden first unless `--no-start` says not to. */
export const connect = async (args: Args, io: Io): Promise<Client> => {
  const data = dataOf(args, io);
  if (data === undefined) throw new Stop('cli.error.noData', UNREACHED);
  const hello = greeting('faber', io);
  const dial = (): Promise<Client> => connectTo(data, hello, io.env);
  try {
    return await dial();
  } catch (e) {
    if (!absent(e)) throw whyNot(e);
    // An AI inside Faber reaches the Faber that started it, or none: it never starts one with its own environment.
    if (args.on('no-start') || hello.agentDepth > 0) throw notRunning();
  }
  await startHidden(data, io).catch(() => {
    throw notRunning();
  });
  return waitForStarted(dial);
};
