// A Codex server that never runs: the test writes its output lines by hand or replays a recording, on a clock of its own.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { CodexServer } from '../../../src/drivers/codex/server.ts';
import type { CodexServerOptions, ServerSpawner } from '../../../src/drivers/codex/server.ts';
import type { EngineEvent, EventSink, Session } from '../../../src/drivers/contract.ts';
import type { ServerProcess } from '../../../src/drivers/codex/process.ts';
import type { ProcessIdentity, ProcessTree } from '../../../src/native/types.ts';
import { WriteError } from '../../../src/drivers/process.ts';
import type { CodexThread } from '../../../src/drivers/codex/rules.ts';
import type { CommandRunner } from '../../../src/drivers/codex/runner.ts';
import { NO_DELIVERY } from '../../../src/drivers/codex/rules.ts';
import type { Clock } from '../../../src/drivers/codex/service.ts';
import { rules } from './codex-rules.ts';

/** What a test reads of a message: any depth, checked by the assertion that uses it. */
export type Message = Record<string, any>;

/** Lets everything already queued run, however many promises deep. */
export const flush = async (): Promise<void> => {
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

/** Time passes only when the test says so. */
export class TestClock implements Clock {
  private time = 1000;
  private readonly timers = new Set<{ readonly at: number; readonly wake: () => void }>();
  now(): number {
    return this.time;
  }
  after(ms: number, wake: () => void): () => void {
    const timer = { at: this.time + Math.max(0, ms), wake };
    this.timers.add(timer);
    return () => void this.timers.delete(timer);
  }
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    await flush();
    for (;;) {
      const next = [...this.timers].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.timers.delete(next);
      this.time = Math.max(this.time, next.at);
      next.wake();
      await flush();
    }
    this.time = end;
  }
}

/** The process handle the driver talks to, seen from the server's side. */
export class FakeServer implements ServerProcess {
  readonly tree?: ProcessTree;
  readonly descendants?: () => readonly ProcessIdentity[];
  /** Everything that went out, torn lines included. */
  bytes = '';
  kills = 0;
  /** What ending it answers: whether everything it started is confirmed gone. Nothing vouches for a server without a tree. */
  killConfirms: boolean;
  error = '';
  /** What it says it has of its own when a thread opens, by itself; `ask` leaves the question to the test. */
  has: Record<'config' | 'skills' | 'hooks', unknown> = { config: { config: {} }, skills: { data: [] }, hooks: { data: [] } };
  /** Told of every complete line, for a replay. */
  onWrite: (message: Message) => void = () => {};
  private refused = 0;
  private torn = 0;
  private broken = false;
  private stalled = false;
  private over = false;
  private read = 0;
  private readonly sent: Message[] = [];
  private lines: string[] = [];
  private line?: (line: string) => void;
  private exit: () => void = () => {};

  constructor(tree?: ProcessTree) {
    if (tree) {
      this.tree = tree;
      this.descendants = () => tree.descendants();
    }
    this.killConfirms = tree !== undefined;
  }
  readonly stdin = {
    write: async (line: string): Promise<void> => {
      if (this.refused > 0) {
        this.refused -= 1;
        throw new WriteError(false);
      }
      if (this.broken || this.over) throw new WriteError(false);
      if (this.stalled) await new Promise(() => {});
      if (this.torn > 0) {
        this.bytes += line.slice(0, this.torn);
        this.broken = true;
        throw new WriteError(true);
      }
      this.bytes += line;
      const message = JSON.parse(line) as Message;
      const asked = /^faber-outside-(config|skills|hooks)-/.exec(String(message['id']))?.[1] as keyof FakeServer['has'] | undefined;
      if (asked !== undefined && this.has[asked] !== 'ask') return this.reply(message, this.has[asked]);
      this.sent.push(message);
      this.onWrite(message);
    },
  };
  onLine(listener: (line: string) => void): void {
    this.line = listener;
    for (const line of this.lines) queueMicrotask(() => listener(line));
    this.lines = [];
  }
  onExit(listener: () => void): void {
    this.exit = listener;
  }
  async kill(): Promise<boolean> {
    this.kills += 1;
    this.close();
    return this.killConfirms;
  }
  async ended(): Promise<{ readonly code: string; readonly stderr: string }> {
    return { code: '0', stderr: this.error };
  }

