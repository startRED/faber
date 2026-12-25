// The channel over Faber's own command table, for the process that runs the engine.
import type { AppEvent } from '../shared/screen.ts';
import { exportedCommands, specOf } from '../contract/info.ts';
import { Fail } from '../shared/failure.ts';
import type { Backend, Heard, Who } from './server.ts';

export interface Door {
  readonly version: string;
  readonly testHooks: boolean;
  /** The one way a command comes in (src/host/dispatch.ts), with the rule of who may send it. */
  dispatch(caller: { kind: 'person' } | { kind: 'agent'; conversation: string | null }, command: string, args: unknown, sending: { revoked?: AbortSignal }): Promise<unknown>;
  /** What the subscribers hear of a reply that streams: only what changed since the last time (src/host/feed.ts). */
  readonly feed: { shrink(event: AppEvent): AppEvent; forget(): void };
}
export interface ChannelHost {
  readonly backend: Backend;
  /** Every event of the engine, whole. */
  tell(event: AppEvent): void;
}

const callerOf = (who: Who) => (who.kind === 'agent' ? { kind: who.kind, conversation: who.conversation } : { kind: who.kind });

export const channelHost = ({ version, testHooks, dispatch, feed }: Door): ChannelHost => {
  const all = new Set<(event: Heard) => void>();
  const states = new Set<(event: Heard) => void>();
  const runs = new Set<(ids: readonly string[]) => void>();
  let running: readonly string[] = [];
  let table: unknown;

  const join = <T>(listeners: Set<T>, heard: T): (() => void) => {
    listeners.add(heard);
    return () => void listeners.delete(heard);
  };
  const backend: Backend = {
    version,
    commands: () => (table ??= exportedCommands(testHooks)),
    startsTurn: (command) => specOf(command)?.kind === 'startsTurn',
    async dispatch(who, command, args, revoked) {
      // Refused here, whatever a front end with a window would do with it: the command line never moves, sizes or reads the
      // window or the browser pane.
      if (specOf(command)?.kind === 'window') throw new Fail('error.host.noWindow');
      return dispatch(callerOf(who), command, args, revoked ? { revoked } : {});
    },
    subscribe(heard, stateOnly) {
      if (stateOnly) return join(states, heard);
      feed.forget();
      return join(all, heard);
    },
    missed: () => feed.forget(),
    watchRunning(heard) {
      heard(running);
      return join(runs, heard);
    },
  };
  return {
    backend,
    tell(event) {
      if (event.type === 'running') {
        running = event.items.map((item) => item.conversationId);
        for (const heard of runs) heard(running);
      }
      if (states.size > 0 && (event.type === 'running' || event.type === 'list')) {
        const notice: Heard = { type: event.type, text: () => `{"type":"${event.type}"}` };
        for (const heard of states) heard(notice);
      }
      if (all.size === 0) return;
      // The feed counts what was heard, so it goes through also when everybody is behind.
      const shown = feed.shrink(event);
      let text: string | undefined;
      const notice: Heard = { type: event.type, text: () => (text ??= JSON.stringify(shown)) };
      for (const heard of all) heard(notice);
    },
  };
};
