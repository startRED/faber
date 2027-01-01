// The models on this PC (R622): one engine at a time, driven through Claude Code's own program. Nothing starts and
// nothing is fetched until the person asks.
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LocalRun } from '../contract/driver.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Built, Local, Services } from '../contract/ports.ts';
import { Fail } from '../shared/failure.ts';
import { loopbackOrigin } from '../store/install.ts';
import { effortOf, readsPictures } from '../store/local_models.ts';
import { pcFrom } from '../store/local_models/pc.ts';
import { type FetchParts, localFetches } from './local/fetch.ts';
import { localList, valid } from './local/list.ts';
import { portHolders } from './local/port.ts';
import { savedAt } from './local/saved.ts';
import { localServer, sameRun, type Served, type ServerParts, serverParts } from './local/server.ts';
import { localTrial } from './local/trial.ts';
import { localUse } from './local/usage.ts';
import { testSource } from './tools/test_source.ts';

export interface LocalParts extends FetchParts, ServerParts {}
const ownParts = (s: Services): LocalParts => {
  let read: ReturnType<LocalParts['pc']> | undefined;
  // The loopback server that stands for every source in the tests of the whole app.
  const source = testSource(s);
  return {
    ...serverParts,
    holders: portHolders(s.programs, s.dataDir),
    home: os.homedir() || null,
    // Read once: neither its memory nor its card changes while Faber runs.
    pc: () => (read ??= s.native.graphicsCards().catch(() => []).then((cards) => pcFrom(os.totalmem(), cards))),
    reach: { version: s.version, loopback: source === undefined ? null : loopbackOrigin(source) },
    tries: 6,
    wait: (ms, stop) => sleep(ms, undefined, stop ? { signal: stop } : {}),
    free: async (folder) => {
      try {
        const root = await s.native.openRoot(folder);
        return await root.availableSpace().finally(() => root.close());
      } catch {
        return null;
      }
    },
  };
};

/** How often it is looked whether a game took the PC while a model waits there. */
const PLAY_LOOK_MS = 60_000;
/** How long a model that began to load while the person typed waits for the message. Loading takes one to two minutes. */
const AHEAD_MS = 5 * 60_000;
const MODEL_FILES = { name: 'GGUF, Basalt', extensions: ['gguf', 'basalt'] };
/** The engine is one program; other systems name it without an ending, so nothing is filtered there. */
const ENGINE_FILES = process.platform === 'win32' ? { name: 'llama-server, Basalt', extensions: ['exe'] } : null;
const picked = async (dialog: Promise<{ readonly path: string | null }>, otherwise: string): Promise<string | null> => {
  try {
    return (await dialog).path;
  } catch (e) {
    throw e instanceof Fail && e.key === 'error.host.noWindow' ? e : new Fail(otherwise);
  }
};

