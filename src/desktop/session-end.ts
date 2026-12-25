// The end of the Windows session, told to windows only: Faber in the tray has none. A window that is never shown, with no page
// in it, hears it from the start of Faber to its end. A program that asks Faber to close (`taskkill` with no `/F`) closes it too,
// so another takes its place, unless Faber is ending.
import { BaseWindow } from 'electron';

export function hearSessionEnd(ending: () => void, quitting: () => boolean): void {
  if (process.platform !== 'win32') return;
  const listener = new BaseWindow({ show: false, width: 1, height: 1, frame: false, skipTaskbar: true, focusable: false });
  listener.on('session-end', ending);
  // Not at once: a process that exits closes it as well.
  listener.on('closed', () => setImmediate(() => quitting() || hearSessionEnd(ending, quitting)));
}
