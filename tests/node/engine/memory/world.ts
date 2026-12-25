// The memory module on a real store and the real conversations, in a folder of its own. The turns, the models and the
// project's skill folders are stand-ins: no process starts and nothing leaves the PC.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import type { CommandArgs, CommandResult, CommandsOf } from '../../../../src/contract/commands.ts';
import type { Handler } from '../../../../src/contract/handlers.ts';
import type { Services, SideQuestion } from '../../../../src/contract/ports.ts';
import { buildModules } from '../../../../src/engine/build.ts';
import { conversations } from '../../../../src/engine/conversations.ts';
import type { Lessons } from '../../../../src/engine/lessons.ts';
import { buildMemory } from '../../../../src/engine/memory.ts';
import type { ProjectSkillFiles } from '../../../../src/engine/memory/trusted.ts';
import { eventBus } from '../../../../src/lib/bus.ts';
import { testClock } from '../../../../src/lib/clock.ts';
import { newId } from '../../../../src/lib/ids.ts';
import type { EngineNews } from '../../../../src/contract/news.ts';
import { hostStore } from '../../../../src/host/store.ts';
import { workers } from '../../../../src/lib/workers.ts';
import type { LessonList } from '../../../../src/shared/engine.ts';
import type { Conversation, EndKind, LessonNote, Message, ToolUse, WrapUp } from '../../../../src/shared/model.ts';
import type { ProjectSkillState } from '../../../../src/shared/projects.ts';
import type { Lesson } from '../../../../src/shared/store.ts';
import type { Store } from '../../../../src/store/store.ts';
import { SKILL_NOTE } from '../../../../src/store/lessons.ts';
import { temporaryFolder } from '../../temp.ts';

export const PROJECT = 'project';
const skillsOf = (folder: string): string => join(folder, '.agents', 'skills');
const skillText = (name: string, description: string, text: string): string => `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${text}\n`;
const hash = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The skill folders as one SKILL.md each. */
const skillFiles: ProjectSkillFiles = {
  async list(folder, kept) {
    const names = ((): string[] => {
      try {
        return readdirSync(skillsOf(folder));
      } catch {
        return [];
      }
    })();
    const skills = names.map((name) => {
      const text = readFileSync(join(skillsOf(folder), name, 'SKILL.md'), 'utf8');
      const revision = hash(text);
      const hashes = kept[name] ?? [];
      const state: ProjectSkillState = hashes.includes(revision) ? 'inUse' : hashes.length === 0 ? 'off' : 'changed';
      return { name, description: /^description: (.*)$/m.exec(text)?.[1] ?? '', state, revision };
    });
    return { skills, cost: 0, target: 0, limited: false };
  },
  writtenHash: (name, description, text) => hash(skillText(name, description, text)),
  async write(folder, name, description, text) {
    mkdirSync(join(skillsOf(folder), name), { recursive: true });
    writeFileSync(join(skillsOf(folder), name, 'SKILL.md'), skillText(name, description, text));
    return hash(skillText(name, description, text));
  },
  async remove(folder, name) {
    rmSync(join(skillsOf(folder), name), { recursive: true });
  },
};

const DONE: WrapUp = { recap: 'The parser parses.', done: true, outcome: 'done' };
export const tool = (name: string, input: unknown, ok = true): ToolUse => ({ id: `t${name}${JSON.stringify(input)}`, name, input, ok });
export type Ran = readonly (readonly [command: string, passed: boolean])[];

export interface World {
  readonly dataDir: string;
  readonly folder: string;
  readonly services: Services;
  readonly store: Store;
  readonly lessons: Lessons;
  /** Asks one of the module's commands, as the screen does. */
  readonly run: <N extends CommandsOf<'memory'>>(name: N, args: CommandArgs[N]) => Promise<CommandResult[N]>;
  readonly tools: NonNullable<ReturnType<typeof buildMemory>['module']['tools']>;
  /** The questions asked so far. */
  readonly asked: SideQuestion[];
  readonly shown: string[];
  readonly logged: string[];
  /** What the model says from here on. */
  answer(text: string | null | ((question: SideQuestion) => Promise<string | null>)): void;
  /** What the world is like; a test changes it. */
  readonly now: { off: Set<string>; vendors: readonly ('claude' | 'codex' | 'gemini')[]; whyNot: string | null; current: Set<string> };
  /** A project request that edited a source file, ran `checks` in order and concluded done. */
  finished(asked: string, checks: Ran, more?: { tools?: ToolUse[]; reply?: Partial<Message>; conversation?: Partial<Conversation> }): string;
  /** The turn's end, with everything it leads to. */
  end(conversation: string, kind?: EndKind | null): Promise<void>;
  note(conversation: string): LessonNote | undefined;
  list(): Promise<LessonList>;
  /** What a new session would get of the lessons: the text of every lessons' skill in use. */
  carried(): Promise<string>;
  skillFile(name: string): string;
  skillState(name: string): Promise<ProjectSkillState | undefined>;
  closed(): Promise<void>;
  /** Faber closed and opened again on the same folders. */
  restarted(change?: (lessons: readonly Lesson[]) => readonly Lesson[]): Promise<World>;
}

