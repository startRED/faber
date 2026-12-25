// The shared app servers: one for each area, hooks choice and permissions, since a loaded thread keeps the settings of the
// server it runs on. A server starts for its first conversation or for a preparation, and is started again when it died.
import type { EventSink, ServerKey, Session } from '../contract.ts';
import { Fail } from '../../shared/failure.ts';
import { systemTimers, within } from '../runner.ts';
import type { CodexOpen } from './commands.ts';
import { NO_DELIVERY } from './rules.ts';
import type { CodexDelivery } from './rules.ts';
import { CodexServer } from './server.ts';
import type { CodexServerOptions } from './server.ts';
import type { Clock } from './service.ts';

/** How long a closing Faber lets the turns end by themselves, and then the processes it ended. */
const CLOSE_LIMIT = 3_000;

export interface PoolParts {
  /** What a new server of this key is started with. */
  readonly options: (key: ServerKey) => Omit<CodexServerOptions, 'tools' | keyof ServerKey>;
  /** The person's setting: the window may draw MCP Apps. */
  readonly apps: () => boolean;
  readonly clock?: Clock;
}
interface Slot {
  readonly server: CodexServer;
  /** The conversations that did not end yet. */
  readonly live: Set<Session>;
  readonly prepared: Set<object>;
}

const nameOf = ({ area, userHooks, permissions }: ServerKey): string => `${area} ${userHooks} ${permissions}`;

export class CodexPool {
  readonly #parts: PoolParts;
  readonly #slots = new Map<string, Slot>();
  /** Every server not over yet, the retired ones included. */
  readonly #running = new Map<CodexServer, Slot>();
  /** Faber closes: nobody would end a server started from now on. */
  #closed = false;

  constructor(parts: PoolParts) {
    this.#parts = parts;
  }

  open(key: ServerKey, open: CodexOpen): Session {
    if (this.#closed) throw new Fail('error.driverStopped');
    const { live, server } = this.#slot(key);
    const session = this.#track(live, open, (tracked) => server.tryOpen(tracked));
    if (session) return session;
    // An idle server may stop just as the conversation arrives. Only one replacement is tried: it reports its own failure.
    const next = this.#slot(key);
    return this.#track(next.live, open, (tracked) => next.server.openRequest(tracked));
  }
  /** Starts the server before a conversation needs it. The answer lets it go, unless something else uses it by then. */
  prepare(key: ServerKey): () => void {
    if (this.#closed) return () => {};
    const slot = this.#slot(key);
    const mine = {};
    slot.prepared.add(mine);
    return () => {
      if (!slot.prepared.delete(mine) || slot.prepared.size > 0 || slot.live.size > 0) return;
      if (this.#slots.get(nameOf(key)) === slot) this.retire(key);
    };
  }
  /** It takes no new conversation, and ends after the ones it has. */
  retire(key: ServerKey): void {
    const name = nameOf(key);
    this.#slots.get(name)?.server.retire();
    this.#slots.delete(name);
  }
  /** Closes what is still open and waits until every server is over. One that keeps its turn is ended with all it started. */
  async close(): Promise<void> {
    this.#closed = true;
    this.#slots.clear();
    const running = [...this.#running];
    for (const [server, { live }] of running) {
      server.retire();
      for (const session of live) session.close();
    }
    const clock = this.#parts.clock ?? systemTimers;
    const over = Promise.allSettled(running.map(([server]) => server.ended)).then(() => true);
    if (await within(over, CLOSE_LIMIT, false, clock)) return;
    for (const [server] of this.#running) void server.end().catch(() => {});
    await within(over, CLOSE_LIMIT, false, clock);
  }

  /** Counts the conversation among the server's own until it says it ended. */
  #track<T extends Session | undefined>(live: Set<Session>, open: CodexOpen, start: (open: CodexOpen) => T): T {
    let over = false;
    const sink: EventSink = (event) => {
      if (event.type === 'writerExit') {
        over = true;
        if (session) live.delete(session);
      }
      open.sink(event);
    };
    const session = start({ ...open, sink });
    if (session && !over) live.add(session);
    return session;
  }
  #slot(key: ServerKey): Slot {
    const name = nameOf(key);
    const drawsApps = key.area === 'project' && key.permissions === 'dontAsk' && this.#parts.apps();
    const known = this.#slots.get(name);
    // Codex hears about apps only at `initialize`: a changed setting takes a new process.
    if (known && known.server.apps !== drawsApps) this.retire(key);
    else if (known?.server.isAlive) return known;
    // The catalog's skills belong to the threads, never to the process every conversation of the key shares.
    const tools: CodexDelivery = { ...NO_DELIVERY, drawsApps };
    const server = CodexServer.start({ ...this.#parts.options(key), ...key, tools });
    const slot: Slot = { server, live: new Set(), prepared: new Set() };
    this.#slots.set(name, slot);
    this.#running.set(server, slot);
    const over = (): void => {
      this.#running.delete(server);
      if (this.#slots.get(name) === slot) this.#slots.delete(name);
    };
    server.ended.then(over, over);
    return slot;
  }
}
