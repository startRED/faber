// A project's agent with helpers at work, over the real `helpers`, conversations, turns, approvals and waits. The sessions, the
// lead's and each helper's, only write down what they are told: no process and no CLI.
import type { TestContext } from 'node:test';
import { type Driver, type EngineEvent, type SessionCommand, sessionFrom, type SessionOpen } from '../../../../src/contract/driver.ts';
import { helpers } from '../../../../src/engine/helpers.ts';
import { routing } from '../../../../src/engine/routing.ts';
import type { Conversation, ToolUse, Vendor } from '../../../../src/shared/model.ts';
import { newLedger } from '../../../../src/store/ledger.ts';
import { temporaryFolder } from '../../temp.ts';
import { type Desk, type DeskOptions, openDesk, settled, until } from './desk.ts';

type Reply = readonly [id: string, ok: boolean, text: string];
export const BRIEF = 'Change engine/a.rs and ui/b.ts.';
/** What the start of a session gets when nothing is delivered to it. */
const NOTHING = { manifestStacks: [], catalogReady: true, servers: [], disabledServers: [], own: { servers: [], folder: '' }, guide: { notes: [] }, release: () => {} };

export class Helper {
  readonly vendor: Vendor;
  readonly start: SessionOpen;
  readonly commands: SessionCommand[] = [];
  constructor(vendor: Vendor, start: SessionOpen) {
    this.vendor = vendor;
    this.start = start;
  }
  says(event: EngineEvent): void {
    this.start.sink(event);
  }
  team(id: string, input: unknown): void {
    this.says({ type: 'teamCall', id, input });
  }
  done(costTotalUsd: number | undefined = 0.01, ok = true, reason = '', incomplete = false): void {
    this.says({ type: 'done', ok, reason, ...(costTotalUsd === undefined ? {} : { costTotalUsd }), inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete });
  }
  report(text = 'Changed the file; check passed.'): void {
    this.says({ type: 'text', text });
    this.done();
  }
  get replies(): Reply[] {
    return repliesIn(this.commands);
  }
  get notes(): (readonly [tag: string, text: string])[] {
    return this.commands.flatMap((c) => (c.kind === 'steer' ? [[c.tag, c.turn.text] as const] : []));
  }
  get sent(): string[] {
    return this.commands.flatMap((c) => (c.kind === 'send' ? [c.turn.text] : []));
  }
  get closed(): boolean {
    return this.commands.some((c) => c.kind === 'close');
  }
}
const repliesIn = (commands: readonly SessionCommand[]): Reply[] => commands.flatMap((c) => (c.kind === 'helperReply' ? [[c.id, c.ok, c.text] as const] : []));

