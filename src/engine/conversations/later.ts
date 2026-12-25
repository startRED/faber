// What a subagent does is saved less often than what the person reads: each of its pages is on the disk already, so this only
// bounds how much a crash can leave out of the record, and a long record is not written ten times a second for its steps.
import type { Conversations, Services } from '../../contract/ports.ts';

/** How long the record may lack what a subagent did. */
export const LATER = 2_000;

// contract-request: `Conversations.messageLater`.
export interface WithLater {
  /** As `message`, saved within two seconds, or with whatever is saved before that. */
  messageLater: Conversations['message'];
}

export const messageLater = (s: Services, ...args: Parameters<Conversations['message']>): boolean =>
  ((s.conversations as Partial<WithLater>).messageLater ?? s.conversations.message)(...args);
