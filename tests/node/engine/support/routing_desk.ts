// The real routing over a ledger in memory, with two or three accounts whose state the test sets, and conversations that only
// hold what the test wrote. No process, no CLI, no disk.
import { testClock } from '../../../../src/lib/clock.ts';
import { eventBus } from '../../../../src/lib/bus.ts';
import type { EngineNews } from '../../../../src/contract/news.ts';
import type { Dispatch, Finished, Services, SideQuestion } from '../../../../src/contract/ports.ts';
import type { EngineEvent } from '../../../../src/contract/driver.ts';
import { PROFILES } from '../../../../src/core/route.ts';
import type { ModelInfo } from '../../../../src/shared/engine.ts';
import type { Conversation, Message, Project, Settings, Vendor } from '../../../../src/shared/model.ts';
import type { AppEvent } from '../../../../src/shared/screen.ts';
import type { AutoLearned, Ledger } from '../../../../src/shared/store.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import { newLedger } from '../../../../src/store/ledger.ts';
import { fakeProcess } from './fake_process.ts';
import { routingWith } from '../../../../src/engine/routing.ts';
import { quietChanges, quietWaits } from './quiet.ts';

export const DAY = 86_400;
/** Unix seconds. */
export const NOW = 1_791_620_000;

export const CODEX: readonly ModelInfo[] = [...new Set(PROFILES.filter((p) => p.vendor === 'codex').map((p) => p.model))].map((id, i) => ({ id, label: id, isDefault: i === 0 }));

export interface RoutingDeskOptions {
  /** For a test where the routing writes a folder; else nothing does. */
  readonly dataDir?: string;
  readonly installed?: readonly Vendor[];
  readonly settings?: Settings;
  readonly projects?: readonly Project[];
  readonly env?: readonly [string, string][];
  readonly ledger?: Ledger;
  /** The ledger's file is damaged, or its copy is still kept. */
  readonly damaged?: boolean;
  /** What any other run of a CLI prints. */
  readonly prints?: (args: readonly string[]) => string | Promise<string>;
  /** What a CLI answers, line by line, to each message written to it; without it none starts. */
  readonly answers?: (message: unknown) => readonly unknown[];
  /** What Codex says of its account when asked. */
  /** What Codex tells of its account with its models. */
  readonly codexSays?: readonly EngineEvent[];
  readonly codexAccount?: () => Promise<readonly EngineEvent[]>;
  /** What `claude auth status` prints. */
  readonly status?: string;
  readonly codexModels?: readonly ModelInfo[] | (() => Promise<readonly ModelInfo[]>);
}
const SUBSCRIBED = JSON.stringify({ loggedIn: true, subscriptionType: 'max', authMethod: 'claude.ai', email: 'somebody@example.com' });

/** Lets what only waits on memory run. What reads the disk is waited for with `until`. */
export const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await new Promise((done) => setImmediate(done));
};
export const until = async (what: string, done: () => boolean): Promise<void> => {
  const limit = performance.now() + 10_000;
  while (!done()) {
    if (performance.now() > limit) throw new Error(`it never came: ${what}`);
    await new Promise((later) => setTimeout(later, 2));
  }
};

