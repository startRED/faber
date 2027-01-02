// Faber puts away a project conversation that is done (R222): the pull request it follows was merged or closed with nothing
// said since, or a week passed with nothing in it. It never touches one that is answering, doing checks, on Keep going,
// waiting for the person or for a retry, with messages queued, watching an open pull request, or whose separate copy holds
// work found nowhere else. It runs a minute after start, then once a day, and for one conversation when its pull request is
// read as merged or closed.
import { join } from 'node:path';
import { resultKind } from '../core/conversation_state.ts';
import { watched } from '../core/follow.ts';
import { unsaved, hasWork } from '../projects/project/copy.ts';
import { ghOver, look } from '../projects/project/remote.ts';
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import type { Conversation, WorkCopy } from '../shared/model.ts';
import { setArchived } from './archive.ts';
import { afterReading } from './conversations/load.ts';

const IDLE_MS = 7 * 24 * 3600 * 1000;
const EVERY_MS = 24 * 3600 * 1000;
const FIRST_MS = 60_000;

type Why = { kind: 'done' } | { kind: 'passing'; repo: string; number: number };
interface Due {
  readonly id: string;
  readonly why: Why;
  readonly copy: WorkCopy | undefined;
  /** What the conversation looked like when it was found: a change means someone wrote to it meanwhile. */
  readonly mark: string;
}

const markOf = (c: Read): string => `${c.messages.length} ${c.updatedAt}`;

export interface AutoArchive {
  /** Puts away what is done now: every project conversation, or just `only`. */
  finished(only?: string): Promise<void>;
  /** The timers; `stop` cancels them. */
  start(): void;
  stop(): void;
}

export function autoArchive(s: Services, readPr?: (repo: string, number: number) => Promise<{ state: string }>): AutoArchive {
  let cancel = (): void => {};
  let closed = false;
  const reader = readPr ?? ((repo: string, number: number) => look(ghOver({ programs: s.programs, neutral: join(s.dataDir, 'neutral') }), repo, number));

  /** The one in memory, or a read of its file as opening it would settle it: nothing runs it. */
  const read = async (id: string): Promise<Read | undefined> => {
    const held = s.conversations.get(id);
    if (held) return held;
    const found = await s.store.conversations.read(id).catch(() => null);
    if (!found) return undefined;
    const c: Conversation = { ...found.conversation };
    delete c.keepGoing;
    return afterReading(c, s.clock.now(), s.newId);
  };

  const due = (c: Read, now: number): Why | undefined => {
    const follow = c.messages.findLast((m) => m.follow)?.follow;
    const last = c.messages.at(-1);
    const rests =
      resultKind(c as Conversation) === 'done' &&
      last?.wrapUp?.done === true &&
      c.area === 'project' &&
      c.archivedAt === undefined &&
      c.pinnedAt === undefined &&
      !c.queued?.length &&
      !c.keepGoing &&
      !c.waitingOn &&
      !s.turns.current(c.id) &&
      !s.turns.busy(c.id) &&
      !last.recovery &&
      last.status !== 'streaming' &&
      // Out of quota: the person tries again, or Faber does when it is back.
      last.error !== 'error.quotaOut' &&
      last.error !== 'error.quotaWait' &&
      // An open pull request is watched by its timer (an old one nobody watches any more is not).
      (!follow || !watched(follow.state) || !s.pulls.followed(c.id) || s.pulls.followed(c.id)!.over);
    if (!rests) return undefined;
    // The pull request's line sits under the latest message: nothing was said since it ended.
    const ended = last.follow && !last.follow.kept ? last.follow : undefined;
    if (ended && (ended.state === 'merged' || ended.state === 'closed')) return { kind: 'done' };
    if (now - c.updatedAt >= IDLE_MS) return { kind: 'done' };
    return ended?.state === 'passing' ? { kind: 'passing', repo: ended.repo, number: ended.number } : undefined;
  };

  const plan = async (now: number, only?: string): Promise<Due[]> => {
    if (closed || !s.switches.automatic('archive')) return [];
    const ids = only === undefined ? s.store.conversations.list().filter((row) => row.area === 'project' && row.sideOf === undefined && !row.archived).map((row) => row.id) : [only];
    const found: Due[] = [];
    // Used beside is used: the person talks there about its work, in its folder.
    const beside = new Set(s.store.conversations.list().filter((row) => row.sideOf !== undefined && now - row.updatedAt < IDLE_MS).map((row) => row.sideOf));
    for (const id of ids) {
      if (beside.has(id)) continue;
      const c = await read(id);
      const why = c && due(c, now);
      if (c && why) found.push({ id, why, copy: c.copy?.root ? c.copy : undefined, mark: markOf(c) });
    }
    return found;
  };

  const run = async (now: number, only?: string): Promise<void> => {
    for (const next of await plan(now, only)) {
      if (next.why.kind === 'passing') {
        const state = await reader(next.why.repo, next.why.number).then((found) => found.state, () => undefined);
        if (state !== 'merged' && state !== 'closed') continue;
      }
      // A copy git cannot be asked about counts as unsaved. Files git ignores do not count: archiving deletes nothing.
      if (next.copy && (s.git.missing() || hasWork(await unsaved(s.git, next.copy)))) continue;
      const c = await read(next.id);
      if (!c || markOf(c) !== next.mark || !due(c, now)) continue;
      await setArchived(s, next.id, true).catch(() => s.log('a finished conversation could not be put away'));
    }
  };

  const later = (ms: number): void => {
    cancel = s.clock.after(ms, () => {
      void run(s.clock.now())
        .catch(() => s.log('the pass over finished conversations failed'))
        .finally(() => {
          if (!closed) later(EVERY_MS);
        });
    });
  };

  return {
    finished: (only) => run(s.clock.now(), only),
    start: () => later(FIRST_MS),
    stop() {
      closed = true;
      cancel();
    },
  };
}