  /** The next writes fail and leave nothing on the wire. */
  refuseNext(times: number): void {
    this.refused = times;
  }
  /** The next write lets only its first bytes out. */
  tearNext(bytes: number): void {
    this.torn = bytes;
  }
  /** No write ends any more, as with a full pipe nobody reads. */
  stall(): void {
    this.stalled = true;
  }
  /** The process ends by itself. */
  close(): void {
    if (this.over) return;
    this.over = true;
    this.exit();
  }
  raw(line: string): void {
    if (this.over) return;
    if (this.line) this.line(line);
    else this.lines.push(line);
  }
  emit(message: Message): void {
    this.raw(JSON.stringify(message));
  }
  reply(to: Message, result: unknown): void {
    this.emit({ id: to['id'], result });
  }
  refuse(to: Message, message: string, code = -32600): void {
    this.emit({ id: to['id'], error: { code, message } });
  }

  get messages(): readonly Message[] {
    return this.sent;
  }
  /** Everything written and not read yet. */
  async unread(): Promise<Message[]> {
    await flush();
    const left = this.sent.slice(this.read);
    this.read = this.sent.length;
    return left;
  }
  async nextMessage(): Promise<Message> {
    // Real files are read on the way to some messages, which on a busy machine takes longer than one round.
    const late = performance.now() + 5_000;
    do await flush();
    while (this.sent.length <= this.read && performance.now() < late);
    const message = this.sent[this.read];
    assert.ok(message, 'nothing was written to the server');
    this.read += 1;
    return message;
  }
  /** The next request, past the skill list and the thread's name unless one of them is asked for. */
  async expect(method: string): Promise<Message> {
    let message = await this.nextMessage();
    while (message['method'] !== method && ['skills/list', 'thread/name/set'].includes(message['method'] as string)) {
      message = await this.nextMessage();
    }
    assert.equal(message['method'], method);
    return message;
  }
  /** Nothing but the skill list went out. */
  async quiet(why = 'nothing more is written'): Promise<void> {
    const left = (await this.unread()).filter((message) => message['method'] !== 'skills/list');
    assert.deepEqual(left, [], why);
  }
}

/** A tree the test fills and empties. */
export class FakeTree implements ProcessTree {
  readonly root = { pid: 1, created: 1n };
  retired = false;
  workers = 0;
  stopped = false;
  unreadable = false;
  descendants(): ProcessIdentity[] {
    if (this.unreadable) throw new Error('unreadable');
    return Array.from({ length: this.workers }, (_, at) => ({ pid: at + 2, created: 1n }));
  }
  members(): ProcessIdentity[] {
    return [this.root, ...this.descendants()];
  }
  activeCount(): number {
    return this.stopped ? 0 : this.members().length;
  }
  accounting(): never {
    throw new Error('not asked here');
  }
  peakMemory(): number {
    return 0;
  }
  setMemoryCap(): void {}
  setCpuCap(): void {}
  terminate(): void {}
  async finish(): Promise<boolean> {
    return this.stopped;
  }
  close(): void {}
  [Symbol.dispose](): void {}
}

export const noRunner: CommandRunner = {
  plan: () => undefined,
  start: () => ({ cancel: () => {}, done: Promise.reject(new Error('no command runs here')) }),
};

