// What a session of a project starts with: its rules file made again, the start card and what the person said never to touch.
import { lstat } from 'node:fs/promises';
import type { Projects, Services } from '../../contract/ports.ts';
import { keptDecisionMatches } from '../../core/model.ts';
import { missing } from '../../lib/files.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { Fail } from '../../shared/failure.ts';
import type { KeptDecision } from '../../shared/kept.ts';
import type { Project } from '../../shared/model.ts';
import { renderCached } from '../../projects/project_map.ts';
import { forCard, load } from '../../store/global_memory.ts';
import { checked } from '../library/folder.ts';
import { join, samePath } from '../../store/permissions/path.ts';
import type { protectedRules } from '../../store/project_memory/card.ts';
import { type Facts, cardWithContext, facts, noFacts } from '../../store/project_rules.ts';
import { overDecisions, reasonOf } from '../memory/trusted.ts';
import { recentWork } from './recent.ts';
import { RULE_WAIT } from '../sessions/taken_back.ts';

/** Rules that could not be read are read once more after this long. */
const READ_AGAIN = 250;

const isGone = (path: string): Promise<boolean> => lstat(path).then(() => false, missing);

type Rules = Awaited<ReturnType<typeof protectedRules>>;
type Snapshot = { rules: Rules; current: boolean };
type Known = Map<string, Snapshot>;
const NOTHING = '';

const together = (copy: Rules | undefined, main: Rules): Rules => {
  if (!copy?.length || copy === main) return main;
  const paths = new Map(copy);
  for (const [name, approvals] of main) paths.set(name, [...(paths.get(name) ?? []), ...approvals]);
  return [...paths];
};

export interface Cards extends Pick<Projects, 'neverTouch' | 'changing' | 'rulesFile'> {
  card(conversation: string): Promise<{ readonly text?: string; readonly stacks: readonly string[] }>;
  /** The rules files being written now are whole. */
  settled(): Promise<unknown>;
}

