// A project conversation's own copy (R201, src/projects/project/copy.ts): made before its first turn starts and used as the
// agent's folder from then on, removed with the conversation, and retired in an idle sweep when its work is merged.
import { lstat } from 'node:fs/promises';
import { type GuardedCopy, type Permissions, guarded } from '../contract/driver.ts';
import type { Copies, ModuleFactory, Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { hasAny, hasWork, branchFor, headOf, home, make, namesOf, remove, unsaved } from '../projects/project/copy.ts';
import { executorOf, sameFolder } from '../projects/project/git.ts';
import { Sweeps } from '../projects/project/maintenance.ts';
import { Fail } from '../shared/failure.ts';
import type { Project, WorkCopy } from '../shared/model.ts';
import { isDir } from '../store/permissions/disk.ts';
import { WINDOWS, join } from '../store/permissions/path.ts';
import { NONE, type CopyNeeds } from './copies/needs.ts';
import { storageOf } from './copies/storage.ts';
import { type CopyState, sweepAll } from './copies/sweep.ts';

/** A CLI just closed may hold its files for a moment, so a removal is tried again a few times. */
const TRIES = 10;
const TRY_AFTER = 500;
const CLOSING = 3_000;

/** Whether a conversation may be deleted, from a look at what only its copy has. */
export interface Release {
  /** Asked in the same breath as the deletion: false when something ran or was said there since the look. */
  stands(): boolean;
  /** The conversation is gone: its copy goes too, in the background. */
  drop(): void;
}
// contract-request: these five belong to `Copies` in src/contract/ports.ts. `conversations.remove` calls `release`,
// `conversations.folder` calls `folder`, `branch` calls `branched`, a warm-up in `sessions` asks `due`, and the agent's look at its own work asks `storage`.
export interface CopyPort extends Copies {
  // `GuardedCopy` needs the whole record too: `sandboxFolder` checks its repository and the project's place in it.
  guarded(conversation: string, permissions: Permissions): (GuardedCopy & { readonly copy: WorkCopy }) | null;
  /** It will get a copy at its first message: nothing may start in the project's folder before. */
  due(conversation: string): boolean;
  /** Where its agent works, when it has a copy; null when that folder is not what Faber made. */
  folder(conversation: string): string | null;
  /** The data folder its copy is in, or the chosen one; null when it has none or that drive is away. */
  storage(conversation: string): string | null;
  /** Throws `error.copy.unsaved` when the copy holds what is found nowhere else, with a few of the files, unless `discard`. */
  release(conversation: string, discard: boolean): Promise<Release>;
  /** A copy for the new conversation `id` from the source's branch, given to `create`. It goes again when that refuses. */
  branched<T>(source: string, branch: { readonly id: string; readonly title: string }, create: (copy: WorkCopy | null) => Promise<T>): Promise<T>;
}

interface Making {
  readonly folder: string;
  readonly data: string;
  readonly id: string;
  readonly branch: string;
  readonly from?: string | undefined;
  readonly at?: string | undefined;
}
const made = (copy: WorkCopy | undefined): copy is WorkCopy & { root: string } => copy !== undefined && (copy.root ?? '') !== '';

export const copiesWith = (more: (services: Services) => Partial<CopyNeeds>): ModuleFactory<'copies'> => (s) => {
  let asked: CopyNeeds | undefined;
  const needs = (): CopyNeeds => (asked ??= { ...NONE, ...more(s) });
  const storage = storageOf(s.dataDir, () => needs().storage().roots);
  /** One at a time for a conversation: whoever asks meanwhile waits for the same copy. */
  const making = new Map<string, Promise<WorkCopy | null>>();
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

  const makeOne = async (plan: Making): Promise<WorkCopy | null> => {
    if (!storage.available(plan.data)) throw new Fail('error.storage.unreachable');
    if (s.git.missing()) return null;
    const fresh = !(await lstat(join(home(plan.data), plan.id)).then(() => true, () => false));
    const copy = await make(executorOf(s.git), plan);
    if (fresh && copy) needs().seed.begin(plan.data, plan.id, copy);
    return copy;
  };
  const dropLater = (id: string, copy: WorkCopy): void => {
    const data = storage.of(id, copy);
    if (data === null || !storage.available(data) || s.git.missing()) return;
    const attempt = (left: number): void => {
      remove(executorOf(s.git), data, id, copy).catch((e: unknown) => {
        if (left > 1) s.clock.after(TRY_AFTER, () => attempt(left - 1));
        else s.log(`a conversation's copy stays (${e instanceof Fail ? e.key : 'error.copy.failed'})`);
      });
    };
    attempt(TRIES);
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
    if (!c || !project) return null;
    const { copy } = c;
    if (copy) {
      if (made(copy) && isDir(copy.path)) return null;
    // A session picked up from a terminal (parity F5) goes on in the folder it ran in; a moved chat has none left.
    } else if (!first(c, reply) || Object.keys(c.sessions).length > 0 || project.separateCopies === false) return null;
    const data = copy ? storage.of(id, copy) : needs().storage().fresh ?? s.dataDir;
    if (data === null) return null;
    const lead = stepLead(c);
    const branch = copy?.branch ?? branchFor(c.title || (c.messages.find((m) => m.role === 'user')?.text ?? ''), id);
    return { folder: project.path, data, id, branch, from: lead ?? undefined, at: needs().startAt(id), step: lead !== undefined };
  };
  const setCopy = async (id: string, copy: WorkCopy | undefined): Promise<void> => {
    s.conversations.edit(id, 'projects', (c) => {
      if (copy) c.copy = copy;
      else delete c.copy;
    });
    // Saved now: an answer stopped meanwhile writes nothing else, and the next message must find its copy.
    await s.conversations.saved(id).catch(() => {});
  };
  /** Makes the copy and records it. A failure leaves the copy named, so the next message tries it again. */
  const attach = async (id: string, plan: Making & { step: boolean }): Promise<WorkCopy | null> => {
    const copy = await makeOne(plan).catch((e: unknown) => {
      throw new Fail(e instanceof Fail && e.key === 'error.storage.unreachable' ? e.key : 'error.copy.failed');
    });
    const base = copy && plan.step ? await headOf(executorOf(s.git), copy.path) : null;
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
    const git = s.git.missing() ? null : executorOf(s.git);
    const lost = git && (await unsaved(git, copy));
    const only = !lost || hasAny(lost);
    // Which look kept the copy: the person only sees "Delete it all?".
    s.log(`deleting ${id} asks first (at work: ${busy}, git answered: ${git !== null}, work found nowhere else: ${only})`);
    if (!busy && !only) return null;
    const files = lost ? namesOf(lost, 3) : [];
    return files.length ? new Fail('error.copy.unsaved', files.join(', '), { changes: busy || !lost || hasWork(lost) }) : new Fail('error.copy.unsaved');
  };

  const allowed = (): boolean => !closing && making.size === 0 && !s.tools.busy() && needs().quiet();
  const storageNow = (id: string): string | null => {
    const copy = s.conversations.get(id)?.copy;
    const root = copy ? storage.of(id, copy) : null;
    return root !== null && storage.available(root) ? root : null;
  };
  const port: CopyPort = {
    storage: storageNow,
    due: (id) => {
      const c = s.conversations.get(id);
      if (making.has(id) || !c) return making.has(id);
      if (c.area !== 'project') return false;
      return c.copy ? !made(c.copy) : (c.messages.length === 0 || c.projectStartPending === true) && (projectOf(c)?.separateCopies ?? false);
    },
    folder: (id) => {
      const copy = s.conversations.get(id)?.copy;
      return copy ? storage.folder(id, copy) : null;
    },
    async ready(id, reply) {
      const under = making.get(id);
      if (under) return under;
      const plan = planOf(id, reply);
      const before = s.conversations.get(id)?.copy;
      if (!plan) return before ?? null;
      // Named before anything can go wrong: whatever happens meanwhile, a restart included, the next message makes this copy
      // and nothing runs in the project's folder. A record without a repository (`root`) is only that name.
      if (!before) {
        const named: WorkCopy = { path: join(home(plan.data), id), branch: plan.branch, root: '' };
        s.conversations.edit(id, 'projects', (c) => void (c.copy = named));
      }
      const release = s.conversations.hold(id);
      return track(id, () => attach(id, plan).finally(release));
    },
    guarded(id, permissions) {
      const c = s.conversations.get(id);
      if (!WINDOWS || c?.area !== 'project' || c.temporary || !guarded(permissions) || !c.copy) return null;
      const dataDir = storageNow(id);
      return dataDir === null ? null : { dataDir, conversation: id, path: c.copy.path, branch: c.copy.branch, copy: c.copy };
    },
    async release(id, discard) {
      await s.conversations.open(id);
      const seen = state(id);
      if (!seen) return { stands: () => true, drop: () => {} };
      const why = discard ? null : await whyKept(id, seen);
      if (why) throw why;
      return {
        stands: () => {
          const now = state(id);
          return discard || !now || (!now.busy && now.messages === seen.messages && now.updatedAt === seen.updatedAt);
        },
        drop: () => dropLater(id, seen.copy),
      };
    },
    async branched(source, { id, title }, create) {
      const from = await s.conversations.open(source);
      const project = projectOf(from);
      if (!project || (!from.copy && project.separateCopies === false)) return create(null);
      const plan: Making = { folder: project.path, data: needs().storage().fresh ?? s.dataDir, id, branch: branchFor(title, id), from: from.copy?.branch };
      const settled = Promise.withResolvers<WorkCopy | null>();
      // The sweep keeps away until the conversation exists.
      making.set(id, settled.promise);
      let copy: WorkCopy | null = null;
      try {
        copy = await makeOne(plan);
        return await create(copy);
      } finally {
        making.delete(id);
        settled.resolve(copy);
        if (copy && !s.conversations.get(id)) dropLater(id, copy);
      }
    },
    sweep() {
      const stopped = (e: unknown): void => s.log(`the copy sweep stopped: ${e instanceof Fail ? e.key : (e as Error).name}`);
      // It runs from a timer and after a turn: nothing it meets may end the engine or the turn.
      try {
        if (s.git.missing() || !allowed() || !sweeps.begin(s.clock.steady())) return;
        sweeping = sweepAll({ s, git: executorOf(s.git), needs: needs(), storage, allowed, making: (id) => making.has(id), state })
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
      const late = Promise.withResolvers<void>();
      const cancel = s.clock.after(CLOSING, late.resolve);
      await Promise.race([sweeping, late.promise]).finally(cancel);
    },
  };
};
export const copies: ModuleFactory<'copies'> = copiesWith(() => ({}));
