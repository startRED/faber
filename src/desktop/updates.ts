// What the shell asks of the updater. The updater itself is the installer's lane (`src/desktop/update.ts`): until it lands,
// this one never updates and says so, as a run from source does.

import type { UpdateStatus } from '../shared/screen.ts';

export interface Updater {
  /** Where the update is, as the screen shows it. */
  status(): UpdateStatus;
  check(): Promise<UpdateStatus>;
  restart(): Promise<void>;
  /** A CLI or catalog install runs: no update ends the process until the answer is called. Throws when one is closing it. */
  holdInstall(): () => void;
  /** What was typed and not sent, the preview switch and the window being on screen: each can hold an install back. */
  draftDirty(dirty: boolean): void;
  settings(settings: { previews?: boolean }): void;
}

export const noUpdater: Updater = {
  status: () => ({ phase: 'none' }),
  check: () => Promise.reject(new Error('error.host.noWindow')),
  restart: () => Promise.reject(new Error('error.host.noWindow')),
  holdInstall: () => () => {},
  draftDirty: () => {},
  settings: () => {},
};
