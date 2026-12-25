// A project's own skills (`projects/project_skills.ts`) for the Memory screen: the list, the person's on and off, removal,
// and Faber's own writer. Every call reads the folder again, bounded; none is an agent tool, so a skill is never turned on by
// the session that wrote it. What a session gets is decided in `mcp_servers.ts`, when it starts.
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { byteLength } from '../lib/text.ts';
import { list, remove, rootOf, write } from '../projects/project_skills.ts';
import { Fail } from '../shared/failure.ts';
import { skillName } from '../store/lessons.ts';
import type { Store } from '../store/store.ts';
import type { SkillRecords } from '../store/trust.ts';
import { projectOf } from './project_settings.ts';

/** The records of the skills a person approved. */
// contract-request: `keptSkills`, `keepSkill` and `revokeSkill` of src/store/trust.ts on the contract's `Store`.
export const approvals = ({ store }: Pick<Services, 'store'>): Pick<Store, 'keptSkills' | 'keepSkill' | 'revokeSkill'> => store as Store;

/** The lessons a skill is written from (`engine/lessons.ts` of the lane memory), whose writer works one project at a time. */
// contract-request: the port `memory`; until then a lesson's skill cannot be switched or removed here, and says so.
export interface LessonSkills {
  skillTurn<T>(project: string, work: () => Promise<T>): Promise<T>;
  offWithSkill(project: string, name: string): Promise<void>;
  skillStaysOff(project: string, name: string, revision?: string): Promise<boolean>;
}
const isLesson = (name: string): boolean => name.startsWith(skillName(''));
const NO_LESSONS: LessonSkills = {
  skillTurn: (_, work) => work(),
  async offWithSkill(_, name) {
    if (isLesson(name)) throw new Fail('error.host.notPorted', 'lessons.offWithSkill');
  },
  skillStaysOff: async (_, name) => isLesson(name),
};

const refused = (): Fail => new Fail('error.skills.refused');
/** A name the record can hold: the folder of a listed skill, or one already gone. Never a path. */
const checkPlain = (name: string): void => {
  if (name === '' || byteLength(name) > 255 || name.startsWith('.') || /[/\\\p{Cc}]/u.test(name)) throw refused();
};

export interface ProjectSkills {
  kept(project: string | undefined): Promise<SkillRecords>;
  /** Faber writes a skill into the project and records what it wrote, so the AIs get it from the next start. Not a command and
   * not an agent tool. A folder Faber did not write, or one changed since, is the person's to decide on: never replaced. */
  write(project: string, name: string, description: string, text: string): Promise<void>;
  readonly handlers: Pick<HandlersOf<'tools'>, 'project_skills' | 'set_project_skill' | 'remove_project_skill'>;
}

export function projectSkills(s: Services, lessons: LessonSkills = NO_LESSONS): ProjectSkills {
  const store = approvals(s);
  const kept = async (project: string | undefined): Promise<SkillRecords> => (project === undefined ? {} : store.keptSkills(project));

  /** On records the skill's files as they are, and only while they are still the ones the person decided from (`revision`). */
  const turnOn = async (project: string, name: string, revision: string | null | undefined): Promise<void> => {
    const { path } = projectOf(s, project);
    // Faber writes a lesson's skill from its record. The bytes in the folder are never what is approved for it.
    if (await lessons.skillStaysOff(project, name, revision ?? undefined)) throw new Fail('error.skills.lesson');
    // Listed as a recorded skill is, first, so a folder with more than the list holds can still be turned on.
    const skill = (await list(path, { [name]: [] })).skills.find((one) => one.name === name);
    if (!skill) throw new Fail('error.skills.changed');
    if (skill.revision === undefined) throw refused();
    if (revision !== skill.revision) throw new Fail('error.skills.changed');
    // Under a lesson's name the person's yes is for this text alone: an earlier one put back later does not load on it.
    if (isLesson(name)) await store.revokeSkill(project, name);
    await store.keepSkill(project, name, skill.revision);
  };
  /** A lesson's skill follows its lessons: they go off in the record first, one at a time with the writer of the lessons'
   * skills. When that cannot be saved nothing has changed, and the person is told. */
  const turnOff = async (project: string, name: string): Promise<void> => {
    await lessons.offWithSkill(project, name);
    await store.revokeSkill(project, name);
  };
  return {
    kept,
    write: (project, name, description, text) =>
      lessons.skillTurn(project, async () => {
        const { path } = projectOf(s, project);
        checkPlain(name);
        const listed = (await list(path, await kept(project))).skills.find((one) => one.name === name);
        const theirs = listed ? listed.state !== 'inUse' : await lstat(join(rootOf(path), name)).then(() => true, () => false);
        if (theirs) throw refused();
        const hash = await write(path, name, description, text);
        // An earlier text of this skill is approved no longer, so a file put back as it was does not load.
        await store.revokeSkill(project, name);
        await store.keepSkill(project, name, hash);
      }),
    handlers: {
      project_skills: async ({ projectId }) => list(projectOf(s, projectId).path, await kept(projectId)),
      async set_project_skill({ projectId, name, on, revision }) {
        projectOf(s, projectId);
        checkPlain(name);
        await (on ? turnOn(projectId, name, revision) : lessons.skillTurn(projectId, () => turnOff(projectId, name)));
      },
      async remove_project_skill({ projectId, name }) {
        const { path } = projectOf(s, projectId);
        checkPlain(name);
        await lessons.skillTurn(projectId, async () => {
          // The record goes first: a removal that fails leaves a skill that is not in use.
          await turnOff(projectId, name);
          await remove(path, name);
        });
      },
    },
  };
}
