// Puts the engine together: every module once, each given the same `Services`. Only this file knows them all.
import type { AllHandlers } from '../contract/handlers.ts';
import type { Built, CallAnswerer, LatePorts, ModuleFactory, PortName, Services } from '../contract/ports.ts';
import type { CallEvent, CallType } from '../contract/driver.ts';
import { systemClock } from '../lib/clock.ts';
import { Fail } from '../shared/failure.ts';
import { allowRemovals, endRemovals } from '../store/removal.ts';
import { notPorted } from './not_ported.ts';
import { conversations } from './conversations.ts';
import { turns } from './turns.ts';
import { sessions } from './sessions.ts';
import { approvals } from './approvals.ts';
import { waits } from './waits.ts';
import { routingWith } from './routing.ts';
import { helpers } from './helpers.ts';
import { siblings } from './siblings.ts';
import { plans } from './plans.ts';
import { checks } from './checks.ts';
import { changes } from './changes.ts';
import { projects } from './projects.ts';
import { copies } from './copies.ts';
import { goalsWith } from './goals.ts';
import { pulls } from './pulls.ts';
import { tools } from './tools.ts';
import { browser } from './browser.ts';
import { local } from './local.ts';
import { app } from './app.ts';
import { offsetOf } from './clock_offset.ts';
import { projectSummary } from './project_summary.ts';
import { apps } from './apps.ts';
import { commits } from './commits.ts';
import { dictation } from './dictation.ts';
import { library } from './library.ts';
import { memory } from './memory.ts';
import { shell } from './shell.ts';
import { storage } from './storage.ts';
import { terminals } from './terminals.ts';
import { testing } from './testing.ts';

type Ports = { readonly [N in PortName]: ModuleFactory<N> };
const routing: ModuleFactory<'routing'> = (s) => routingWith({ offset: (ms) => offsetOf(s, ms) })(s);
const goals: ModuleFactory<'goals'> = goalsWith((s) => ({ offset: (ms) => offsetOf(s, ms) }));
const PORTS: Ports = { conversations, turns, sessions, approvals, waits, routing, helpers, siblings, plans, checks, changes, projects, copies, goals, pulls, tools, browser, local };
const LEAVES = { app, apps, commits, dictation, library, memory, projectSummary, shell, storage, terminals, testing };

/** What the host gives the engine: `Services` without the engine's own modules and the door to their tools. */
export type World = Omit<Services, PortName | keyof LatePorts | 'answer'>;
export interface Engine {
  readonly services: Services;
  readonly handlers: AllHandlers;
  readonly calls: Readonly<Partial<Record<CallType, CallAnswerer>>>;
  readonly tools: Readonly<Record<string, CallAnswerer>>;
  start(afterList?: () => Promise<void>): Promise<void>;
  /** Every module is asked to stop, also when one fails. One that does not end is left behind after `STOPPING`. */
  stop(): Promise<void>;
}

/** Two modules that answer the same name are a mistake of the build, never of a run. */
const merged = <T extends object>(what: string, parts: readonly (T | undefined)[]): T => {
  const all: Record<string, unknown> = {};
  for (const part of parts) {
    for (const [name, value] of Object.entries(part ?? {})) {
      if (name in all) throw new Error(`two modules answer the ${what} ${name}`);
      all[name] = value;
    }
  }
  return all as T;
};

/** The tools with a name of their own come first; a type may have one module for all the rest. */
const answererOf = ({ calls, tools }: Pick<Engine, 'calls' | 'tools'>, { type, tool }: CallEvent): CallAnswerer | undefined =>
  // The agent wrote the name: only what a module put there counts.
  (type === 'toolboxCall' || type === 'progressCall') && tool !== undefined && Object.hasOwn(tools, tool) ? tools[tool] : calls[type];
const answering = (found: () => Pick<Engine, 'calls' | 'tools'>, log: (line: string) => void): CallAnswerer => async (turn, call, answer) => {
  let answered = false;
  const once: typeof answer = (...said) => {
    if (answered) return;
    answered = true;
    answer(...said);
  };
  const answerer = answererOf(found(), call);
  if (!answerer) return once(false, 'This tool is not available in this version of Faber.');
  try {
    await answerer(turn, call, once);
  } catch (e) {
    if (!(e instanceof Fail)) log(`the call ${call.type} broke: ${e instanceof Error ? e.stack : 'unknown'}`);
    once(false, e instanceof Fail ? e.key : 'This tool failed inside Faber.');
  }
};

