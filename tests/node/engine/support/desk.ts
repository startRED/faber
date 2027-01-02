// An engine for the tests of the approvals and the waits: the real `conversations`, `turns`, `approvals` and `waits` over a
// store in memory, a clock the test moves, and sessions that only write down what they are told. No process, no CLI.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { type Delivery, type EngineEvent, type Permissions, sessionFrom, type SessionCommand } from '../../../../src/contract/driver.ts';
import { approvals } from '../../../../src/engine/approvals.ts';
import { buildModules } from '../../../../src/engine/build.ts';
import { conversations } from '../../../../src/engine/conversations.ts';
import { turns } from '../../../../src/engine/turns.ts';
import { waits, type WaitsPlus } from '../../../../src/engine/waits.ts';
import { backgroundWork } from '../../../../src/engine/waits/background.ts';
import { gate, snap, type Snap } from '../../../../src/core/budget.ts';
import { followedIn, watched } from '../../../../src/core/follow.ts';
import type { BackgroundWork, LiveSession, Local, ModuleFactory, PortName, Services } from '../../../../src/contract/ports.ts';
import type { TurnRef } from '../../../../src/contract/state.ts';
import type { EngineNews } from '../../../../src/contract/news.ts';
import type { Handler } from '../../../../src/contract/handlers.ts';
import type { CommandArgs } from '../../../../src/contract/commands.ts';
import { eventBus } from '../../../../src/lib/bus.ts';
import { testClock } from '../../../../src/lib/clock.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import type { Area, Conversation, Message, OwnServer, Permission, Project, Settings, Vendor, WaitPr } from '../../../../src/shared/model.ts';
import type { ModelInstruction } from '../../../../src/shared/store.ts';
import type { AppEvent } from '../../../../src/shared/screen.ts';
import { connectStoreRoots } from '../../../../src/store/permissions.ts';
import { childOnStartOf, summary } from '../../../../src/store/row.ts';
import { standIns } from './modules.ts';
import { quietCopies, quietDrive, quietGoals, quietHelpers, quietSessions, quietSiblings } from './quiet.ts';
import { type Workers, workers } from '../../../../src/lib/workers.ts';
import { stopBeforeRemoval } from '../../temp.ts';

/** Lets everything that is due at once happen. What waits for the real disk may come later: that is for `until`. */
export const settled = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await new Promise((done) => setImmediate(done));
};
/** Waits for something that touches the real disk. */
export const until = async (what: () => unknown): Promise<void> => {
  for (const limit = performance.now() + 60_000; !what() && performance.now() < limit; ) await new Promise((done) => setTimeout(done, 5));
  if (!what()) throw new Error('it never came');
};
export const keyOf = (work: Promise<unknown>): Promise<string> => work.then(() => 'ok', (e: unknown) => (e instanceof Fail ? e.key : String(e)));

/** A project whose skills folder goes deeper than Faber looks: only Claude Code starts there. */
export const uncoveredSkills = (project: string): void => void mkdirSync(join(project, '.agents/skills/deep/1/2/3/4/5/6/7'), { recursive: true });

type Factories = { readonly [N in PortName]?: ModuleFactory<N> };
type Ack = Extract<SessionCommand, { kind: 'answer' }>['ack'];
/** A plan that covers whatever a project's agent does. */
export const covered: Partial<Conversation> = { plan: { at: 1, steps: [], contract: { size: 'risky', newBecause: 'New.', proof: 'The tests.' } } };
/** What a session heard about one request. */
export interface Heard {
  readonly id: string;
  readonly allow: boolean;
  readonly reply?: unknown;
  readonly ack: Ack;
}
/** One thread looks at the folders of every desk of a file, as one does in Faber. Each desk starting its own, kept half a minute
 * after its last look, held 63 of them at once and 2 GB. */
const folders = workers();
const folderWorker: Workers = { run: folders.run, close: async () => {} };

export interface DeskOptions {
  readonly folder: string;
  readonly settings?: Settings;
  readonly vendor?: Vendor;
  readonly replaced?: Factories;
  /** What an earlier run left on the disk. */
  readonly disk?: Map<string, Conversation>;
  readonly files?: Map<string, unknown>;
  readonly start?: number;
  /** What the test brings to the world itself, such as the drivers of the real `sessions`. */
  readonly world?: Partial<Services>;
}

