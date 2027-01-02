// The tools module on the real store in a folder of the test's own, with the modules around it standing in.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import type { EngineNews } from '../../../../src/contract/news.ts';
import type { Conversations, LiveSession, ModuleFactory, Projects, Services, Tools, Turns } from '../../../../src/contract/ports.ts';
import { sessionFrom } from '../../../../src/contract/driver.ts';
import { buildModules, type Engine } from '../../../../src/engine/build.ts';
import { buildTools, type ToolsParts } from '../../../../src/engine/tools.ts';
import { hostStore, type HostStore } from '../../../../src/host/store.ts';
import { eventBus } from '../../../../src/lib/bus.ts';
import { systemClock } from '../../../../src/lib/clock.ts';
import { workers } from '../../../../src/lib/workers.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import type { Conversation, Project, Vendor } from '../../../../src/shared/model.ts';
import type { AppEvent } from '../../../../src/shared/screen.ts';
import { temporaryFolder } from '../../temp.ts';
import { quietSessions } from './quiet.ts';

export interface ToolsBench {
  readonly data: string;
  readonly project: string;
  /** The person's own folder of Claude Code: never the one of whoever runs the tests. */
  readonly setup: string;
  readonly store: HostStore;
  readonly engine: Engine;
  readonly tools: Tools;
  readonly told: AppEvent[];
  readonly records: Map<string, Partial<Conversation>>;
  readonly live: Map<string, LiveSession>;
  /** The reply each conversation works on. */
  readonly working: Map<string, string>;
  /** The replies the screen was told of. */
  readonly shown: string[];
  start(over?: Partial<Parameters<Tools['delivery']>[0]>): ReturnType<Tools['delivery']>;
}

/** A project `p` in its own folder, its conversation `c` and a Chat `chat`. `replaced`: modules in place of the ones that stand in. */
export async function toolsBench(parts: ToolsParts = {}, projects: Partial<Projects> = {}, around: Partial<Services> = {}, replaced: Parameters<typeof buildModules>[1] = {}): Promise<ToolsBench> {
  const base = realpathSync(temporaryFolder('tools'));
  const [data, project] = [join(base, 'data'), join(base, 'project')];
  mkdirSync(data);
  const setup = join(base, 'claude-setup');
  process.env['CLAUDE_CONFIG_DIR'] = setup;
  mkdirSync(join(project, '.git'), { recursive: true });
  const pool = workers();
  const store = await hostStore(data, pool);
  after(() => store.close().finally(() => pool.close()));
  await store.projects.change(() => [{ id: 'p', name: 'P', path: project, separateCopies: true }]);
  const told: AppEvent[] = [];
  const records = new Map<string, Partial<Conversation>>([['c', { id: 'c', area: 'project', projectId: 'p', messages: [] }], ['chat', { id: 'chat', area: 'chat', messages: [] }]]);
  const live = new Map<string, LiveSession>();
  const [working, shown] = [new Map<string, string>(), [] as string[]];
  const conversations: Partial<Conversations> = {
    get: (id) => records.get(id) as Conversation | undefined,
    async open(id) {
      if (!records.has(id)) throw new Fail('error.conversationGone');
      return records.get(id) as Conversation;
    },
    folder: async () => project,
    message(id, message, change) {
      const found = records.get(id)?.messages?.find((m) => m.id === message);
      if (found) change(found);
      return found !== undefined;
    },
  };
  const turns: Partial<Turns> = {
    current: (conversation) => (working.has(conversation) ? { conversation, reply: working.get(conversation)!, sid: 1 } : undefined),
    show: (_, reply) => void shown.push(reply),
  };
  const port: Partial<Projects> = {
    get: (id) => store.projects.now().find((one) => one.id === id),
    async edit(id, change) {
      let made: Project | undefined;
      await store.projects.change((all) => all.map((one) => (one.id === id ? (made = change(one)) : one)));
      if (!made) throw new Fail('error.project.gone');
      return made;
    },
    startCard: async () => ({ text: '```faber-start-card\nfacts\n```', stacks: ['godot'] }),
    neverTouch: async (_, folder) => [join(folder, 'secret')],
    asksToPublish: () => true,
    ...projects,
  };
  const world = {
    dataDir: data,
    installedDataDir: null,
    clock: systemClock,
    newId: () => crypto.randomUUID(),
    store,
    workers: pool,
    news: eventBus<EngineNews>((_, e) => {
      throw e;
    }),
    tell: (event: AppEvent) => void told.push(event),
    log: () => {},
    switches: { automatic: () => true, off: () => false },
    launcher: { cli: (vendor: Vendor) => (vendor === 'gemini' ? undefined : { command: vendor, prefix: [] }) },
    ...around,
  } as unknown as Partial<Services>;
  const standIn = <N extends 'conversations' | 'projects' | 'sessions' | 'turns'>(made: object): ModuleFactory<N> => (() => ({ port: made })) as unknown as ModuleFactory<N>;
  const engine = buildModules(world, {
    conversations: standIn(conversations),
    projects: standIn(port),
    turns: standIn(turns),
    sessions: standIn({ ...quietSessions, live: (id: string) => live.get(id) }),
    tools: (s) => buildTools(s, parts),
    ...replaced,
  });
  return {
    data, project, setup, store, engine, told, records, live, working, shown,
    tools: engine.services.tools,
    start: (over) => engine.services.tools.delivery({ conversation: 'c', vendor: 'claude', permissions: 'dontAsk', folder: project, request: 'hello', helper: 'offers', ...over }),
  };
}

/** A live session that answers what its servers are. */
export const liveCodex = (sid: number, folder: string, servers: readonly { name: string; status?: string }[]): LiveSession => ({
  sid, given: [],
  vendor: 'codex',
  permissions: 'dontAsk',
  runs: 'dontAsk',
  folder,
  retiring: false,
  session: sessionFrom((command) => void (command.kind === 'mcpStatus' && command.reply.send(servers))),
});
