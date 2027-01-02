// Keeps an installed Faber on the latest release without the owner doing anything.
//
// Faber checks on opening and every six hours, or every five minutes with previews on, in the background (R551, R636). A downloaded update waits until the window is
// closed to the tray or minimized and no work, terminal command, running app, setup install or unsent draft is active. The person can also choose "Update
// ready, restart" (`restartNow`).
//
// The install is handed to the installer itself (installer/windows/faber.nsi), which waits until this process
// has ended, puts the new files in place whole or not at all, writes the outcome into the data folder and opens
// Faber again: with its window for the person's own restart, in the tray for the idle install. Faber 2.0 needed a copy of
// itself for that; an Electron program does not run from a copy of its one file.
//
// The download is written to a new temporary folder as it arrives and never sits in memory. Its signature is checked before
// it is kept (`release.ts`) and its hash again right before it runs.
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, open, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { codeOf, missing, retryBusy } from '../lib/files.ts';
import { holdsOnly, removeFolder } from '../store/removal.ts';
import { savedSettings } from './rules.ts';
import { decodePublicKey, type PublicKey } from './update/minisign.ts';
import {
  type Failed, type Reason, forgetFailed, forgetTried, installNotes, loadFailure, log, noteFailed, noteTried, nowSecs, reasonOf, triedRecently,
} from './update/notes.ts';
import { type Fetch, type Release, RELEASE_KEY, download, feedOf, holdUnchanged, readFeed } from './update/release.ts';
import {
  CHECK_EVERY, type Gate, LATER_DOWNLOAD, LOOK_EVERY, PREVIEW_CHECK_EVERY, RETRY_AFTER, START_CHECK, type Status, type Who, admit, beginSetup, createMeter,
  eligibleForUpdates, installerLine,
} from './update/rules.ts';
import { isUpgrade } from './update/version.ts';

/** The temporary folders of installs start with this, those of Faber 2.0 too. */
const FOLDER = 'faber-update-';
/** The whole name both give one, version and six random characters: the temporary folder is everybody's. */
const OURS = /^faber-update-\d[\w.-]*-[A-Za-z0-9]{6}$/;
const INSTALLER = 'Faber-setup.exe';
const COPY = 'faber-update.exe';
/** All such a folder ever holds. The last two are 2.0's: the program that ran the installer, and the Faber it kept. */
const HELD = [INSTALLER, COPY, 'faber-kept.exe'];
const unusable = (error: unknown): boolean => missing(error) || ['Changed', 'EACCES', 'EPERM', 'PermissionDenied', 'EBUSY', 'ResourceBusy'].includes(codeOf(error) ?? '');

/** The update as the screen reads it: where it is now, and the last install that failed. */
export interface Shown extends Status { failed?: Failed }

/** What the updater asks of the rest of the desktop. */
export interface UpdateHost {
  version: string;
  /** The installed `faber.exe`. */
  exe: string;
  dataDir: string;
  /** Where updates are downloaded, for a person who chose Faber's place; undefined: the system's temporary folder. */
  downloads?: string | undefined;
  packaged: boolean;
  hidden: boolean;
  /** `FABER_DATA_DIR` was set: a test. */
  customData: boolean;
  /** By the proxy the environment names, else as Windows is set, with its certificates, as the 2.0 updater did. */
  fetch: Fetch;
  previews: () => boolean;
  /** `countsAsVisible` of the main window. */
  windowVisible: () => boolean;
  draftDirty: () => boolean;
  /** Closes the engine to new work and answers how to open it again; null when an answer runs. With `stopping`, the
   * person's own restart, only an install the agent makes holds it back. */
  closeAdmission: (stopping: boolean) => Promise<(() => void) | null>;
  /** Notes the work that is cut, so it goes on after the restart. */
  noteResume: () => Promise<void>;
  /** The cleanup Quit does; the process ends right after. */
  shutDown: () => Promise<void>;
  /** Ends every process of this Faber now. */
  exit: () => void;
  /** Somebody opened Faber while it was closing: it comes back with its window. */
  wanted: () => boolean;
  /** Starts Faber again and ends this one. */
  relaunch: (tray: boolean) => void;
  announce: (shown: Shown) => void;
  /** For the proofs, which sign with a key of their own. */
  key?: string;
  feed?: (previews: boolean) => string;
}

