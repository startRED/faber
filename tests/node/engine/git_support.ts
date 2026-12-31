// The services the git modules use, held in memory: the modules under test are real, their neighbours only remember.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { Conversations, Git, Services, SideQuestion } from '../../../src/contract/ports.ts';
import type { LiveConversation } from '../../../src/contract/state.ts';
import type { Snap } from '../../../src/core/budget.ts';
import { followedIn, watched } from '../../../src/core/follow.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { type TestClock, testClock } from '../../../src/lib/clock.ts';
import type { Executor } from '../../../src/projects/project/git.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Message, Project, Settings, Vendor, Wake } from '../../../src/shared/model.ts';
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
  /** Folders whose files a rewind point is reading as it closes. */
  readonly sealing: Set<string>;
  /** Copies read for undo before their first turn. */
  readonly primed: string[];
  readonly saved: string[];
  readonly logged: string[];
  readonly told: AppEvent[];
  readonly shown: string[];
  readonly drained: string[];
  readonly questions: SideQuestion[];
  /** What Faber sent by itself, and what its next one is refused with. */
  readonly wakes: { conversation: string; text: string; wake: Wake }[];
  /** Windows of the subscription and why it may not serve. */
  readonly quota: { windows: Snap['windows']; why: string | null; vendors: Vendor[] };
  readonly state: { refuses: string | null; installing: boolean; gitMissing: boolean; settings: Settings; answer: string | null; checking: boolean; helpers: string[]; folder: string };
}
const gone = (): Fail => new Fail('error.conversationGone');

export const world = (dataDir: string, git: Executor): World => {
  const clock = testClock(1_800_000_000_000);
  const records = new Map<string, LiveConversation>();
  const asleep = new Map<string, LiveConversation>();
  const projects = new Map<string, Project>();
  const [working, live, rewinding, sealing] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>()];
  const primed: string[] = [];
  const w: Omit<World, 'services'> = {
    clock, records, asleep, projects, working, live, rewinding, sealing, primed, saved: [], logged: [], told: [], shown: [], drained: [], questions: [], wakes: [],
    quota: { windows: [], why: null, vendors: ['claude'] },
    state: { refuses: null, installing: false, gitMissing: false, settings: {}, answer: null, checking: false, helpers: [], folder: '' },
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
  const service: Git = { ...git, missing: () => w.state.gitMissing, refresh: () => {}, run: () => Promise.reject(new Error('run')), asPerson: () => Promise.reject(new Error('asPerson')) };
  const services = {
    dataDir, installedDataDir: null, clock, conversations, git: service,
    newId: (() => { let n = 0; return () => `new-${++n}`; })(),
    news: eventBus<EngineNews>((name, error) => { throw new Error(`${name}: ${String(error)}`); }),
    log: (line: string) => void w.logged.push(line),
    tell: (event: AppEvent) => void w.told.push(event),
    store: { projects: { now: () => [...projects.values()] }, settings: { now: () => w.state.settings }, conversations: {
      list: () => [...asleep.values(), ...records.values()].map((c) => ({ id: c.id, area: c.area, updatedAt: c.updatedAt })),
      followsPr: async (id: string) => { const f = followedIn(asleep.get(id))?.follow; return f !== undefined && watched(f.state); },
      read: async (id: string) => (asleep.has(id) ? { conversation: asleep.get(id), version: {} } : null),
    } },
    turns: {
      current: (id: string) => (working.has(id) ? { conversation: id, reply: records.get(id)?.messages.findLast((m) => m.role === 'assistant')?.id ?? '', sid: 1 } : undefined),
      stands: ({ conversation }: { conversation: string }) => working.has(conversation),
      busy: (id: string) => working.has(id), show: (id: string) => void w.shown.push(id), drain: (id: string) => void w.drained.push(id),
      // A turn starts: the message and its reply are in the record, also when the reply failed at once.
      async sendByItself(id: string, text: string, wake: Wake) {
        w.wakes.push({ conversation: id, text, wake });
        await Promise.resolve();
        const n = records.get(id)?.messages.length ?? 0;
        records.get(id)?.messages.push(message(`${id}-${n}`, 'user', { text, wake }), message(`${id}-${n + 1}`, 'assistant', { status: w.state.refuses === null ? 'streaming' : 'error' }));
        if (w.state.refuses !== null) throw new Fail(w.state.refuses);
      },
    },
    routing: {
      vendors: () => w.quota.vendors, codexModels: () => [], whyNot: () => w.quota.why, snap: () => ({ windows: w.quota.windows }),
    },
    sessions: {
      live: (id: string) => (live.has(id) ? { folder: w.state.folder } : undefined),
      background: () => null,
      ask: async (question: SideQuestion) => { w.questions.push(question); return w.state.answer; },
    },
    changes: { blocked: (id: string) => rewinding.has(id), sealingIn: (folder: string) => sealing.has(folder), prime: async (folder: string) => {
      primed.push(folder);
      return folder;
    }, unprime: (folder: string) => void primed.splice(primed.indexOf(folder), 1) },
    checks: { running: () => w.state.checking },
    helpers: { running: () => w.state.helpers },
    tools: { busy: () => w.state.installing },
    projects: {
      paused: (id: string) => projects.get(id)?.paused === true,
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
