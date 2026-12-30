// Faber Dev live (docs/dev/dev-edition.md): a run from the sources on the person's own data, whose screen can be the one an
// AI is still working on. `scripts/dev-edition.mjs show` builds that screen and names its folder in the file `screen`; without
// one, or with one that is no built screen, the app shows its own.
import { existsSync, mkdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Windows tells one write more than once. */
const SETTLE_MS = 100;

export interface LiveScreen {
  folder(): string;
  /** Says each other folder to show, from now on. */
  watch(changed: (folder: string) => void): void;
}

export function liveScreen(home: string, own: string): LiveScreen {
  const folder = (): string => {
    try {
      const told = readFileSync(path.join(home, 'screen'), 'utf8').trim();
      return path.isAbsolute(told) && existsSync(path.join(told, 'index.html')) ? told : own;
    } catch {
      return own;
    }
  };
  mkdirSync(home, { recursive: true });
  // What `show` and the next start look at to know whether this is open.
  const pid = path.join(home, 'app.pid');
  writeFileSync(pid, String(process.pid));
  process.once('exit', () => rmSync(pid, { force: true }));
  let shown = folder();
  let timer: NodeJS.Timeout | undefined;
  return {
    folder: () => shown,
    watch(changed) {
      watch(home, (_event, name) => {
        if (name !== null && name !== 'screen') return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          const now = folder();
          if (now === shown) return;
          shown = now;
          changed(now);
        }, SETTLE_MS);
      }).unref();
    },
  };
}