/** The events of one type, also of those that share their shape with others (`helperCall`, `teamCall`). */
type EventOf<T extends EngineEvent['type'], E extends EngineEvent = EngineEvent> = E extends unknown ? (T extends E['type'] ? E : never) : never;
/** One conversation as the engine sees it: what it heard, in order. */
export class Heard {
  readonly events: EngineEvent[] = [];
  readonly sink: EventSink = (event) => void this.events.push(event);
  of<T extends EngineEvent['type']>(type: T): EventOf<T>[] {
    return this.events.filter((event) => event.type === type) as EventOf<T>[];
  }
  get text(): string {
    return this.of('text').map((event) => event.text).join('');
  }
  /** Fatal errors, by message. */
  get fatal(): string[] {
    return this.of('error').flatMap((event) => (event.fatal ? [event.message] : []));
  }
  /** What the engine was told about the folder: whether everything that wrote there is gone. */
  get exits(): boolean[] {
    return this.of('writerExit').map((event) => event.confirmed);
  }
  clear(): void {
    this.events.length = 0;
  }
}

export const optionsWith = (spawn: ServerSpawner, clock: Clock, more: Partial<CodexServerOptions> = {}): CodexServerOptions => ({
  permissions: 'ask',
  command: 'codex',
  cwd: '.',
  area: 'chat',
  userHooks: false,
  windows: false,
  spawn,
  runner: noRunner,
  tools: NO_DELIVERY,
  rules,
  clock,
  ...more,
});

export interface Bench {
  readonly clock: TestClock;
  readonly wire: FakeServer;
  readonly server: CodexServer;
  open(thread: CodexThread): { readonly session: Session; readonly heard: Heard };
}
/** One server and the test's hand on both of its ends. `tree` makes it a process of its own. */
export const bench = (more: Partial<CodexServerOptions> = {}, tree?: ProcessTree): Bench => {
  const clock = new TestClock();
  const wire = new FakeServer(tree);
  const server = CodexServer.start(optionsWith(() => wire, clock, more));
  const open: Bench['open'] = (thread) => {
    const heard = new Heard();
    return { session: server.open(thread, heard.sink), heard };
  };
  return { clock, wire, server, open };
};
/** The greeting every server starts with. */
export const greet = async (wire: FakeServer, userAgent?: string): Promise<void> => {
  wire.reply(await wire.expect('initialize'), userAgent === undefined ? {} : { userAgent });
  await wire.expect('initialized');
};
/** Answers the thread's opening with this id. */
export const openAs = async (wire: FakeServer, id: string, method = 'thread/start'): Promise<Message> => {
  const asked = await wire.expect(method);
  wire.reply(asked, { thread: { id, model: 'test' } });
  await flush();
  return asked;
};
export const turnStarted = (threadId: string, id: string): Message => ({ method: 'turn/started', params: { threadId, turn: { id } } });
export const turnEnded = (threadId: string, id: string, status = 'completed'): Message => ({
  method: 'turn/completed',
  params: { threadId, turn: { id, status } },
});
export const delta = (threadId: string, turnId: string, words: string): Message => ({
  method: 'item/agentMessage/delta',
  params: { threadId, turnId, itemId: 'answer', delta: words },
});

// ------------------------------------------------------------------------------------------------------------- recordings

export interface Entry {
  input: boolean;
  msg: Message;
}
export const recording = (name: string, folder = 'codex'): Entry[] =>
  readFileSync(new URL(`../../fixtures/${folder}/${name}.jsonl`, import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const { dir, msg } = JSON.parse(line) as { dir: string; msg: Message };
      return { input: dir === 'in', msg };
    });

/** What must match between what the driver sends and what was recorded. */
const keyOf = (message: Message): unknown[] => {
  const { id = null, method, params, result } = message;
  if (method === 'turn/start' || method === 'turn/steer') return [method, id, params.input];
  if (method !== undefined) return [method, id];
  if (result?.answers !== undefined) return ['answer', id, result.answers];
  return ['answer', id, result?.decision ?? ''];
};

