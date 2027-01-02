// Who may be writing in a folder now. A point is closed, and files go back, only while nobody is.
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import type { RewindRunning } from '../../shared/projects.ts';
import { committing } from '../commit.ts';
import { unlessMissing } from '../not_ported.ts';
import { homeOf } from '../side.ts';
import { overlap } from './places.ts';

interface Session {
  readonly conversation: string;
  readonly sid: number;
  /** Where it was started. Null: nobody knows, so it may write anywhere. */
  readonly folder: string | null;
  active: readonly string[];
  unknown: boolean;
  /** Nothing of it is left but what looks like the person's own tool servers. They never end while its CLI is open, and what one
   * writes later shows as a change of nobody's, so they hold no point open and no way back. */
  onlyServers?: boolean | undefined;
  recheck?: () => Promise<void>;
  /** Its conversation let it go; its processes may still be ending. Over once they ended. */
  closing?: PromiseWithResolvers<void>;
  /** All its processes ended before the conversation let it go. */
  ended: boolean;
}
interface Activity {
  readonly writers: readonly string[];
  readonly unknown: boolean;
}
export type Writers = ReturnType<typeof writersOf>;

export const writersOf = (s: Services, capturing: (conversation: string) => boolean) => {
  const sessions = new Map<string, Session>();
  /** Deleted conversations whose writers may still be at work, and the folder of each. */
  const deleted = new Map<string, string | null>();
  /** Where each conversation works, with what the answer was made from. */
  const places = new Map<string, { readonly from: string; readonly folder: string | null }>();
  const revisions = new Map<string, number>();
  const known = new Map<string, string>();
  /** What wrote since the conversation's last point was closed. */
  const seen = new Map<string, Set<string>>();

  const keyOf = (conversation: string, sid: number): string => `${sid} ${conversation}`;
  const ownSessions = (id: string): Session[] => [...sessions.values()].filter((session) => session.conversation === id);
  const sessionOf = (conversation: string, sid: number, folder?: string): Session => {
    const key = keyOf(conversation, sid);
    const live = s.sessions.live(conversation);
    const session = sessions.get(key) ?? { conversation, sid, folder: folder ?? (live?.sid === sid ? live.folder : null), active: [], unknown: false, ended: false };
    sessions.set(key, session);
    return session;
  };

  /** A CLI that is starting runs the person's hooks before it says anything. One got ready while they type then only waits. */
  const starting = (id: string, session: Session): boolean => {
    const live = s.sessions.live(id);
    return live?.sid === session.sid && live.model === undefined && !live.ready && !session.ended;
  };
  /** `others`: without the conversation's own turn and its session's start, for the turn that is about to begin. */
  const activity = (id: string, others = false): Activity => {
    const reported = new Set<string>();
    let unknown = false;
    for (const session of ownSessions(id)) {
      if (!session.onlyServers) {
        for (const writer of session.active) reported.add(writer);
        unknown ||= session.unknown;
      }
      if (session.closing) reported.add('session-closing');
      const starts = !others && starting(id, session);
      if (starts) reported.add('startup');
      unknown ||= session.closing !== undefined || starts;
    }
    const writers = [...reported].sort();
    const c = s.conversations.get(id);
    if (!others && (s.turns.current(id) !== undefined || c?.messages.at(-1)?.status === 'streaming')) writers.push('turn');
    if (!others && capturing(id)) writers.push('admission');
    if (c?.compacting) writers.push('compaction');
    if (committing(s, id)) writers.push('commit');
    if (unlessMissing(() => s.helpers.running(id), []).length > 0) writers.push('helpers');
    if (unlessMissing(() => s.checks.running(id), false)) writers.push('checks');
    return { writers, unknown };
  };
  const writes = ({ writers, unknown }: Activity): boolean => writers.length > 0 || unknown;

  const bump = (id: string): void => void revisions.set(id, (revisions.get(id) ?? 0) + 1);
  /** Notes that something began or ended; saying the same thing again changes nothing. */
  const observe = (id: string): void => {
    const now = JSON.stringify(activity(id));
    if ((known.get(id) ?? '{"writers":[],"unknown":false}') === now) return;
    known.set(id, now);
    bump(id);
  };

  /** What the folder of a conversation is made from: when it moves, the folder is asked for again. */
  const placeFrom = (own: Read): string => {
    const c = homeOf(s, own);
    return [c.area, c.projectId, c.projectId === undefined ? '' : unlessMissing(() => s.projects.get(c.projectId as string)?.path, ''), c.workingFolder, c.copy?.path, c.copy?.sub].join('\n');
  };
  /** Undefined: it was not looked at yet. Null: it cannot be told. */
  const place = (id: string): string | null | undefined => {
    const c = s.conversations.get(id);
    if (!c) return deleted.get(id) ?? null;
    const found = places.get(id);
    return found?.from === placeFrom(c) ? found.folder : undefined;
  };
  /** The same without a look at the disk: before the first look, the folder its record names. */
  const about = (id: string): string | null => {
    const found = place(id);
    const own = s.conversations.get(id);
    if (found !== undefined || !own) return found ?? null;
    const c = homeOf(s, own);
    const project = c.projectId;
    return c.copy?.path ?? (project === undefined ? c.workingFolder : unlessMissing(() => s.projects.get(project)?.path, undefined)) ?? null;
  };
  /** Its folder, checked now. Throws as `conversations.folder` does. */
  const locate = async (id: string): Promise<string> => {
    const c = s.conversations.get(id);
    const from = c && placeFrom(c);
    let folder: string | null = null;
    try {
      return (folder = await s.conversations.folder(id));
    } finally {
      if (from !== undefined && s.conversations.get(id)) places.set(id, { from, folder });
    }
  };
  const owners = (): string[] => [...new Set([...[...s.conversations.loaded()].map((c) => c.id), ...deleted.keys(), ...[...sessions.values()].map((session) => session.conversation)])];
  /** Runs `then` in the same step in which every conversation at work has its folder: nothing can start between the two. */
  const located = async <T>(then: () => T): Promise<T> => {
    const asked = new Set<string>();
    for (;;) {
      const missing = owners().filter((id) => !asked.has(id) && writes(activity(id)) && place(id) === undefined);
      if (missing.length === 0) return then();
      for (const id of missing) {
        asked.add(id);
        await locate(id).catch(() => {});
      }
    }
  };
  /** Whether the conversation has something in the folder; undefined when nobody can tell where it is. */
  const inside = (id: string, folder: string): boolean | undefined => {
    const own = [place(id) ?? null, ...ownSessions(id).map((session) => session.folder)].filter((path) => path !== null);
    return own.length === 0 ? undefined : own.some((path) => overlap(path, folder));
  };
  /** The project's checks go by folder, whoever started them: one that was stopped may still be ending, and one whose end nobody
   * could confirm counts for ever. */
  const checking = (folder: string): { readonly unknown: boolean } | null => {
    const verifier = unlessMissing(() => s.checks.verifier, null);
    return verifier?.activeIn(folder) ? { unknown: verifier.unknownIn(folder) } : null;
  };
  /** What runs over any part of the folder. Only inside `located`. `but`: the conversation whose turn is about to begin. */
  const running = (folder: string, but?: string): RewindRunning[] => {
    const checks = checking(folder);
    const found = owners().flatMap((id) => {
      const now = activity(id, id === but);
      const here = inside(id, folder);
      const checked = checks !== null && here === true;
      if (here === false || !(writes(now) || checked)) return [];
      return [{ conversationId: id, writers: checked ? [...new Set([...now.writers, 'checks'])] : [...now.writers], unknown: now.unknown || here === undefined || (checked && checks.unknown) }];
    });
    return checks && found.length === 0 ? [{ conversationId: '', writers: ['checks'], unknown: checks.unknown }] : found;
  };
  /** Changes whenever anything began or ended over the folder. */
  const revision = (folder: string): string => {
    const here = owners().filter((id) => inside(id, folder) !== false).sort();
    here.forEach(observe);
    return [checking(folder) ? 'checks' : '', ...here.map((id) => `${id}:${revisions.get(id) ?? 0}`)].join(' ');
  };

  return {
    place, about, locate, located, running, checking, revision, observe, bump, deleted,
    /** Whether every session here answered. One that is closing cannot: what it may still write is `running`'s to say.
     * `toBegin`: a turn is about to, and would have no certain author beside it, so it is given the same time to end. */
    async recheck(folder: string, toBegin = false): Promise<boolean> {
      const here = [...sessions.values()].filter((session) => inside(session.conversation, folder) !== false);
      const pending = here.filter((session) => session.recheck && !session.closing);
      const closing = toBegin ? here.flatMap((session) => session.closing?.promise ?? []) : [];
      if (!pending.length && !closing.length) return true;
      const late = Promise.withResolvers<false>();
      // Longer than the look at each process takes at most, so that its own answer is heard.
      const cancel = s.clock.after(1_500, () => late.resolve(false));
      const checked = Promise.allSettled(pending.map(async (session) => session.recheck?.()));
      const answered = Promise.race([checked.then((results) => results.every((result) => result.status === 'fulfilled')), late.promise]);
      await Promise.race([Promise.all(closing), late.promise]);
      const ready = await answered;
      cancel();
      return ready;
    },
    active: (id: string): boolean => writes(activity(id)),
    writing: (id: string): boolean => ownSessions(id).some((session) => session.active.length > 0 || session.unknown || starting(id, session)),
    started: (conversation: string, sid: number): void => {
      sessionOf(conversation, sid);
      observe(conversation);
    },
    reported(conversation: string, sid: number, active: readonly string[], unknown: boolean, recheck?: () => Promise<void>, folder?: string, onlyServers?: boolean): void {
      const session = sessionOf(conversation, sid, folder);
      session.active = [...active];
      session.unknown = unknown;
      session.onlyServers = onlyServers;
      // An empty tree can grow again. Only a live session can offer another look.
      if (recheck && !session.closing && !session.ended) session.recheck = recheck;
      else if (unknown) delete session.recheck;
      const own = seen.get(conversation) ?? new Set();
      for (const writer of active) own.add(writer);
      seen.set(conversation, own);
      observe(conversation);
    },
    letGo(conversation: string, sid: number): void {
      const session = sessions.get(keyOf(conversation, sid));
      if (session?.ended) sessions.delete(keyOf(conversation, sid));
      else if (session) {
        session.closing ??= Promise.withResolvers();
        delete session.recheck;
      }
      observe(conversation);
    },
    ended(conversation: string, sid: number): void {
      const session = sessions.get(keyOf(conversation, sid));
      session?.closing?.resolve();
      if (session && s.sessions.live(conversation)?.sid === sid) {
        delete session.recheck;
        Object.assign(session, { active: [], unknown: false, onlyServers: false, ended: true });
      } else sessions.delete(keyOf(conversation, sid));
      observe(conversation);
    },
    seen: (): [string, readonly string[]][] => [...seen].map(([id, writers]) => [id, [...writers]]),
    /** Its points are closed: what wrote before says nothing of the next one. */
    settled: (id: string): void => void seen.delete(id),
    /** Deleting what the person sees does not end what still writes. */
    remove: (id: string): void => void deleted.set(id, places.get(id)?.folder ?? null),
    forget(id: string): void {
      places.delete(id);
      if (ownSessions(id).length > 0) return;
      for (const all of [revisions, known, seen]) all.delete(id);
    },
  };
};
