// A project conversation's own copy (R201, src/projects/project/copy.ts): made before its first turn starts and used as the
// agent's folder from then on, removed with the conversation, and retired in an idle sweep when its work is merged.
import { lstat } from 'node:fs/promises';
import { guarded } from '../contract/driver.ts';
import type { Copies, ModuleFactory, Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { markOf } from '../edition.ts';
import { folderJob } from './library/folder.ts';
import { copyFolder } from '../projects/project/copy/names.ts';
import { hasAny, hasWork, branchFor, deletionsBegun, headOf, home, inUse, leaving, make, namesOf, notYet, openOnce, readyBranch, recallRemovals, remove, unsaved } from '../projects/project/copy.ts';
import { sameFolder } from '../projects/project/git.ts';
import { Sweeps } from '../projects/project/maintenance.ts';
import { Fail } from '../shared/failure.ts';
import type { Project, WorkCopy } from '../shared/model.ts';
import { isDir } from '../store/permissions/disk.ts';
import { WINDOWS, join } from '../store/permissions/path.ts';
import { NONE, given, type CopyNeeds } from './copies/needs.ts';
import { storageOf } from './copies/storage.ts';
import { type CopyState, KEEP_FREE, quietly, quietlyWithin, sealingIn, sweepAll } from './copies/sweep.ts';

/** A CLI just closed holds its folder until it ends, and one that does not listen is ended after five seconds: a removal is
 * tried again for well over that. */
const TRIES = 24;
const TRY_AFTER = 500;
const CLOSING = 3_000;
/** A copy being made when Faber closes gets longer: cut short, it has to be made again. */
const CLOSING_MADE = 10_000;
/** How long a copy made while the person typed waits for the message. */
export const SPARE_KEPT = 30 * 60_000;

interface Making {
  readonly folder: string;
  readonly data: string;
  readonly id: string;
  readonly branch: string;
  readonly from?: string | undefined;
  readonly at?: string | undefined;
}
/** The copy of a conversation nobody began yet (`prepare`). */
interface Spare {
  readonly id: string;
  readonly folder: string;
  readonly data: string;
  letGo: () => void;
  /** Reading it for its first undo point. */
  reading?: Promise<string | undefined>;
}
const made = (copy: WorkCopy | undefined): copy is WorkCopy & { root: string } => copy !== undefined && (copy.root ?? '') !== '';

export const copiesWith = (more: (services: Services) => Partial<CopyNeeds>): ModuleFactory<'copies'> => (s) => {
  let asked: CopyNeeds | undefined;
  const needs = (): CopyNeeds => (asked ??= { ...NONE, ...more(s) });
  const apart = markOf(s.dataDir) ? 'fabertest-' : '';
  const storage = storageOf(s.dataDir, () => needs().storage().roots);
  /** One at a time for a conversation: whoever asks meanwhile waits for the same copy. */
  const making = new Map<string, Promise<WorkCopy | null>>();
  /** One for each project, by its id. */
  const spares = new Map<string, Spare>();
  /** Those git is making now, by conversation. */
  const early = new Map<string, Promise<WorkCopy | null>>();
  /** Given to a conversation whose first turn has not taken its copy yet. */
  const given = new Set<string>();
  const sweeps = new Sweeps();
  let sweeping: Promise<void> = Promise.resolve();
  let closing = false;
  let silence = (): void => {};

  const projectOf = (c: Read | undefined): Project | undefined => (c?.area === 'project' && c.projectId !== undefined ? s.projects.get(c.projectId) : undefined);
  const state = (id: string): CopyState | null => {
    const c = s.conversations.get(id);
    // One only named has no repository to ask git about: nothing there is the person's work yet.
    if (!c || !made(c.copy)) return null;
    const busy = s.turns.current(id) !== undefined || c.messages.at(-1)?.status === 'streaming' || (c.queued ?? []).length > 0;
    return { copy: c.copy, busy, messages: c.messages.length, updatedAt: c.updatedAt };
  };

  /** False without git: the conversation works in the project's folder. */
  const canMake = async (data: string): Promise<boolean> => {
    if (s.git.missing() === undefined) await s.git.refresh();
    if (!storage.available(data)) throw new Fail('error.storage.unreachable');
    return !s.git.missing();
  };
  const makeOne = async (plan: Making): Promise<WorkCopy | null> => {
    if (!(await canMake(plan.data))) return null;
    // One that failed is made here the usual way.
    await early.get(plan.id)?.catch(() => {});
    const fresh = given.has(plan.id) || !(await lstat(join(home(plan.data), plan.id)).then(() => true, () => false));
    notYet(plan.branch);
    const copy = await make(s.git, plan);
    given.delete(plan.id);
    if (fresh && copy) needs().seed.begin(plan.data, plan.id, copy);
    return copy;
  };
  const dropLater = (id: string, copy: WorkCopy): void => {
    const data = storage.of(id, copy);
    if (data === null || !storage.available(data) || s.git.missing()) return;
    const attempt = (left: number): void => {
      remove(s.git, data, id, copy, () => sealingIn(s, copy.path)).catch((e: unknown) => {
        // What a removal that began has left, a sweep finishes.
        if (closing) return;
        if (left > 1) s.clock.after(TRY_AFTER, () => attempt(left - 1));
        else s.log(`a conversation's copy stays (${e instanceof Fail ? e.key : 'error.copy.failed'})`);
      });
    };
    attempt(TRIES);
  };

  // ---- A copy ready before its conversation ----

  const newCopies = (): string => needs().storage().fresh ?? s.dataDir;
  const isSpare = (id: string): boolean => early.has(id) || [...spares.values()].some((spare) => spare.id === id);
  const fits = ({ folder, data }: Spare, project: Project | undefined): boolean => project?.path === folder && project.separateCopies !== false && data === newCopies();
  const letGo = (project: string, spare: Spare): boolean => {
    if (spares.get(project) !== spare) return false;
    spares.delete(project);
    spare.letGo();
    return true;
  };
  /** Nobody sent its message. Should somebody have worked there all the same, it stays, and so does one the sweep has to judge. */
  const discard = async (project: string, spare: Spare): Promise<void> => {
    if (!letGo(project, spare)) return;
    void spare.reading?.then((root) => root !== undefined && s.changes.unprime(root));
    await early.get(spare.id)?.catch(() => {});
    const copy = { path: join(home(spare.data), spare.id), branch: readyBranch(spare.id), root: spare.folder };
    if (!closing && !s.git.missing() && !hasAny(await unsaved(s.git, copy))) dropLater(spare.id, copy);
  };
  const prepare = async (projectId: string): Promise<void> => {
    const project = s.projects.get(projectId);
    if (closing || !project || project.separateCopies === false) return;
    const now = spares.get(projectId);
    if (now && fits(now, project)) return;
    if (now) void discard(projectId, now);
    const data = newCopies();
    const spare: Spare = { id: s.newId(), folder: project.path, data, letGo: () => {} };
    spare.letGo = s.clock.after(SPARE_KEPT, () => void discard(projectId, spare));
    spares.set(projectId, spare);
    const wanted = (): boolean => !closing && spares.get(projectId) === spare;
    const plan: Making = { folder: project.path, data, id: spare.id, branch: readyBranch(spare.id) };
    const work = async (): Promise<WorkCopy | null> => {
      if (!(await canMake(data)) || ((await needs().room(data)) ?? 0) < KEEP_FREE || !wanted()) return null;
      notYet(plan.branch);
      return make(s.git, plan);
    };
    const making = work().finally(() => early.delete(spare.id));
    early.set(spare.id, making);
    const copy = await making.catch(() => null);
    if (!copy) letGo(projectId, spare);
    else {
      if (WINDOWS) await openOnce(s.git, copy, wanted);
      if (!wanted()) return;
      await (spare.reading = s.changes.prime(copyFolder(copy), wanted));
    }
  };

  // ---- The copy of a first turn ----

  /** Whether the conversation is at its first project turn: nothing was said before this reply but its request. */
  const first = (c: Read, reply?: string): boolean => {
    const at = c.messages.findIndex((m) => m.id === reply);
    return c.projectStartPending === true || c.messages.length === 0 || (at >= 0 && at <= 1);
  };
  /** For a conversation started for a plan step: the branch of its leader's copy, null when the leader works in the project's
   * folder itself. Undefined for any other. */
  const stepLead = (c: Read): string | null | undefined => {
    const lead = c.startedBy === undefined ? undefined : s.conversations.get(c.startedBy);
    return lead?.plan?.steps.some((step) => step.worker?.conversation === c.id) ? lead.copy?.branch ?? null : undefined;
  };
  /** What must be made before the first project turn, or made again after a merged copy retired. */
  const planOf = (id: string, reply: string): (Making & { step: boolean }) | null => {
    const c = s.conversations.get(id);
    const project = projectOf(c);
    if (!c || !project || c.sideOf !== undefined) return null;
    const { copy } = c;
    if (copy) {
      if (made(copy) && isDir(copy.path)) return null;
    // A session picked up from a terminal (parity F5) goes on in the folder it ran in; a moved chat has none left.
    } else if (!first(c, reply) || Object.keys(c.sessions).length > 0 || project.separateCopies === false) return null;
    const data = copy ? storage.of(id, copy) : newCopies();
    if (data === null) return null;
    const lead = stepLead(c);
    const branch = copy?.branch ?? branchFor(c.title || (c.messages.find((m) => m.role === 'user')?.text ?? ''), id, apart);
    return { folder: project.path, data, id, branch, from: lead ?? undefined, at: needs().startAt(id), step: lead !== undefined };
  };
  const setCopy = async (id: string, copy: WorkCopy | undefined): Promise<void> => {
    s.conversations.edit(id, 'projects', (c) => {
      if (copy) c.copy = copy;
      else delete c.copy;
    });
    // Saved now: an answer stopped meanwhile writes nothing else, and the next message must find its copy.
    await s.conversations.saved(id).catch(() => {});
    // The screen read the conversation with only the copy's name (`nameCopy`): it reads the settled one again.
    s.tell({ type: 'list' });
  };
  /** Makes the copy and records it. A failure leaves the copy named, so the next message tries it again. */
  const attach = async (id: string, plan: Making & { step: boolean }): Promise<WorkCopy | null> => {
    const copy = await makeOne(plan).catch((e: unknown) => {
      throw new Fail(e instanceof Fail && e.key === 'error.storage.unreachable' ? e.key : 'error.copy.failed');
    });
    const base = copy && plan.step ? await headOf(s.git, copy.path) : null;
    const now = s.conversations.get(id);
    if (!copy) {
      // Not a repository with a commit after all: the conversation works in the folder.
      if (now?.copy && !made(now.copy)) await setCopy(id, undefined);
      return s.conversations.get(id)?.copy ?? null;
    }
    if (!now?.copy || !sameFolder(now.copy.path, copy.path)) {
      dropLater(id, copy);
      if (!now) throw new Fail('error.conversationGone');
      return now.copy ?? null;
    }
    inUse(copy.branch);
    await setCopy(id, copy);
    if (plan.step) needs().stepStarted(id, { branch: copy.branch, base: base ?? '' });
    return copy;
  };
  const track = (id: string, work: () => Promise<WorkCopy | null>): Promise<WorkCopy | null> => {
    const under = work().finally(() => making.delete(id));
    making.set(id, under);
    return under;
  };

  // ---- Deleting ----

  /** What deleting the conversation would lose for good, as the refusal the screen asks the person about. */
  const whyKept = async (id: string, { copy, busy }: CopyState): Promise<Fail | null> => {
    // On a drive that is away, a folder nobody can look at is not an empty one.
    const root = storage.of(id, copy);
    const there = root !== null && storage.available(root) && (isDir(copy.path) || sameFolder(copy.path, join(home(root), id)));
    const git = s.git.missing() || !there ? null : s.git;
    const lost = git && (await unsaved(git, copy));
    const only = !lost || hasAny(lost);
    // Which look kept the copy: the person only sees "Delete it all?".
    s.log(`deleting ${id} asks first (at work: ${busy}, git answered: ${git !== null}, work found nowhere else: ${only})`);
    if (!busy && !only) return null;
    const files = lost ? namesOf(lost, 3) : [];
    return files.length ? new Fail('error.copy.unsaved', files.join(', '), { changes: busy || !lost || hasWork(lost) }) : new Fail('error.copy.unsaved');
  };

  const allowed = (): boolean => !closing && making.size === 0 && early.size === 0 && !s.tools.busy() && needs().quiet();
  const storageNow = (id: string): string | null => {
    const copy = s.conversations.get(id)?.copy;
    const root = copy ? storage.of(id, copy) : null;
    return root !== null && storage.available(root) ? root : null;
  };
  /** A record without a repository (`root`) is only a name. */
  const nameCopy = (id: string, plan: Making): void =>
    void s.conversations.edit(id, 'projects', (c) => void (c.copy = { path: join(home(plan.data), id), branch: plan.branch, root: '' }));
  const port: Copies = {
    prepare: (projectId) => prepare(projectId).catch((e: unknown) => s.log(`a copy could not be made ahead: ${e instanceof Fail ? e.key : 'unknown'}`)),
    take(projectId) {
      const spare = spares.get(projectId);
      if (closing || !spare || !fits(spare, s.projects.get(projectId))) return undefined;
      letGo(projectId, spare);
      given.add(spare.id);
      return spare.id;
    },
    name(id) {
      const plan = closing || making.has(id) || s.git.missing() || s.conversations.get(id)?.copy ? null : planOf(id, '');
      if (!plan) return undefined;
      nameCopy(id, plan);
      return () => void s.conversations.edit(id, 'projects', (c) => void delete c.copy);
    },
    storage: storageNow,
    due: (id) => {
      const c = s.conversations.get(id);
      if (making.has(id) || !c) return making.has(id);
      if (c.area !== 'project' || c.sideOf !== undefined) return false;
      return c.copy ? !made(c.copy) : (c.messages.length === 0 || c.projectStartPending === true) && (projectOf(c)?.separateCopies ?? false);
    },
    async folder(id, copy = s.conversations.get(id)?.copy) {
      if (!copy || closing) return null;
      const roots = needs().storage().roots;
      if (sameFolder(join(home(s.dataDir), id), copy.path)) return copyFolder(copy);
      return (await folderJob(s, (pool) => pool.run('copyFolder', s.dataDir, roots, id, copy))) ?? null;
    },
    async ready(id, reply) {
      const main = s.conversations.get(id)?.sideOf;
      if (main !== undefined) return port.ready((await s.conversations.open(main)).id, '');
      const under = making.get(id);
      if (under) return under;
      const plan = planOf(id, reply);
      if (plan && closing) throw new Fail('error.copy.failed');
      const before = s.conversations.get(id)?.copy;
      if (!plan) return before ?? null;
      // Named before anything can go wrong: whatever happens meanwhile, a restart included, the next message makes this copy
      // and nothing runs in the project's folder.
      if (!before) nameCopy(id, plan);
      const release = s.conversations.hold(id);
      return track(id, () => attach(id, plan).finally(release));
    },
    guarded(id, permissions) {
      const c = s.conversations.get(id);
      if (c?.sideOf !== undefined) return port.guarded(c.sideOf, permissions);
      if (!WINDOWS || c?.area !== 'project' || c.temporary || !guarded(permissions) || !c.copy) return null;
      const dataDir = storageNow(id);
      return dataDir === null ? null : { dataDir, conversation: id, copy: c.copy };
    },
    async release(id, discard) {
      await s.conversations.open(id);
      if (made(s.conversations.get(id)?.copy) && s.git.missing() === undefined) {
        try {
          await s.git.refresh();
        } catch {
          throw new Fail('error.copy.failed');
        }
      }
      const seen = state(id);
      if (!seen) return { stands: () => true, drop: () => {} };
      if (!discard) for (const data of [s.dataDir, ...needs().storage().roots].filter(storage.available)) await recallRemovals(data);
      let begun = deletionsBegun();
      const why = discard ? null : await whyKept(id, seen);
      if (why) throw why;
      return {
        stands: () => {
          const now = state(id);
          const still = !now || (!now.busy && now.messages === seen.messages && now.updatedAt === seen.updatedAt);
          // Another copy started to go since the look: it may be the one that held this work too.
          if (!discard && !(still && deletionsBegun() === begun)) return false;
          // From here on this branch keeps nobody else's work. Should the deletion stop after all, others only ask once more.
          if (leaving(seen.copy.branch)) begun++;
          return true;
        },
        drop: () => dropLater(id, seen.copy),
      };
    },
    async branched(source, { id, title }, create) {
      const from = await s.conversations.open(source);
      const project = projectOf(from);
      if (!project || (!from.copy && project.separateCopies === false)) return create(null);
      const plan: Making = { folder: project.path, data: newCopies(), id, branch: branchFor(title, id, apart), from: from.copy?.branch };
      const settled = Promise.withResolvers<WorkCopy | null>();
      // The sweep keeps away until the conversation exists.
      making.set(id, settled.promise);
      let copy: WorkCopy | null = null;
      try {
        copy = await makeOne(plan);
        const created = await create(copy);
        if (copy && s.conversations.get(id)) inUse(copy.branch);
        return created;
      } finally {
        making.delete(id);
        settled.resolve(copy);
        if (copy && !s.conversations.get(id)) dropLater(id, copy);
      }
    },
    sweeping: () => sweeps.running,
    sweep() {
      const stopped = (e: unknown): void => s.log(`the copy sweep stopped: ${e instanceof Fail ? e.key : (e as Error).name}`);
      // It runs from a timer and after a turn: nothing it meets may end the engine or the turn.
      try {
        const missing = s.git.missing();
        if (missing === undefined) {
          void Promise.resolve(s.git.refresh()).then(() => { if (!closing && s.git.missing() === false) port.sweep(); }).catch(stopped);
          return;
        }
        if (missing || !allowed() || !sweeps.begin(s.clock.steady())) return;
        sweeping = sweepAll({ s, git: s.git, needs: needs(), erase: needs().erase ?? quietly, eraseWithin: needs().eraseWithin ?? quietlyWithin, storage, allowed, making: (id) => making.has(id) || isSpare(id), state })
          .catch(stopped).finally(() => sweeps.finish());
      } catch (e) {
        stopped(e);
      }
    },
  };

  return {
    port,
    handlers: {
      async project_copies({ projectId, on }) {
        await s.projects.edit(projectId, (project) => ({ ...project, separateCopies: on }));
      },
    },
    async start() {
      silence = s.news.on('turnEnded', () => port.sweep());
      s.clock.after(0, () => port.sweep());
    },
    async stop() {
      closing = true;
      silence();
      const within = async (ms: number, work: Promise<unknown>): Promise<void> => {
        const late = Promise.withResolvers<void>();
        const cancel = s.clock.after(ms, late.resolve);
        await Promise.race([work, late.promise]).finally(cancel);
      };
      await Promise.all([within(CLOSING, sweeping), within(CLOSING_MADE, Promise.allSettled([...making.values(), ...early.values()]))]);
    },
  };
};
export const copies: ModuleFactory<'copies'> = copiesWith(given);
