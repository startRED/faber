// The cards that wait for the person, and what is known of each besides what the record shows: the turn and process that
// asked, the grants epoch it was made under, and the input as it was drawn. A card on the reply with nothing known here (from
// before a restart, or put there by a session that was replaced) can never be answered with a yes.
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import type { TurnRef } from '../../contract/state.ts';
import { Fail } from '../../shared/failure.ts';
import type { Permission } from '../../shared/model.ts';

export const STALE = 'error.permission.stale';
export const stale = (): Fail => new Fail(STALE);

/** The person's answer to a card of Faber's own. */
export interface OwnAnswer {
  readonly allow: boolean;
  /** "Always" was picked and holds: not in Plan, and the grants are still those of when the card was drawn. */
  readonly always: boolean;
  /** For a question: what was picked. */
  readonly answers?: unknown;
}
/** A card no CLI asked for: an install, a setting, another conversation. Nothing about it is written to the CLI's own list. */
export interface OwnCard {
  readonly requestId: string;
  readonly tool: string;
  readonly input: unknown;
  /** It stays when the turn ends, until another one starts. */
  readonly outlives?: boolean;
  /** Called once, when the card is already off the reply. A thrown `Fail` is what the person hears. Never called for a stale one. */
  answered(answer: OwnAnswer): void | Promise<void>;
  /** It went away with no answer: the turn ended, or another one began. */
  dropped?(): void;
}
export interface Known {
  readonly reply: string;
  readonly sid: number;
  readonly card: Permission;
  readonly epoch: string | undefined;
  readonly own?: OwnCard;
  /** An answer is on its way to the CLI: no other one is taken meanwhile. */
  answering: boolean;
}

export interface Cards {
  /** Puts it on the reply and shows it. */
  put(turn: TurnRef, card: Permission, epoch: string | undefined, own?: OwnCard): void;
  /** What is known of a card that is still on that reply, drawn as it was asked. */
  known(id: string, reply: string, request: string): Known | undefined;
  /** The card as the record shows it, known or not. */
  shown(id: string, reply: string, request: string): Permission | undefined;
  waiting(id: string, reply: string): readonly Permission[];
  /** Takes cards off the reply. Answers whether any was there. */
  drop(id: string, reply: string, requests: readonly string[]): boolean;
  /** Takes one off the reply to answer it: nobody hears that it was dropped. */
  take(id: string, reply: string, request: string): void;
  /** The turn ended: nothing of it waits any more, but for what outlives it. */
  over(id: string): void;
  /** Another turn starts: what outlived an earlier one goes too. */
  clearOlder(id: string, reply: string): void;
  /** Forgets one the CLI took back, wherever it is. */
  withdrawn(id: string, request: string): void;
  gone(id: string): void;
}

export const cards = (s: Services): Cards => {
  const desks = new Map<string, Map<string, Known>>();
  const messageOf = (id: string, reply: string) => s.conversations.get(id)?.messages.findLast((m) => m.id === reply);
  const waiting = (id: string, reply: string): readonly Permission[] => messageOf(id, reply)?.permissions ?? [];
  const forget = (id: string, request: string): void => {
    const desk = desks.get(id);
    const known = desk?.get(request);
    desk?.delete(request);
    if (desk?.size === 0) desks.delete(id);
    known?.own?.dropped?.();
  };
  const clear = (id: string, reply: string, requests: readonly string[]): boolean => {
    const left = waiting(id, reply).filter((p) => !requests.includes(p.requestId));
    const found = left.length < waiting(id, reply).length;
    if (found) {
      s.conversations.message(id, reply, (m) => {
        if (left.length) m.permissions = left;
        else delete m.permissions;
      });
      s.turns.show(id, reply, true);
    }
    return found;
  };
  const add = (id: string, reply: string, card: Permission): void => {
    s.conversations.message(id, reply, (m) => void (m.permissions = [...(m.permissions ?? []).filter((p) => p.requestId !== card.requestId), card]));
    s.turns.show(id, reply, true);
  };
  const drop = (id: string, reply: string, requests: readonly string[]): boolean => {
    const found = clear(id, reply, requests);
    for (const request of requests) if (desks.get(id)?.get(request)?.reply === reply) forget(id, request);
    return found;
  };
  return {
    put({ conversation, reply, sid }, card, epoch, own) {
      const desk = desks.get(conversation) ?? new Map<string, Known>();
      desks.set(conversation, desk);
      // A copy: what the person answers is what was drawn, whatever becomes of the object that asked.
      const drawn = structuredClone(card);
      desk.set(card.requestId, { reply, sid, card: drawn, epoch, answering: false, ...(own ? { own } : {}) });
      add(conversation, reply, structuredClone(drawn));
    },
    known(id, reply, request) {
      const known = desks.get(id)?.get(request);
      const shown = waiting(id, reply).find((p) => p.requestId === request);
      return known && shown && known.reply === reply && known.card.tool === shown.tool && isDeepStrictEqual(known.card.input, shown.input) ? known : undefined;
    },
    shown: (id, reply, request) => waiting(id, reply).find((p) => p.requestId === request),
    waiting,
    drop,
    over(id) {
      for (const [request, known] of desks.get(id) ?? []) {
        const message = messageOf(id, known.reply);
        const stays = known.own?.outlives && message?.status !== 'error' && !s.conversations.get(id)?.stopped;
        if (!stays) forget(id, request);
        // The end of a turn clears its reply's cards; this one waits on.
        else if (!waiting(id, known.reply).some((p) => p.requestId === request)) add(id, known.reply, structuredClone(known.card));
      }
    },
    clearOlder(id, reply) {
      for (const [request, known] of desks.get(id) ?? []) if (known.reply !== reply) drop(id, known.reply, [request]);
    },
    take(id, reply, request) {
      desks.get(id)?.delete(request);
      clear(id, reply, [request]);
    },
    withdrawn: forget,
    gone(id) {
      for (const request of desks.get(id)?.keys() ?? []) forget(id, request);
    },
  };
};