export const localWith =
  (partsOf: (s: Services) => LocalParts) =>
  (s: Services): Built<'local'> => {
    const parts = partsOf(s);
    const list = localList(s, parts);
    const server = localServer(s, parts);
    const fetches = localFetches(s, parts, list);
    const trial = localTrial(s, parts, list, server);
    const use = localUse(s, server, parts.wait);
    s.news.on('gone', ({ conversation, removed }) => {
      if (removed) void server.forget(conversation, list.now().models.map(({ file }) => file)).catch((e: unknown) => s.log(`what the model on this PC kept of a removed conversation stays until its next start: ${String(e)}`));
    });
    const driven = (): boolean => s.launcher.cli('claude') !== undefined;

    /** Gives the model's memory back now, unless it is answering. A test under way ends without a result. */
    const stopModel = (): void => {
      if (!trial.stop() && server.busy()) throw new Fail('error.localModel.busy');
      server.stop();
    };

    let watched: Served | undefined;
    /** The one that began to load while the person typed, until a message or a test uses it. */
    let ahead: Served | undefined;
    /** A game needs the card and the memory more than a model nobody is asking: in front at two looks in a row, the model gives both
     * back, long before its idle minutes. The next message loads it again. One question a minute, only while a model is loaded. */
    const yieldToPlay = (served: Served, before = false): void => {
      watched = served;
      s.clock.after(PLAY_LOOK_MS, async () => {
        const waits = (): boolean => (served.status.state === 'ready' || ahead === served) && !server.busy() && trial.testing() === undefined;
        const playing = server.current() === served && waits() && (await s.shell('gameInFront', null).catch(() => false));
        if (server.current() !== served) return;
        if (playing && before && waits()) server.stop();
        else yieldToPlay(served, playing);
      });
    };

    const port: Local = {
      async serve(conversation, id): Promise<LocalRun> {
        const saved = list.now();
        const model = valid(list.named(saved, id));
        if (trial.testing() !== undefined) throw new Fail('error.localModel.testing');
        const runner = list.runnerOf(model, saved);
        if (!runner) throw new Fail('error.localModel.engine');
        let served = server.current();
        if (!served || !sameRun(served, model, runner)) {
          // One model fits in a home PC: another takes its place, never under a reply that is being written.
          if (served && server.busy(conversation)) throw new Fail('error.localModel.busy');
          served = server.start(model, runner);
        }
        server.claim(served, conversation);
        ahead = undefined;
        await served.started;
        if (server.current() !== served) throw new Fail('error.localModel.stopped');
        if (watched !== served) yieldToPlay(served);
        return { server: served.number, port: served.port, context: served.model.context, name: served.model.name, ...(effortOf(model) && { effort: effortOf(model) }), ...(readsPictures(served.model) && { pictures: true }) };
      },
      async loadAhead(id) {
        const free = (): boolean => server.current() === undefined && trial.testing() === undefined;
        if (!free() || (await s.shell('gameInFront', null).catch(() => true)) || !free()) return;
        const saved = list.now();
        const model = valid(list.named(saved, id));
        const runner = list.runnerOf(model, saved);
        if (!runner) return;
        const served = (ahead = server.start(model, runner));
        s.clock.after(AHEAD_MS, () => { if (ahead === served && server.current() === served) server.stop(); });
        await served.started;
        if (watched !== served) yieldToPlay(served);
      },
      whyMissing: (id) => (!list.now().models.some((m) => m.id === id) ? 'error.localModel.gone' : driven() ? null : 'error.localModel.driver'),
      untilLoaded: server.untilLoaded,
      async stop() {
        trial.stop();
        server.close();
        await Promise.all([server.over(), fetches.close()]);
      },
      environment: server.environment,
      status: server.status,
      choices: () => (driven() ? list.now().models.map(({ id, name }) => ({ id, name })) : []),
      working: () => fetches.working() || trial.testing() !== undefined,
    };

    const handlers: HandlersOf<'local'> = {
      async local_models() {
        await list.find();
        const saved = list.now();
        const engine = list.runner(saved)?.program;
        const status = server.status();
        return {
          models: saved.models,
          about: await list.about(saved),
          found: await list.off(saved),
          chosen: saved.engine ?? null,
          engine: engine ?? null,
          basalt: list.basalt(saved)?.program ?? null,
          ownEngine: await list.ownEngine(engine),
          driver: driven(),
          status: status ?? null,
          testing: trial.testing() ?? null,
          folder: list.folder(saved),
          downloads: fetches.all(),
        };
      },
      test_local_model({ id }) {
        const test = trial.test(id);
        // One that was refused uses nothing.
        if (trial.testing() !== undefined) ahead = undefined;
        return test;
      },
      local_use: () => use(),
      search_local_models: ({ words }) => fetches.search(words),
      // Only what the page shows: the files of each version stay here.
      local_model_versions: async ({ repo }) => (await fetches.versions(repo)).map(({ name, size, fit, best }) => ({ name, size, fit, best })),
      download_local_model: ({ repo, version }) => fetches.model(repo, version),
      install_local_engine: () => fetches.engine(),
      local_download: ({ id, action }) => fetches.act(id, action),
      async add_local_model({ path }) {
        const file = path ?? (await picked(s.shell('pickFile', { filter: MODEL_FILES }), 'error.localModel.file'));
        return file === null ? null : list.add(file);
      },
      save_local_model: ({ model }) => list.save(model),
      async remove_local_model({ id }) {
        if (server.current()?.model.id === id) stopModel();
        const file = list.now().models.find((m) => m.id === id)?.file;
        await list.remove(id);
        await server.over();
        if (file !== undefined) server.empty(savedAt(file));
      },
      async choose_local_engine({ found }) {
        const program = found ? null : await picked(s.shell('pickFile', { filter: ENGINE_FILES }), 'error.localModel.engineFile');
        if (!found && program === null) return false;
        await list.choose(program);
        return true;
      },
      async choose_local_folder() {
        const folder = await picked(s.shell('pickFolder', null), 'error.folder.notLocal');
        if (folder === null) return false;
        await list.change((saved) => ({ ...saved, folder }));
        return true;
      },
      async stop_local_model() {
        stopModel();
        await server.over();
      },
    };
    return {
      port,
      handlers,
      start: async () => {
        for (const folder of new Set(list.now().models.map(({ file }) => savedAt(file)))) server.tidy(folder);
        await list.find(true).catch((e: unknown) => s.log(`the models on this PC could not be looked for: ${e instanceof Fail ? e.key : 'unknown'}`));
      },
      stop: () => port.stop(),
    };
  };

export const local = (s: Services): Built<'local'> => {
  const module = localWith(ownParts)(s);
  // A large model library must not hold up the other modules at startup.
  return { ...module, async start() { void module.start?.(); } };
};