/** The desktop ends the engine a minute after it asks it to stop: both together leave the store time to close. The longest
 * a module takes when all is well is the 10 seconds of the copies. */
const STOPPING = 20_000;
const LAST = 10_000;

type Part = Pick<Built<PortName>, 'start' | 'needsList' | 'rechecked' | 'stop' | 'last'> & { readonly gives?: Partial<LatePorts>; handlers?: AllHandlers; calls?: Engine['calls']; tools?: Engine['tools'] };
/** What the others find until `apps` and `terminals` are built, and in an engine without them: nothing runs, nothing is open. */
const NONE: LatePorts = { apps: { active: () => false, end: async () => {} }, terminals: { holds: () => false, endOf: () => {} } };
/** The whole engine. `replaced`: other modules in the place of its own, for a test of the whole. */
export const buildEngine = (world: World, replaced: Partial<Ports> = {}): Engine => buildModules(world, { ...PORTS, ...replaced }, Object.values(LEAVES));
/** Only these modules, for a test: a port that is not given says so (`error.host.notPorted`) when something is asked of it. */
export const buildModules = (world: Partial<World>, ports: Partial<Ports>, leaves: readonly ((services: Services) => object)[] = []): Engine => {
  let found: Pick<Engine, 'calls' | 'tools'> = { calls: {}, tools: {} };
  const services: Record<string, unknown> = { ...NONE, ...world, answer: answering(() => found, (line) => world.log?.(line)) };
  const built: Part[] = [];
  const names = new Map<Part, string>();
  for (const name of Object.keys(PORTS) as PortName[]) {
    const make = (ports[name] ?? (() => ({ port: notPorted(name) }))) as (services: Services) => Part & { port: unknown };
    const module = make(services as unknown as Services);
    services[name] = module.port;
    built.push(module);
    names.set(module, name);
  }
  for (const make of leaves) {
    const module = make(services as unknown as Services) as Part;
    Object.assign(services, module.gives);
    built.push(module);
    names.set(module, make.name);
  }
  const { after } = world.clock ?? systemClock;
  const within = async (ms: number, module: Part, end: () => Promise<void> | undefined): Promise<void> => {
    const late = Promise.withResolvers<void>();
    const cancel = after(ms, () => {
      world.log?.(`${names.get(module)} did not stop in ${ms / 1000} s: Faber closes without waiting for it`);
      late.resolve();
    });
    // In the race a failure that comes after the limit is heard too, and hurts nobody.
    await Promise.race([(async () => end())(), late.promise]).finally(cancel);
  };
  found = { calls: merged('call', built.map((b) => b.calls)), tools: merged('tool', built.map((b) => b.tools)) };
  const engine = services as unknown as Services;
  const closing = new AbortController();
  return {
    services: engine,
    handlers: merged('command', built.map((b) => b.handlers)),
    ...found,
    start: async (afterList) => {
      allowRemovals();
      const recheck = world.store?.conversations?.recheck;
      for (const module of built) if (!recheck || !module.needsList) await module.start?.();
      if (!recheck) return afterList?.();
      const { signal } = closing;
      const recover = async (): Promise<void> => {
        await recheck({
          signal,
          streaming: () => ports.conversations !== undefined && [...engine.conversations.loaded()].some((c) => c.messages.at(-1)?.status === 'streaming'),
          changed: (conversation) => engine.news.say('listed', { conversation }),
          async checked(id, row) {
            for (const module of built) if (!signal.aborted && module.rechecked) await module.rechecked(id, row);
          },
        });
        for (const module of built) if (!signal.aborted && module.needsList) await module.start?.();
        if (!signal.aborted) await afterList?.();
      };
      void recover().catch(() => world.log?.('conversation recovery stopped before the list was ready'));
    },
    stop: async () => {
      closing.abort();
      // First: a large folder on its way out would hold the closing.
      endRemovals();
      const ends = await Promise.allSettled(built.toReversed().map((module) => within(STOPPING, module, () => module.stop?.())));
      // What the others still changed while they stopped is saved too.
      ends.push(...(await Promise.allSettled(built.map((module) => within(LAST, module, () => module.last?.())))));
      const failed = ends.find((end) => end.status === 'rejected');
      if (failed) throw failed.reason;
    },
  };
};
