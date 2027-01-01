// The one engine that runs at a time. It starts when a conversation on it sends, gives the memory back after the idle
// minutes of its settings, and ends with Faber.
// Cost: none until then. Running, it is the model itself (its settings say how much), a listener on its log, and one line kept
// for each change of state.
import { randomBytes } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { type LocalRun, type Session, type SessionCommand, sessionFrom } from '../../contract/driver.ts';
import type { Services } from '../../contract/ports.ts';
import { markedEnv } from '../../core/proc.ts';
import { field } from '../../lib/json.ts';
import { lineCutter } from '../../lib/jsonl.ts';
import { lower } from '../../lib/priority.ts';
import type { NativeChild } from '../../native/types.ts';
import type { LocalStatus } from '../../shared/engine.ts';
import { Fail } from '../../shared/failure.ts';
import type { LocalModel } from '../../shared/store.ts';
import { isPack } from '../../store/local_models/basalt.ts';
import { agentEnvironment, argumentsOf, environment } from '../../store/local_models.ts';
import type { Runner } from '../../store/local_models/pc.ts';
import { unlessMissing } from '../not_ported.ts';
import { type Answered, type Asked, askServer } from './ask.ts';
import { noRoomToLoad, outOfMemory, type Said, speedOf, stateOf } from './log.ts';
import { emptySoon, holds, noteSaved, savedAt, savedFor, tidySaved } from './saved.ts';

/** The characters of the engine's log that a failed start shows. */
const TAIL = 600;
const LONGEST_LINE = 64 * 1024;
/** How often a server that is loading is asked whether it is done, and how often one that fell asleep under a reply is looked at. */
const LOOK_MS = 500;
const ASLEEP_LOOK_MS = 60_000;
/** How long an engine short of memory may take to end the request it refused, before it is asked no more to let go. */
const LET_GO_MS = 30_000;
/** How often the system is asked whether the program listens already. */
const LISTENS_LOOK_MS = 150;

export interface ServerParts {
  readonly ask: (asked: Asked) => Promise<Answered>;
  /** A port nobody uses now. Another program could take it before the engine does; the start then fails and says so. */
  readonly freePort: () => Promise<number>;
  /** The processes that listen on a port of this PC. */
  readonly holders: (port: number) => Promise<readonly number[]>;
  /** Puts a process below normal priority. One that has ended is no error. */
  readonly lower: (pid: number) => void;
  readonly env: (name: string) => string | undefined;
  /** The names set in Faber's own environment, which both programs inherit. */
  readonly names: () => readonly string[];
}
export const serverParts: Omit<ServerParts, 'holders'> = {
  ask: askServer,
  freePort: () =>
    new Promise((resolve, reject) => {
      const listener = createServer();
      listener.on('error', reject);
      listener.listen(0, '127.0.0.1', () => {
        const at = listener.address();
        listener.close(() => (at !== null && typeof at === 'object' ? resolve(at.port) : reject(new Error('no port'))));
      });
    }),
  lower,
  env: (name) => process.env[name],
  names: () => Object.keys(process.env),
};

/** What one agent was told while the model loads; null once it is loaded. */
interface Waiting {
  told: SessionCommand[] | null;
  readonly session: Session;
}
const release = (waiting: Waiting): void => {
  const told = waiting.told ?? [];
  waiting.told = null;
  for (const command of told) waiting.session.command(command);
};

export interface Served {
  readonly number: number;
  readonly model: LocalModel;
  readonly program: string;
  readonly key: string;
  /** Where it keeps the conversations it read. */
  saved?: string;
  port: number;
  child?: NativeChild;
  /** The system said that the program itself listens on the port. Nothing is sent there before. */
  held: boolean;
  asleep: boolean;
  /** Other programs took the memory it counted on: it lets go of the model and loads it again at the size that fits. */
  resizing: boolean;
  loaded: boolean;
  readonly waiting: Waiting[];
  /** The conversations it was started or kept for, each with the reply that asked: their agents open a little later. */
  readonly claims: Map<string, string | undefined>;
  status: LocalStatus;
  /** Settles when the program listens (its model may still be loading), or with the reason it does not. */
  started: Promise<void>;
  /** Settles once: true when the model is loaded, false when the server went before that. */
  readonly ready: Promise<boolean>;
  readonly settle: (loaded: boolean) => void;
}

