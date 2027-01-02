// The list as the command line and an agent's tools read it: one row for each conversation, its state in plain words.
import { familyRoot } from '../../host/reach.ts';
import type { CommandArgs } from '../../contract/commands.ts';
import type { ConversationRow, ViewWaitingOn } from '../../shared/host.ts';
import type { ReplyState, RunState, Summary, WaitingOn } from '../../shared/model.ts';

/** `archived` missing: only the ones not archived; true: only archived; false: every one. */
type RowFilter = CommandArgs['conversations'];
type State = ConversationRow['state'];

const ENDED_BADLY = new Set<ReplyState | undefined>(['failed', 'stopped', 'interrupted']);
/** What it is doing now. Undefined: nothing, so how its last reply ended says the rest. */
export const activity = (running: RunState | undefined, waits: boolean, ending: ReplyState | undefined): 'working' | 'waiting' | undefined => {
  if (running) return running === 'working' ? 'working' : 'waiting';
  return waits && !ENDED_BADLY.has(ending) ? 'waiting' : undefined;
};
export const waitingOnOf = ({ ids, note, since, until, problem }: WaitingOn): ViewWaitingOn => ({ ids: ids ?? [], note: note ?? '', since: since ?? 0, until: until ?? 0, ...(problem === undefined ? {} : { problem }) });
const atWork = (state: State): boolean => state === 'working' || state === 'waiting';

const rowOf = (s: Summary, state: State, family: string): ConversationRow => ({
  id: s.id,
  title: s.title,
  area: s.area,
  ...(s.projectId === undefined ? {} : { projectId: s.projectId }),
  ...(s.startedBy === undefined ? {} : { startedBy: s.startedBy }),
  family,
  state,
  ...(s.waitingOn ? { waitingOn: waitingOnOf(s.waitingOn) } : {}),
  ...(s.childChoice ? { childChoice: s.childChoice } : {}),
  ...(s.childLine === undefined ? {} : { childLine: s.childLine }),
  ...(s.ended ? { ended: s.ended.kind } : {}),
  archived: s.archived ?? false,
  pinned: s.pinnedAt !== undefined,
  keepGoing: s.keepGoing ?? false,
  updatedAt: s.updatedAt,
});

/** The running ones first, then the pinned, then the newest. */
export const rowsOf = (list: readonly Summary[], running: ReadonlyMap<string, RunState>, filter: RowFilter): ConversationRow[] => {
  const starters = new Map(list.map((s) => [s.id, s.startedBy ?? null]));
  const family = (id: string): string | undefined => familyRoot(id, (at) => starters.get(at));
  const wantedFamily = filter.family == null ? undefined : family(filter.family);
  if (filter.family != null && wantedFamily === undefined) return [];
  const wanted = new Set<string>(filter.state ?? []);
  const query = filter.query?.toLowerCase();
  const rows = list
    // One beside another (R654) is the person's own talk: no list of an agent or the command line names it.
    .filter((s) => s.sideOf === undefined)
    .filter((s) => filter.archived === false || (s.archived ?? false) === (filter.archived ?? false))
    .filter((s) => filter.projectId == null || s.projectId === filter.projectId)
    .filter((s) => query === undefined || s.title.toLowerCase().includes(query))
    .map((s) => {
      const ending = s.replyState !== undefined && wanted.has(s.replyState) ? s.replyState : undefined;
      return rowOf(s, activity(running.get(s.id), s.waitingOn !== undefined, s.replyState) ?? ending ?? 'idle', family(s.id) ?? s.id);
    })
    .filter((r) => wantedFamily === undefined || r.family === wantedFamily)
    .filter((r) => wanted.size === 0 || wanted.has(r.state) || (wanted.has('running') && atWork(r.state)));
  rows.sort((a, b) => Number(atWork(b.state)) - Number(atWork(a.state)) || Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  return rows.slice(0, filter.limit ?? undefined);
};
