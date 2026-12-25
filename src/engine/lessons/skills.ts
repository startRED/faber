// The kept lessons as the project's own skills (R606): one `learned-<topic>` folder per topic, written from the record so the
// next session of each AI gets the kept lessons and no other.
//
// A folder is Faber's to replace or remove only when its files hash to a text the record remembers writing (`Lesson.wrote`,
// saved before the write). Anything else under a lesson's name is someone else's: in use, it is a skill the person turned on,
// and is left as it is; not in use, it keeps its files and gets no approval.
//
// It fails closed by its order. The approval goes first, then the folder Faber wrote, then the new text is written and
// approved: a step that fails leaves a skill that is in no session. A record that cannot be read or saved takes every
// lessons' skill out of use and touches no folder.
import { lstat, readFile, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import { codeOf, missing } from '../../lib/files.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { Fail } from '../../shared/failure.ts';
import type { ProjectSkill } from '../../shared/projects.ts';
import type { Lesson, LessonSkill } from '../../shared/store.ts';
import { SKILL_NOTE, carried, refused, rememberWritten, skillName, skills } from '../../store/lessons.ts';
import { type ProjectSkillFiles, trusted } from '../memory/trusted.ts';

/** One lesson skill as the record has it. */
interface Topic {
  /** What its folder should hold, with the hash of that. None for a topic with no lesson in use. */
  skill?: LessonSkill & { hash: string };
  /** The hashes of every text the record remembers Faber writing for it, the one above included. */
  readonly wrote: Set<string>;
}
type Listed = ReadonlyMap<string, ProjectSkill>;

/** A skill's whole folder is at most this much, or it would not be listed as in use. */
const SKILL_BYTES = 1024 * 1024;
const rootOf = (folder: string): string => join(folder, '.agents', 'skills');
const validName = (name: string): boolean => name.length <= 64 && /^[a-z\d]+(?:-[a-z\d]+)*$/.test(name);
const wroteThis = (topic: Topic, revision: string | undefined): boolean => revision !== undefined && topic.wrote.has(revision);

/** Whether a skill folder reads as one the lessons wrote. Asked only when the record cannot say, to take a skill out of use. */
async function readsAsLesson(folder: string): Promise<boolean> {
  const file = join(folder, 'SKILL.md');
  try {
    const at = await lstat(file);
    return at.isFile() && at.size <= SKILL_BYTES && (await readFile(file, 'utf8')).includes(SKILL_NOTE);
  } catch {
    return false;
  }
}

/** Nothing is there, or only the empty folder a write or a removal that failed left behind, which goes. */
async function freed(path: string, listed: boolean): Promise<boolean> {
  try {
    if (!(await lstat(path)).isDirectory()) return false;
    await rmdir(path);
    return true;
  } catch (e) {
    return missing(e) && !listed;
  }
}

/** A project whose lessons' skills are put right: its id and its folder. */
export interface Place {
  readonly id: string;
  readonly path: string;
}
export interface LessonSkills {
  /** The project's skills now, by name. */
  listed(place: Place): Promise<Listed>;
  /** The topics whose folder is in use with exactly what Faber writes for these lessons. */
  reaching(place: Place, lessons: readonly Lesson[]): Promise<ReadonlySet<string>>;
  /** Makes the folders say what the record says. `wanted` reads it, or answers nothing when it cannot be read or saved. */
  write(place: Place, wanted: () => Promise<Map<string, Topic> | undefined>): Promise<void>;
  /** What the skills should be, and the record with the hash of each new text, to be saved before anything is written. */
  plan(lessons: readonly Lesson[]): { topics: Map<string, Topic>; lessons: readonly Lesson[]; changed: boolean };
  /**
   * Takes the approval of a topic's skill away, when it is one Faber gave. A change to the record never waits for the folder
   * to follow: Faber closing in between leaves nothing in use. A skill of that name the person turned on keeps theirs.
   */
  revoke(project: string, lessons: readonly Lesson[], topic: string): Promise<void>;
}

export function lessonSkills(s: Services, files: ProjectSkillFiles): LessonSkills {
  const store = trusted(s);
  const listed: LessonSkills['listed'] = async ({ id, path }) => {
    const { skills: found } = await files.list(path, await store.keptSkills(id));
    return new Map(found.map((skill) => [skill.name, skill]));
  };
  const hashOf = ({ name, description, text }: LessonSkill): string => files.writtenHash(name, description, text);
  const revokeWrote = async (project: string, name: string, wrote: ReadonlySet<string>): Promise<void> => {
    const hashes = (await store.keptSkills(project))[name] ?? [];
    if (hashes.some((hash) => wrote.has(hash))) await store.revokeSkill(project, name);
  };

  /** Writes one skill and approves that text alone: an earlier one, put back as it was, does not load. */
  const writeSkill = async (place: Place, { name, description, text }: LessonSkill): Promise<void> => {
    const hash = await files.write(place.path, name, description, text);
    await store.revokeSkill(place.id, name);
    await store.keepSkill(place.id, name, hash);
  };

  const putRight = async (place: Place, name: string, topic: Topic, now: ProjectSkill | undefined): Promise<void> => {
    const ours = wroteThis(topic, now?.revision);
    // In use and not a text of this record: a skill the person turned on. In use with the text of now: done.
    if (now?.state === 'inUse' && (!ours || now.revision === topic.skill?.hash)) return;
    // Only an approval Faber gave: a skill the person turned on and changed since keeps theirs. While it cannot be taken
    // away nothing is removed or written, and the next change tries again.
    await (ours ? store.revokeSkill(place.id, name) : revokeWrote(place.id, name, topic.wrote));
    if (ours) {
      // This record's own text, of now or earlier, wherever it came back from: it goes, if it is still that text now.
      if (!wroteThis(topic, (await listed(place)).get(name)?.revision)) return;
      await files.remove(place.path, name);
    }
    // Only where nothing is: what someone put there meanwhile is theirs.
    if (topic.skill && (await freed(join(rootOf(place.path), name), !ours && now !== undefined))) await writeSkill(place, topic.skill);
  };

  /** Nothing says which topics the record had, or what it wrote: every lessons' skill in use is one of them. */
  const revokeAll = async (place: Place, found: Listed): Promise<void> => {
    for (const { name, state } of found.values()) {
      if (state !== 'inUse' || !name.startsWith(skillName('')) || !(await readsAsLesson(join(rootOf(place.path), name)))) continue;
      await store.revokeSkill(place.id, name);
    }
  };

  return {
    listed,
    async reaching(place, lessons) {
      const found = await listed(place);
      const inPlace = (skill: LessonSkill): boolean => {
        const now = found.get(skill.name);
        return now?.state === 'inUse' && now.revision === hashOf(skill);
      };
      return new Set(skills(lessons).filter(inPlace).map((skill) => skill.name));
    },
    async write(place, wanted) {
      const topics = await wanted();
      const found = await listed(place);
      if (!topics) return revokeAll(place, found);
      for (const [name, topic] of [...topics].filter(([name]) => validName(name)).sort(([a], [b]) => byteOrder(a, b))) {
        await putRight(place, name, topic, found.get(name)).catch((e: unknown) => {
          s.log(`a lesson's skill was not written: ${e instanceof Fail ? e.key : (codeOf(e) ?? 'unexpected')}`);
        });
      }
    },
    plan(before) {
      // A lesson the rules no longer pass (a newer Faber's list, a record written by hand) is off and listed as off: it is in
      // no session, so the list must not call it kept.
      let lessons = before.map((lesson): Lesson => (carried(lesson) && refused(lesson) ? { ...lesson, state: 'off' } : lesson));
      let changed = lessons.some((lesson, n) => lesson !== before[n]);
      const topics = new Map<string, Topic>();
      const topicOf = (name: string): Topic => {
        const topic = topics.get(name) ?? { wrote: new Set() };
        topics.set(name, topic);
        return topic;
      };
      for (const lesson of lessons) for (const hash of lesson.wrote ?? []) topicOf(skillName(lesson.topic)).wrote.add(hash);
      for (const lesson of lessons) topicOf(skillName(lesson.topic));
      for (const skill of skills(lessons)) {
        const topic = topicOf(skill.name);
        const hash = hashOf(skill);
        topic.skill = { ...skill, hash };
        if (topic.wrote.has(hash)) continue;
        topic.wrote.add(hash);
        lessons = lessons.map((lesson) => (skillName(lesson.topic) === skill.name ? rememberWritten(lesson, hash) : lesson));
        changed = true;
      }
      return { topics, lessons, changed };
    },
    revoke: (project, lessons, topic) =>
      revokeWrote(project, skillName(topic), new Set(lessons.filter((lesson) => lesson.topic === topic).flatMap((lesson) => lesson.wrote ?? []))),
  };
}
