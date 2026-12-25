// The models on this PC (R622): one `llama-server` at a time, driven through Claude Code's own program. Nothing starts and
// nothing is fetched until the person asks.
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LocalRun } from '../contract/driver.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Built, Local, Services } from '../contract/ports.ts';
import type { LocalChoice, LocalStatus } from '../shared/engine.ts';
import { Fail } from '../shared/failure.ts';
import { loopbackOrigin } from '../store/install.ts';
import { pcFrom } from '../store/local_models/pc.ts';
import { type FetchParts, localFetches } from './local/fetch.ts';
import { localList, valid } from './local/list.ts';
import { localServer, sameRun, type ServerParts, serverParts } from './local/server.ts';
import { localTrial } from './local/trial.ts';
import { localUse } from './local/usage.ts';

/** contract-request: these belong on `Local`. */
export interface LocalPlus extends Local {
  /** What the driver of a model on this PC adds to its agent's environment, the server's address and key among it. Refused with
   * no server up: without it the agent would talk to the maker with the person's own sign-in. */
  environment(): Readonly<Record<string, string | null>>;
  /** What the model does now, or how it ended when it stopped by itself, for `AppState.localStatus`. */
  status(): LocalStatus | undefined;
  /** The models as the picker shows them; none when nothing here can drive one. */
  choices(): LocalChoice[];
  /** A test or a download is under way: nothing should restart Faber by itself. */
  working(): boolean;
}

export interface LocalParts extends FetchParts, ServerParts {}
const ownParts = (s: Services): LocalParts => {
  let read: ReturnType<LocalParts['pc']> | undefined;
  // The loopback server that stands for every source in the tests of the whole app.
  const source = process.env['FABER_SETUP_SOURCE'];
  return {
    ...serverParts,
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

const MODEL_FILES = { name: 'GGUF', extensions: ['gguf'] };
/** The engine is one program; other systems name it without an ending, so nothing is filtered there. */
const ENGINE_FILES = process.platform === 'win32' ? { name: 'llama-server', extensions: ['exe'] } : null;
const picked = async (dialog: Promise<{ readonly path: string | null }>, otherwise: string): Promise<string | null> => {
  try {
    return (await dialog).path;
  } catch (e) {
    throw e instanceof Fail && e.key === 'error.host.noWindow' ? e : new Fail(otherwise);
  }
};

export const localWith =
  (partsOf: (s: Services) => LocalParts) =>
  (s: Services): Built<'local'> & { port: LocalPlus } => {
    const parts = partsOf(s);
    const list = localList(s, parts);
    const server = localServer(s, parts);
    const fetches = localFetches(s, parts, list);
    const trial = localTrial(s, parts, list, server);
    const use = localUse(s, server, parts.wait);
    const driven = (): boolean => s.launcher.cli('claude') !== undefined;

    /** Gives the model's memory back now, unless it is answering. A test under way ends without a result. */
    const stopModel = (): void => {
      if (!trial.stop() && server.busy()) throw new Fail('error.localModel.busy');
      server.stop();
    };

    const port: LocalPlus = {
      async serve(conversation, id): Promise<LocalRun> {
        const saved = list.now();
        const model = valid(list.named(saved, id));
        if (trial.testing() !== undefined) throw new Fail('error.localModel.testing');
        const runner = list.runner(saved);
        if (!runner) throw new Fail('error.localModel.engine');
        let served = server.current();
        if (!served || !sameRun(served, model, runner)) {
          // One model fits in a home PC: another takes its place, never under a reply that is being written.
          if (served && server.busy(conversation)) throw new Fail('error.localModel.busy');
          served = server.start(model, runner);
        }
        await served.started;
        if (server.current() !== served) throw new Fail('error.localModel.stopped');
        return { port: served.port, context: served.model.context, name: served.model.name };
      },
      whyMissing: (id) => (!list.now().models.some((m) => m.id === id) ? 'error.localModel.gone' : driven() ? null : 'error.localModel.driver'),
      untilLoaded: server.untilLoaded,
      async stop() {
        trial.stop();
        server.stop();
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
          about: list.about(saved),
          found: list.off(saved),
          chosen: saved.engine ?? null,
          engine: engine ?? null,
          ownEngine: await list.ownEngine(engine),
          driver: driven(),
          status: status ?? null,
          testing: trial.testing() ?? null,
          folder: list.folder(saved),
          downloads: fetches.all(),
        };
      },
      test_local_model: ({ id }) => trial.test(id),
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
        await list.remove(id);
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
      async start() {
        // What it finds joins the list by itself; nothing else waits for it.
        void list.find().catch((e: unknown) => s.log(`the models on this PC could not be looked for: ${e instanceof Fail ? e.key : 'unknown'}`));
      },
      stop: () => port.stop(),
    };
  };

export const local = localWith(ownParts);
