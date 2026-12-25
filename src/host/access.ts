// What the rules of who may send a command (dispatch.ts) need to know of the conversations, read at each call from what the
// engine holds and never from what an agent sends. What cannot be read counts as the strictest answer.
import { onThisPc, strictness } from '../core/model.ts';
import type { AllHandlers } from '../contract/handlers.ts';
import { specOf } from '../contract/info.ts';
import type { Services } from '../contract/ports.ts';
import type { WithSettled } from '../engine/conversations.ts';
import { noteRanUnasked } from '../engine/faber_tool.ts';
import type { Conversation, PermissionMode } from '../shared/model.ts';
import type { Access, Dispatch } from './dispatch.ts';
import { familyRoot, fullAccess, targetOf } from './reach.ts';

const ONLY_HELPERS = 'a model on this PC cannot start or write to other conversations; use the helper tool, or tell the person';

export type Known = Pick<Services, 'conversations' | 'sessions' | 'store' | 'log'>;
export interface AccessParts {
  /** The background commands of every conversation. */
  readonly background: NonNullable<AllHandlers['background_commands']> | undefined;
  readonly note: (id: string, label: string, ok: boolean) => Promise<void>;
}

export const accessParts = (s: Services, handlers: AllHandlers): AccessParts => ({
  background: handlers.background_commands,
  note: (id, label, ok) => noteRanUnasked(s, id, label, ok),
});

export const accessOf = ({ conversations, sessions, store, log }: Known, { background, note }: AccessParts): Access => {
  /** A private chat is in no family, as it is in no list: its AI acts for nobody but itself, and asks for the rest. */
  const familyOf = (id: string): string | undefined => {
    let rows: Map<string, { readonly startedBy?: string }> | undefined;
    return familyRoot(id, (at) => {
      const loaded = conversations.get(at);
      if (loaded?.temporary) return undefined;
      const known = loaded ?? (rows ??= new Map(conversations.listed().map((row) => [row.id, row]))).get(at);
      return known ? (known.startedBy ?? null) : undefined;
    });
  };
  /** The level the person gave it, not the one a guarded project turns it into. Undefined when it is not in memory. */
  const level = (id: string): PermissionMode | undefined => {
    const c = conversations.get(id);
    return c && (c.access?.level ?? store.settings.now().permissions ?? 'dontAsk');
  };
  return {
    familyOf,
    fullAccess(id) {
      const stored = level(id);
      const running = sessions.live(id)?.permissions;
      return stored !== undefined && familyOf(id) !== undefined && fullAccess(stored, running === 'isolated' ? undefined : running);
    },
    backgroundOwner(id) {
      const list = background?.({}, { outside: true, checkRevoked: () => {} });
      return list && 'items' in list ? list.items.find((item) => item.id === id)?.conversationId : undefined;
    },
    whyNoOthers(id) {
      const live = sessions.live(id);
      const c = conversations.get(id);
      return (live ? live.vendor === 'local' : c !== undefined && onThisPc(c as Conversation)) ? ONLY_HELPERS : undefined;
    },
    looser(id, target) {
      const [mine, theirs] = [level(id), level(target)];
      return mine === undefined || theirs === undefined || strictness(theirs) < strictness(mine);
    },
    noteRanUnasked(id, label, ok) {
      note(id, label, ok).catch(() => log('a command that ran without asking left no line on its conversation'));
    },
  };
};

/** The rules answer at once, so the agent's conversation and the one it names are in memory before they are asked. */
export const loadedFirst = ({ conversations }: Pick<Services, 'conversations'>, dispatch: Dispatch): Dispatch => async (caller, command, args, sending) => {
  if (caller.kind === 'agent' && caller.conversation) {
    const at = specOf(command)?.conversation;
    const target = at === undefined ? undefined : targetOf(args, at);
    const named = [caller.conversation, target && 'id' in target ? target.id : undefined].filter((id) => id !== undefined);
    // One that is gone, or cannot be read, stays unknown: the rules refuse what they cannot judge.
    await Promise.allSettled(named.filter((id) => !conversations.get(id)).map((id) => conversations.open(id)));
  }
  return dispatch(caller, command, args, sending);
};

/** Where a command names the conversation it changes. */
const NAMED = ['id', 'conversationId'] as const;
/**
 * A command that changes a conversation answers once the change is on the disk: what the person was told is done is not lost when
 * Faber is ended right after. Only a reply that is being written is saved later. `seen` counts as a reading, and changes it too.
 */
export const savedFirst = ({ conversations }: Pick<Services, 'conversations'>, dispatch: Dispatch): Dispatch => async (caller, command, args, sending) => {
  const answer = await dispatch(caller, command, args, sending);
  const kind = specOf(command)?.kind;
  if ((kind === 'write' || kind === 'startsTurn' || command === 'seen') && typeof args === 'object' && args !== null) {
    // An AI marks its own conversation, which no argument names.
    const own = command === 'mark_waiting' && caller.kind === 'agent' ? caller.conversation : undefined;
    for (const id of [own, ...NAMED.map((name) => (args as Record<string, unknown>)[name])]) {
      if (typeof id === 'string') await (conversations as Partial<WithSettled>).settled?.(id);
    }
  }
  return answer;
};
