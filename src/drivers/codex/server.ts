// One `codex app-server` that serves every conversation of an area. This file only moves messages: it reads the next thing
// that happened, hands it to the part that knows it, and waits.
import { codexArgs, initializeParams } from './args.ts';
import { serverCommand } from './commands.ts';
import type { CodexOpen } from './commands.ts';
import { sessionFrom } from '../contract.ts';
import type { ProcessTree } from '../../native/types.ts';
import type { Area, NativePoint, Permissions, EventSink, Session } from '../contract.ts';
import { drain, wireEnded } from './ending.ts';
import { MOST_BEFORE_TIMER, systemTimers } from '../runner.ts';
import { Inbox } from './inbox.ts';
import type { InboxEvent } from './inbox.ts';
import { notStarted } from '../process.ts';
import type { ServerProcess } from './process.ts';
import { redactSink } from './redact.ts';
import { commandEnded } from './requests.ts';
import type { CodexDelivery, CodexRules, CodexThread } from './rules.ts';
import type { CommandRunner } from './runner.ts';
import { newService, now, refreshWriters, request } from './service.ts';
import type { Clock, Life, Service } from './service.ts';
import type { ThreadIdentity } from './thread.ts';
import { nextTimer, settle } from './timers.ts';
import { readLine } from './wire.ts';

/** Starts the CLI with these arguments, never through a shell. */
export type ServerSpawner = (command: string, args: readonly string[], cwd: string) => ServerProcess | Promise<ServerProcess>;

export interface CodexServerOptions {
  readonly permissions: Permissions;
  /** The CLI's own executable. */
  readonly command: string;
  /** Where the process itself runs; each thread works in its own folder. */
  readonly cwd: string;
  readonly area: Area;
  readonly userHooks: boolean;
  readonly windows: boolean;
  readonly spawn: ServerSpawner;
  /** Runs the isolated conversations' commands. */
  readonly runner: CommandRunner;
  /** What Faber's tool store hands over, for a project's server outside Isolated: its skill root and servers. */
  readonly tools: CodexDelivery;
  readonly rules: CodexRules;
  readonly clock?: Clock;
}

const handle = (svc: Service, event: InboxEvent): Promise<void> => {
  switch (event.kind) {
    case 'tree':
      if (svc.threads.has(event.key)) refreshWriters(svc, event.key);
      event.done();
      return Promise.resolve();
    case 'line':
      return readLine(svc, event.line);
    case 'exit':
      return wireEnded(svc);
    case 'commandDone':
      return commandEnded(svc, event.key, event.request, event.output);
    case 'command':
      return serverCommand(svc, event.command);
  }
};

const serve = async (svc: Service, inbox: Inbox): Promise<void> => {
  await request(svc, 'initialize', initializeParams(svc.options.tools.drawsApps), { for: 'initialize' });
  let read = 0;
  while (!svc.life.over) {
    await settle(svc);
    if (svc.life.over) break;
    const timer = nextTimer(svc);
    const due = timer !== undefined && timer.at <= now(svc);
    const event = due && read >= MOST_BEFORE_TIMER ? undefined : inbox.take(svc.life.stopping);
    read = event ? read + 1 : 0;
    if (event) await handle(svc, event);
    else if (due) await timer.run();
    else await inbox.wait(timer && timer.at - now(svc));
  }
  await drain(svc, inbox);
};

export class CodexServer {
  private readonly inbox: Inbox;
  private readonly life: Life = { alive: true, stopping: false, over: false, retired: false, receivedOpen: false, confirmed: false };
  private readonly drawsApps: boolean;
  private process: ServerProcess | undefined;
  private lastKey = 0;
  /** Settles once the server is over and every conversation heard its end. */
  readonly ended: Promise<void>;

  private constructor(options: CodexServerOptions) {
    const clock = options.clock ?? systemTimers;
    this.inbox = new Inbox(clock);
    this.drawsApps = options.tools.drawsApps;
    this.ended = this.run(options, clock);
  }
  /** The process starts right away, so a warmed-up conversation is already booting while the person types. */
  static start(options: CodexServerOptions): CodexServer {
    return new CodexServer(options);
  }

