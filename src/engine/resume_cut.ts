// Work that closing Faber cut goes on by itself at the next start: once for each cut, and never what "Keep going", an update
// or a quiet team's leader already brings back.
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { type ClosedReplies, CONTINUE_CLOSED } from './closed.ts';
import { type InstallGate, RESUME_WAIT } from './install_gate.ts';
import { unlessMissing } from './not_ported.ts';
import { conclusionLine } from './turns/running.ts';
import { cutWhileResumingWait } from './wait/rules.ts';
import type { WaitsPlus } from './waits.ts';
import type { Tools } from './waits/tools.ts';

/** What others bring back themselves: what an update cut, and leaders nobody else will wake (`resumeLeaders`). */
export interface BroughtBack {
  readonly updated: readonly string[];
  readonly leaders: ReadonlySet<string>;
}
interface Cut {
  readonly id: string;
  readonly last: string;
  readonly queued: readonly string[];
}

const queueOf = (c: Read): readonly string[] => (c.queued ?? []).map((q) => q.id);
/** Only a pick-up that was itself cut waits for the person. One from turns ago says nothing about this cut. */
const alreadyResumed = (c: Read): boolean => c.messages.at(-2)?.wake?.why === 'wake.resumed' || cutWhileResumingWait(c);

export const resumeCut = (s: Services, t: Tools, closed: ClosedReplies, resumeQueued: (id: string) => Promise<boolean | null>) => {
  const allowed = (): boolean => s.store.settings.now().resumeInterrupted !== false;

  /** The conversations a close cut in the middle of a reply, as the list says before they are read. */
  const interrupted = ({ updated }: BroughtBack): string[] => {
    const running = new Set(s.turns.running().items.map((item) => item.conversationId));
    return s.conversations
      .listed()
      .filter((row) => {
        const unfinished = (row.state === 'working' || row.state === 'stuck') && !s.conversations.get(row.id) && !running.has(row.id);
        return (row.state === 'interrupted' || unfinished) && !row.archived && !row.keepGoing && !updated.includes(row.id);
      })
      .map((row) => row.id);
  };
  /** Marks the end of the run that was cut. Undefined when nothing of it goes on by itself. */
  const mark = async (id: string, leaders: BroughtBack['leaders']): Promise<Cut | undefined> => {
    const c = await s.conversations.open(id);
    const last = c.messages.at(-1);
    if (t.closing() || last?.role !== 'assistant' || !last.closed) return undefined;
    const cut = { id, last: last.id, queued: queueOf(c) };
    const again = alreadyResumed(c);
    const line = conclusionLine(c);
    s.conversations.edit(id, 'turns', (r) => void (r.ended = { at: s.clock.now(), kind: 'interrupted', workMs: 0, ...(line === null ? {} : { line }) }));
    s.news.say('listed', { conversation: id });
    t.settled(id);
    return again || leaders.has(id) ? undefined : cut;
  };
  /** Nothing happened to it since: the person did not write, stop it or put it away, and its queue is the same. */
  const untouched = (c: Read | undefined, { id, last, queued }: Cut): boolean => {
    const reply = c?.messages.at(-1);
    const same = c !== undefined && queued.length === (c.queued?.length ?? 0) && queueOf(c).every((q, at) => q === queued[at]);
    return same && reply?.id === last && reply.closed === true && c.archivedAt === undefined && !c.keepGoing && !c.stopped && !c.compacting && !s.turns.current(id);
  };
  const goOn = async (cut: Cut): Promise<void> => {
    const { id } = cut;
    if (t.closing() || !allowed() || !untouched(await s.conversations.open(id), cut) || closed.spent(id)) return;
    const returned = await resumeQueued(id);
    if (returned === null && (t.closing() || !untouched(s.conversations.get(id), cut))) return;
    const sent = returned ?? (await t.send(id, CONTINUE_CLOSED, { why: 'wake.resumed' }).then(() => true, () => false));
    if (sent) closed.count(id);
    t.settled(id);
  };

  /** At start. One conversation that cannot be read never keeps the others from going on. */
  return async (back: BroughtBack): Promise<void> => {
    const cuts: Cut[] = [];
    for (const id of interrupted(back)) {
      const cut = await mark(id, back.leaders).catch(t.lost);
      if (cut) cuts.push(cut);
    }
    if (cuts.length === 0 || !allowed()) return;
    // The accounts are read first.
    t.later(RESUME_WAIT / 1000, async () => {
      for (const cut of cuts) await goOn(cut).catch(t.lost);
    });
  };
};

// contract-request: `Siblings.quietTeams`: the leaders of teams where nobody works any more, with their members, as `siblings` read them at start.
export interface WithQuietTeams {
  quietTeams?(): ReadonlyMap<string, readonly string[]>;
}
/**
 * What closing Faber cut, in the order that leaves each conversation to one of the three: an update, this file, a leader's
 * own return. Asked once, when every module started. A part that fails is told and never keeps Faber from opening.
 */
export const resumeAtStart = async (s: Services, gate: Pick<InstallGate, 'resumeAfterUpdate'>): Promise<void> => {
  const tried = async <T>(what: string, ask: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await ask();
    } catch {
      s.log(`${what} could not be read`);
      return undefined;
    }
  };
  const waits = s.waits as WaitsPlus;
  // A list that failed brings nobody back itself, so theirs is work like any other.
  const updated = (await tried('the work an update cut', () => gate.resumeAfterUpdate())) ?? [];
  const teams = unlessMissing(() => (s.siblings as WithQuietTeams).quietTeams?.(), undefined) ?? new Map<string, readonly string[]>();
  await tried('the work closing Faber cut', () => waits.resumeCut({ updated, leaders: new Set(teams.keys()) }));
  if (teams.size > 0) waits.resumeLeaders(teams);
};
