// The browser and the window's commands over the real store and the real conversations, with a main process of the test's own:
// no window, no process, no network.
import type { AllHandlers } from '../../../src/contract/handlers.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory, Services } from '../../../src/contract/ports.ts';
import { browser } from '../../../src/engine/browser.ts';
import { buildModules, type Engine } from '../../../src/engine/build.ts';
import { conversations } from '../../../src/engine/conversations.ts';
import { projects as realProjects } from '../../../src/engine/projects.ts';
import { shell } from '../../../src/engine/shell.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { systemClock } from '../../../src/lib/clock.ts';
import { newId } from '../../../src/lib/ids.ts';
import * as native from '../../../src/native/index.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { openStore } from '../../../src/store/store.ts';
import { quietChanges, quietSessions } from './support/quiet.ts';

export interface WindowWorld {
  engine: Engine;
  s: Services;
  told: { type: string }[];
  shown: [string, unknown][];
  asked: [string, unknown][];
  /** What the main process answers to a call, by its name. */
  answers: Record<string, (args: never) => unknown>;
  /** A command as the screen sends it, without the codec. */
  ask<N extends keyof AllHandlers>(name: N, args: Parameters<NonNullable<AllHandlers[N]>>[0]): Promise<unknown>;
}

const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;

export async function windowWorld(dataDir: string, { test = false, projects = {} as Partial<Services['projects']> } = {}): Promise<WindowWorld> {
  const store = await openStore(dataDir, { parts: { sanitizeLedger: (ledger) => ledger } });
  const told: WindowWorld['told'] = [];
  const shown: WindowWorld['shown'] = [];
  const asked: WindowWorld['asked'] = [];
  const answers: WindowWorld['answers'] = {};
  const engine = buildModules(
    {
      dataDir, chatDir: `${dataDir}-chat`, installedDataDir: null, test, version: '1', clock: systemClock, newId, native, store,
      news: eventBus<EngineNews>((name, error) => { throw new Error(`the news ${name}`, { cause: error }); }),
      tell: (event) => void told.push(event as { type: string }),
      show: (name, payload) => void shown.push([name, payload]),
      log: () => {},
      shell: (async (name: string, args: never) => {
        asked.push([name, args]);
        const answer = answers[name];
        if (!answer) throw new Fail('error.host.noWindow');
        return answer(args);
      }) as Services['shell'],
    },
    {
      conversations,
      browser,
      projects: (services) => {
        const real = realProjects(services);
        return { ...real, port: { ...real.port, ...projects } };
      },
      turns: fixed({ shrink: () => {}, busy: () => false, running: () => ({ items: [], revision: 0 }) }),
      helpers: fixed({ leave: () => {} }),
      sessions: fixed({ ...quietSessions, retire: (id: string) => void asked.push(['retired', id]), forgetAll: (id: string) => void engine.services.conversations.edit(id, 'sessions', (c) => void Object.assign(c, { sessions: {}, tentative: {}, costBase: {} })), live: () => undefined }),
      changes: fixed({ ...quietChanges, mayRemove: async () => {}, blocked: () => false }),
      plans: fixed({ shown: (id: string) => engine.services.conversations.get(id)?.plan ?? null }),
    },
    [shell],
  );
  return {
    engine, s: engine.services, told, shown, asked, answers,
    ask: async (name, args) => (engine.handlers[name] as (args: unknown, call: unknown) => unknown)(args, { outside: false, checkRevoked: () => {} }),
  };
}
