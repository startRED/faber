// What the person approved of each project: decisions, notes, skills, the places of its files. Kept with Faber and not in the
// project, so no agent and no repository can write an approval. A record that cannot be read approves nothing, and is never
// written over: a change to it is refused.
import { isDeepStrictEqual } from 'node:util';
import { isAbsolute, join } from 'node:path';
import { keptDecisionMatches } from '../core/model.ts';
import type { Disk } from '../lib/files.ts';
import { validId } from '../lib/ids.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import { type Codec, list, map, str } from '../shared/codec/codec.ts';
import { encode } from '../shared/codec/json.ts';
import { keptDecision } from '../shared/codec/kept.ts';
import { adoptions, learningRecords, lesson, rulesRecord } from '../shared/codec/store.ts';
import { Fail } from '../shared/failure.ts';
import type { KeptDecision } from '../shared/kept.ts';
import type { AdoptedKind, LearningKind, Lesson, RulesRecord } from '../shared/store.ts';
import { fault } from './fault.ts';
import { type ByProject, byProject, readKept, writeKept } from './kept.ts';

/** One project's skills that may load: folder name, then the hashes it may load with. */
export type SkillRecords = Record<string, string[]>;
export type LearningRecords = Partial<Record<LearningKind, string[]>>;
/** How many versions of one skill stay approved: the current one and the ones older copies of the project still hold. */
export const SKILL_HASHES = 16;

export interface ProjectReaders<Facts, Tasks> {
  /** Reads a project's rule files again, those that changed (`project_rules.rs`, `refresh_cached`). Throws `Fail`. */
  refreshRules(folder: string, before: RulesRecord | undefined): Promise<{ record: RulesRecord; facts: Facts }>;
  /** A file of the project under the bounds of an approved source (`project_memory.rs`). Throws `Fail`. */
  readAdoptedSource(root: string, target: string): Promise<string>;
  readAdoptedTasks(root: string, target: string): Promise<Tasks>;
  /** Cuts a project's lessons to what is kept (`lessons.rs`, `trim`). */
  trimLessons(lessons: readonly Lesson[]): Lesson[];
}

export interface Trust<Facts, Tasks> {
  readonly lessons: ByProject<readonly Lesson[]>;
  /** The decisions the person kept, by identity and content, or by the older hash of their words alone. */
  readonly decisions: ByProject<readonly KeptDecision[]>;
  /** Puts `upgraded` where `expected` still stands; false when someone kept another decision meanwhile. */
  migrateKeptDecisions(project: string, expected: readonly KeptDecision[], upgraded: readonly KeptDecision[]): Promise<boolean>;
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
  readAdoptedTasks(project: string, root: string): Promise<Tasks | undefined>;
}

const refused = (): Fail => new Fail('error.memory.refused');

export const trustFiles = <Facts, Tasks>(dataDir: string, disk: Disk, locks: KeyedMutex, readers: ProjectReaders<Facts, Tasks>): Trust<Facts, Tasks> => {
  const records = <T>(name: string, codec: Codec<T>, none: () => T, empty?: (value: T) => boolean): ByProject<T> =>
    byProject<T>({ disk, locks, path: join(dataDir, name), codec: map(codec) as Codec<Record<string, T>>, none, ...(empty ? { empty } : {}) });
  const decisions = records<readonly KeptDecision[]>('decisions-kept.json', list(keptDecision) as Codec<readonly KeptDecision[]>, () => []);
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
      return next === now ? now : readers.trimLessons(next);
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
      await skills.change(project, (now) => ({ ...now, [name]: [...(now[name] ?? []).filter((h) => h !== hash), hash].slice(-SKILL_HASHES) }));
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
        const { record, facts } = await readers.refreshRules(folder, before);
        if (!before || encode(rulesRecord, before) !== encode(rulesRecord, record)) await writeKept(disk, rules, rulesCodec, { ...all, [project]: record });
        return facts;
      }),

    async approveAdoptedFile(project, root, kind, target) {
      if (kind === 'tasks') throw refused();
      mayApprove(project, root);
      await readers.readAdoptedSource(root, target);
      await place(project, root, kind, target);
    },
    async approveAdoptedTasks(project, root, target) {
      mayApprove(project, root);
      await readers.readAdoptedTasks(root, target);
      await place(project, root, 'tasks', target);
    },
    async readAdoptedFile(project, root, kind) {
      if (kind === 'tasks') throw refused();
      const target = await placeOf(project, root, kind);
      return target === undefined ? undefined : readers.readAdoptedSource(root, target);
    },
    async readAdoptedTasks(project, root) {
      const target = await placeOf(project, root, 'tasks');
      return target === undefined ? undefined : readers.readAdoptedTasks(root, target);
    },
  };
};
