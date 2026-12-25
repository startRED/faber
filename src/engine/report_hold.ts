// A short hold before a routine report wakes an idle lead. Conversations an agent started often end seconds apart, and each
// report used to start a lead turn of its own that read the whole conversation again to say "noted, waiting for the next
// one". A report of work that concluded, while others the lead started still work, waits `SETTLE` seconds, pushed back by
// each report that joins it and never past `MOST` after the first; then all go out as one turn. Trouble never waits: a
// report that failed, stopped, never concluded or needs an answer goes out at once and takes the held ones with it, and so
// does the last report of a team. A lead at work is not held for. A held conversation is saved as owing its report, so
// nothing is lost if Faber closes inside the hold. `siblings` makes one of these and hands it every report.
import type { Services } from '../contract/ports.ts';
import type { RunStateName } from '../shared/model.ts';

/** Milliseconds a routine report waits for the next one. */
export const SETTLE = 5_000;
/** Milliseconds after the first held report by which all go out, however many keep coming. */
export const MOST = 30_000;

export interface Report {
  readonly child: string;
  readonly lead: string;
  readonly state: RunStateName;
  /** As it was written when the child's turn ended: a later turn the person starts in it does not rewrite it. */
  readonly text: string;
  readonly id: string;
}
interface Hold {
  readonly reports: Report[];
  readonly first: number;
  cancel: () => void;
  /** Lets the conversations it waits for leave memory again. */
  readonly release: (() => void)[];
}
export interface HoldDeps {
  /** Queues or sends one report, in this order: the lead's queue goes out once, after the last (`sent`). */
  readonly send: (report: Report) => void;
  readonly sent: (lead: string) => void;
  /** Saves that this conversation owes its report. */
  readonly owe: (child: string) => void;
  /** Where a conversation the lead started stands now. */
  readonly stateOf: (child: string) => RunStateName;
}

export const reportHolds = (s: Services, deps: HoldDeps) => {
  const holds = new Map<string, Hold>();
  const flushing = new Set<string>();

  /** Another conversation of the lead still works, so its report may soon join this one. */
  const othersWork = (lead: string, except: string): boolean =>
    [...s.conversations.loaded()].some((c) => c.id !== except && c.startedBy === lead && c.archivedAt === undefined && ['working', 'stuck'].includes(deps.stateOf(c.id)));
  /** The lead runs no turn and nothing else waits to reach it: a report would start a turn of its own now. */
  const idle = (lead: string): boolean => {
    const c = s.conversations.get(lead);
    return c !== undefined && !s.turns.current(lead) && !c.queued?.length && !c.stopped && !c.compacting && c.archivedAt === undefined && c.messages.at(-1)?.status !== 'streaming';
  };
  const free = ({ release }: Hold): void => {
    for (const letGo of release.splice(0)) letGo();
  };
  /** Sends every report held for `lead` as one turn, or into the turn that runs. */
  const flush = (lead: string): void => {
    const held = holds.get(lead);
    if (!held) return;
    held.cancel();
    holds.delete(lead);
    flushing.add(lead);
    try {
      for (const report of held.reports) if (s.conversations.get(report.child) && s.conversations.get(lead)?.archivedAt === undefined) deps.send(report);
    } finally {
      flushing.delete(lead);
      free(held);
    }
    deps.sent(lead);
  };
  const arm = (lead: string, held: Hold): void => {
    held.cancel();
    const until = Math.min(s.clock.now() + SETTLE, held.first + MOST);
    held.cancel = s.clock.after(until - s.clock.now(), () => {
      try {
        flush(lead);
      } catch (e) {
        s.log(`held reports did not go out: ${e instanceof Error ? e.message : 'unknown'}`);
      }
    });
  };

  return {
    flush,
    /** Whether this report waits instead of going out now. A held one goes out with the rest. */
    hold(report: Report): boolean {
      const { child, lead, state, id } = report;
      if (flushing.has(lead)) return false;
      const alone = state !== 'concluded' || !othersWork(lead, child) || !idle(lead);
      const held = holds.get(lead);
      if (!held && alone) return false;
      const now: Hold = held ?? { reports: [], first: s.clock.now(), cancel: () => {}, release: [] };
      holds.set(lead, now);
      if (!now.reports.some((r) => r.id === id)) {
        now.reports.push(report);
        // It is read again when the report goes out: a conversation nobody uses may leave memory before that.
        if (s.conversations.get(child)) now.release.push(s.conversations.hold(child));
        arm(lead, now);
      }
      deps.owe(child);
      if (alone) flush(lead);
      return true;
    },
    /** The lead left memory, or Faber closes: what is owed is saved and goes out at the next start. */
    forget(lead: string): void {
      const held = holds.get(lead);
      if (!held) return;
      held.cancel();
      holds.delete(lead);
      free(held);
    },
  };
};
