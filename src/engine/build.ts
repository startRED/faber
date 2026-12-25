// Puts the engine together: every module once, each given the same `Services`. Only this file knows them all.
import type { AllHandlers } from '../contract/handlers.ts';
import type { CallAnswerer, ModuleFactory, PortName, Services } from '../contract/ports.ts';
import type { CallType } from '../contract/driver.ts';
import { notPorted } from './not_ported.ts';
import { conversations } from './conversations.ts';
import { turns } from './turns.ts';
import { sessions } from './sessions.ts';
import { approvals } from './approvals.ts';
import { waits } from './waits.ts';
import { routing } from './routing.ts';
import { helpers } from './helpers.ts';
import { siblings } from './siblings.ts';
import { plans } from './plans.ts';
import { checks } from './checks.ts';
import { changes } from './changes.ts';
import { projects } from './projects.ts';
import { copies } from './copies.ts';
import { goals } from './goals.ts';
import { pulls } from './pulls.ts';
import { tools } from './tools.ts';
import { browser } from './browser.ts';
import { local } from './local.ts';
import { app } from './app.ts';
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
export const PORTS: Ports = { conversations, turns, sessions, approvals, waits, routing, helpers, siblings, plans, checks, changes, projects, copies, goals, pulls, tools, browser, local };
export const LEAVES = { app, apps, commits, dictation, library, memory, shell, storage, terminals, testing };

/** What the host gives the engine: `Services` without the engine's own modules. */
export type World = Omit<Services, PortName>;
export interface Engine {
  readonly services: Services;
  readonly handlers: AllHandlers;
  readonly calls: Readonly<Partial<Record<CallType, CallAnswerer>>>;
  readonly tools: Readonly<Record<string, CallAnswerer>>;
  start(): Promise<void>;
  /** Every module is asked to stop, also when one fails. */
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

type Part = { handlers?: AllHandlers; calls?: Engine['calls']; tools?: Engine['tools']; start?(): Promise<void>; stop?(): Promise<void> };
/** The whole engine. */
export const buildEngine = (world: World): Engine => buildModules(world, PORTS, Object.values(LEAVES));
/** Only these modules, for a test: a port that is not given says so (`error.host.notPorted`) when something is asked of it. */
export const buildModules = (world: Partial<World>, ports: Partial<Ports>, leaves: readonly ((services: Services) => object)[] = []): Engine => {
  const services = { ...world } as Record<string, unknown>;
  const built: Part[] = [];
  for (const name of Object.keys(PORTS) as PortName[]) {
    const make = (ports[name] ?? (() => ({ port: notPorted(name) }))) as (services: Services) => Part & { port: unknown };
    const module = make(services as unknown as Services);
    services[name] = module.port;
    built.push(module);
  }
  for (const make of leaves) built.push(make(services as unknown as Services) as Part);
  return {
    services: services as unknown as Services,
    handlers: merged('command', built.map((b) => b.handlers)),
    calls: merged('call', built.map((b) => b.calls)),
    tools: merged('tool', built.map((b) => b.tools)),
    start: async () => {
      for (const module of built) await module.start?.();
    },
    stop: async () => {
      const ends = await Promise.allSettled(built.toReversed().map(async (module) => module.stop?.()));
      const failed = ends.find((end) => end.status === 'rejected');
      if (failed) throw failed.reason;
    },
  };
};