export interface CrewOptions extends Partial<DeskOptions> {
  /** The AI every helper runs on. */
  readonly on?: Vendor;
}
export const crewDesk = async (t: TestContext, { on = 'codex', ...options }: CrewOptions = {}) => {
  const opened: Helper[] = [];
  /** What the tools answer, changed between two steps. `ready`: the start waits for it. */
  const tools = { standing: 'same', tuning: {} as Record<string, unknown>, released: 0, asked: [] as Record<string, unknown>[], ready: async (): Promise<void> => {}, delivery: {} as Record<string, unknown> };
  const desk = await openDesk({
    folder: temporaryFolder('helpers'),
    ...options,
    replaced: {
      helpers,
      tools: () => ({
        port: {
          busy: () => false,
          tuning: async () => structuredClone(tools.tuning),
          standing: async () => ({ all: tools.standing }),
          async delivery(start: Record<string, unknown>) {
            tools.asked.push(start);
            await tools.ready();
            return { ...NOTHING, ...tools.delivery, release: () => void (tools.released += 1) };
          },
        } as never,
      }),
      ...options.replaced,
    },
  });
  const driver = (vendor: Vendor): Driver =>
    ({
      vendor,
      open(start: SessionOpen) {
        const helper = new Helper(vendor, start);
        opened.push(helper);
        return sessionFrom((command) => void helper.commands.push(command));
      },
      canFork: () => false,
      runs: (mode: unknown) => mode,
    }) as unknown as Driver;
  Object.assign(desk.s, { drivers: { claude: driver('claude'), codex: driver('codex'), gemini: driver('gemini'), local: driver('local') } });
  Object.assign(desk.s.routing, { codexModels: () => ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'].map((id) => ({ id, isDefault: id === 'gpt-6.2-sol' })) });
  Object.assign(desk.s.sessions, { commands: desk.background });
  desk.around.vendors = [on];
  // The store's files of these modules, in memory.
  const models: { id: string; briefOnly?: boolean }[] = [];
  const files = { side: new Map<string, unknown>(), creative: [] as Record<string, unknown>[] };
  Object.assign(desk.s.store, {
    localModels: { now: () => ({ models }) },
    archive: { transcripts: { appendCall: async () => {}, appendTool: async () => {}, appendPage: async () => {}, removeConversation: async () => {} } },
    sideChat: async (id: string) => structuredClone(files.side.get(id) ?? []),
    saveSideChat: async (id: string, _codec: unknown, thread: unknown) => void files.side.set(id, structuredClone(thread)),
    saveCreativeReview: async (review: Record<string, unknown>) => `receipt-${files.creative.push(review)}`,
  });
  t.after(() => desk.engine.stop());

  /** The lead's agent calls its helper tool, without waiting for what comes of it. */
  const asks = (id: string, call: string, input: unknown): void => {
    desk.says(id, { type: 'tool', id: call, name: 'Helper', input });
    desk.says(id, { type: 'helperCall', id: call, input });
  };
  const hire = async (id: string, call: string, input: unknown): Promise<Helper> => {
    const before = opened.length;
    asks(id, call, input);
    await until(() => opened.length > before || tool(id, call)?.ok !== undefined);
    const helper = opened[before];
    if (!helper) throw new Error(`no helper: ${tool(id, call)?.output}`);
    await settled();
    // Codex takes a message only once its turn began.
    helper.says({ type: 'turnStarted' });
    return helper;
  };
  const tool = (id: string, call: string): ToolUse | undefined => desk.s.conversations.get(id)?.messages.flatMap((m) => m.tools ?? []).find((one) => one.id === call);
  const piece = (n: number): unknown => ({ job: 'build', title: `Piece ${n}`, brief: BRIEF });
  return {
    ...desk,
    tools, models, kept: files, opened, asks, hire, tool, piece,
    /** An agent whose reply runs, with this many helpers at work, called `h0`, `h1`… */
    async crew(count: number, more: Partial<Conversation> = {}): Promise<{ id: string; team: Helper[] }> {
      const { id } = await desk.working('project', more);
      const team: Helper[] = [];
      for (let n = 0; n < count; n += 1) team.push(await hire(id, `h${n}`, piece(n)));
      return { id, team };
    },
    control: (id: string, call: string, input: unknown): void => desk.says(id, { type: 'helperCall', id: call, input }),
    /** What the lead's calls were answered. */
    replies: (): Reply[] => repliesIn(desk.commands.map(({ command }) => command)),
    /** Messages put into the lead's running turn. */
    notes: (): string[] => desk.commands.flatMap(({ command }) => (command.kind === 'steer' ? [command.turn.text] : [])),
    interrupts: (): number => desk.commands.filter(({ command }) => command.kind === 'interrupt').length,
    atWork: (id: string): readonly string[] => desk.s.helpers.running(id),
    /** The CLI says one of its calls has a result. */
    echo: (id: string, call: string, text: string): void => desk.says(id, { type: 'toolResult', id: call, ok: true, declined: false, text, parts: [] }),
    /** Reports that came back as a turn of their own. */
    cameBack(id: string): string[] {
      const c = desk.s.conversations.get(id);
      return [...(c?.messages ?? []), ...(c?.queued ?? [])].filter((m) => m.id.startsWith('helper-report-')).map((m) => m.text);
    },
    pass: async (ms: number): Promise<void> => {
      desk.clock.tick(ms);
      await settled();
    },
  };
};
export type CrewDesk = Awaited<ReturnType<typeof crewDesk>>;
export type { Desk };
/** The real routing in the place of the stand-in, over an account book in memory, for what an account says of its credits. */
export const realRouting: NonNullable<DeskOptions['replaced']>['routing'] = (s) => {
  const kept = <T>(now: T) => ({ now: () => now, forSpending: async () => now, change: async (make: (now: T) => T) => (now = make(now)) });
  Object.assign(s.store, { ledger: kept(newLedger()), learned: kept({ kinds: {} }) });
  return routing(s) as never;
};
