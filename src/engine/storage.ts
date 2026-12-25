// The data folder: what it holds and moving it.
import { choiceOf, insideAProject } from '../host/storage_choice.ts';
import { cancelMove, moveStatus, removeOld, requestMove, underDesktop } from '../host/storage_choice/storage_move.ts';
import type { LeafFactory, Services } from '../contract/ports.ts';
import type { CopyPort } from './copies.ts';
import type { GoalsPlus } from './goals.ts';
import type { LocalPlus } from './local.ts';
import { installing } from './tools/install_hold.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { Fail } from '../shared/failure.ts';
import { removeOld as removeOriginals } from '../projects/tools/moving.ts';
import { measure } from '../store/storage.ts';

/** Rust's `is_working`: what a restart would cut. */
const working = (s: Services): boolean =>
  s.turns.running().items.length > 0 ||
  // An install goes on after Stop, with nothing in the list.
  s.tools.busy() ||
  installing() ||
  (s.copies as CopyPort).sweeping() ||
  // The test of a local model, or a download the person may have left for the night.
  (s.local as LocalPlus).working() ||
  (s.goals as GoalsPlus).goalRunning() ||
  // A conversation that goes on by itself works between its turns too.
  [...s.conversations.loaded()].some((c) => c.keepGoing);

/** `moves`: whether the shell shows a move, so one can be offered. */
export const storageWith = (moves: () => boolean): LeafFactory<'storage'> => (s) => {
  const scans = keyedMutex();
  let finishing: Promise<void> | undefined;
  return {
    async start() {
      // Old copies the person had removed, and that were still going when Faber closed.
      finishing = removeOriginals(s.dataDir, true).catch(() => s.log('old copies of moved tools stay for a later start'));
    },
    stop: async () => finishing,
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
        if (working(s)) return false;
        return s.shell('relaunch', null).then(() => true, () => false);
      },
      storage_move_cancel: () => cancelMove(s.dataDir),
      storage_move_remove: () => removeOld(s.dataDir),
    },
  };
};

export const storage: LeafFactory<'storage'> = storageWith(underDesktop);
