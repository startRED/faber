// The cards that wait for the person, and what is known of each besides what the record shows: the turn and process that
// asked, the grants epoch it was made under, and the input as it was drawn. A card on the reply with nothing known here (from
// before a restart, or put there by a session that was replaced) can never be answered with a yes.
import { isDeepStrictEqual } from 'node:util';
import type { OwnCard, Services } from '../../contract/ports.ts';
import type { TurnRef } from '../../contract/state.ts';
import { Fail } from '../../shared/failure.ts';
import type { Permission } from '../../shared/model.ts';
import type { Landing } from '../../store/permissions.ts';

export const STALE = 'error.permission.stale';
export const stale = (): Fail => new Fail(STALE);

export interface Known {
  /** Where it waits: a message that joins the turn moves it to the reply the turn goes on in, also while its answer travels. */
  reply: string;
  readonly sid: number;
  readonly card: Permission;
  readonly epoch: string | undefined;
  readonly own?: OwnCard;
  /** Where the files it edits or reads led when it was judged (`landingOf`); none for a card no process asked. */
  readonly landing?: Landing;
  /** An answer is on its way to the CLI: no other one is taken meanwhile. */
  answering: boolean;
}

export interface Cards {
  /** Puts it on the reply and shows it. */
  put(turn: TurnRef, card: Permission, epoch: string | undefined, more?: { readonly own?: OwnCard; readonly landing?: Landing }): void;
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
  /** A message joined the turn, whose answer is a new reply: what a helper at work still asks waits there. */
  follow(turn: TurnRef): void;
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
  const forget = (id: string, request: string, answered = false): void => {
    const desk = desks.get(id);
    const known = desk?.get(request);
    desk?.delete(request);
    if (desk?.size === 0) desks.delete(id);
    if (!answered) known?.own?.dropped?.();
  };
  const clear = (id: string, reply: string, requests: readonly string[]): boolean => {
    const left = waiting(id, reply).filter((p) => !requests.includes(p.requestId));
    const found = left.length < waiting(id, reply).length;
    if (found) {
      s.conversations.message(id, reply, (m) => void (m.permissions = left));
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
    put({ conversation, reply, sid }, card, epoch, { own, landing } = {}) {
      const desk = desks.get(conversation) ?? new Map<string, Known>();
      desks.set(conversation, desk);
      // A copy: what the person answers is what was drawn, whatever becomes of the object that asked.
      const drawn = structuredClone(card);
      desk.set(card.requestId, { reply, sid, card: drawn, epoch, answering: false, ...(landing ? { landing } : {}), ...(own ? { own } : {}) });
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
    follow({ conversation: id, reply, sid }) {
      for (const [request, known] of desks.get(id) ?? []) {
        if (known.reply === reply || known.sid !== sid || known.own || known.card.tool === 'ExitPlanMode') continue;
        if (!clear(id, known.reply, [request])) continue;
        known.reply = reply;
        add(id, reply, structuredClone(known.card));
      }
    },
    clearOlder(id, reply) {
      for (const [request, known] of desks.get(id) ?? []) if (known.reply !== reply) drop(id, known.reply, [request]);
    },
    take(id, reply, request) {
      forget(id, request, true);
      clear(id, reply, [request]);
    },
    withdrawn: forget,
    gone(id) {
      for (const request of desks.get(id)?.keys() ?? []) forget(id, request);
      desks.delete(id);
    },
  };
};