export function cards(s: Services): Cards {
  const { store } = s;
  const projectOf = (conversation: string): Project | undefined => {
    const c = s.conversations.get(conversation);
    return c?.area === 'project' ? s.store.projects.now().find((p) => p.id === c.projectId) : undefined;
  };
  /** `.faber/rules.md` follows its sources. A project that refuses it (a link, a read-only file) keeps its turn: the rules are
   * an addition, never a condition. */
  const refresh = (project: Project): Promise<Facts | undefined> => store.refreshRules(project.id, project.path).catch(() => undefined);
  const writing = new Set<Promise<unknown>>();

  const locks = keyedMutex();
  const known = new Map<string, Known>();
  s.news.on('projects', ({ project, removed }) => void (removed && project !== undefined && known.delete(project)));
  const mainOf = (id: string): string | undefined => s.store.projects.now().find((p) => p.id === id)?.path;
  const again = (): Promise<void> => new Promise((done) => void s.clock.after(READ_AGAIN, done));
  const goneFrom = (folder: string): Promise<boolean> => isGone(join(folder, '.faber/decisions.md'));
  const refuse = (key: string, why: unknown): never => {
    s.log(`what nobody may touch could not be read: ${reasonOf(why)}`);
    throw new Fail(key);
  };

  const inFolder = async (folder: string, kept: readonly KeptDecision[], lost: boolean): Promise<Rules> => {
    const read = () => s.workers.run('protectedRules', folder, kept, lost);
    return read().catch(async (e: unknown) => {
      if (await goneFrom(folder)) throw e;
      await again();
      return read();
    });
  };

  const lookup = async (last: Known, id: string, folder: string, main: string, active: () => boolean): Promise<Rules | undefined> => {
    const current = (path: string) => {
      const entry = last.get(path);
      return entry?.current ? entry.rules : undefined;
    };
    let kept: readonly KeptDecision[];
    let lost: boolean;
    try {
      const read = () => store.decisions.checked(id);
      kept = await read().catch(async (e: unknown) => {
        if (!active()) throw e;
        await again();
        if (!active()) throw e;
        return overDecisions(s, read, active);
      });
      if (!active()) return undefined;
      lost = await store.decisionsLost();
      if (!active()) return undefined;
    } catch (e) {
      if (!active()) return undefined;
      const before = current(folder) ?? current(NOTHING);
      if (before) return before;
      const copy = last.get(folder)?.rules;
      const fallback = current(main) ?? copy;
      if (fallback && (await goneFrom(folder))) return together(copy, fallback);
      return refuse('error.memory.approvalsRead', e);
    }
    if (!lost && !kept.length) {
      last.clear();
      last.set(NOTHING, { rules: [], current: true });
      return [];
    }
    last.delete(NOTHING);
    // A damaged copy still needs the main folder checked after a save, but its own paths hold too.
    let copy: Rules | undefined;
    for (const path of folder === main ? [folder] : [folder, main]) {
      try {
        const rules = await inFolder(path, kept, lost);
        last.set(path, { rules, current: true });
        return together(copy, rules);
      } catch (e) {
        const before = last.get(path);
        const gone = await goneFrom(path);
        if (before) {
          // A path can have several approvals. Damage to their record revokes none of them.
          const rules = lost ? before.rules : before.rules.filter(([, decisions]) => decisions.some((d) => kept.some((k) => keptDecisionMatches(k, d))));
          last.set(path, { ...before, rules });
          if (path === main && (gone || before.current)) return together(copy, rules);
          copy = rules;
        }
        if (!gone && (path === main || !before)) return refuse('error.memory.rulesRead', e);
      }
    }
    return copy ?? [];
  };

  /** The deadline covers time in the queue too. An abandoned read can finish, but only its private copy changes. */
  const readRules = async (id: string, folder: string, deadline: number, inside = false): Promise<Rules> => {
    const main = mainOf(id) ?? folder;
    const fallback = () => {
      const last = known.get(id);
      if (!last?.get(folder)?.current && !last?.get(main)?.current && !last?.get(NOTHING)?.current) return refuse('error.memory.rulesRead', undefined);
      const copy = last?.get(folder)?.rules;
      return together(copy, last?.get(main)?.rules ?? copy ?? last?.get(NOTHING)?.rules ?? refuse('error.memory.rulesRead', undefined));
    };
    if (deadline <= s.clock.steady()) return fallback();
    const late = Promise.withResolvers<undefined>();
    let abandoned = false;
    const active = () => !abandoned && s.clock.steady() < deadline;
    const cancel = s.clock.after(deadline - s.clock.steady(), () => {
      abandoned = true;
      late.resolve(undefined);
    });
    const read = async () => {
      if (!active()) return undefined;
      const previous = known.get(id);
      const next = new Map(previous);
      const rules = await Promise.race([lookup(next, id, folder, main, active), late.promise]);
      if (!active()) return undefined;
      if (rules && known.get(id) === previous) known.set(id, next);
      return rules;
    };
    const work = inside ? read() : locks.run(id, read);
    return (await Promise.race([work, late.promise]).finally(cancel)) ?? fallback();
  };

  return {
    settled: () => Promise.all(writing),
    async rulesFile(conversation) {
      const project = projectOf(conversation);
      if (!project) return;
      const work = refresh(project).finally(() => writing.delete(work));
      writing.add(work);
      await work;
    },
    async card(conversation) {
      const project = projectOf(conversation);
      if (!project) return { stacks: [] };
      const folder = await s.conversations.folder(conversation);
      const main = await refresh(project);
      const real = main && (await checked(s, project.path));
      // A separate copy may hold other files: it is read by itself.
      const known = main && real && samePath(real, folder) ? main : await facts(folder).catch(noFacts);
      const [decisions, taste, map, preferences, notes, recent] = await Promise.all([
        s.store.decisions.read(project.id).then((kept) => s.workers.run('keptForCard', folder, kept)).catch(() => []),
        store.approvedLearning(project.id).then((kept) => s.workers.run('tasteForCard', folder, kept)).catch(() => []),
        renderCached(folder).catch(() => undefined),
        load(s.dataDir).then(forCard).catch(() => []),
        s.workers.run('notesState', folder).catch(() => undefined),
        recentWork(s, conversation, project.id).catch(() => []),
      ]);
      const c = s.conversations.get(conversation);
      const mode = s.approvals.mode(conversation);
      const heldCopy = c?.copy !== undefined && mode !== 'dontAsk';
      // Only there does every command come to Faber first; elsewhere the note would make small work count as risky.
      const planFirst = mode === 'ask' && c?.choice?.vendor === 'codex';
      return { text: cardWithContext(known, decisions, taste, map, preferences, { heldCopy, planFirst, notes, recent }), stacks: known.stacks };
    },
    async neverTouch(project, folder, deadline = s.clock.steady() + RULE_WAIT) {
      return (await readRules(project, folder, deadline)).map(([name]) => join(folder, name));
    },
    changing(project, deadline = s.clock.steady() + RULE_WAIT) {
      const ready = Promise.withResolvers<() => void>();
      const done = Promise.withResolvers<void>();
      void locks.run(project, async () => {
        const main = mainOf(project);
        if (main) await readRules(project, main, deadline, true).catch((e: unknown) => {
          // Never enter the gap between revoking and replacing a rule without a safe answer for a start.
          const last = known.get(project);
          if (!last?.has(main) && !last?.has(NOTHING)) throw e;
        });
        ready.resolve(() => {
          for (const entry of known.get(project)?.values() ?? []) entry.current = false;
          done.resolve();
        });
        await done.promise;
      }).catch(ready.reject);
      return ready.promise;
    },
  };
}
