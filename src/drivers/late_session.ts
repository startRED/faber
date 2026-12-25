// A session handed out before its process runs: what is asked meanwhile waits for it, and its tree shows once there is one.
import type { ProcessTree } from '../native/types.ts';
import { type ConversationIdentity, type Session, type SessionCommand, sessionFrom } from './contract.ts';
import { dropCommand } from './runner.ts';

export interface LateSession {
  readonly session: Session;
  /** Aborted by a close that comes before the process. */
  readonly closing: AbortSignal;
  /** Whether a message waits for the process. */
  readonly asked: boolean;
  /** The process runs: what waited goes to it first, in order. */
  attach(send: (command: SessionCommand) => void, tree: ProcessTree | undefined): void;
  /** No process will come: whoever waits for an answer hears that nothing came. */
  giveUp(): void;
}

export const lateSession = (identity?: ConversationIdentity): LateSession => {
  let waiting: SessionCommand[] = [];
  const closing = new AbortController();
  let send = (command: SessionCommand): void => {
    waiting.push(command);
    if (command.kind === 'close') closing.abort();
  };
  let tree: ProcessTree | undefined;
  const settle = (to: (command: SessionCommand) => void): void => {
    send = to;
    const asked = waiting;
    waiting = [];
    asked.forEach(to);
  };
  const session = sessionFrom((command) => send(command), identity);
  // `sessionFrom` takes the tree of a process that already runs; this one is still starting, so it is read when asked for.
  Object.defineProperty(session, 'tree', { enumerable: true, get: () => tree });
  return {
    session,
    closing: closing.signal,
    get asked() {
      return waiting.some(({ kind }) => kind === 'send');
    },
    attach: (to, owned) => {
      tree = owned;
      settle(to);
    },
    giveUp: () => settle(dropCommand),
  };
};
