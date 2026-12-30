// The engine's own process: started once, spoken to over its link, stopped before the app ends. The screen gets a port of its
// own to it, so nothing the screen says or hears passes through here.
import { getCompileCacheDir } from 'node:module';
import { dirname } from 'node:path';
import { type MessagePortMain, utilityProcess, type UtilityProcess } from 'electron';
import { endWithThis } from '../native/index.ts';
import { goneWithin, runs } from './hold.ts';
import { createLink, type Handlers, type Link } from './link.ts';
import type { EngineCalls, EngineScreen, EngineStart, EngineWatch } from '../contract/events.ts';

export interface EngineProcess {
  readonly link: Link<EngineCalls>;
  connect(port: MessagePortMain): void;
  /** Gives the engine a port that only hears its events, beside the screen's. */
  watch(port: MessagePortMain): void;
  /** Saves and stops, by force after `withinMs`. Once the process is gone, answers what went wrong, for the log. */
  stop(withinMs: number): Promise<string | null>;
  /** Saves and stops with this whole process held still: Windows ends Faber as soon as it is answered, and gives a few
   * seconds. Reports only what was observed before the deadline. */
  stopNow(withinMs: number): string;
  /** Ends it at once, for a session of the system that is ending or an install that takes over. */
  kill(): void;
  readonly pid: number | undefined;
}

export type EngineOptions = {
  entry: string;
  start: EngineStart;
  handlers: Handlers;
  /** It ended without being asked: with its exit code, or what the runtime said when it broke. */
  ended: (detail: string) => void;
};

/** Windows gives a crash as a negative or a huge number; its own words for it are hexadecimal. */
export function exitWords(code: number): string {
  return code > 0xffff || code < 0 ? `0x${(code >>> 0).toString(16).toUpperCase()}` : String(code);
}

export function startEngine({ entry, start, handlers, ended }: EngineOptions): EngineProcess {
  // A Faber that an AI starts from here for a test is not the live one.
  const { FABER_LIVE: _live, ...env } = process.env;
  // Node's own folder for this version is inside the one it was given.
  const compiled = getCompileCacheDir();
  const child: UtilityProcess = utilityProcess.fork(entry, [], { serviceName: 'Faber engine', stdio: 'inherit', env: { ...env, ...(compiled && { NODE_COMPILE_CACHE: dirname(compiled) }) } });
  const link = createLink<EngineCalls>((frame) => child.postMessage(frame), handlers);
  let stopping = false;
  let told = false;
  /** Asks once: a sign-out may come while Faber is closing already. */
  const ask = () => {
    stopping = true;
    if (!told && !gone) void link.call('shutDown', null).catch(() => {});
    told = true;
  };
  let gone = false;
  let broke = '';
  let code = 0;
  const exited = new Promise<void>((resolve) => {
    child.once('exit', (now) => {
      gone = true;
      code = now;
      link.closed('error.host.stopped');
      resolve();
      if (!stopping) ended(`engine ${exitWords(code)}${broke && ` ${broke}`}`);
    });
  });
  // This process holds what keeps a 2.0 from the data (older.ts). Ended by force it lets go at once, while an engine in the
  // middle of something would go on for a moment: Windows ends both together.
  child.once('spawn', () => {
    if (process.platform === 'win32' && child.pid) void endWithThis(child.pid).catch((error: unknown) => console.error('faber: the engine is not tied to the window:', error));
  });
  child.on('error', (type, location) => {
    broke = `${type} ${location}`;
  });
  child.on('message', (message) => void link.heard(message));
  child.postMessage(start);
  return {
    link,
    get pid() {
      return child.pid;
    },
    connect(port) {
      if (gone) port.close();
      else child.postMessage({ k: 'screen' } satisfies EngineScreen, [port]);
    },
    watch(port) {
      if (gone) port.close();
      else child.postMessage({ k: 'watch' } satisfies EngineWatch, [port]);
    },
    async stop(withinMs) {
      ask();
      if (gone) return null;
      let forced = false;
      const late = setTimeout(() => {
        forced = true;
        child.kill();
      }, withinMs);
      await exited;
      clearTimeout(late);
      if (forced) return `the engine was still saving after ${withinMs} ms`;
      return code === 0 ? null : `the engine did not stop well: ${exitWords(code)}`;
    },
    stopNow(withinMs) {
      const { pid } = child;
      ask();
      if (gone) return code === 0 ? 'saved' : `the engine did not stop well: ${exitWords(code)}`;
      if (pid === undefined) return 'engine status unknown';
      // Blocking this thread also blocks the exit event that would tell us the result.
      if (goneWithin(() => runs(pid), withinMs)) return 'stopped, saved state unverified';
      child.kill();
      return 'the engine was still saving';
    },
    kill() {
      stopping = true;
      child.kill();
    },
  };
}
