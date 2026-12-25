// The data folder: what it holds and moving it.
import { choiceOf, insideAProject } from '../host/storage_choice.ts';
import { cancelMove, moveStatus, removeOld, requestMove, type Mover } from '../host/storage_choice/storage_move.ts';
import type { LeafFactory, Services } from '../contract/ports.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { Fail } from '../shared/failure.ts';
import { measure } from '../store/storage.ts';

/** `mover` undefined: tools cannot be moved by this engine yet, and nothing offers it. */
export const storageWith = (mover: (s: Services) => Mover | undefined): LeafFactory<'storage'> => (s) => {
  const scans = keyedMutex();
  const moves = (): Mover | undefined => mover(s);
  return {
    handlers: {
      storage_usage: () => scans.run('scan', () => measure(s.dataDir, (id) => s.conversations.get(id)?.projectId)),
      async storage_choice() {
        return (await choiceOf(s)).status();
      },
      async storage_choose({ reset }, call) {
        const choice = await choiceOf(s);
        await choice.writable();
        let folder: string | null = null;
        if (!reset) {
          try {
            folder = (await s.shell('pickFolder', null)).path;
          } catch (e) {
            throw e instanceof Fail && e.key === 'error.host.noWindow' ? e : new Fail('error.storage.choice');
          }
          if (folder === null) return null;
          if (insideAProject(folder, s.store.projects.now().map((p) => p.path))) throw new Fail('error.storage.choice');
        }
        call.checkRevoked();
        // contract-request: `copies` and `tools` read the new place from `choiceOf(services).configuration()`.
        const status = await choice.save(folder);
        // A move asked for the old choice is not one for the new.
        await cancelMove(s.dataDir).catch(() => {});
        return status;
      },
      async storage_move() {
        return moveStatus(s.dataDir, await choiceOf(s), moves());
      },
      async storage_move_request() {
        await requestMove(s.dataDir, await choiceOf(s), moves());
        // Restarting is only for a move that cuts nothing; otherwise it waits for the next start.
        // contract-request: whether a CLI or catalog install runs (lane tools).
        if (s.turns.running().items.length > 0) return false;
        return s.shell('relaunch', null).then(() => true, () => false);
      },
      storage_move_cancel: () => cancelMove(s.dataDir),
      storage_move_remove: () => removeOld(s.dataDir, moves()),
    },
  };
};

// contract-request: the mover of src/projects/tools/moving.ts; `src/host/run.ts` calls `atStart` before the engine is built.
export const storage: LeafFactory<'storage'> = storageWith(() => undefined);
