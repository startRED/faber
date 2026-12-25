// Dictation on this PC.
import { statusOf, languageFor, type KitFacts } from '../host/dictation.ts';
import type { LeafFactory, Services } from '../contract/ports.ts';
import { lineCutter } from '../lib/jsonl.ts';
import { queue } from './dictation/lines.ts';
import { Fail } from '../shared/failure.ts';
import { whileInstalling } from './tools/install_hold.ts';
import { decodePiece, Dictation, machine, type Spawn, workerArgs, workerEnv } from './dictation/index.ts';
import { find, install, remove, type Download } from './dictation/models.ts';
import { sweep } from './dictation/wav.ts';
import { join } from 'node:path';

const LINE = 64 * 1024;

export const spawnWorker = (s: Services): Spawn => async (launch) => {
  const child = await s.native.spawn({ file: launch.python, args: workerArgs(launch), cwd: launch.clips, env: workerEnv(Object.keys(process.env), join(launch.clips, '..')) });
  const lines = queue();
  const cutter = lineCutter(LINE, () => lines.close());
  child.stdout.on('data', (chunk: Buffer) => cutter.push(chunk).forEach(lines.push));
  child.stdout.on('error', lines.close).once('close', lines.close);
  child.stderr.on('error', () => {});
  child.stderr.resume();
  child.stdin.on('error', () => {});
  return {
    send: (line) => void child.stdin.write(line),
    next: lines.next,
    end() {
      child.tree.terminate();
      child.close();
    },
  };
};

export interface Sources {
  /** contract-request: where the `faster-whisper` kit is, and what the catalog says of installing it (lanes tools and installs). */
  kit(s: Services): Promise<{ readonly root: string; readonly python: string } | undefined>;
  facts(s: Services): KitFacts;
  spawn(s: Services): Spawn;
  download?: Download;
}

export const dictationWith = (sources: Sources): LeafFactory<'dictation'> => (s) => {
  const service = new Dictation({ data: s.dataDir, clock: s.clock, kit: () => sources.kit(s), spawn: sources.spawn(s), write: (path, bytes) => s.native.writeUserOnly(path, bytes) });
  const modelOf = (id: string) => {
    const model = find(id);
    if (!model) throw new Fail('error.dictation.model');
    return model;
  };
  return {
    async start() {
      await sweep(join(s.dataDir, 'dictation', 'clips'));
    },
    handlers: {
      async dictation_status({ appLanguage }) {
        const loaded = service.loaded;
        return statusOf(s.store.settings.now(), appLanguage, await service.installed(), loaded, machine(), sources.facts(s));
      },
      dictation_start({ appLanguage, hints }) {
        const settings = s.store.settings.now();
        const own = settings.dictation;
        return service.start({ language: languageFor(settings, appLanguage), model: own?.model, hints: [...(own?.words ?? []), ...hints] });
      },
      dictation_piece: ({ session, seq, pcm }) => service.piece(session, seq, decodePiece(pcm)),
      dictation_end: ({ session, release }) => service.end(session, release),
      async dictation_model_install({ id }, call) {
        const model = modelOf(id);
        // No update ends the process while this runs, and no restart either. With no window there is nothing to hold.
        const windowless = { log: s.log, shell: ((name, args) => s.shell(name, args).catch((e: unknown) => (e instanceof Fail && e.key === 'error.host.noWindow' ? undefined : Promise.reject(e)))) as Services['shell'] };
        await whileInstalling(windowless, async () => {
          call.checkRevoked();
          // A test names its own source; a download never reaches the network from one without it.
          const source = process.env['FABER_SETUP_SOURCE']?.replace(/(?<!\/)\/+$/, '');
          await install(s.dataDir, model, s.version, source, sources.download);
        });
      },
      async dictation_model_remove({ id }) {
        const model = modelOf(id);
        await service.shutdown();
        await remove(s.dataDir, model).catch(() => {
          throw new Fail('error.dictation.model');
        });
      },
    },
    async stop() {
      await service.shutdown();
    },
  };
};

export const dictation: LeafFactory<'dictation'> = dictationWith({ kit: async () => undefined, facts: () => ({ available: false, uv: false, size: 0 }), spawn: spawnWorker });
