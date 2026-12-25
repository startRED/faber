// What a session of a project starts with: its rules file made again, the start card and what the person said never to touch.
import { lstat } from 'node:fs/promises';
import type { Services } from '../../contract/ports.ts';
import { missing } from '../../lib/files.ts';
import { Fail } from '../../shared/failure.ts';
import type { KeptDecision } from '../../shared/kept.ts';
import type { Project } from '../../shared/model.ts';
import { renderCached } from '../../projects/project_map.ts';
import { forCard, load } from '../../store/global_memory.ts';
import { checkedFolder } from '../../store/permissions.ts';
import { join, samePath } from '../../store/permissions/path.ts';
import { type Facts, cardWithContext, facts, noFacts } from '../../store/project_rules.ts';
import type { Store } from '../../store/store.ts';
import { overDecisions, reasonOf } from '../memory/trusted.ts';

/** Rules that could not be read are read once more after this long. */
const READ_AGAIN = 250;

const isGone = (path: string): Promise<boolean> => lstat(path).then(() => false, missing);

// contract-request: `Projects.changing`.
export interface WithFreshRules {
  /**
   * A save of the project's notes begins, and is over with the answer. While it is under way the approvals and the notes may say two
   * things, so `neverTouch` answers what held before and what is read, both. After it no list read before is the answer for notes
   * that cannot be read.
   */
  changing(project: string): Promise<() => void>;
}
// contract-request: `turns` asks this in `Projects`.
export interface WithRulesFile {
  /** `.faber/rules.md` made again for a turn that is about to begin. Never throws: the rules are an addition, never a condition. */
  rulesFile(conversation: string): Promise<void>;
}
/** The last lists read of a project's notes. */
interface Known {
  /** By folder: a separate copy may still have the notes from before a rule. Under `NOTHING` when the person kept no decision at all. */
  readonly last: Map<string, { readonly names: readonly string[]; readonly round: number }>;
  /** Goes up with each save, which makes the lists before it old. */
  round: number;
  /** Saves under way. */
  saving: number;
}
const NOTHING = '';
const union = (...lists: readonly (readonly string[] | undefined)[]): string[] => [...new Set(lists.flatMap((names) => names ?? []))];

export interface Cards extends WithFreshRules, WithRulesFile {
  neverTouch(project: string, folder: string): Promise<readonly string[]>;
  card(conversation: string): Promise<{ readonly text?: string; readonly stacks: readonly string[] }>;
  /** The rules files being written now are whole. */
  settled(): Promise<unknown>;
}

