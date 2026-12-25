// What a session's own process carries of its conversation: a token that opens Faber's commands, which dies with the session
// and never shows in anything it reports.
import { redactSink } from './codex/redact.ts';
import type { ConversationIdentity, EventSink } from './contract.ts';

export const identified = (sink: EventSink, identity: ConversationIdentity | undefined): EventSink => {
  if (!identity) return sink;
  const ending: EventSink = (event) => {
    if (event.type === 'writerExit' && event.confirmed) identity.revoke();
    sink(event);
  };
  return identity.token === undefined ? ending : redactSink(ending, identity.token);
};
