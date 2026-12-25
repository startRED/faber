// What the person approved of each project: decisions, notes, skills, the places of its files. Kept with Faber and not in the
// project, so no agent and no repository can write an approval. A record that cannot be read approves nothing, and is never
// written over: a change to it is refused.
import { lstat, mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { keptDecisionMatches } from '../core/model.ts';
import { type Disk, retryBusy } from '../lib/files.ts';
import { validId } from '../lib/ids.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import { type Codec, list, map, str } from '../shared/codec/codec.ts';
import { encode } from '../shared/codec/json.ts';
import { keptDecision } from '../shared/codec/kept.ts';
import { adoptions, learningRecords, lesson, rulesRecord } from '../shared/codec/store.ts';
import { Fail } from '../shared/failure.ts';
import type { KeptDecision } from '../shared/kept.ts';
import type { AdoptedKind, LearningKind, Lesson, RulesRecord } from '../shared/store.ts';
import { fault, isFault, unlessMissing } from './fault.ts';
import { type ByProject, byProject, readKept, writeKept } from './kept.ts';
import { trim as trimLessons } from './lessons.ts';
import { type AdoptedTasks, readAdoptedSource, readAdoptedTasks } from './project_memory/adopted.ts';
import { type Facts, refreshCached } from './project_rules.ts';

/** One project's skills that may load: folder name, then the hashes it may load with. */
export type SkillRecords = Record<string, string[]>;
export type LearningRecords = Partial<Record<LearningKind, string[]>>;
/** How many versions of one skill stay approved: the current one and the ones older copies of the project still hold. */
export const SKILL_HASHES = 16;

export interface Trust {
  readonly lessons: ByProject<readonly Lesson[]>;
  /** The decisions the person kept, by identity and content, or by the older hash of their words alone. */
  readonly decisions: ByProject<readonly KeptDecision[]>;
  /** Puts `upgraded` where `expected` still stands; false when someone kept another decision meanwhile. */
  migrateKeptDecisions(project: string, expected: readonly KeptDecision[], upgraded: readonly KeptDecision[]): Promise<boolean>;
  /**
   * Moves a damaged record of kept decisions to a name of its own, where no agent may write either: it would refuse every start and
   * every Keep for good. Nothing of it is deleted. False when the record can be read.
   */
  setDecisionsAside(active?: () => boolean): Promise<boolean>;
  /** A damaged record was set aside, so nobody knows which decisions the person had kept. */
  decisionsLost(): Promise<boolean>;
  /** Adds one, in place of its older form. The projects that are gone (not in `live`) lose theirs. */
  keepDecision(project: string, record: KeptDecision, live: readonly string[]): Promise<void>;

  approvedLearning(project: string): Promise<LearningRecords>;
  keepLearning(project: string, kind: LearningKind, hash: string): Promise<void>;
  /** Done before the project is touched, so an old approval never outlives what it approved. */
  revokeLearning(project: string, kind: LearningKind, hash: string): Promise<void>;

  keptSkills(project: string): Promise<SkillRecords>;
  /** The newest hashes stay, so a copy of the project made a few versions ago still finds its own. */
  keepSkill(project: string, name: string, hash: string): Promise<void>;
  revokeSkill(project: string, name: string): Promise<void>;

  /** Damaged records are made again from the project: no approval is in them. */
  refreshRules(project: string, folder: string): Promise<Facts>;

  /** The person approves a place, never its words. No agent may ask for this. */
  approveAdoptedFile(project: string, root: string, kind: AdoptedKind, target: string): Promise<void>;
  approveAdoptedTasks(project: string, root: string, target: string): Promise<void>;
  /** The approved place is opened again each time: no text of the repository and no other project can lead elsewhere. */
  readAdoptedFile(project: string, root: string, kind: AdoptedKind): Promise<string | undefined>;
  readAdoptedTasks(project: string, root: string): Promise<AdoptedTasks | undefined>;
}

const refused = (): Fail => new Fail('error.memory.refused');

export const trustFiles = (dataDir: string, disk: Disk, locks: KeyedMutex): Trust => {
  const records = <T>(name: string, codec: Codec<T>, none: () => T, empty?: (value: T) => boolean): ByProject<T> =>
    byProject<T>({ disk, locks, path: join(dataDir, name), codec: map(codec) as Codec<Record<string, T>>, none, ...(empty ? { empty } : {}) });
  const decisions = records<readonly KeptDecision[]>('decisions-kept.json', list(keptDecision) as Codec<readonly KeptDecision[]>, () => []);
  const keptAt = join(dataDir, 'decisions-kept.json');
  const aside = (n: number): string => join(dataDir, `faber-trust/decisions-kept.damaged${n > 1 ? `-${n}` : ''}.json`);
  const there = async (path: string): Promise<boolean> => (await unlessMissing(lstat(path))) !== undefined;
  const learning = records<LearningRecords>('faber-trust/learning-kept.json', learningRecords, () => ({}));
  const skills = records<SkillRecords>('faber-trust/skills-kept.json', map(list(str)) as Codec<SkillRecords>, () => ({}));
  const lessons = records<readonly Lesson[]>('faber-trust/lessons.json', list(lesson) as Codec<readonly Lesson[]>, () => [], (l) => !l.length);
  const rules = join(dataDir, 'rules-sources.json');
  const rulesCodec = map(rulesRecord) as Codec<Record<string, RulesRecord>>;

  type Places = NonNullable<ReturnType<typeof adoptions.read>>;
  const adopted = join(dataDir, 'faber-trust/adoptions.json');
  const places = async (): Promise<Places> => {
    const all = (await readKept(adopted, adoptions)) ?? {};
    for (const [id, kinds] of Object.entries(all)) {
      if (!validId(id) || Object.values(kinds!).some((r) => r!.version !== 1 || !isAbsolute(r!.root))) throw fault('corrupt');
    }
    return all;
  };
  const place = (project: string, root: string, kind: AdoptedKind, target: string): Promise<void> =>
    locks.run(adopted, async () => {
      const all = await places();
      all[project] = { ...all[project], [kind]: { version: 1, root, target } };
      await writeKept(disk, adopted, adoptions, all);
    });
  const placeOf = async (project: string, root: string, kind: AdoptedKind): Promise<string | undefined> => {
    const all = await places();
    const found = Object.hasOwn(all, project) ? all[project]![kind] : undefined;
    if (found && found.root !== root) throw refused();
    return found?.target;
  };
  const mayApprove = (project: string, root: string): void => {
    if (!validId(project) || !isAbsolute(root)) throw refused();
  };

  return {
    lessons: { ...lessons, change: (project, change) => lessons.change(project, (now) => {
      const next = change(now);
      if (next === now) return now;
      const kept = [...next];
      trimLessons(kept);
      return kept;
    }) },
    decisions,
    async migrateKeptDecisions(project, expected, upgraded) {
      let done = false;
      await decisions.changeAll((all) => {
        done = Object.hasOwn(all, project) && isDeepStrictEqual(all[project], expected);
        if (done) all[project] = upgraded;
        return done;
      });
      return done;
    },
    setDecisionsAside: (active = () => true) =>
      locks.run(keptAt, async () => {
        const damaged = await readKept(keptAt, map(list(keptDecision))).then(() => false, (e: unknown) => {
          if (isFault(e, 'corrupt')) return true;
          throw e;
        });
        if (!damaged || !active()) return false;
        await mkdir(join(dataDir, 'faber-trust'), { recursive: true });
        for (let n = 1; n <= 64; n++) {
          if (!active()) return false;
          const backup = aside(n);
          if (await there(backup)) continue;
          await retryBusy(() => {
            if (!active()) throw fault('read');
            return disk.rename(keptAt, backup);
          });
          return true;
        }
        throw fault('write');
      }),
    decisionsLost: () => there(aside(1)).catch(() => true),
    keepDecision: (project, record, live) =>
      decisions.changeAll((all) => {
        for (const id of Object.keys(all)) if (!live.includes(id)) delete all[id];
        all[project] = [...(all[project] ?? []).filter((older) => !keptDecisionMatches(older, record)), record];
        return true;
      }),

    approvedLearning: learning.read,
    keepLearning: async (project, kind, hash) => {
      await learning.change(project, (now) => ({ ...now, [kind]: now[kind]?.includes(hash) ? now[kind] : [...(now[kind] ?? []), hash] }));
    },
    revokeLearning: async (project, kind, hash) => {
      await learning.change(project, (now) => (now[kind]?.includes(hash) ? { ...now, [kind]: now[kind].filter((h) => h !== hash) } : now));
    },

    keptSkills: skills.read,
    keepSkill: async (project, name, hash) => {
      await skills.change(project, (now) => ({ ...now, [name]: [...(Object.hasOwn(now, name) ? now[name]! : []).filter((h) => h !== hash), hash].slice(-SKILL_HASHES) }));
    },
    revokeSkill: async (project, name) => {
      await skills.change(project, (now) => {
        if (!Object.hasOwn(now, name)) return now;
        const { [name]: _, ...rest } = now;
        return rest;
      });
    },

    refreshRules: (project, folder) =>
      locks.run(rules, async () => {
        const all = (await readKept(rules, rulesCodec).catch(() => undefined)) ?? {};
        const before = Object.hasOwn(all, project) ? all[project] : undefined;
        const { record, facts } = await refreshCached(folder, before);
        if (!before || encode(rulesRecord, before) !== encode(rulesRecord, record)) await writeKept(disk, rules, rulesCodec, { ...all, [project]: record });
        return facts;
      }),

    async approveAdoptedFile(project, root, kind, target) {
      if (kind === 'tasks') throw refused();
      mayApprove(project, root);
      await readAdoptedSource(root, target);
      await place(project, root, kind, target);
    },
    async approveAdoptedTasks(project, root, target) {
      mayApprove(project, root);
      await readAdoptedTasks(root, target);
      await place(project, root, 'tasks', target);
    },
    async readAdoptedFile(project, root, kind) {
      if (kind === 'tasks') throw refused();
      const target = await placeOf(project, root, kind);
      return target === undefined ? undefined : readAdoptedSource(root, target);
    },
    async readAdoptedTasks(project, root) {
      const target = await placeOf(project, root, 'tasks');
      return target === undefined ? undefined : readAdoptedTasks(root, target);
    },
  };
};