interface Kept { release: Release; folder: string; sha256: string }

export interface Updater {
  status: () => Shown;
  /** "Check for updates now": one look outside the clock. Throws the screen's `error.update.*` keys. */
  checkNow: () => Promise<Shown>;
  restartNow: () => Promise<void>;
  /** A CLI install of the setup screen begins: refused once an update install is decided. The answer ends it. */
  setupRunning: () => () => void;
  /** Drops a kept preview once previews are turned off. */
  discardDisallowed: () => void;
  /** The background loop, until the signal. */
  keepUpdated: (signal: AbortSignal) => Promise<void>;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** No process runs `file`: Windows refuses to open a running program for writing. */
async function free(file: string): Promise<boolean> {
  try {
    await (await open(file, 'r+')).close();
    return true;
  } catch (error) {
    // A file that is not there, or may not be written for another reason, says nothing of a running one.
    return (error as NodeJS.ErrnoException).code !== 'EBUSY';
  }
}

/** Removes what earlier installs left in the temporary folder, 2.0's too. A folder whose installer still runs is left whole. */
export async function sweep(temp: string = tmpdir()): Promise<void> {
  for (const name of await readdir(temp).catch(() => [] as string[])) {
    if (!OURS.test(name)) continue;
    const folder = path.join(temp, name);
    if (await holdsOnly(folder, HELD) && await free(path.join(folder, INSTALLER)) && await free(path.join(folder, COPY))) {
      await removeFolder(folder, 0).catch(() => {});
    }
  }
}

/** Starts the installer on its own: it outlives this process. Answers once Windows has started it. No shell runs. */
function launch(file: string, line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, [line], { cwd: path.dirname(file), detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export function createUpdater(host: UpdateHost): Updater {
  const gate: Gate = { setups: 0, installing: false };
  const eligible = process.platform === 'win32' && eligibleForUpdates(host.packaged, host.hidden, host.customData);
  const key: PublicKey = decodePublicKey(host.key ?? RELEASE_KEY);
  const feed = host.feed ?? feedOf;
  const note = (stage: string, detail: string) => log(host.dataDir, stage, detail);
  const savedPreviews = async () => (await savedSettings(host.dataDir))?.previews === true;
  let kept: Kept | null = null;
  let stage: Status = { phase: 'none' };
  let looking = false;
  let failed: Failed | null | undefined;
  let tried = '';

  const status = (): Shown => {
    const now: Status = stage.phase === 'none' && kept ? { phase: 'ready' } : stage;
    return failed ? { ...now, failed } : { ...now };
  };
  const show = (next: Status) => {
    stage = next;
    host.announce(status());
  };
  const startup = new AbortController();
  const deadline = setTimeout(() => startup.abort(), START_CHECK);
  void loadFailure(host.dataDir, host.version, startup.signal).then((saved) => {
    if (failed === undefined && saved) {
      failed = saved;
      host.announce(status());
    }
  }).catch(() => {}).finally(() => clearTimeout(deadline));
  const drop = (gone: Kept | null) => {
    if (gone) void rm(gone.folder, { recursive: true, force: true }).catch(() => {});
  };
  const discardDisallowed = (previews = host.previews()) => {
    if (!kept || gate.installing || isUpgrade(host.version, kept.release.version, previews)) return;
    drop(kept);
    kept = null;
    host.announce(status());
  };

  /** Both folders are resolved first, so a junction, a short name or a `..` cannot hide that they are the same place. */
  const line = async (reopen: 'window' | 'tray'): Promise<string | null> => {
    try {
      return installerLine(await realpath(path.dirname(host.exe)), await realpath(host.dataDir), reopen, process.pid);
    } catch {
      return null;
    }
  };

  /** The kept update is on its way in: from the person's press on, no other takes its place. */
  const leaving = () => gate.installing || stage.phase === 'installing';

  const fetchRelease = async (release: Release): Promise<void> => {
    const into = host.downloads ?? tmpdir();
    await mkdir(into, { recursive: true });
    const folder = await mkdtemp(path.join(into, `${FOLDER}${release.version.replace(/[^A-Za-z0-9.-]/g, '_')}-`));
    try {
      const meter = createMeter();
      // A kept update stays on offer while a newer one arrives.
      if (!kept) show({ phase: 'downloading' });
      const sha256 = await download(host.fetch, release, key, path.join(folder, INSTALLER), AbortSignal.timeout(LATER_DOWNLOAD), (chunk, total) => {
        const next = meter(chunk, total, performance.now());
        if (next && stage.phase === 'downloading') show(next);
      });
      // The person may have turned previews off, or restarted into the kept update, meanwhile.
      const previews = await savedPreviews();
      if (leaving() || !isUpgrade(host.version, release.version, previews)) {
        drop({ release, folder, sha256 });
        return;
      }
      drop(kept);
      kept = { release, folder, sha256 };
      host.announce(status());
    } catch (error) {
      await rm(folder, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  };

  /** One look for a release: whether it worked, or null when a good kept update is installed first. One whose install
   * failed may never work, and the release after it may be the one that does. With previews on the newest takes its place:
   * another one lands within the hour, and the person waits for that change. Only a look `asked` for shows on the screen. */
  const look = async (asked: boolean): Promise<boolean | null> => {
    const previous = kept;
    const controller = new AbortController();
    const late = Promise.withResolvers<never>();
    const timer = setTimeout(() => {
      controller.abort();
      late.reject(new Error('update check timed out'));
    }, START_CHECK);
    try {
      const present = previous ? retryBusy(() => access(path.join(previous.folder, INSTALLER))).then(() => true, (error: unknown) => !unusable(error)) : true;
      const [notes, exists] = await Promise.race([Promise.all([installNotes(host.dataDir, host.version, controller.signal), present]), late.promise]);
      ({ failed, tried } = notes);
      if (!exists && previous === kept && !gate.installing) {
        drop(previous);
        kept = null;
      }
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
    const previews = await savedPreviews();
    discardDisallowed(previews);
    const before = kept?.release.version;
    if (before !== undefined && !previews && tried.split(' ')[0] !== before && failed?.version !== before) return null;
    if (before === undefined && asked) show({ phase: 'checking' });
    let step = 'check-failed';
    try {
      const found = await readFeed(host.fetch, feed(previews), 'windows-x86_64', AbortSignal.timeout(START_CHECK));
      // The person restarted into the kept update meanwhile: it is not taken from under its own install.
      if (leaving()) return false;
      if (!found || !isUpgrade(host.version, found.version, previews)) {
        // Nothing newer is offered any more: there is nothing to keep or try again.
        forgetFailed(host.dataDir);
        failed = null;
        drop(kept);
        kept = null;
        return true;
      }
      // Already here: the whole installer is not downloaded again at every look.
      if (found.version === kept?.release.version) return true;
      step = 'download-failed';
      await fetchRelease(found);
      return true;
    } catch (error) {
      note(step, messageOf(error));
      return false;
    } finally {
      if (stage.phase !== 'installing') show({ phase: 'none' });
    }
  };

  /** False when nothing was touched. Otherwise this process ends, whatever happened: the engine was shut down for the install. */
  const install = async (who: Who): Promise<boolean> => {
    discardDisallowed(await savedPreviews());
    const chosen = kept;
    const command = await line(who === 'owner' ? 'window' : 'tray');
    if (!chosen || !command || chosen !== kept || gate.installing || gate.setups) return false;
    const { version } = chosen.release;
    const busy = () => who === 'later' && (host.windowVisible() || host.draftDirty());
    if (busy()) return false;
    let invalid = false;
    let closeFile: (() => void) | undefined;
    const admitted = await admit(gate, who, {
      close: async () => {
        const late = Promise.withResolvers<null>();
        let stopped = false;
        const timeout = () => {
          stopped = true;
          late.resolve(null);
        };
        let timer = setTimeout(timeout, START_CHECK);
        // Limit time without progress, not the time to read the entire installer.
        const progress = () => {
          if (stopped) throw new Error('installer check timed out');
          clearTimeout(timer);
          timer = setTimeout(timeout, 3_000);
        };
        let reopen: (() => void) | null = null;
        try {
          // A missing download should not interrupt work on a manual restart.
          if (who === 'owner' && await Promise.race([retryBusy(() => access(path.join(chosen.folder, INSTALLER))), late.promise]) === null) return null;
          progress();
          const closing = host.closeAdmission(who === 'owner').catch(() => null);
          reopen = await Promise.race([closing, late.promise]);
          if (!reopen) {
            void closing.then((release) => release?.()).catch(() => {});
            return null;
          }
          if (busy() || chosen !== kept) return null;
          progress();
          const checking = holdUnchanged(chosen.folder, INSTALLER, chosen.sha256, progress);
          const held = await Promise.race([checking, late.promise]);
          if (!held) {
            void checking.then((file) => file.close()).catch((error: unknown) => {
              if (codeOf(error) === 'Changed' && chosen === kept) {
                kept = null;
                drop(chosen);
                host.announce(status());
              }
            });
            return null;
          }
          if (chosen !== kept) {
            held.close();
            return null;
          }
          closeFile = () => held.close();
          return reopen;
        } catch (error) {
          invalid = unusable(error);
          return null;
        } finally {
          clearTimeout(timer);
          if (!closeFile) reopen?.();
        }
      },
      editing: busy,
      mark: () => noteTried(host.dataDir, version),
      unmark: () => forgetTried(host.dataDir),
    });
    if (!admitted) {
      closeFile?.();
      if (invalid && chosen === kept && !gate.installing) {
        kept = null;
        drop(chosen);
        show({ phase: 'none' });
        await guarded();
        if (who === 'owner') throw new Error('error.update.failed');
      }
      return false;
    }
    try {
      if (who === 'owner') await host.noteResume();
      await host.shutDown();
      await launch(path.join(chosen.folder, INSTALLER), (host.wanted() && (await line('window'))) || command);
      note('handed-over', version);
      host.exit();
    } catch (error) {
      const reason: Reason = reasonOf(error);
      note('install-failed', messageOf(error));
      noteFailed(host.dataDir, version, reason);
      host.relaunch(who === 'later' && !host.wanted());
    } finally {
      closeFile?.();
    }
    return true;
  };

  /** A version tried less than a day ago waits, so an installer that keeps failing never closes and opens Faber again and
   * again; the person can still install it. */
  const installWhenIdle = async (): Promise<void> => {
    if (kept && !host.windowVisible() && !triedRecently(tried, kept.release.version, nowSecs())) await install('later');
  };

  const guarded = async (asked = false): Promise<boolean | null | 'busy'> => {
    if (looking) return 'busy';
    looking = true;
    try { return await look(asked); } finally { looking = false; }
  };

  return {
    status,
    discardDisallowed,
    setupRunning: () => {
      if (!beginSetup(gate)) throw new Error('error.update.closing');
      let ended = false;
      return () => {
        if (!ended) gate.setups -= 1;
        ended = true;
      };
    },
    checkNow: async () => {
      if (!eligible) throw new Error('error.update.checkFailed');
      if (!(await line('tray'))) throw new Error('error.update.none');
      if (stage.phase !== 'installing') {
        const worked = await guarded(true);
        // One is on offer already while a newer one arrives: nothing failed.
        if (worked === false || (worked === 'busy' && !kept)) throw new Error('error.update.checkFailed');
      }
      return status();
    },
    restartNow: async () => {
      if (!eligible || !kept) throw new Error('error.update.none');
      show({ phase: 'installing' });
      if (!(await line('window'))) {
        show({ phase: 'none' });
        throw new Error('error.update.failed');
      }
      if (!(await install('owner'))) {
        show({ phase: 'none' });
        throw new Error('error.update.busy');
      }
    },
    keepUpdated: async (signal) => {
      if (!eligible) return;
      if (!(await line('tray'))) {
        note('no-safe-folder', 'Faber stays on this version');
        return;
      }
      await sweep();
      if (host.downloads !== undefined) await sweep(host.downloads);
      let next = 0;
      let previews: boolean | undefined;
      while (!signal.aborted) {
        const selected = await savedPreviews();
        if (signal.aborted) return;
        if (selected !== previews) {
          previews = selected;
          discardDisallowed(previews);
          next = 0;
        }
        if (performance.now() >= next) {
          const worked = await guarded();
          if (typeof worked === 'boolean') next = performance.now() + (!worked ? RETRY_AFTER : previews ? PREVIEW_CHECK_EVERY : CHECK_EVERY);
        }
        await installWhenIdle();
        await pause(LOOK_EVERY, undefined, { signal }).catch(() => {});
      }
    },
  };
}