export function cards(s: Services): Cards {
  // contract-request: the person's approvals (`approvedLearning`, `refreshRules`) on the contract's `Store`.
  const store = s.store as Store;
  const projectOf = (conversation: string): Project | undefined => {
    const c = s.conversations.get(conversation);
    return c?.area === 'project' ? s.store.projects.now().find((p) => p.id === c.projectId) : undefined;
  };
  /** `.faber/rules.md` follows its sources. A project that refuses it (a link, a read-only file) keeps its turn: the rules are
   * an addition, never a condition. */
  const refresh = (project: Project): Promise<Facts | undefined> => store.refreshRules(project.id, project.path).catch(() => undefined);
  const writing = new Set<Promise<unknown>>();

  const known = new Map<string, Known>();
  const knownOf = (project: string): Known => {
    const now = known.get(project) ?? { last: new Map(), round: 0, saving: 0 };
    known.set(project, now);
    return now;
  };
  s.news.on('projects', ({ project, removed }) => void (removed && project !== undefined && known.delete(project)));
  const mainOf = (id: string): string | undefined => s.store.projects.now().find((p) => p.id === id)?.path;
  const again = (): Promise<void> => new Promise((done) => void s.clock.after(READ_AGAIN, done));
  const goneFrom = (folder: string): Promise<boolean> => isGone(join(folder, '.faber/decisions.md'));
  /** A list of now, never one from before a save. */
  const fresh = ({ last, round }: Known, folder: string): readonly string[] | undefined => {
    const list = last.get(folder);
    return list?.round === round ? list.names : undefined;
  };
  /** Nothing says what the person forbade, so the start does not happen. The person hears which file it is about. */
  const refuse = (key: string, why: unknown): never => {
    s.log(`what nobody may touch could not be read: ${reasonOf(why)}`);
    throw new Fail(key);
  };

  /** What the notes of one folder protect, `undefined` when it has none. Only what was read there is remembered as its list. */
  const inFolder = async (now: Known, folder: string, kept: readonly KeptDecision[], lost: boolean): Promise<readonly string[] | undefined> => {
    const { round, saving } = now;
    const read = () => s.workers.run('keptProtected', folder, kept, lost);
    try {
      const names = await read().catch(async (e: unknown) => {
        if (await goneFrom(folder)) throw e;
        // Another program may hold the file for a moment, and who asks ends work over this.
        await again();
        return read();
      });
      if (!saving && !now.saving && now.round === round) {
        now.last.delete(NOTHING);
        now.last.set(folder, { names, round });
      }
      return names;
    } catch (e) {
      const before = fresh(now, folder);
      if (before) return before;
      if (await goneFrom(folder)) return undefined;
      throw e;
    }
  };
  /**
   * The person's own "never touch", read in the folder of the work; a copy without the notes follows the project's. Notes that
   * disappear lift nothing: the last list seen of them holds, as it does while they cannot be read.
   */
  const forbidden = async (now: Known, id: string, folder: string): Promise<readonly string[]> => {
    const main = mainOf(id) ?? folder;
    const { round, saving } = now;
    let kept: readonly KeptDecision[];
    let lost: boolean;
    try {
      // Read as it is, never as empty when it cannot be read: that would lift every rule.
      const read = () => store.decisions.checked(id);
      kept = await read().catch(async () => {
        await again();
        return overDecisions(s, read);
      });
      lost = await store.decisionsLost();
    } catch (e) {
      const before = fresh(now, folder) ?? ((await goneFrom(folder)) ? fresh(now, main) : undefined) ?? fresh(now, NOTHING);
      return before ?? refuse('error.memory.approvalsRead', e);
    }
    if (kept.length === 0 && !lost) {
      if (!saving && !now.saving && now.round === round) {
        now.last.clear();
        now.last.set(NOTHING, { names: [], round });
      }
      return [];
    }
    let failed: unknown;
    const own = await inFolder(now, folder, kept, lost).catch((e: unknown) => void (failed = e));
    if (own) return own;
    const before = now.last.get(folder)?.names;
    if (main !== folder) {
      const theirs = await inFolder(now, main, kept, lost).catch((e: unknown) => refuse('error.memory.rulesRead', e));
      if (theirs) return failed === undefined ? theirs : union(theirs, before);
    }
    if (failed !== undefined) return refuse('error.memory.rulesRead', failed);
    return union(before, now.last.get(main)?.names);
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
      const real = main && (await checkedFolder(project.path));
      // A separate copy may hold other files: it is read by itself.
      const known = main && real && samePath(real, folder) ? main : await facts(folder).catch(noFacts);
      const [decisions, taste, map, preferences] = await Promise.all([
        s.store.decisions.read(project.id).then((kept) => s.workers.run('keptForCard', folder, kept)).catch(() => []),
        store.approvedLearning(project.id).then((kept) => s.workers.run('tasteForCard', folder, kept)).catch(() => []),
        renderCached(folder).catch(() => undefined),
        load(s.dataDir).then(forCard).catch(() => []),
      ]);
      return { text: cardWithContext(known, decisions, taste, map, preferences), stacks: known.stacks };
    },
    async neverTouch(project, folder) {
      const now = knownOf(project);
      const { round, saving } = now;
      let names = await forbidden(now, project, folder);
      if (saving || now.saving || now.round !== round) {
        const before = now.last.get(folder) ?? now.last.get(mainOf(project) ?? folder) ?? now.last.get(NOTHING);
        if (!before) return refuse('error.memory.rulesRead', undefined);
        names = union(before.names, names);
      }
      return names.map((name) => join(folder, name));
    },
    async changing(project) {
      const now = knownOf(project);
      const main = mainOf(project);
      // What holds before the save is known before any of it is written.
      if (main !== undefined) await forbidden(now, project, main).catch(() => undefined);
      now.saving += 1;
      return () => {
        now.saving -= 1;
        now.round += 1;
      };
    },
  };
}