const pool = workers();
after(() => pool.close());

async function open(dataDir: string, folder: string, files: ProjectSkillFiles | undefined): Promise<World> {
  const store = (await hostStore(dataDir, pool)) as unknown as Store;
  await store.search.start();
  const now: World['now'] = { off: new Set(), vendors: ['claude'], whyNot: null, current: new Set() };
  const asked: SideQuestion[] = [];
  const shown: string[] = [];
  const logged: string[] = [];
  let said: (question: SideQuestion) => Promise<string | null> = async () => 'none';
  const log = (line: string): void => void logged.push(line);
  const project = { id: PROJECT, name: 'Site', path: folder };
  let built: ReturnType<typeof buildMemory> | undefined;
  const world = {
    dataDir, chatDir: join(dataDir, 'chats'), test: true, version: '1', clock: testClock(1_800_000_000_000), newId, store, log, tell: () => {},
    switches: { automatic: (name: string) => !now.off.has(name), off: () => false },
    news: eventBus<EngineNews>((name, e) => log(`${name}: ${String(e)}`)),
  };
  const { services } = buildModules(
    world as Partial<Services>,
    {
      conversations,
      projects: () => ({ port: { get: (id: string) => (id === PROJECT ? project : undefined), folder: async () => folder } as never }),
      turns: () => ({ port: { current: (id: string) => (now.current.has(id) ? { conversation: id } : undefined), show: (id: string) => void shown.push(id), running: () => [], busy: () => false } as never }),
      sessions: () => ({ port: { retire: () => {}, ask: async (question: SideQuestion) => {
        asked.push(question);
        return said(question);
      } } as never }),
      routing: () => ({ port: { vendors: () => now.vendors, whyNot: () => now.whyNot } as never }),
    },
    [(s) => (built = buildMemory(s, files)).module],
  );
  const { lessons, module } = built as ReturnType<typeof buildMemory>;
  const { conversations: records } = services;
  const handlers = module.handlers ?? {};
  const listed = async (): Promise<{ name: string; state: ProjectSkillState }[]> => (await skillFiles.list(folder, await store.keptSkills(PROJECT))).skills;
  const skillFile = (name: string): string => join(skillsOf(folder), name, 'SKILL.md');
  return {
    dataDir, folder, services, store, lessons, run: async (name, args) => (handlers[name] as Handler<typeof name>)(args, { outside: false, checkRevoked: () => {} }), tools: module.tools ?? {}, asked, shown, logged, now, skillFile,
    answer: (next) => {
      said = typeof next === 'function' ? next : async () => next;
    },
    finished(text, checks, { tools = [], reply = {}, conversation = {} } = {}) {
      const at = services.clock.now();
      return records.create({
        area: 'project', projectId: PROJECT, ...conversation,
        messages: [
          { id: 'asked', role: 'user', text, at },
          {
            id: 'answer', role: 'assistant', text: 'Fixed the parser.', at, status: 'done', wrapUp: DONE,
            tools: [tool('Edit', { file_path: join(folder, 'src/parser.ts') }), ...checks.map(([command, passed]) => tool('Bash', { command }, passed)), ...tools],
            ...reply,
          },
        ],
      }).id;
    },
    async end(id, kind = 'done') {
      await lessons.afterWork(id, kind);
      await lessons.settled();
    },
    note: (id) => records.get(id)?.messages.at(-1)?.lesson,
    list: () => lessons.list(PROJECT),
    async carried() {
      await lessons.settled();
      const inUse = (await listed()).filter(({ name, state }) => state === 'inUse' && name.startsWith('learned-'));
      return inUse.map(({ name }) => readFileSync(skillFile(name), 'utf8')).filter((text) => text.includes(SKILL_NOTE)).join('');
    },
    skillState: async (name) => (await listed()).find((skill) => skill.name === name)?.state,
    closed: async () => module.stop?.(),
    async restarted(change) {
      await module.stop?.();
      if (change) await store.lessons.change(PROJECT, change);
      return open(dataDir, folder, files);
    },
  };
}

export async function memoryWorld(files: ProjectSkillFiles | null = skillFiles): Promise<World> {
  const root = temporaryFolder('memory');
  const [dataDir, folder] = [join(root, 'data'), join(root, 'site')];
  for (const made of [dataDir, join(folder, 'src')]) mkdirSync(made, { recursive: true });
  writeFileSync(join(folder, 'src/parser.ts'), 'export {}\n');
  const world = await open(dataDir, folder, files ?? undefined);
  await world.store.projects.change(() => [{ id: PROJECT, name: 'Site', path: folder }]);
  return world;
}