export const routingDesk = async (options: RoutingDeskOptions = {}) => {
  const { installed = ['claude', 'codex'], settings = {}, projects = [], env = [], ledger = newLedger(), status = SUBSCRIBED, codexModels = CODEX } = options;
  const clock = testClock(NOW * 1000);
  const records = new Map<string, Conversation & { stopped?: boolean }>();
  const live = new Map<string, { sid: number; vendor: Vendor; model?: string; effort?: string; retiring?: boolean }>();
  const wrote: string[] = [];
  /** Conversations that went on with nobody there. */
  const unattended: string[] = [];
  const titles: string[] = [];
  const sent: { id: string; text: string; why: string }[] = [];
  const watching = { project: null as string | null, reviewed: [] as string[] };
  /** The projects whose folder was asked for, at once and before anything is read there. */
  const folders: string[] = [];
  const off = new Set<string>();
  const running = new Map<string, { conversation: string; reply: string; sid: number }>();
  const background = new Map<string, { commands: number; agents: number; label: string; since: number }>();
  const told: AppEvent[] = [];
  const logged: string[] = [];
  const heard: { id: string; event: EngineEvent }[] = [];
  const retired: string[] = [];
  const asked: SideQuestion[] = [];
  const ran: { args: readonly string[]; env: unknown }[] = [];
  const answers: { ask: (question: SideQuestion) => Promise<string | null>; start: () => Promise<void> } = { ask: async () => null, start: async () => {} };
  const dispatched: Dispatch[] = [];
  const opened: { args: readonly string[]; wrote: readonly unknown[]; killed: () => boolean }[] = [];
  const moves = { left: 4, switched: 0, outOfMoney: false };
  const saves = { ledger: 0, fails: false };
  /** Whether git is on this PC, and what the last look for it found. */
  const git = { installed: true, seen: true };
  const disk = { ledger, learned: { kinds: {} } as AutoLearned, damaged: options.damaged ?? false };
  const kept = <N extends 'ledger' | 'learned'>(name: N) => ({
    now: () => disk[name],
    forSpending: async () => (disk.damaged ? Promise.reject(new Fail('error.store.corrupt')) : disk[name]),
    async change(change: (now: (typeof disk)[N]) => (typeof disk)[N]) {
      const next = change(disk[name]);
      await Promise.resolve();
      if (saves.fails) throw new Error('the disk is full');
      if (next !== disk[name] && name === 'ledger') saves.ledger += 1;
      return (disk[name] = next);
    },
  });
  const services = {
    dataDir: options.dataDir ?? 'data', installedDataDir: null, clock, logged,
    log: (line: string) => void logged.push(line),
    tell: (event: AppEvent) => void told.push(event),
    news: eventBus<EngineNews>((name, e) => logged.push(`${name}: ${String(e)}`)),
    launcher: {
      cli: (vendor: Vendor) => (installed.includes(vendor) ? { command: `${vendor}.exe`, prefix: ['cli.js'] } : undefined),
      async open({ args }: { args: readonly string[] }) {
        if (!options.answers) throw new Error('no process in this test');
        const process = fakeProcess(options.answers);
        opened.push({ args, wrote: process.wrote, killed: process.killed });
        return { process };
      },
    },
    projects: { folder: async (id: string) => (folders.push(id), projects.find((p) => p.id === id)?.path ?? Promise.reject(new Error('no such project'))) },
    programs: {
      async run(program: { args: readonly string[]; env?: unknown }): Promise<Finished> {
        ran.push({ args: program.args, env: program.env });
        const out = program.args.includes('auth') ? status : await (options.prints?.(program.args) ?? 'nothing');
        return { code: 0, stdout: new TextEncoder().encode(out), stderr: new Uint8Array(), cut: false };
      },
    },
    drivers: { codex: { models: async (account?: (events: readonly EngineEvent[]) => void) => (account?.(options.codexSays ?? []), typeof codexModels === 'function' ? codexModels() : codexModels), ...(options.codexAccount ? { readAccount: options.codexAccount } : {}) } },
    switches: { automatic: () => true, off: (part: string) => off.has(part) },
    git: { missing: () => !git.seen, refresh: () => void (git.seen = git.installed) },
    tools: { busy: () => false, computer: { unattended: (id: string) => void unattended.push(id) } },
    store: { settings: { now: () => settings }, projects: { now: () => projects }, ledger: kept('ledger'), learned: kept('learned'), localModels: { now: () => ({ models: [] }) } },
    waits: { ...quietWaits, anotherMove: () => (moves.left -= 1) >= 0, switched: () => void (moves.switched += 1) },
    goals: { outOfMoney: () => moves.outOfMoney, watched: () => watching.project, reviewed: (id: string) => void watching.reviewed.push(id) },
    conversations: {
      async open(id: string) {
        const found = records.get(id);
        if (!found) throw new Fail('error.conversationGone');
        return found;
      },
      folder: async () => { throw new Error('no folder in this test'); },
      get: (id: string) => records.get(id),
      loaded: () => records.values(),
      edit(id: string, _owner: string, change: (c: Conversation) => void) {
        const found = records.get(id);
        if (found) change(found);
        return found !== undefined;
      },
      title: (_id: string, title: string) => void titles.push(title),
      message(id: string, message: string, change: (m: Message) => void) {
        const found = records.get(id)?.messages.find((m) => m.id === message);
        if (found) change(found);
        return found !== undefined;
      },
    },
    turns: {
      current: (id: string) => running.get(id),
      heard: (id: string, _sid: number, event: EngineEvent) => {
        heard.push({ id, event });
        if (event.type === 'done') running.delete(id);
      },
      show: () => {},
      async sendByItself(id: string, text: string, wake: { why: string }) {
        if (moves.outOfMoney) throw new Fail('reason.goal.cap');
        sent.push({ id, text, why: wake.why });
      },
      /** Asks the gate and marks the reply as the real one does; the CLI is up at once, unless the test holds or refuses it. */
      async dispatch(work: Dispatch) {
        const { conversation, reply, pick } = work;
        const why = module.port.whyNot(pick.vendor, pick.model ?? undefined, work.byHand, 'turn');
        if (why !== null) throw new Fail(why);
        dispatched.push(work);
        const m = desk.last(conversation);
        Object.assign(m, { vendor: pick.vendor, effort: pick.effort, reason: pick.reason, status: 'streaming' });
        if (pick.model !== null) m.model = pick.model;
        for (const field of ['waitUntil', 'error', 'finishedAt'] as const) delete m[field];
        await answers.start();
        live.set(conversation, { sid: 2, vendor: pick.vendor });
        running.set(conversation, { conversation, reply, sid: 2 });
        s.news.say('turnStarted', { conversation, reply, sid: 2, vendor: pick.vendor });
      },
      fail({ conversation, reply }: { conversation: string; reply: string }, error: string) {
        const m = desk.last(conversation);
        Object.assign(m, { status: 'error', error });
        running.delete(conversation);
        s.news.say('turnEnded', { conversation, reply, sid: 1, ok: false, stopped: false, end: 'error' as never });
      },
    },
    sessions: {
      live(id: string) {
        const found = live.get(id);
        return found && Object.assign(found, { session: { send: ({ text }: { text: string }) => void wrote.push(text) } });
      },
      background: (id: string) => background.get(id) ?? null,
      retire: (id: string) => void (retired.push(id), live.delete(id)),
      ask: (question: SideQuestion) => {
        asked.push(question);
        return answers.ask(question);
      },
    },
    approvals: { mode: () => settings.permissions ?? 'dontAsk' },
    helpers: { running: () => [], stop: () => {} },
    changes: { ...quietChanges, writing: () => false },
    local: { whyMissing: () => 'error.localModel.gone' },
  };
  const s = services as unknown as Services & Record<string, unknown>;
  const module = routingWith({ env: () => env, offset: () => 0 })(s);
  Object.assign(services, { routing: module.port });
  const { port } = module;

  /** An account that is a subscription with room, whose paid use is ruled out. */
  const subscribe = (vendor: Vendor, used = 0.1): void => {
    port.signals(vendor, { billing: 'subscription', paidFallback: false, plan: 'max' });
    port.quota(vendor, { window: 'seven_day', used, resetsAt: NOW + 3 * DAY });
  };
  let messages = 0;
  const desk = {
    s, wrote, titles, wakes: sent, watching, folders, off, clock, port, module, told, logged, heard, retired, asked, ran, answers, unattended, dispatched, opened, moves, saves, git, disk, records, live, running, background, subscribe,
    /** A conversation as it stands when a message was just sent: its question and the reply that waits for a model. */
    sent(id: string, text: string, more: Partial<Conversation> = {}, earlier: readonly Partial<Message>[] = []): string {
      const reply = `reply-${(messages += 1)}`;
      records.set(id, {
        id, title: 'T', area: 'project', ...(more.area === 'chat' ? {} : { projectId: 'p' }), sessions: {}, createdAt: 1, updatedAt: 1, ...more,
        messages: [
          ...earlier.map((m, i): Message => ({ id: `old-${i}`, role: 'assistant', text: 'x', at: 1, status: 'done', ...m })),
          { id: `question-${messages}`, role: 'user', text, at: 2 },
          { id: reply, role: 'assistant', text: '', at: 2, status: 'streaming', reason: 'reason.routing' },
        ],
      } as Conversation);
      return reply;
    },
    last: (id: string): Message => records.get(id)?.messages.at(-1) as Message,
    /** Its session runs a turn now. */
    turn(id: string, vendor: Vendor): void {
      const reply = desk.last(id);
      live.set(id, { sid: 1, vendor });
      running.set(id, { conversation: id, reply: reply.id, sid: 1 });
      s.news.say('turnStarted', { conversation: id, reply: reply.id, sid: 1, vendor });
    },
    /** The turn ran on this pick and its account said that the plan is used up. */
    async out(id: string, vendor: Vendor, more: Partial<Message> = {}): Promise<boolean> {
      const reply = desk.last(id);
      Object.assign(reply, { vendor, model: 'm', effort: 'high', reason: 'reason.route.code.hard', ...more });
      desk.turn(id, vendor);
      port.limited(vendor, 'usage limit reached');
      reply.status = 'stopped';
      live.delete(id);
      return port.recover(id, reply.id);
    },
    route: (id: string, text: string) => port.route({ conversation: id, text, attached: 0, fileBytes: 0 }),
  };
  await module.start?.();
  await settle();
  return desk;
};
export type RoutingDesk = Awaited<ReturnType<typeof routingDesk>>;