/** Checks each line the driver writes against the next recorded one, then streams what the server said back. */
const replayInto = (wire: FakeServer, recorded: readonly Entry[], mismatches: string[]): void => {
  const entries = structuredClone(recorded) as Entry[];
  const tags = new Map<string, unknown>();
  let at = 0;
  const speak = (): void => {
    for (let entry = entries[at]; entry && !entry.input; entry = entries[at]) {
      at += 1;
      if (entry.msg['faber_hold'] !== undefined) continue;
      const { params } = entry.msg;
      const live = tags.get(`${params?.threadId} ${params?.item?.clientId}`);
      // Codex echoes the tag it just received, not the recorded one.
      if (params?.item?.type === 'userMessage' && live !== undefined) params.item.clientId = live;
      wire.emit(entry.msg);
    }
  };
  wire.onWrite = (sent) => {
    const entry = entries[at];
    const method = sent['method'] as string | undefined;
    if (entry?.msg['method'] !== method) {
      if (method === 'skills/list' || method === 'thread/name/set') return;
    }
    const expected = entry?.input ? keyOf(entry.msg) : ['(no input expected)'];
    if (!isDeepStrictEqual(keyOf(sent), expected)) {
      mismatches.push(`sent ${JSON.stringify(keyOf(sent))}, recorded ${JSON.stringify(expected)}`);
      return;
    }
    if (method === 'turn/steer') tags.set(`${sent['params'].threadId} ${entry?.msg['params'].clientUserMessageId}`, sent['params'].clientUserMessageId);
    at += 1;
    speak();
  };
  speak();
};

export interface Replay {
  readonly spawn: ServerSpawner;
  readonly mismatches: string[];
  readonly args: (readonly string[])[];
  readonly wires: FakeServer[];
}
export const replay = (entries: readonly Entry[]): Replay => {
  const mismatches: string[] = [];
  const args: (readonly string[])[] = [];
  const wires: FakeServer[] = [];
  const spawn: ServerSpawner = (_command, given) => {
    const wire = new FakeServer();
    args.push(given);
    wires.push(wire);
    replayInto(wire, entries, mismatches);
    return wire;
  };
  return { spawn, mismatches, args, wires };
};

/** Plays a recorded session through the driver. `react` answers as the app would and says when it is over. */
export const play = async (
  entries: readonly Entry[],
  start: (server: CodexServer, sink: EventSink) => Session,
  first: string,
  react: (event: EngineEvent, session: Session) => boolean,
  more: Partial<CodexServerOptions> = {},
): Promise<Replay & { readonly heard: Heard }> => {
  const played = replay(entries);
  const heard = new Heard();
  const server = CodexServer.start(optionsWith(played.spawn, new TestClock(), more));
  let over = false;
  const fresh: EngineEvent[] = [];
  const session = start(server, (event) => void fresh.push(event));
  session.send({ text: first });
  // The app hears an event in a later turn of its own loop, never inside the driver's.
  for (let idle = 0; !over; ) {
    const event = fresh.shift();
    if (!event) {
      idle += 1;
      assert.ok(idle < 20, `stalled after ${JSON.stringify(heard.events.at(-1))}; ${played.mismatches.join('; ')}`);
      await flush();
      continue;
    }
    idle = 0;
    heard.events.push(event);
    over = react(event, session);
  }
  session.close();
  await flush();
  return { ...played, heard };
};
/** The words the recording's person sent first. */
export const firstWords = (entries: readonly Entry[]): string =>
  entries.find((entry) => entry.msg['method'] === 'turn/start')?.msg['params'].input[0].text as string;

// -------------------------------------------------------------------------------------------------------------- shortcuts

export interface Conversation {
  readonly session: Session;
  readonly heard: Heard;
}
/** A conversation already open on a greeted server, its thread named `id`. */
export const conversation = async ({ open, wire }: Bench, id: string, thread: CodexThread): Promise<Conversation> => {
  const one = open(thread);
  await openAs(wire, id);
  return one;
};
/** Sends a message and lets the server name its turn. */
export const work = async (wire: FakeServer, { session }: Conversation, thread: string, turn = thread): Promise<Message> => {
  session.send({ text: turn });
  const asked = await wire.expect('turn/start');
  assert.equal(asked['params'].threadId, thread);
  wire.reply(asked, { turn: { id: turn } });
  wire.emit(turnStarted(thread, turn));
  await flush();
  return asked;
};
