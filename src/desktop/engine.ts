// The engine's own process: started once, spoken to over its link, stopped before the app ends. The screen gets a port of its
// own to it, so nothing the screen says or hears passes through here.
import { type MessagePortMain, utilityProcess, type UtilityProcess } from 'electron';
import { endWithThis } from '../native/index.ts';
import { createLink, type Handlers, type Link } from './link.ts';
import type { EngineCalls, EngineScreen, EngineStart, EngineWatch } from '../contract/events.ts';

export interface EngineProcess {
  readonly link: Link<EngineCalls>;
  connect(port: MessagePortMain): void;
  /** Gives the engine a port that only hears its events, beside the screen's. */
  watch(port: MessagePortMain): void;
  /** Saves and stops. Resolves once the process is gone, ended by force after `withinMs`. */
  stop(withinMs: number): Promise<void>;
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
  const child: UtilityProcess = utilityProcess.fork(entry, [], { serviceName: 'Faber engine', stdio: 'inherit' });
  const link = createLink<EngineCalls>((frame) => child.postMessage(frame), handlers);
  let stopping = false;
  let gone = false;
  let broke = '';
  const exited = new Promise<void>((resolve) => {
    child.once('exit', (code) => {
      gone = true;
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
      stopping = true;
      if (gone) return;
      const late = setTimeout(() => child.kill(), withinMs);
      void link.call('shutDown', null).catch(() => {});
      await exited;
      clearTimeout(late);
    },
    kill() {
      stopping = true;
      child.kill();
    },
  };
}
