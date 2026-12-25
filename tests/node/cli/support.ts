// The command line in this process, against a Faber of its own: fake commands behind the real channel of a temporary folder.
import { Readable } from 'node:stream';
import { serveChannel } from '../../../src/channel/server.ts';
import { freshSecret, type Secret } from '../../../src/channel/secret.ts';
import type { Backend, Heard, Who } from '../../../src/channel/server.ts';
import { run } from '../../../src/cli/run.ts';
import type { Io } from '../../../src/cli/out.ts';
import { exportedCommands } from '../../../src/contract/info.ts';
import { type Clock, systemClock } from '../../../src/lib/clock.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { temporaryFolder } from '../temp.ts';

export const windows = { skip: process.platform !== 'win32' };
export type Json = Record<string, any>;
/** Refusals and values by command; what is not here answers with what it was asked. */
export type Answers = Readonly<Record<string, (args: Json, who: Who) => unknown>>;
export interface Served {
  readonly data: string;
  readonly secret: Secret;
  readonly calls: [string, unknown][];
  say(event: { type: string }): void;
  close(): void;
}

export const serve = async (answers: Answers = {}, commands: unknown = exportedCommands()): Promise<Served> => {
  const data = temporaryFolder('cli');
  const secret = freshSecret();
  const calls: [string, unknown][] = [];
  const heard = new Set<(event: Heard) => void>();
  const backend: Backend = {
    version: '9.9.9',
    commands: () => commands as never,
    startsTurn: (command) => command === 'send',
    async dispatch(who, command, args) {
      calls.push([command, args]);
      const answer = Object.hasOwn(answers, command) ? answers[command] : undefined;
      return answer ? ((await answer(args as Json, who)) ?? null) : { cmd: command, args };
    },
    subscribe(listener) {
      heard.add(listener);
      return () => void heard.delete(listener);
    },
    missed: () => {},
    watchRunning: () => () => {},
  };
  const serving = await serveChannel(data, { backend, secret, clock: systemClock, log: () => {} });
  return {
    data,
    secret,
    calls,
    say: (event) => heard.forEach((listener) => listener({ type: event.type, text: () => JSON.stringify(event) })),
    close: () => serving.close(),
  };
};
export const refuse = (key: string, detail?: string, data?: unknown) => (): never => {
  throw new Fail(key, detail, data);
};

export interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** Each line of the output, read as JSON. */
  readonly lines: any[];
}
export interface RunOptions {
  readonly stdin?: string | Uint8Array;
  readonly env?: Io['env'];
  readonly terminal?: boolean;
  readonly start?: boolean;
  readonly clock?: Clock;
  readonly heard?: (text: string) => void;
}
export const faber = async (data: string, args: readonly string[], { stdin = '', env = {}, terminal = false, start = false, clock, heard }: RunOptions = {}): Promise<Ran> => {
  let [stdout, stderr] = ['', ''];
  const code = await run(['--data', data, ...(start ? [] : ['--no-start']), ...args], {
    env: { APPDATA: data, LANG: 'en', ...env },
    stdin: Readable.from([Buffer.from(stdin)]),
    terminal,
    print: async (text) => {
      stdout += text;
      heard?.(text);
    },
    warn: async (text) => void (stderr += text),
    app: undefined,
  }, clock);
  return { code, stdout, stderr, get lines() { return stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line)); } };
};
/** One command against a Faber that answers this. */
export const once = async (answers: Answers, args: readonly string[], options?: RunOptions): Promise<Ran & { readonly calls: [string, unknown][] }> => {
  const served = await serve(answers);
  try {
    const ran = await faber(served.data, args, options);
    return Object.defineProperties({ calls: served.calls }, Object.getOwnPropertyDescriptors(ran)) as never;
  } finally {
    served.close();
  }
};