  private async run(options: CodexServerOptions, clock: Clock): Promise<void> {
    const { inbox, life } = this;
    const args = codexArgs(options.area, options.windows, options.userHooks, options.permissions);
    try {
      const started = options.spawn(options.command, args, options.cwd);
      this.process = started instanceof Promise ? await started : started;
    } catch (error) {
      // Every conversation already waiting hears why; the next one starts a fresh process.
      await Promise.resolve();
      life.alive = false;
      inbox.close(notStarted('Codex', error));
      return;
    }
    const process = this.process;
    process.onLine((line) => {
      if (!inbox.closed) inbox.hear({ kind: 'line', line, release: process.holdLine?.(line) });
    });
    process.onExit(() => inbox.hear({ kind: 'exit' }));
    // Faber closed while it started.
    if (life.stopping) void this.end().catch(() => {});
    const svc = newService({
      options: { ...options, clock },
      process,
      life,
      queued: () => inbox.waitingCommands,
      checkTree: (key) => new Promise<void>((done) => inbox.hear({ kind: 'tree', key, done })),
      commandDone: (key, asked, output) => inbox.hear({ kind: 'commandDone', key, request: asked, output }),
    });
    await serve(svc, inbox);
  }

  /** False once the process was told to stop; the engine then starts a new one. */
  get isAlive(): boolean {
    return this.life.alive && !this.inbox.closed;
  }
  /** Everything the server started. Undefined for a recording, and until the process is there. */
  get tree(): ProcessTree | undefined {
    return this.process?.tree;
  }
  /** Whether its conversations may draw MCP Apps. */
  get apps(): boolean {
    return this.drawsApps;
  }

  /** Opens a conversation as a thread. The session behaves as if it had the process to itself. */
  open(thread: CodexThread, sink: EventSink): Session {
    return this.openRequest({ thread, sink });
  }
  /** Uses the project's catalog choices for this launch, leaving already open conversations alone. */
  openWithTools(thread: CodexThread, sink: EventSink, tools: CodexDelivery): Session {
    return this.openRequest({ thread, sink, tools });
  }
  openFork(thread: CodexThread, nativeFork: NativePoint, sink: EventSink): Session {
    return this.openRequest({ thread, sink, nativeFork });
  }
  openIdentified(open: CodexOpen & { readonly identity: ThreadIdentity }): Session {
    return this.openRequest(open);
  }
  /**
   * An idle shutdown competes with a new conversation, not with one already in the queue. Undefined when nothing was sent:
   * the same request can go to another server.
   */
  tryOpen(open: CodexOpen): Session | undefined {
    return this.isAlive ? this.openRequest(open) : undefined;
  }
  /** Only one replacement is tried, so the second server reports its own failure normally. */
  openRequest(open: CodexOpen): Session {
    const { inbox } = this;
    const identity = open.identity?.identity;
    const sink = identity?.token === undefined ? open.sink : redactSink(open.sink, identity.token);
    const key = ++this.lastKey;
    inbox.tell({ kind: 'open', key, open: { ...open, sink } });
    // Straight into the server's queue, so commands from all conversations keep the order they were given in.
    const session = sessionFrom((command) => inbox.tell({ kind: 'session', key, command }), identity);
    const tree = (): ProcessTree | undefined => this.tree;
    // Read when asked: a conversation may open before its server's process is there.
    return {
      ...session,
      get tree() {
        return tree();
      },
    };
  }

  /**
   * The catalog's tools as the store sees them now: a store that could not be made clean takes them away from a server
   * already running. The skill root is sent again only when it changes; servers go with each new thread.
   */
  tools(tools: CodexDelivery): void {
    this.inbox.tell({ kind: 'tools', tools });
  }
  /** Ends the process and all it started now, whatever a turn still owes. */
  async end(): Promise<void> {
    const { life } = this;
    life.alive = false;
    life.stopping = true;
    if (await this.process?.kill()) life.confirmed = true;
  }
  /** Stops the process once its last conversation closes; new conversations go to a server with the new settings. */
  retire(): void {
    this.inbox.tell({ kind: 'retire' });
  }
}
