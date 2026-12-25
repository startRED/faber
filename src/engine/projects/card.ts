// What a session of a project starts with: its rules file made again, the start card and what the person said never to touch.
import { lstat } from 'node:fs/promises';
import type { Services } from '../../contract/ports.ts';
import { missing } from '../../lib/files.ts';
import type { Project } from '../../shared/model.ts';
import { renderCached } from '../../projects/project_map.ts';
import { forCard, load } from '../../store/global_memory.ts';
import { checkedFolder } from '../../store/permissions.ts';
import { join, samePath } from '../../store/permissions/path.ts';
import { type Facts, cardWithContext, facts, noFacts } from '../../store/project_rules.ts';
import type { Store } from '../../store/store.ts';

/** Rules that could not be read are read once more after this long. */
const READ_AGAIN = 250;

const isGone = (path: string): Promise<boolean> => lstat(path).then(() => false, missing);

// contract-request: the third argument on `Projects.neverTouch`.
export interface WithFreshRules {
  /** `changed`: the person may have just changed them, so what was read before is no answer when they cannot be read. */
  neverTouch(project: string, folder: string, changed?: true): Promise<readonly string[]>;
}
// contract-request: `turns` asks this in `Projects`.
export interface WithRulesFile {
  /** `.faber/rules.md` made again for a turn that is about to begin. Never throws: the rules are an addition, never a condition. */
  rulesFile(conversation: string): Promise<void>;
}
export interface Cards extends WithFreshRules, WithRulesFile {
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

  /** The last rules read of each project, by folder: a separate copy may still have the notes from before a rule. */
  const seen = new Map<string, Map<string, readonly string[]>>();
  const again = (): Promise<void> => new Promise((done) => void s.clock.after(READ_AGAIN, done));
  let changes = 0;
  s.news.on('projects', ({ project, removed }) => void (removed && project !== undefined && seen.delete(project)));
  /** The person's own "never touch", read in the folder of the work; a copy without the notes follows the project's. */
  const forbidden = async (id: string, folder: string): Promise<readonly string[]> => {
    // Read as it is, never as empty when it cannot be read: that would lift every rule.
    const kept = await store.decisions.checked(id);
    const main = s.store.projects.now().find((p) => p.id === id)?.path;
    if (kept.length === 0) return [];
    let failed: unknown;
    for (const place of new Set([folder, main ?? folder])) {
      try {
        return await s.workers.run('keptProtected', place, kept);
      } catch (e) {
        if (!(await isGone(join(place, '.faber/decisions.md')))) failed ??= e;
      }
    }
    if (failed !== undefined) throw failed;
    return [];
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
    async neverTouch(project, folder, changed) {
      if (changed) {
        seen.delete(project);
        changes += 1;
      }
      const at = changes;
      const names = await forbidden(project, folder).catch(async () => {
        const before = changed ? undefined : seen.get(project)?.get(folder);
        if (before) return before;
        // Another program may hold the file for a moment, and who asks ends work over this. When it cannot be read then either,
        // nothing says what the person forbade: a start that would forget it does not happen.
        await again();
        return forbidden(project, folder);
      });
      // One that began before a change may bring what was true then.
      if (at === changes) seen.set(project, (seen.get(project) ?? new Map()).set(folder, names));
      return names.map((name) => join(folder, name));
    },
  };
}
