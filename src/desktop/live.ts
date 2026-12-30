// Faber ao vivo (docs/dev/dev-edition.md): a run from the sources on the person's own data, updated from this PC before anything
// reaches GitHub. `scripts/dev-edition.mjs merge` builds each version in a folder of its own and names it in the file `next`.
// Here a version is taken in: one that changes the screen alone by loading the page again, any other by the restart an
// installed Faber's update has, with the same rules on work in progress.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import type { Updater, UpdateHost } from './update.ts';
import { admit, beginSetup, type Gate, LOOK_EVERY, type Status, type Who } from './update/rules.ts';

/** Windows tells one write more than once. */
const SETTLE_MS = 100;
const BACKUPS_KEPT = 3;

type Host = Pick<UpdateHost, 'closeAdmission' | 'noteResume' | 'shutDown' | 'relaunch' | 'wanted' | 'windowVisible' | 'draftDirty' | 'announce'>;

export interface Live {
  /** The newest version that is whole, which a restart opens. */
  newest(): string;
  /** The app opened, with its screen painted unless it began in the tray: `next` may be trusted from now on (the launcher goes back to it). */
  opened(): void;
  /** Copies the conversations once a day, before anything opens them. */
  backup(dataDir: string): Promise<void>;
  updater(host: Host): Updater;
}

const same = (a: string, b: string): boolean => path.relative(a, b) === '';
/** What of a version runs outside the page, as `merge` wrote it. */
const engineOf = (folder: string): unknown => {
  try {
    return (JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8')) as { engine?: unknown }).engine;
  } catch {
    return undefined;
  }
};

export function openLive(home: string, root: string, showScreen: (dist: string) => void): Live {
  mkdirSync(home, { recursive: true });
  const pid = path.join(home, 'app.pid');
  writeFileSync(pid, String(process.pid));
  process.once('exit', () => rmSync(pid, { force: true }));
  // Until `opened`, a start that ends here is one the launcher does not try again.
  writeFileSync(path.join(home, 'tried'), root);
  /** The version whose screen the window has. `merge` keeps its folder, as it does the one running. */
  let shown = '';
  const show = (folder: string) => writeFileSync(path.join(home, 'shown'), (shown = folder));
  show(root);

  const newest = (): string => {
    try {
      const told = readFileSync(path.join(home, 'next'), 'utf8').trim();
      return path.isAbsolute(told) && existsSync(path.join(told, 'dist', 'index.html')) ? told : shown;
    } catch {
      return shown;
    }
  };

  return {
    newest,
    opened: () => writeFileSync(path.join(home, 'good'), root),
    async backup(dataDir) {
      const all = path.join(home, 'backup');
      const today = path.join(all, new Date().toISOString().slice(0, 10));
      if (existsSync(today) || !existsSync(path.join(dataDir, 'conversations'))) return;
      const part = `${today}.part`;
      rmSync(part, { recursive: true, force: true });
      mkdirSync(part, { recursive: true });
      for (const name of readdirSync(dataDir)) {
        if (name === 'conversations' || name === 'missions' || name.endsWith('.json')) await cp(path.join(dataDir, name), path.join(part, name), { recursive: true });
      }
      renameSync(part, today);
      for (const old of readdirSync(all).sort().slice(0, -BACKUPS_KEPT)) rmSync(path.join(all, old), { recursive: true, force: true });
    },
    updater(host) {
      const gate: Gate = { setups: 0, installing: false };
      const status = (): Status => ({ phase: gate.installing ? 'installing' : same(newest(), shown) ? 'none' : 'ready' });

      /** False when nothing was touched. */
      const take = async (who: Who): Promise<boolean> => {
        const next = newest();
        if (gate.installing || same(next, shown)) return false;
        // Words never sent survive the page's reload, but not the person's place in them.
        if (who === 'later' && host.draftDirty()) return false;
        const engine = engineOf(next);
        if (engine !== undefined && engine === engineOf(root)) {
          show(next);
          showScreen(path.join(next, 'dist'));
          host.announce(status());
          return true;
        }
        const admitted = await admit(gate, who, {
          close: () => host.closeAdmission(who === 'owner').catch(() => null),
          editing: () => host.windowVisible() || host.draftDirty(),
          mark: () => {},
          unmark: () => {},
        });
        if (!admitted) return false;
        host.announce(status());
        try {
          if (who === 'owner') await host.noteResume();
          await host.shutDown();
        } finally {
          host.relaunch(who === 'later' && !host.wanted());
        }
        return true;
      };
      const idle = async (): Promise<void> => {
        // The restart waits for a window out of sight; the engine is asked only then.
        const screenOnly = engineOf(newest()) === engineOf(root);
        if (screenOnly || !host.windowVisible()) await take('later');
      };

      return {
        status,
        checkNow: async () => status(),
        restartNow: async () => {
          if (same(newest(), shown)) throw new Error('error.update.none');
          if (!(await take('owner'))) throw new Error('error.update.busy');
        },
        setupRunning: () => {
          if (!beginSetup(gate)) throw new Error('error.update.closing');
          let ended = false;
          return () => {
            if (!ended) gate.setups -= 1;
            ended = true;
          };
        },
        discardDisallowed: () => {},
        keepUpdated: async (signal) => {
          let timer: NodeJS.Timeout | undefined;
          const watcher = watch(home, (_event, name) => {
            if (name !== null && name !== 'next') return;
            clearTimeout(timer);
            timer = setTimeout(() => {
              host.announce(status());
              void idle();
            }, SETTLE_MS);
          });
          watcher.unref();
          signal.addEventListener('abort', () => watcher.close());
          while (!signal.aborted) {
            await idle();
            await pause(LOOK_EVERY, undefined, { signal, ref: false }).catch(() => {});
          }
        },
      };
    },
  };
}
