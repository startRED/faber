// When an update may be looked for and installed, with nothing of the system in it.

export const CHECK_EVERY = 6 * 3600_000;
/** With previews on: every landed change is one, and whoever asked for it is waiting. One look reads a manifest of 2 KB. */
export const PREVIEW_CHECK_EVERY = 5 * 60_000;
/** After a check or a download that failed (offline, a PC that just woke up). */
export const RETRY_AFTER = 10 * 60_000;
/** How often an idle moment is looked for while an update waits. */
export const LOOK_EVERY = 30_000;
/** The deadline for each release check. */
export const START_CHECK = 8_000;
/** A download in the background has no one waiting, but a stalled one must not hold the loop for ever. */
export const LATER_DOWNLOAD = 600_000;

export type Phase = 'none' | 'checking' | 'downloading' | 'installing' | 'ready';
/** What the screen shows: the phase and, while downloading, a whole percent when the server said how big the file is, else
 * the megabytes so far. */
export interface Status { phase: Phase; percent?: number; mb?: number }

export function downloading(done: number, total: number | null): Status {
  return total ? { phase: 'downloading', percent: Math.min(100, Math.floor((done * 100) / total)) }
    : { phase: 'downloading', mb: Math.floor(done / 1_000_000) };
}

/** The screen hears of a download at most this often, and only when what it shows has changed. */
export const PROGRESS_EVERY = 250;

/** Turns the download's chunks into the few updates the screen needs. */
export function createMeter(): (chunk: number, total: number | null, now: number) => Status | null {
  let done = 0;
  let shown: Status | null = null;
  let at = -Infinity;
  return (chunk, total, now) => {
    done += chunk;
    const status = downloading(done, total);
    if (now - at < PROGRESS_EVERY || (shown?.percent === status.percent && shown?.mb === status.mb)) return null;
    at = now;
    shown = status;
    return status;
  };
}

/** A window still waiting for its first paint is about to be seen, so it counts as visible: nothing closes it under the person. */
export const countsAsVisible = (revealed: boolean, visible: boolean, minimized: boolean): boolean => !revealed || (visible && !minimized);

/** Automated runs, development and runs with their own data folder never update themselves. */
export const eligibleForUpdates = (packaged: boolean, hidden: boolean, customData: boolean): boolean => packaged && !hidden && !customData;

/** `Later` is the idle install; `Owner` is "Update ready, restart", the person's own choice, which running work does not
 * hold back: it is cut and goes on after. */
export type Who = 'later' | 'owner';

/** What decides, in one place, whether an install may begin: the CLI installs of the setup screen that run, and whether an
 * install was decided. A setup cannot begin once the decision started, and none is decided in the middle of a setup. */
export interface Gate { setups: number; installing: boolean }

export function beginSetup(gate: Gate): boolean {
  if (gate.installing) return false;
  gate.setups += 1;
  return true;
}

export interface Admission {
  /** Shuts the engine's admission and the shell's work; null when something runs. The answer opens it again. */
  close: () => Promise<(() => void) | null>;
  /** The person has text never sent. */
  editing: () => boolean;
  /** Leaves the tried marker on the disk, or throws. */
  mark: () => void;
  unmark: () => void;
}

/** The one admission of an install. The gate is held while the engine answers, so no setup starts in between. As late as
 * possible an unattended install reads whether the person has an unsent draft and whether its marker reached the disk: in
 * either case it gives way and the engine opens again. The draft is read once more after the marker, the last thing before
 * the shutdown; a refusal there takes the marker back, so a draft does not cost the update a day. */
export async function admit(gate: Gate, who: Who, { close, editing, mark, unmark }: Admission): Promise<boolean> {
  if (gate.installing || gate.setups > 0) return false;
  gate.installing = true;
  let reopen: (() => void) | null = null;
  let admitted = false;
  try {
    reopen = await close();
    if (!reopen) return false;
    if (who === 'owner') {
      try { mark(); } catch { /* The person asked: a marker that cannot be written holds nothing back. */ }
    } else {
      if (editing()) return false;
      mark();
      if (editing()) {
        unmark();
        return false;
      }
    }
    admitted = true;
    return true;
  } catch {
    return false;
  } finally {
    if (!admitted) {
      gate.installing = false;
      reopen?.();
    }
  }
}

/** Folder `a` is folder `b` or inside it, or the other way round. Windows paths ignore case. */
export function overlaps(a: string, b: string): boolean {
  const parts = (folder: string) => folder.toLowerCase().split(/[\\/]+/).filter(Boolean);
  const [left, right] = [parts(a), parts(b)];
  const shared = Math.min(left.length, right.length);
  return left.slice(0, shared).join('\\') === right.slice(0, shared).join('\\');
}

/** `C:\x` or `\\server\share`, from the long form Windows may answer: the shapes the installer can take after `/D=`. */
export function dosPath(folder: string): string | null {
  const plain = folder.startsWith('\\\\?\\UNC\\') ? `\\\\${folder.slice(8)}` : folder.replace(/^\\\\\?\\/, '');
  return /^(?:[A-Za-z]:|\\\\[^?.\\])/.test(plain) && !plain.includes('"') ? plain : null;
}

/** The installer's command line, written as is (NSIS wants `/D=` last and unquoted, whatever the folder holds). It waits
 * until this Faber (`pid`) has ended, installs, writes the outcome into the data folder and opens Faber again. Null when the folder
 * cannot be written that way or holds Faber's data: an install must never go there. */
export function installerLine(folder: string, dataDir: string, reopen: 'window' | 'tray', pid: number): string | null {
  const [into, data] = [dosPath(folder), dosPath(dataDir)];
  if (!into || !data || overlaps(into, data)) return null;
  return `/S /UPDATE /AFTER=${reopen} /PID=${pid} /STATE="${data}" /D=${into}`;
}