/** The same program with the same settings: a new name reads nothing again. */
export const sameRun = (served: Served, model: LocalModel, runner: Runner): boolean =>
  served.program === runner.program && isDeepStrictEqual(argumentsOf(served.model, 0), argumentsOf(model, 0));

export type LocalServer = ReturnType<typeof localServer>;
export const localServer = (s: Services, parts: ServerParts) => {
  let current: Served | undefined;
  /** How the last one ended, when it stopped by itself. */
  let failed: LocalStatus | undefined;
  /** The end of the one before: two models never sit in the memory together. */
  let ending: Promise<unknown> = Promise.resolve();
  let lastNumber = 0;
  /** Faber closes: nothing starts any more. */
  let closed = false;

  const tell = (status: LocalStatus): void => s.tell({ type: 'localModel', status });
  /** Its reply ended and a helper it asked for still works: the report comes back to this very agent. */
  const helped = (id: string): boolean => unlessMissing(() => s.helpers.running(id).length > 0, false);
  const agents = (): { id: string; sid: number; busy: boolean }[] =>
    [...s.conversations.loaded()].flatMap(({ id, compacting }) => {
      const live = s.sessions.live(id);
      return live?.vendor === 'local' ? [{ id, sid: live.sid, busy: s.turns.current(id) !== undefined || compacting === true || helped(id) }] : [];
    });
  /** Whether a conversation other than `except` has the model answering or summing it up. */
  const busy = (except?: string): boolean =>
    agents().some((agent) => agent.busy && agent.id !== except) || [...(current?.claims ?? [])].some(([id, reply]) => id !== except && claimed(id, reply));
  /** That reply, or the summary, still runs and its agent did not open yet. */
  const claimed = (id: string, reply: string | undefined): boolean =>
    reply === undefined ? [...s.conversations.loaded()].some((c) => c.id === id && c.compacting === true) : s.turns.current(id)?.reply === reply;
  /** Keeps the server for a conversation from here until its agent opened. */
  const claim = (served: Served, id: string): void => {
    served.claims.set(id, s.turns.current(id)?.reply);
    if (served.saved === undefined) return;
    try {
      noteSaved(served.saved, [id]);
    } catch {
      // Words without an owner would stay when it is removed: they all go when this engine ends.
      try { emptySoon(served.saved); } catch { /* Where Faber cannot write, neither can the engine. */ }
    }
  };
  /** Empties a folder that is due, unless the running engine uses it: then its end does. */
  const tidy = (folder: string): void => {
    if (current !== undefined && savedAt(current.model.file) === folder) return;
    try {
      tidySaved(folder, s.clock.now());
    } catch (error) {
      s.log(`what the model on this PC kept of its conversations could not be emptied: ${String(error)}`);
    }
  };
  /** Its model left the list: nothing of it stays, also when another model there has the same folder. */
  const empty = (folder: string): void => {
    try {
      emptySoon(folder);
    } catch (error) {
      s.log(`what a removed model kept of its conversations stays: ${String(error)}`);
    }
    tidy(folder);
  };
  /** A conversation the person removed leaves no words behind. The engine drops them by conversation no more finely than all. */
  const forget = async (id: string, files: readonly string[]): Promise<void> => {
    for (const folder of new Set(files.map(savedAt))) {
      if (!holds(folder, id)) continue;
      // First: the one it answered last stays on the card, and may be written down after the rest was cleared.
      emptySoon(folder);
      const served = current;
      if (served && savedAt(served.model.file) === folder) {
        if (await served.ready) await parts.ask({ port: served.port, path: '/v1/cache/clear', key: served.key, body: {}, withinMs: LET_GO_MS });
      } else {
        await ending;
        tidy(folder);
      }
    }
  };
  s.news.on('sessionStarted', ({ conversation }) => void current?.claims.delete(conversation));
  /** Ends the agents that wait for the person. The next message goes through `serve` again. */
  const retireIdle = (): void => {
    for (const agent of agents()) if (!agent.busy) s.sessions.retire(agent.id, false);
  };

  const end = (child: NativeChild, file: string): Promise<unknown> => {
    child.tree.terminate();
    return (ending = child.tree.finish().catch(() => false).finally(() => child.close()).then(() => tidy(savedAt(file))));
  };
  /** Gives the memory back now. */
  const stop = (): void => {
    failed = undefined;
    const served = current;
    if (!served) return;
    current = undefined;
    served.settle(false);
    // One still starting ends as soon as it is up, and the next waits for that too.
    if (served.child) void end(served.child, served.model.file);
    else ending = served.started.catch(() => {});
    const { progress: _, ...rest } = served.status;
    tell({ ...rest, state: 'off' });
    // Their agents only know the address that just closed; the next message starts them on the new one.
    retireIdle();
  };

  /** Keeps what the running server does now, and tells the screen when it is news. */
  const now = (served: Served, status: LocalStatus): void => {
    if (isDeepStrictEqual(served.status, status)) return;
    served.status = status;
    tell(status);
  };
  /** Asleep it still holds almost a gigabyte (measured 2026-12-22): it ends instead, and the next message starts it. A reply in a
   * long command may still need it, so that one is looked at again. */
  const endAsleep = (served: Served): void => {
    if (current !== served || !served.asleep) return;
    if (busy()) s.clock.after(ASLEEP_LOOK_MS, () => endAsleep(served));
    else stop();
  };
  /** Basalt measures the free memory only while it loads, and refuses every request once other programs took it. The CLI asks
   * again for over two minutes: without the model in the way, its next request loads one that fits, in the same reply. */
  const resize = (served: Served): void => {
    if (current !== served || served.resizing) return;
    served.resizing = true;
    s.log('other programs took the memory of the model on this PC: it is loaded again at the size that fits');
    const letGo = (left: number): void => {
      if (current !== served || !served.resizing) return;
      if (left <= 0) return void (served.resizing = false);
      void parts.ask({ port: served.port, path: '/v1/unload', key: served.key, body: {}, withinMs: LET_GO_MS }).then(({ status }) => status === 200, () => false).then((done) => {
        // Busy: the request it refused has not ended yet.
        if (!done) s.clock.after(LOOK_MS, () => letGo(left - LOOK_MS));
      });
    };
    letGo(LET_GO_MS);
  };
  const lowerAll = (served: Served): void => {
    // Basalt 0.12.0 starts the process that does the work at normal priority, whatever its own is.
    try {
      for (const { pid } of served.child?.tree.members() ?? []) parts.lower(pid);
    } catch (error) {
      s.log(`the model's processes keep their priority: ${String(error)}`);
    }
  };
  /** An engine of `.gguf` files says which levels of effort its model tells apart, from llama.cpp's builds of 2026-11-16 on. They
   * are kept, for the person to choose from before the next load. */
  const levelsOf = async (served: Served): Promise<void> => {
    if (!served.loaded || !served.held || isPack(served.model.file)) return;
    const { status, text } = await parts.ask({ port: served.port, path: '/props', key: served.key, withinMs: 5000 });
    if (status !== 200) return;
    const caps = field(field(JSON.parse(text), 'chat_template_caps'), 'reasoning_effort_levels');
    const efforts = Array.isArray(caps) ? caps.filter((level) => typeof level === 'string') : [];
    const kept = (): LocalModel | undefined => s.store.localModels.now().models.find(({ id }) => id === served.model.id);
    if (!kept() || isDeepStrictEqual(kept()?.efforts ?? [], efforts)) return;
    await s.store.localModels.change((saved) => ({ ...saved, models: saved.models.map((m) => (m.id === served.model.id ? { ...m, efforts } : m)) }));
    s.news.say('listed', {});
  };
  const said = (served: Served, { state, progress, speed, read, write, again }: Said): void => {
    if (current !== served) return;
    if (state !== 'loading' && state !== 'off' && !served.loaded) {
      served.loaded = true;
      served.settle(true);
      served.waiting.splice(0).forEach(release);
      lowerAll(served);
      levelsOf(served).catch(() => {});
    }
    const already = served.asleep;
    served.asleep = state === 'off';
    const { progress: _, ...rest } = served.status;
    if (served.asleep) {
      if (served.resizing) now(served, { ...rest, state: 'loading' });
      if (!already) endAsleep(served);
      return;
    }
    if (again) lowerAll(served);
    // Back, or the memory was there again before it let go.
    if (again || state === 'reading' || state === 'writing') served.resizing = false;
    now(served, {
      ...rest,
      state,
      ...(progress !== undefined && { progress }),
      ...(speed !== undefined && state === 'reading' && { read: speed }),
      ...(speed !== undefined && state === 'writing' && { write: speed }),
      ...(read !== undefined && { read }),
      ...(write !== undefined && { write }),
    });
    // Reading a long conversation is minutes of work without a word from the agent: this counts as one.
    for (const { id, sid, busy: works } of agents()) if (works) s.turns.heard(id, sid, { type: 'signals', signals: {} });
  };
  /** One line of its log. How fast the step that just ended was, all of it, is said nowhere else for a short one. */
  const heard = (served: Served, line: string): void => {
    if (outOfMemory(line)) return resize(served);
    const state = stateOf(line);
    if (state) return said(served, state);
    const timed = speedOf(line);
    if (timed && current === served) now(served, { ...served.status, [timed.state === 'reading' ? 'read' : 'write']: timed.speed });
  };

  /** The server ended by itself. The replies that waited for it say so instead of asking a closed door again and again. */
  const ended = (served: Served, tail: string): void => {
    if (current !== served) return;
    current = undefined;
    served.settle(false);
    if (served.child) void end(served.child, served.model.file);
    s.log('the engine of the model on this PC stopped by itself');
    const { progress: _, ...rest } = served.status;
    failed = { ...rest, state: 'failed', detail: tail };
    tell(failed);
    // As if each agent had died with it: its helpers stop, its summary ends and its waiting messages go on.
    for (const { id, sid, busy: works } of agents()) {
      if (works) s.sessions.died(id, sid, noRoomToLoad(tail) ? 'error.localModel.memory' : 'error.localModel.stopped');
      else s.sessions.retire(id, false);
    }
  };

  const read = async (served: Served, child: NativeChild): Promise<void> => {
    let tail = '';
    const line = (text: string): void => {
      tail = `${tail}${text.trimEnd()}\n`;
      if (tail.length > TAIL) tail = Array.from(tail).slice(-TAIL).join('');
      heard(served, text);
    };
    // One engine logs on the first, the other on the second.
    const streams = [child.stderr, child.stdout].map((stream) => ({ stream, cutter: lineCutter(LONGEST_LINE) }));
    for (const { stream, cutter } of streams) stream.on('data', (chunk: Buffer) => cutter.push(chunk).forEach(line));
    // Its input stays open: an engine whose input closes may take it as the end.
    child.stdin.on('error', () => {});
    child.exited.catch(() => {});
    await Promise.allSettled(streams.map(({ stream }) => finished(stream, { writable: false })));
    for (const { cutter } of streams) cutter.end().forEach(line);
    ended(served, tail);
  };
  /** Its log says first that the model is loaded; an engine that words it another way is asked. Basalt 0.12.0 answers 200 for a
   * moment before it begins to load, and says there that nothing is loaded. */
  const watch = (served: Served): void => {
    s.clock.after(LOOK_MS, () => {
      if (current !== served || served.loaded) return;
      void parts.ask({ port: served.port, path: '/health', withinMs: 2000 }).then(({ status, text }) => status === 200 && !text.includes('"loaded": false'), () => false).then((up) => {
        if (current !== served || served.loaded) return;
        if (up) said(served, { state: 'ready' });
        else watch(served);
      });
    });
  };
  const launch = async (served: Served, runner: Runner): Promise<void> => {
    const stopped = (): boolean => current !== served;
    /** Waits until the program listens on its port. Another one there would get the key and the conversation. */
    const listens = async (child: NativeChild): Promise<void> => {
      for (;;) {
        const pids = await parts.holders(served.port);
        if (stopped()) throw new Fail('error.localModel.stopped');
        const own = new Set(child.tree.members().map(({ pid }) => pid));
        if (pids.some((pid) => !own.has(pid))) throw new Error('another program took the port');
        if (pids.length > 0) return;
        await new Promise<void>((resolve) => void s.clock.after(LISTENS_LOOK_MS, resolve));
      }
    };
    // Basalt takes its key from a file alone, and reads it before it listens.
    const keyFile = isPack(served.model.file) ? path.join(s.dataDir, `local-engine-${served.number}.key`) : undefined;
    try {
      await ending;
      served.port = await parts.freePort();
      if (stopped()) throw new Fail('error.localModel.stopped');
      // Only now: the engine before it may have used the same folder.
      const saved = savedFor(served.model.file, s.clock.now(), served.claims.keys());
      if (saved !== undefined) served.saved = saved;
      if (keyFile !== undefined) writeFileSync(keyFile, served.key, { mode: 0o600 });
      // It takes every core for minutes: below normal, the screen, the AIs and the person's own programs still come first.
      const child = await s.native.spawn({ belowNormal: true, file: runner.program, args: argumentsOf(served.model, served.port, keyFile, served.saved), cwd: s.dataDir, env: markedEnv({ changes: environment(runner, served.key, parts.env('PATH'), parts.names()) }) });
      if (stopped()) {
        await end(child, served.model.file);
        throw new Fail('error.localModel.stopped');
      }
      served.child = child;
      tell(served.status);
      void read(served, child);
      await listens(child);
      served.held = true;
      levelsOf(served).catch(() => {});
      watch(served);
    } catch (e) {
      if (current === served) {
        current = undefined;
        if (served.child) {
          void end(served.child, served.model.file);
          tell((failed = { ...served.status, state: 'failed' }));
        }
      }
      served.settle(false);
      if (e instanceof Fail) throw e;
      s.log(`the engine of the model on this PC did not start: ${(e as { code?: string }).code ?? (e instanceof Error ? e.message : 'unknown')}`);
      throw new Fail('error.localModel.start');
    } finally {
      if (keyFile !== undefined) rmSync(keyFile, { force: true });
    }
  };
  /** Starts the server on `model`, in place of the one that runs. */
  const start = (model: LocalModel, runner: Runner): Served => {
    if (closed) throw new Fail('error.localModel.stopped');
    stop();
    let settle: Served['settle'] = () => {};
    const ready = new Promise<boolean>((resolve) => void (settle = resolve));
    const served: Served = {
      number: ++lastNumber, model, program: runner.program, port: 0, held: false, asleep: false, resizing: false, loaded: false, waiting: [], claims: new Map(), started: Promise.resolve(), ready, settle,
      // Only in the environment of the two programs, never on a command line or in the log.
      key: randomBytes(16).toString('hex'),
      status: { id: model.id, state: 'loading' },
    };
    current = served;
    served.started = launch(served, runner);
    served.started.catch(() => {});
    return served;
  };

  return {
    current: () => current,
    status: (): LocalStatus | undefined => current?.status ?? failed,
    /** The last words of one that failed no longer matter. */
    forgive: () => void (failed = undefined),
    busy, claim, forget, tidy, empty, retireIdle, start, stop,
    over: () => ending,
    /** Ends it for good, with Faber. */
    close(): void {
      closed = true;
      stop();
    },
    /**
     * The agent's session, which keeps what it is told until the model is loaded. The CLI would ask a loading server again and
     * again, up to 36 seconds apart, and give up after 6 minutes (measured 2026-12-22).
     */
    untilLoaded(session: Session, run: LocalRun): Session {
      const served = current;
      if (served?.number !== run.server) {
        session.close();
        throw new Fail('error.localModel.stopped');
      }
      if (served.loaded) return session;
      const waiting: Waiting = { told: [], session };
      served.waiting.push(waiting);
      const held = sessionFrom((command) => {
        // Stopped before the model is there: the agent hears what it was asked first, so it has a turn to end.
        if (command.kind === 'interrupt' || command.kind === 'retire') release(waiting);
        else if (command.kind === 'close') waiting.told = null;
        else if (waiting.told) return void waiting.told.push(command);
        // Its own way to end takes back what the agent's tools were allowed too.
        if (command.kind === 'retire') session.retire();
        else if (command.kind === 'close') session.close();
        else session.command(command);
        // What comes after a stop waits again.
        if (command.kind === 'interrupt' && !served.loaded) waiting.told = [];
      });
      // Its process may still be starting: the tree is read when asked for.
      return Object.defineProperty(held, 'tree', { enumerable: true, get: () => session.tree });
    },
    /** What an agent whose requests go to the running server gets in its environment. Refused for a run whose server went:
     * started without this, it would send the conversation to the maker with the person's own sign-in. */
    environment({ server }: LocalRun): Readonly<Record<string, string | null>> {
      if (!current?.held || current.number !== server) throw new Fail('error.localModel.stopped');
      return agentEnvironment(current.model, current.port, current.key, parts.env('NO_PROXY') || parts.env('no_proxy'), parts.names());
    },
  };
};
