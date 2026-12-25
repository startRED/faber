// The list as the command line and an agent's tools read it: one row for each conversation, its state in plain words.
import { familyRoot } from '../../host/reach.ts';
import type { ConversationRow } from '../../shared/host.ts';
import type { ReplyState, RunState, Summary } from '../../shared/model.ts';

export interface RowFilter {
  readonly state?: readonly string[];
  /** Missing: only the ones not archived; true: only archived; false: every one. */
  readonly archived?: boolean;
  readonly projectId?: string;
  readonly family?: string;
  readonly query?: string;
  readonly limit?: number;
}
type State = ConversationRow['state'];

const ENDED_BADLY = new Set<ReplyState | undefined>(['failed', 'stopped', 'interrupted']);
const activity = (running: RunState | undefined, s: Summary): State | undefined => {
  if (running) return running === 'working' ? 'working' : 'waiting';
  return s.waitingOn && !ENDED_BADLY.has(s.replyState) ? 'waiting' : undefined;
};
const atWork = (state: State): boolean => state === 'working' || state === 'waiting';

const rowOf = (s: Summary, state: State, family: string): ConversationRow => ({
  id: s.id,
  title: s.title,
  area: s.area,
  ...(s.projectId === undefined ? {} : { projectId: s.projectId }),
  ...(s.startedBy === undefined ? {} : { startedBy: s.startedBy }),
  family,
  state,
  ...(s.waitingOn ? { waitingOn: { ids: s.waitingOn.ids ?? [], note: s.waitingOn.note ?? '', since: s.waitingOn.since ?? 0, until: s.waitingOn.until ?? 0, ...(s.waitingOn.problem === undefined ? {} : { problem: s.waitingOn.problem }) } } : {}),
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
  const wantedFamily = filter.family === undefined ? undefined : family(filter.family);
  if (filter.family !== undefined && wantedFamily === undefined) return [];
  const wanted = new Set(filter.state ?? []);
  const query = filter.query?.toLowerCase();
  const rows = list
    .filter((s) => filter.archived === false || (s.archived ?? false) === (filter.archived ?? false))
    .filter((s) => filter.projectId === undefined || s.projectId === filter.projectId)
    .filter((s) => query === undefined || s.title.toLowerCase().includes(query))
    .map((s) => {
      const ending = s.replyState !== undefined && wanted.has(s.replyState) ? s.replyState : undefined;
      return rowOf(s, activity(running.get(s.id), s) ?? ending ?? 'idle', family(s.id) ?? s.id);
    })
    .filter((r) => wantedFamily === undefined || r.family === wantedFamily)
    .filter((r) => wanted.size === 0 || wanted.has(r.state) || (wanted.has('running') && atWork(r.state)));
  rows.sort((a, b) => Number(atWork(b.state)) - Number(atWork(a.state)) || Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  return filter.limit === undefined ? rows : rows.slice(0, filter.limit);
};
