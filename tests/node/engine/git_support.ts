// The services the git modules use, held in memory: the modules under test are real, their neighbours only remember.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { Conversations, Git, Services, SideQuestion } from '../../../src/contract/ports.ts';
import type { LiveConversation } from '../../../src/contract/state.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { type TestClock, testClock } from '../../../src/lib/clock.ts';
import type { Executor } from '../../../src/projects/project/git.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Message, Project, Settings } from '../../../src/shared/model.ts';
import type { AppEvent } from '../../../src/shared/screen.ts';

export interface World {
  readonly services: Services;
  readonly clock: TestClock;
  readonly records: Map<string, LiveConversation>;
  /** Also on the disk, but not in memory. */
  readonly asleep: Map<string, LiveConversation>;
  readonly projects: Map<string, Project>;
  /** Conversations with a turn, with a session, and those where a rewind works. */
  readonly working: Set<string>;
  readonly live: Set<string>;
  readonly rewinding: Set<string>;
  readonly saved: string[];
  readonly logged: string[];
  readonly told: AppEvent[];
  readonly shown: string[];
  readonly drained: string[];
  readonly questions: SideQuestion[];
  readonly state: { installing: boolean; gitMissing: boolean; settings: Settings; answer: string | null; checking: boolean; helpers: string[] };
}
const gone = (): Fail => new Fail('error.conversationGone');

export const world = (dataDir: string, git: Executor): World => {
  const clock = testClock(1_800_000_000_000);
  const records = new Map<string, LiveConversation>();
  const asleep = new Map<string, LiveConversation>();
  const projects = new Map<string, Project>();
  const [working, live, rewinding] = [new Set<string>(), new Set<string>(), new Set<string>()];
  const w: Omit<World, 'services'> = {
    clock, records, asleep, projects, working, live, rewinding, saved: [], logged: [], told: [], shown: [], drained: [], questions: [],
    state: { installing: false, gitMissing: false, settings: {}, answer: null, checking: false, helpers: [] },
  };
  const change = (id: string, make: (c: LiveConversation) => void): boolean => {
    const record = records.get(id);
    if (record) make(record);
    return record !== undefined;
  };
  const conversations: Partial<Conversations> = {
    get: (id) => records.get(id),
    async open(id) {
      const record = records.get(id) ?? asleep.get(id);
      if (!record) throw gone();
      records.set(id, record);
      return record;
    },
    loaded: () => records.values(),
    hold: (id) => {
      if (!records.has(id)) throw gone();
      return () => {};
    },
    edit: (id, _owner, make) => change(id, (c) => make(c as never)),
    message: (id, message, make) => change(id, (c) => {
      const found = c.messages.find((m) => m.id === message);
      if (found) make(found);
    }),
    tool: (id, call, make) => change(id, (c) => {
      const found = c.messages.flatMap((m) => m.tools ?? []).find((tool) => tool.id === call);
      if (found) make(found);
    }),
    async saved(id) {
      w.saved.push(id);
    },
  };
  const service: Git & Executor = { ...git, missing: () => w.state.gitMissing, run: () => Promise.reject(new Error('run')), asPerson: () => Promise.reject(new Error('asPerson')) };
  const services = {
    dataDir, clock, conversations, git: service,
    newId: (() => { let n = 0; return () => `new-${++n}`; })(),
    news: eventBus<EngineNews>((name, error) => { throw new Error(`${name}: ${String(error)}`); }),
    log: (line: string) => void w.logged.push(line),
    tell: (event: AppEvent) => void w.told.push(event),
    store: { projects: { now: () => [...projects.values()] }, settings: { now: () => w.state.settings } },
    turns: {
      current: (id: string) => (working.has(id) ? { conversation: id, reply: 'r', sid: 1 } : undefined),
      busy: (id: string) => working.has(id), show: (id: string) => void w.shown.push(id), drain: (id: string) => void w.drained.push(id),
    },
    sessions: {
      live: (id: string) => (live.has(id) ? {} : undefined),
      ask: async (question: SideQuestion) => { w.questions.push(question); return w.state.answer; },
    },
    changes: { blocked: (id: string) => rewinding.has(id) },
    checks: { running: () => w.state.checking },
    helpers: { running: () => w.state.helpers },
    tools: { busy: () => w.state.installing },
    projects: {
      get: (id: string) => projects.get(id),
      edit: async (id: string, edit: (project: Project) => Project) => {
        const project = projects.get(id);
        if (!project) throw new Fail('error.project.gone');
        projects.set(id, edit(project));
        return edit(project);
      },
    },
  } as unknown as Services;
  return { ...w, services };
};

export const message = (id: string, role: Message['role'], more: Partial<Message> = {}): Message => ({ id, role, text: 'Fix the login page', at: 1, ...more });
/** A project conversation whose first message was just sent. Its file is on the disk, as after `appendSaved`. */
export const conversation = (w: World, id: string, more: Partial<LiveConversation> = {}): LiveConversation => {
  const record: LiveConversation = {
    id, title: 'Fix the login page', area: 'project', projectId: 'p', sessions: {}, createdAt: 1, updatedAt: w.clock.now(), projectStartPending: true,
    messages: [message(`${id}-u`, 'user'), message(`${id}-a`, 'assistant', { status: 'streaming' })], ...more,
  };
  w.records.set(id, record);
  const folder = join(w.services.dataDir, 'conversations');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${id}.json`), JSON.stringify(record));
  return record;
};
/** The reply ended and nothing runs. */
export const rest = (record: LiveConversation): void => {
  delete record.projectStartPending;
  record.messages = record.messages.map((m) => (m.status === 'streaming' ? { ...m, status: 'done' } : m));
};
