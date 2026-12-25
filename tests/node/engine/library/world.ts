// The library on a real store and the real conversations, in a folder of its own. No process starts.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import type { CommandArgs, CommandResult, CommandsOf } from '../../../../src/contract/commands.ts';
import type { Handler } from '../../../../src/contract/handlers.ts';
import type { EngineNews } from '../../../../src/contract/news.ts';
import type { Services } from '../../../../src/contract/ports.ts';
import { buildModules } from '../../../../src/engine/build.ts';
import { conversations } from '../../../../src/engine/conversations.ts';
import { copiesWith } from '../../../../src/engine/copies.ts';
import { library } from '../../../../src/engine/library.ts';
import { hostStore } from '../../../../src/host/store.ts';
import { eventBus } from '../../../../src/lib/bus.ts';
import { testClock } from '../../../../src/lib/clock.ts';
import { newId } from '../../../../src/lib/ids.ts';
import { workers } from '../../../../src/lib/workers.ts';
import { openRoot } from '../../../../src/native/index.ts';
import type { Project } from '../../../../src/shared/model.ts';
import type { Store } from '../../../../src/store/store.ts';
import { temporaryFolder } from '../../temp.ts';
import { quietHelpers, quietSessions } from '../support/quiet.ts';

const pool = workers();
after(() => pool.close());

export interface LibraryWorld {
  readonly root: string;
  readonly dataDir: string;
  readonly store: Store;
  readonly services: Services;
  readonly run: <N extends CommandsOf<'library'>>(name: N, args: CommandArgs[N]) => Promise<CommandResult[N]>;
}

export async function libraryWorld(projects: Project[] = []): Promise<LibraryWorld> {
  const root = temporaryFolder('library');
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  const store = (await hostStore(dataDir, pool)) as unknown as Store;
  await store.search.start();
  if (projects.length) await store.projects.change(() => projects);
  const world = {
    dataDir, chatDir: join(dataDir, 'chats'), installedDataDir: null, test: true, version: '1', clock: testClock(1_800_000_000_000), newId, store, native: { openRoot },
    workers: pool, log: () => {}, tell: () => {}, news: eventBus<EngineNews>(() => {}),
    // Git answers what a repository would list: no process starts.
    git: { missing: () => false, executeWindow: async () => assert.fail('not listed by window'), execute: async () => ({ success: true, stdout: Buffer.from('src/price.js\0') }) },
  };
  let module: ReturnType<typeof library> | undefined;
  const { services } = buildModules(
    world as unknown as Partial<Services>,
    { conversations, copies: copiesWith(() => ({})), helpers: () => ({ port: { ...quietHelpers } }), turns: () => ({ port: { running: () => ({ items: [] }), busy: () => false, current: () => undefined } as never }), sessions: () => ({ port: { ...quietSessions, retire: () => {} } as never }) },
    [(s) => (module = library(s))],
  );
  const handlers = module?.handlers ?? {};
  return {
    root, dataDir, store, services,
    run: async (name, args) => (handlers[name] as Handler<typeof name>)(args, { outside: false, checkRevoked: () => {} }),
  };
}
