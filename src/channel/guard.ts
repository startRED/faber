// Keeps an AI inside Faber from starting turns without end through the command line. Faber marks every CLI it starts
// (`FABER_AGENT_DEPTH=1`) and knows the programs those start, so a client of an AI is known as one. Such a client may drive
// Faber like a person, with two limits: at most `MAX_RUNNING` of the turns it started run at once, and at most `MAX_PER_HOUR`
// start in an hour. A chain of AIs that each wait for the next stops at the first limit; one that hands on and ends stops at
// the second. A conversation cannot carry its own depth, because one Codex process serves every conversation of an area.
import { field } from '../lib/json.ts';

export const MAX_RUNNING = 2;
export const MAX_PER_HOUR = 20;
const HOUR = 3_600_000;

/** An admitted turn, handed back when its answer comes. */
export interface Ticket {
  readonly at: number;
  /** The `running` events seen when it was admitted. */
  readonly seen: number;
}
export interface Guard {
  /** The conversations that run now, as each `running` event lists them. */
  running(ids: readonly string[]): void;
  /** Whether an AI client may start one more turn now: undefined when not. `now` only goes forward. */
  admit(now: number): Ticket | undefined;
  /**
   * A request refused before it could start anything gives back its place in the hour, so an AI asking for what it may not do
   * cannot use up the turns every AI shares.
   */
  refund(ticket: Ticket): void;
  /**
   * An admitted turn was answered. When it started (`answer` is its reply), the conversation it went to counts as running at
   * once: the next `running` event may come after the next request. Only one seen coming in and then leaving since the turn
   * was admitted is known to have ended already.
   */
  answered(ticket: Ticket, command: string, args: unknown, answer?: unknown): void;
}

/** These start a turn in the conversation they name, and answer with a sentence or nothing. */
const IN_ITS_ID = new Set(['message_conversation', 'resume_conversation', 'keep_going']);
const startedIn = (command: string, args: unknown, answer: unknown): string | undefined => {
  const said = IN_ITS_ID.has(command) ? [field(args, 'id')] : [answer, field(answer, 'id'), field(field(args, 'req'), 'conversationId'), field(args, 'conversationId'), field(args, 'id')];
  return said.find((id) => typeof id === 'string');
};

export const turnGuard = (): Guard => {
  /** Turns admitted whose answer has not come yet count as running, so requests sent together cannot pass the limit. */
  let admitted = 0;
  let snapshots = 0;
  let live = new Set<string>();
  /** The conversations an AI client started a turn in. */
  const started = new Set<string>();
  /** The turns that started within the last hour. */
  const hour: Ticket[] = [];
  /** While turns wait for their answer: the `running` event each conversation last came into, and the one it last left. */
  const joined = new Map<string, number>();
  const left = new Map<string, number>();

  return {
    running(ids) {
      const now = new Set(ids);
      snapshots++;
      if (admitted > 0) {
        for (const id of now.difference(live)) joined.set(id, snapshots);
        for (const id of live.difference(now)) left.set(id, snapshots);
      }
      live = now;
    },
    admit(now) {
      while (hour[0] && now - hour[0].at >= HOUR) hour.shift();
      if (started.intersection(live).size + admitted >= MAX_RUNNING || hour.length >= MAX_PER_HOUR) return undefined;
      const ticket = { at: now, seen: snapshots };
      hour.push(ticket);
      admitted++;
      return ticket;
    },
    refund(ticket) {
      const at = hour.indexOf(ticket);
      if (at >= 0) hour.splice(at, 1);
    },
    answered(ticket, command, args, answer) {
      admitted--;
      const id = answer === undefined ? undefined : startedIn(command, args, answer);
      if (id !== undefined) {
        started.add(id);
        const came = joined.get(id) ?? 0;
        const ended = came > ticket.seen && (left.get(id) ?? 0) > came;
        if (!ended) live.add(id);
      }
      if (admitted === 0) {
        joined.clear();
        left.clear();
      }
    },
  };
};
