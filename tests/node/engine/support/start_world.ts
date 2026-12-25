// The real conversations, turns, sessions and drivers of an agent, for the person's own account and for a model of this PC, whose
// agents and server are only pipes: for the tests that stop, cut or lose one at a chosen moment.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Services } from '../../../../src/contract/ports.ts';
import { claudeDriver } from '../../../../src/drivers/claude/open.ts';
import { codexDriver } from '../../../../src/drivers/codex/open.ts';
import { WORDS } from '../../../../src/drivers/persona.ts';
import { sessions } from '../../../../src/engine/sessions.ts';
import { type Clock, systemClock } from '../../../../src/lib/clock.ts';
import type { Message, Vendor } from '../../../../src/shared/model.ts';
import { server } from '../../drivers/agy_support.ts';
import { rules } from '../../drivers/codex-rules.ts';
import { FakeServer, FakeTree, noRunner } from '../../drivers/codex-wire.ts';
import { launcherOf, NOTHING } from '../../drivers/open_support.ts';
import { FakeProcess, settle } from '../../drivers/replay.ts';
import { keyOf, openDesk } from './desk.ts';
import { type LocalDesk, withDesk } from './local_desk.ts';
import { standIns } from './modules.ts';

const BOTH = ['claude', 'local'] as const;
export const LOADED = '0.24.428.961 I srv  server_run_i: model loaded';
const nothing = async () => ({ code: 0, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false });
const paced = () => {
  let [speed, seen, shown] = [1, systemClock.steady(), systemClock.steady()];
  const steady = (): number => {
    const now = systemClock.steady();
    shown += (now - seen) * speed;
    seen = now;
    return shown;
  };
  const clock: Clock = { now: steady, steady, after: (ms, then) => systemClock.after(ms / speed, then) };
  return { clock, faster: (times: number): void => void (steady(), (speed = times)) };
};
export const world = async (desk: LocalDesk, vendor: Vendor) => {
  const agents: FakeProcess[] = [];
  /** The servers Codex was started with. */
  const wires: FakeServer[] = [];
  /** Every real server has a tree, and ends when a Stop finds nobody else at work on it. Without one it stays. */
  const time = paced();
  const agentTime = paced();
  const servers = { trees: true, /** The time of the servers runs this many times faster from now on. */ faster: time.faster };
  const launcher = launcherOf(() => {
    if (vendor === 'codex') {
      const wire = new FakeServer(servers.trees ? new FakeTree() : undefined);
      wires.push(wire);
      return wire;
    }
    const agent = new FakeProcess();
    agents.push(agent);
    return agent;
  });
  const driver = (own: 'claude' | 'local') => claudeDriver(own, {
    launcher, server, words: WORDS, programs: { run: nothing }, shorten: async () => undefined, dataRoots: () => [], dataDir: desk.dir, originalSkills: [],
    localEnvironment: (asked) => desk.port.environment(asked), timers: { ...agentTime.clock, unix: () => Date.now() },
  });
  const codex = codexDriver({ launcher, clock: time.clock, spawn: () => assert.fail('nothing runs here'), dataDir: desk.dir, apps: () => false, codexFolders: (folder) => [folder], tools: rules.tools, runner: noRunner });
  const { id: model } = desk.model('first');
  /** What each wait of a start does besides answering. */
  const during = { settings: async () => {}, tools: async () => {} };
  const settings = { now: {} as object };
  const d = await openDesk({
    folder: join(desk.dir, 'engine'), vendor,
    replaced: {
      sessions: (s) => sessions(Object.assign(s, { launcher, drivers: { claude: driver('claude'), local: driver('local'), codex } as unknown as Services['drivers'] })),
      local: () => ({ port: desk.port }),
      tools: () => ({ port: { busy: () => false, servers: () => {}, tuning: async () => (await during.settings(), settings.now), standing: async () => ({ all: '' }), own: async () => undefined, delivery: async () => (await during.tools(), NOTHING) } as never }),
      routing: (s) => {
        const made = standIns.routing!(s);
        return { port: { ...made.port, vendors: () => [vendor], fallback: () => ({ vendor, model: vendor === 'local' ? model : vendor === 'codex' ? 'test' : 'claude-sonnet-5-6', effort: 'medium', reason: 'reason.chosen', pace: null }) } };
      },
    },
  });
  // The models of this PC ask the real modules who uses them.
  Object.assign(desk.services, { conversations: d.s.conversations, turns: d.s.turns, sessions: d.s.sessions });
  d.s.news.on('sessionStarted', (e) => desk.services.news.say('sessionStarted', e));
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor, model } });
  const send = async (text: string): Promise<string> => keyOf(d.s.turns.send({ conversationId: id, area: 'chat', text, images: [], files: [], choice: { vendor, model } } as never));
  /** The questions each agent was asked, in order. */
  const asked = (): string[][] => agents.map((agent) => agent.written.filter((line) => line.type === 'user').map((line) => JSON.stringify(line.message.content)));
  return { d, id, model, agents, /** The same for the agents. */ fasterAgents: agentTime.faster, wires, servers, launcher, during, settings, send, asked, last: () => d.lastOf(id) };
};
export type World = Awaited<ReturnType<typeof world>>;
export const both = (run: (w: World, desk: LocalDesk, vendor: Vendor) => Promise<void>, vendors: readonly Vendor[] = BOTH) => async (): Promise<void> => {
  for (const vendor of vendors) {
    await withDesk({}, async (desk) => {
      const w = await world(desk, vendor);
      try {
        await run(w, desk, vendor);
      } finally {
        w.d.s.sessions.retire(w.id, true);
        for (const agent of w.agents) agent.exit();
        for (const wire of w.wires) wire.close();
        await settle();
        await w.d.engine.stop();
      }
    })();
  }
};
export const said = (vendor: Vendor): Message[] => [
  { id: 'u0', role: 'user', text: 'my name is Ana', at: 1 },
  { id: 'a0', role: 'assistant', text: 'Hello Ana', at: 2, status: 'done', vendor, model: 'm' },
] as Message[];
/** Holds the next look at `what` until the answer is called. */
export const held = (w: World, what: 'settings' | 'tools'): { readonly reached: () => boolean; readonly go: () => void } => {
  let go = (): void => {};
  let reached = false;
  const wait = new Promise<void>((resolve) => void (go = resolve));
  w.during[what] = () => ((reached = true), wait);
  return { reached: () => reached, go: () => { w.during[what] = async () => {}; go(); } };
};
