// The memory module on a real store and the real conversations, in a folder of its own. The turns and the models
// are stand-ins: no process starts and nothing leaves the PC.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import type { CommandArgs, CommandResult, CommandsOf } from '../../../../src/contract/commands.ts';
import type { Handler } from '../../../../src/contract/handlers.ts';
import type { Services, SideQuestion } from '../../../../src/contract/ports.ts';
import { buildModules } from '../../../../src/engine/build.ts';
import { conversations } from '../../../../src/engine/conversations.ts';
import { type Lessons, lessonsOf } from '../../../../src/engine/lessons.ts';
import { memory } from '../../../../src/engine/memory.ts';
import { tools } from '../../../../src/engine/tools.ts';
import { list as skillList } from '../../../../src/projects/project_skills.ts';
import { eventBus } from '../../../../src/lib/bus.ts';
import { testClock } from '../../../../src/lib/clock.ts';
import { newId } from '../../../../src/lib/ids.ts';
import type { EngineNews } from '../../../../src/contract/news.ts';
import { hostStore } from '../../../../src/host/store.ts';
import { workers } from '../../../../src/lib/workers.ts';
import type { LessonList } from '../../../../src/shared/engine.ts';
import type { Conversation, EndKind, LessonNote, Message, ToolUse, WrapUp } from '../../../../src/shared/model.ts';
import type { AppEvent } from '../../../../src/shared/screen.ts';
import type { ProjectSkillState } from '../../../../src/shared/projects.ts';
import type { Lesson } from '../../../../src/shared/store.ts';
import type { Store } from '../../../../src/store/store.ts';
import { SKILL_NOTE } from '../../../../src/store/lessons.ts';
import { temporaryFolder } from '../../temp.ts';
import { quietSessions } from '../support/quiet.ts';

export const PROJECT = 'project';
const skillsOf = (folder: string): string => join(folder, '.agents', 'skills');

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
  readonly run: <N extends CommandsOf<'memory' | 'tools'>>(name: N, args: CommandArgs[N]) => Promise<CommandResult[N]>;
  /** The questions asked so far. */
  readonly asked: SideQuestion[];
  readonly shown: string[];
  readonly logged: string[];
  /** What everybody was told. */
  readonly told: AppEvent[];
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

async function open(dataDir: string, folder: string): Promise<World> {
  const store = (await hostStore(dataDir, pool)) as unknown as Store;
  await store.search.start();
  const now: World['now'] = { off: new Set(), vendors: ['claude'], whyNot: null, current: new Set() };
  const asked: SideQuestion[] = [];
  const shown: string[] = [];
  const logged: string[] = [];
  const told: AppEvent[] = [];
  let said: (question: SideQuestion) => Promise<string | null> = async () => 'none';
  const log = (line: string): void => void logged.push(line);
  const project = { id: PROJECT, name: 'Site', path: folder };
  const world = {
    dataDir, chatDir: join(dataDir, 'chats'), installedDataDir: null, test: true, version: '1', clock: testClock(1_800_000_000_000), newId, store, workers: pool, log, tell: (event: AppEvent) => void told.push(event),
    switches: { automatic: (name: string) => !now.off.has(name), off: () => false },
    news: eventBus<EngineNews>((name, e) => log(`${name}: ${String(e)}`)),
  };
  const engine = buildModules(
    world as Partial<Services>,
    {
      conversations,
      tools,
      projects: () => ({ port: { get: (id: string) => (id === PROJECT ? project : undefined), folder: async () => folder } as never }),
      turns: () => ({ port: { current: (id: string) => (now.current.has(id) ? { conversation: id } : undefined), show: (id: string) => void shown.push(id), running: () => [], busy: () => false } as never }),
      sessions: () => ({ port: { ...quietSessions, retire: () => {}, ask: async (question: SideQuestion) => {
        asked.push(question);
        return said(question);
      } } as never }),
      routing: () => ({ port: { vendors: () => now.vendors, whyNot: () => now.whyNot, redone: () => {} } as never }),
    },
    [memory],
  );
  const { services, handlers } = engine;
  const lessons = lessonsOf(services);
  const { conversations: records } = services;
  const listed = async (): Promise<{ name: string; state: ProjectSkillState }[]> => (await skillList(folder, await store.keptSkills(PROJECT))).skills;
  const skillFile = (name: string): string => join(skillsOf(folder), name, 'SKILL.md');
  return {
    dataDir, folder, services, store, lessons, run: async (name, args) => (handlers[name] as Handler<typeof name>)(args, { outside: false, checkRevoked: () => {} }), asked, shown, logged, told, now, skillFile,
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
    closed: () => engine.stop(),
    async restarted(change) {
      await engine.stop();
      if (change) await store.lessons.change(PROJECT, change);
      return open(dataDir, folder);
    },
  };
}

export async function memoryWorld(): Promise<World> {
  const root = temporaryFolder('memory');
  const [dataDir, folder] = [join(root, 'data'), join(root, 'site')];
  for (const made of [dataDir, join(folder, 'src')]) mkdirSync(made, { recursive: true });
  writeFileSync(join(folder, 'src/parser.ts'), 'export {}\n');
  const world = await open(dataDir, folder);
  await world.store.projects.change(() => [{ id: PROJECT, name: 'Site', path: folder }]);
  return world;
}