export const openDesk = async ({ folder, settings = {}, vendor = 'claude', replaced = {}, disk = new Map(), files = new Map(), start = 1_000_000, world: more = {} }: DeskOptions) => {
  const at = (name: string): string => {
    mkdirSync(join(folder, name), { recursive: true });
    return realpathSync(join(folder, name));
  };
  const [dataDir, chatDir, project] = [at('data'), at('chats'), at('project')];
  connectStoreRoots({ dataRoots: () => [dataDir], profileDataRoots: () => [], externalDataRoots: () => [] });
  const clock = testClock(start);
  const told: AppEvent[] = [];
  const logged: string[] = [];
  const failing = { saves: false, settings: false };
  const kept = <T>(first: T, fails: () => boolean = () => false) => {
    let now = first;
    return {
      now: () => now,
      async change(change: (now: T) => T): Promise<T> {
        await Promise.resolve();
        const next = change(now);
        if (fails()) throw new Fail('error.store.write');
        return (now = next);
      },
    };
  };
  const projects: Project[] = [{ id: 'p', name: 'Project', path: project, separateCopies: true }];
  /** The saved conversations read whole, by id. */
  const wasRead: string[] = [];
  const store = {
    dataDir,
    settings: kept<Settings>(settings, () => failing.settings),
    projects: kept<readonly Project[]>(projects),
    groups: kept([]),
    ownServers: kept<readonly OwnServer[]>([]),
    localModels: kept({ models: [] }),
    modelInstructions: kept<readonly ModelInstruction[]>([]),
    archive: {
      async childOnStart(id: string) {
        const child = disk.get(id);
        return child?.startedBy ? [child.startedBy, childOnStartOf(child)] : undefined;
      },
    },
    conversations: {
      list: () => [...disk.values()].map(summary),
      startScan: async () => ({ keepGoing: [...disk.values()].filter((c) => c.keepGoing).map((c) => c.id), waitingOn: [...disk.values()].filter((c) => c.waitingOn).map((c) => c.id) }),
      keepList: async () => {},
      exists: (id: string) => disk.has(id),
      read: async (id: string) => (wasRead.push(id), disk.has(id) ? { conversation: structuredClone(disk.get(id)), version: { length: 0, modifiedNs: 0n } } : null),
      head: async (id: string) => (wasRead.push(id), structuredClone(disk.get(id)) ?? null),
      async projectHistoryRecord(id: string, project: string) {
        const complete = structuredClone(disk.get(id));
        return complete?.projectId === project ? { history: { complete }, version: { length: 0, modifiedNs: 0n } } : null;
      },
      async page(id: string, start: number, limit: number) {
        const all = disk.get(id)?.messages;
        if (!all) return null;
        const from = start < 0 ? Math.max(0, all.length + start) : Math.min(start, all.length);
        return { messages: structuredClone(all.slice(from, from + limit)), start: from, total: all.length, version: { length: 0, modifiedNs: 0n } };
      },
      current: async () => true,
      async write(c: Conversation) {
        const copy = JSON.parse(JSON.stringify(c)) as Conversation;
        if (failing.saves) throw new Fail('error.chat.saveFailed');
        // Only memory has these.
        for (const name of ['stopped', 'compacting', 'sendAfterStop', 'commands', 'reported']) delete (copy as unknown as Record<string, unknown>)[name];
        disk.set(c.id, copy);
      },
      remove: async (id: string) => void disk.delete(id),
      temporaryIds: async () => [],
      followsPr: async (id: string) => { const f = followedIn(disk.get(id))?.follow; return f !== undefined && watched(f.state); },
      branches: () => [...disk.values()].flatMap((c): [string, string][] => (c.branchOf ? [[c.id, c.branchOf.conversationId]] : [])),
    },
    readJson: async (name: string) => structuredClone(files.get(name)),
    writeJson: async (name: string, value: unknown) => void files.set(name, structuredClone(value)),
    settled: async () => {},
  };

  // ---- Sessions that only listen ----
  const heard: Heard[] = [];
  const commands: { readonly sid: number; readonly command: SessionCommand }[] = [];
  /** What each answer gets. Undefined leaves it waiting. */
  const script: { delivery: Delivery | undefined | ((id: string) => Delivery | undefined); report: Delivery | undefined } = { delivery: 'delivered', report: 'delivered' };
  const live = new Map<string, LiveSession>();
  let sid = 0;
  const mode: { now?: Permissions } = {};
  const open = (s: Services, id: string): LiveSession => {
    sid += 1;
    const mine = sid;
    const session = sessionFrom((command) => {
      commands.push({ sid: mine, command });
      if (command.kind === 'helperReply' && script.report) command.ack?.send(script.report);
      if (command.kind !== 'answer') return;
      heard.push({ id: command.requestId, allow: command.allow, ...(command.reply === undefined ? {} : { reply: command.reply }), ack: command.ack });
      const delivery = typeof script.delivery === 'function' ? script.delivery(command.requestId) : script.delivery;
      if (delivery) command.ack.send(delivery);
    });
    const permissions = mode.now ?? s.approvals.mode(id);
    const opened: LiveSession = { sid: mine, vendor, permissions, runs: permissions, folder: s.conversations.get(id)?.area === 'project' ? project : join(chatDir, id), session, given: [], retiring: false };
    live.set(id, opened);
    return opened;
  };
  const retired: string[] = [];
  const stopped: string[] = [];
  const loose: string[] = [];
  /** What the accounts say, the work left running, and what others were told: a test changes it between two steps. */
  const around = {
    vendors: [vendor] as Vendor[],
    snaps: {} as Partial<Record<Vendor, Snap>>,
    work: new Map<string, BackgroundWork>(),
    helpers: new Map<string, string[]>(),
    automatic: new Set<string>(),
    capped: false,
    checkingGoal: false,
    /** What the conversation's pull request showed when last read, and what its watcher was told of the waits. */
    pr: undefined as WaitPr | undefined,
    prWaits: [] as string[],
    reports: [] as string[],
    /** The project each automatic pick was asked for. */
    askedFor: [] as (string | undefined)[],
  };
  let background: ReturnType<typeof backgroundWork> | undefined;
  const world = {
    dataDir, chatDir, installedDataDir: null, test: true, version: '0', clock, store,
    newId: (() => {
      // Never one an earlier run gave.
      let n = Math.max(disk.size * 1000, ...[...JSON.stringify([...disk.values()]).matchAll(/"id-(\d+)"/g)].map((found) => Number(found[1])));
      return () => `id-${(n += 1)}`;
    })(),
    launcher: { cli: () => ({ command: 'none', prefix: [] }), refresh: async () => {} },
    tell: (event: AppEvent) => void told.push(event),
    news: eventBus<EngineNews>((name, e) => logged.push(`${name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)),
    log: (line: string) => void logged.push(line),
    switches: { automatic: (name: string) => around.automatic.has(name), off: () => false },
    folderWorker,
    ...more,
  };
  const engine = buildModules(world as unknown as Partial<Services>, {
    ...standIns,
    tools: () => ({ port: { busy: () => false } as never }),
    conversations,
    // `sendQueued` is inside `turns` already; its port does not have it yet.
    turns: (s) => {
      const built = turns(s);
      const sendQueued = (id: string, turnId: string): Promise<unknown> => Promise.resolve(built.handlers?.send_queued?.({ id, turnId, cut: false }, { outside: false, checkRevoked: () => {} }));
      return { ...built, port: Object.assign(built.port, { sendQueued }) };
    },
    approvals,
    waits,
    // As the real one: it hears each end of a turn, and says nothing while the conversation has more to do.
    siblings: (s) => {
      const report = (id: string): void => void (s.conversations.get(id)?.keepGoing || s.turns.current(id) || around.reports.push(id));
      s.news.on('turnEnded', ({ conversation }) => report(conversation));
      return { port: { ...quietSiblings, report } };
    },
    copies: () => ({ port: { ...quietCopies } }),
    goals: () => ({ port: { ...quietGoals, outOfMoney: () => around.capped, goalRunning: () => around.checkingGoal } }),
    // No local model at work; `install_gate` asks.
    local: () => ({ port: { working: () => false, environment: () => [], status: () => undefined } as unknown as Local }),
    pulls: () => ({ port: { followed: () => null, look: () => {}, waitPr: () => around.pr, waitStarted: (id) => void around.prWaits.push(`started ${id}`), waitRestored: (id) => void around.prWaits.push(`restored ${id}`) } }),
    sessions: (s) => ({
      port: {
        ...quietSessions,
        live: (id) => live.get(id),
        start: async (id) => ({ live: live.get(id) ?? open(s, id), fresh: false }),
        retire(id) {
          if (live.delete(id)) retired.push(id);
        },
        background: (id) => around.work.get(id) ?? background?.work(id) ?? null,
      },
    }),
    // The stand-in knows only the CLIs an account can have.
    routing: (s) => {
      const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
      const free = snap({ billing: 'subscription' });
      const whyNot = (vendor: Vendor): string | null => {
        const why = vendor === 'local' ? null : gate(around.snaps[vendor] ?? free, null, { userTurn: { byHand: false } }, false, clock.now() / 1000);
        return why === null ? null : why === 'billing' ? 'error.billedPerUse' : 'error.quotaOut';
      };
      return { port: { ...port, vendors: () => around.vendors, snap: (v) => around.snaps[v] ?? free, whyNot, fallback(choice, _area, project) {
        around.askedFor.push(project);
        // As the real one: a project that asks before it publishes leaves this AI out of Auto.
        const guarded = project !== undefined && (s.store.projects.now().find((p) => p.id === project)?.limits?.requirePublishApproval ?? false);
        const picked = choice.vendor === 'auto' ? around.vendors.find((v) => v !== 'gemini' || !guarded) : vendor;
        if (!picked) throw new Fail('error.noSubscription');
        return { vendor: picked, model: null, effort: 'medium', reason: 'reason.chosen', pace: null };
      } } };
    },
    helpers: () => ({ port: { ...quietHelpers, running: (id) => around.helpers.get(id) ?? [], stop: (id) => void stopped.push(id), close: (id) => void stopped.push(id), stopLooser: (web) => void loose.push(web), workers: (id) => around.helpers.get(id)?.length ?? 0 } }),
    projects: (s) => ({
      port: {
        ...quietDrive,
        get: (id) => s.store.projects.now().find((p) => p.id === id),
        async edit(id, change) {
          await s.store.projects.change((all) => all.map((p) => (p.id === id ? change(p) : p)));
          s.news.say('projects', { project: id });
          return s.store.projects.now().find((p) => p.id === id) as Project;
        },
        folder: async () => project,
        openFolder: async () => s.store.projects.now()[0] as Project,
        workIn: () => {},
        whyRefused: () => null,
        paused: (id) => s.store.projects.now().find((p) => p.id === id)?.paused ?? false,
        asksToPublish: (id) => s.store.projects.now().find((p) => p.id === id)?.limits?.requirePublishApproval ?? false,
        startCard: async () => ({ stacks: [] }),
        neverTouch: async () => [],
        changing: async () => () => {},
        rulesFile: async () => {},
      },
    }),
    ...replaced,
  });
  const s = engine.services;
  background = backgroundWork(s);
  await engine.start();

  const call = <N extends keyof CommandArgs>(name: N, args: CommandArgs[N]): Promise<unknown> => {
    const handler = engine.handlers[name] as Handler<N> | undefined;
    if (!handler) throw new Error(`nobody answers ${name}`);
    return Promise.resolve().then(() => handler(args, { outside: false, checkRevoked: () => {} }));
  };
  stopBeforeRemoval(realpathSync(folder), () => {
    // After the test nobody advances the clock for a full disk's shutdown retries.
    failing.saves = false;
    return engine.stop();
  });
  const lastOf = (id: string): Readonly<Message> => s.conversations.get(id)?.messages.at(-1) as Message;
  return {
    s, engine, around, clock, told, logged, failing, disk, files, heard, commands, script, live, mode, retired, stopped, loose, project, dataDir, call, lastOf,
    approvals: s.approvals,
    waits: s.waits as WaitsPlus,
    wasRead,
    /** What the live sessions leave running, as `sessions` hears it. */
    background,
    /** A conversation whose turn runs now. */
    async working(area: Area = 'chat', more: Partial<Conversation> = {}): Promise<{ id: string; turn: TurnRef }> {
      const { id } = s.conversations.create({ area, ...(area === 'project' ? { projectId: 'p' } : {}), choice: { vendor }, ...more });
      await s.turns.sendByItself(id, 'Do the work.', { why: 'wake.asked' });
      // Auto picks the model after the message is saved.
      await settled();
      return { id, turn: s.turns.current(id) as TurnRef };
    },
    /** What the session of this conversation says now. */
    says(id: string, event: EngineEvent, from = live.get(id)?.sid ?? 0): void {
      s.turns.heard(id, from, event);
    },
    /** The CLI asks, and it was decided. */
    async asks(id: string, requestId: string, tool: string, input: unknown = {}): Promise<void> {
      const before = heard.length;
      s.turns.heard(id, live.get(id)?.sid ?? 0, { type: 'permission', requestId, tool, input });
      await settled();
      // The folder of the conversation is looked at on the real disk: it is over when the request has a new answer or a card.
      const decided = (): boolean => heard.length > before || (s.conversations.get(id)?.messages.some((m) => m.permissions?.some((p) => p.requestId === requestId)) ?? false);
      await until(decided);
      await settled();
    },
    done(id: string, ok = true, from = live.get(id)?.sid ?? 0): void {
      s.turns.heard(id, from, { type: 'done', ok, reason: ok ? '' : 'interrupted', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
    },
    waiting: (id: string, reply = lastOf(id).id): readonly string[] => (s.conversations.get(id)?.messages.find((m) => m.id === reply)?.permissions ?? []).map((p) => p.requestId),
    card: (id: string, request: string): Permission | undefined => s.conversations.get(id)?.messages.flatMap((m) => m.permissions ?? []).find((p) => p.requestId === request),
    /** The answers the CLI got, as `id:yes` and `id:no`. */
    answers: (): readonly string[] => heard.map((h) => `${h.id}:${h.allow ? 'yes' : 'no'}`),
  };
};
export type Desk = Awaited<ReturnType<typeof openDesk>>;
