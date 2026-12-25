// A session handed out before its process runs: what is asked meanwhile waits for it, and its tree shows once there is one.
import type { ProcessTree } from '../native/types.ts';
import { type ConversationIdentity, type Session, type SessionCommand, sessionFrom } from './contract.ts';
import { dropCommand } from './runner.ts';

export interface LateSession {
  readonly session: Session;
  /** Aborted once nobody wants it any more: a process that does not exist yet need not start. */
  readonly closing: AbortSignal;
  /** The process runs: what waited goes to it first, in order. */
  attach(send: (command: SessionCommand) => void, tree: ProcessTree | undefined): void;
  /** No process will come: whoever waits for an answer hears that nothing came. */
  giveUp(): void;
}

/** `stopped`: a Stop came while a message still waited for the process. It never left, and never will. */
export const lateSession = (identity: ConversationIdentity | undefined, stopped: () => void): LateSession => {
  let waiting: SessionCommand[] = [];
  const closing = new AbortController();
  let send = (command: SessionCommand): void => {
    if (command.kind === 'interrupt' || command.kind === 'close') {
      const kept = waiting.filter(({ kind }) => kind !== 'send' && kind !== 'steer');
      const dropped = kept.length < waiting.length;
      waiting = kept;
      if (command.kind === 'close') closing.abort();
      // Whoever stops it may be in the middle of a change of its own.
      if (dropped && command.kind === 'interrupt') return queueMicrotask(() => void (closing.signal.aborted || stopped()));
    }
    waiting.push(command);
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
    attach: (to, owned) => {
      tree = owned;
      settle(to);
    },
    giveUp: () => settle(dropCommand),
  };
};
