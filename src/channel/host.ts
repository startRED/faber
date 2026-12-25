// The channel over Faber's own command table, for the process that runs the engine.
import type { ConversationIdentity, Driver } from '../contract/driver.ts';
import { exportedCommands, specOf } from '../contract/info.ts';
import { Fail } from '../shared/failure.ts';
import type { AppEvent } from '../shared/screen.ts';
import type { Secret } from './secret.ts';
import type { Backend, Heard, Who } from './server.ts';

export interface Door {
  readonly version: string;
  readonly testHooks: boolean;
  /** The one way a command comes in (src/host/dispatch.ts), with the rule of who may send it. */
  dispatch(caller: { kind: 'person' } | { kind: 'agent'; conversation: string | null }, command: string, args: unknown, sending: { revoked?: AbortSignal }): Promise<unknown>;
  /** Whether this is a chat that is kept nowhere. Its words are for the person alone. */
  isPrivate(conversation: string): boolean;
  /** What the subscribers hear of a reply that streams: only what changed since the last time (src/host/feed.ts). */
  readonly feed: { shrink(event: AppEvent): AppEvent; forget(): void };
}
export interface ChannelHost {
  readonly backend: Backend;
  /** Every event of the engine, whole. */
  tell(event: AppEvent): void;
}

const callerOf = (who: Who) => (who.kind === 'agent' ? { kind: who.kind, conversation: who.conversation } : { kind: who.kind });

export const channelHost = ({ version, testHooks, dispatch, isPrivate, feed }: Door): ChannelHost => {
  const persons = new Set<(event: Heard) => void>();
  const agents = new Set<(event: Heard) => void>();
  const states = new Set<(event: Heard) => void>();
  const runs = new Set<(ids: readonly string[]) => void>();
  let running: readonly string[] = [];
  let table: unknown;

  const join = <T>(listeners: Set<T>, heard: T): (() => void) => {
    listeners.add(heard);
    return () => void listeners.delete(heard);
  };
  const withoutPrivate = (event: AppEvent): AppEvent | undefined => {
    if ('conversationId' in event && isPrivate(event.conversationId)) return undefined;
    if (event.type === 'running') return { ...event, items: event.items.filter((item) => !isPrivate(item.conversationId)) };
    if (event.type === 'background') return { ...event, items: event.items.filter((item) => !isPrivate(item.conversationId)) };
    return event;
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
    subscribe(heard, stateOnly, who) {
      if (stateOnly) return join(states, heard);
      feed.forget();
      return join(who.kind === 'person' ? persons : agents, heard);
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
      // What the person's own terminal prints is for the window alone: keys and passwords show there.
      if (event.type === 'terminal' || event.type === 'terminalExit') return;
      if (event.type === 'running') {
        running = event.items.map((item) => item.conversationId);
        for (const heard of runs) heard(running);
      }
      if (states.size > 0 && (event.type === 'running' || event.type === 'list')) {
        const notice: Heard = { type: event.type, text: () => `{"type":"${event.type}"}` };
        for (const heard of states) heard(notice);
      }
      if (persons.size + agents.size === 0) return;
      // The feed counts what was heard, so it goes through also when everybody is behind.
      const shown = feed.shrink(event);
      const say = (listeners: ReadonlySet<(event: Heard) => void>, told: AppEvent): void => {
        let text: string | undefined;
        const notice: Heard = { type: event.type, text: () => (text ??= JSON.stringify(told)) };
        for (const heard of listeners) heard(notice);
      };
      say(persons, shown);
      const forAgents = agents.size > 0 ? withoutPrivate(shown) : undefined;
      if (forAgents) say(agents, forAgents);
    },
  };
};

/**
 * The drivers, giving each session that acts for a conversation a token of its own: with it the commands its AI sends are
 * that conversation's. It ends with the session, and at once when the session does not start.
 */
export const withTokens = <D extends Readonly<Record<string, Driver>>>(drivers: D, secret: Pick<Secret, 'token' | 'revoke'>): D => {
  const named = ({ id, revoke }: ConversationIdentity): ConversationIdentity => {
    const token = secret.token(id);
    return {
      id,
      token,
      revoke() {
        secret.revoke(token);
        revoke();
      },
    };
  };
  const speaking = (driver: Driver): Driver => ({
    ...driver,
    open(start) {
      if (!start.identity) return driver.open(start);
      const identity = named(start.identity);
      try {
        return driver.open({ ...start, identity });
      } catch (e) {
        identity.revoke();
        throw e;
      }
    },
  });
  return Object.fromEntries(Object.entries(drivers).map(([vendor, driver]) => [vendor, speaking(driver)])) as D;
};
