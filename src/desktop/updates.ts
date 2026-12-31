// Joins the updater (`update.ts`) to this desktop: its window, its engine's process and the drafts of its screen. A run from
// source, a hidden one and one with its own data folder never update themselves; that rule is the updater's own.
import type { EngineCalls } from '../contract/events.ts';
import type { UpdateStatus } from '../shared/screen.ts';
import type { Link } from './link.ts';
import { log } from './update/notes.ts';
import { countsAsVisible } from './update/rules.ts';
import { createUpdater, type UpdateHost, type Updater } from './update.ts';

/** What the shell asks of the updater. */
export interface Updates {
  /** Where the update is, as the screen shows it. */
  status(): UpdateStatus;
  check(): Promise<UpdateStatus>;
  restart(): Promise<void>;
  /** A CLI or catalog install runs: no update ends the process until the answer is called. Throws when one is closing it. */
  holdInstall(): () => void;
  draftDirty(dirty: boolean): void;
  /** The preview switch may have been turned off. */
  settingsChanged(): void;
  /** Looks for updates from now on. */
  keep(): void;
}

export interface UpdateParts extends Pick<UpdateHost, 'version' | 'exe' | 'dataDir' | 'downloads' | 'packaged' | 'hidden' | 'customData' | 'fetch' | 'previews' | 'shutDown' | 'exit' | 'wanted' | 'relaunch' | 'announce'> {
  engine(): Pick<Link<EngineCalls>, 'call' | 'note'> | null;
  /** The main window; null when it was closed to the tray. */
  window(): { revealed: boolean; visible: boolean; minimized: boolean } | null;
}

export function desktopUpdates(parts: UpdateParts, create: (host: UpdateHost) => Updater = createUpdater): Updates {
  const { engine, window, ...host } = parts;
  let dirty = false;
  const note = (stage: string) => (error: unknown) => log(parts.dataDir, stage, error instanceof Error ? error.message : String(error));
  const updater = create({
    ...host,
    draftDirty: () => dirty,
    windowVisible() {
      const now = window();
      return now !== null && countsAsVisible(now.revealed, now.visible, now.minimized);
    },
    async closeAdmission(stopping) {
      const link = engine();
      // An engine that did not answer did not close either: the update waits.
      const closed = await link?.call('installAdmit', { stopping }).catch(note('admission-failed'));
      return closed === true && link ? () => link.note('installRelease', null) : null;
    },
    // The person asked for this restart: a list that cannot be written does not stop it.
    noteResume: async () => void (await engine()?.call('installNoteResume', null).catch(note('resume-failed'))),
  });
  return {
    status: updater.status,
    check: updater.checkNow,
    restart: updater.restartNow,
    holdInstall: updater.setupRunning,
    draftDirty: (now) => void (dirty = now),
    settingsChanged: updater.discardDisallowed,
    keep: () => void updater.keepUpdated(new AbortController().signal).catch(note('update-loop')),
  };
}
