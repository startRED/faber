// The end of the Windows session, told to windows only: Faber in the tray has none. A window that is never shown, with no page
// in it, hears it from the start of Faber to its end.
import { BaseWindow } from 'electron';

export function hearSessionEnd(ending: () => void): void {
  if (process.platform !== 'win32') return;
  const listener = new BaseWindow({ show: false, width: 1, height: 1, frame: false, skipTaskbar: true, focusable: false });
  listener.on('session-end', ending);
}
