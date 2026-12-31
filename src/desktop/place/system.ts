// What Windows itself remembers of the program: its folder in the registry, the start with Windows and the shortcuts. The
// installer writes the first (installer/windows/transaction.nsh), and an update goes where they say.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { app, shell } from 'electron';
import { windowsSays } from '../../host/place/windows.ts';
import { samePlace } from '../../lib/place.ts';
import { adoptAutostart } from '../autostart.ts';

const PLACE = 'HKCU\\Software\\github\\Faber';
const UNINSTALL = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Faber';

/** The registry's values for a program in `folder`, as the installer writes them. */
export const values = (folder: string): [key: string, name: string | null, value: string][] => [
  [PLACE, null, folder],
  [UNINSTALL, 'DisplayIcon', `"${folder}\\faber.exe"`],
  [UNINSTALL, 'InstallLocation', `"${folder}"`],
  [UNINSTALL, 'UninstallString', `"${folder}\\uninstall.exe"`],
];
/** `reg.exe` reads a backslash before a quote as part of the text, so a quoted value has its quotes written `\"`. */
const add = (key: string, name: string | null, value: string): Promise<string> =>
  windowsSays('reg.exe', ['add', key, ...(name === null ? ['/ve'] : ['/v', name]), '/t', 'REG_SZ', '/d', value, '/f', '/reg:64']);

/** Points Windows at the program in `folder` in place of the ones in `before`. The registry must work; a shortcut that cannot be
 * changed still opens the old program, which hands over to the new one. */
export async function pointWindows(folder: string, before: readonly string[]): Promise<void> {
  let failed: unknown;
  for (const [key, name, value] of values(folder)) await add(key, name, value).catch((error: unknown) => { failed ??= error; });
  await adoptAutostart(path.join(folder, 'faber.exe')).catch(() => {});
  const roaming = app.getPath('appData');
  const pinned = path.join(roaming, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar');
  const places = [path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), app.getPath('desktop'), pinned];
  for (const place of places) {
    for (const name of await readdir(place).catch(() => [])) {
      if (!/\.lnk$/i.test(name)) continue;
      const link = path.join(place, name);
      try {
        const { target } = shell.readShortcutLink(link);
        if (!before.some((old) => samePlace(path.dirname(target), old)) || !/^faber\.exe$/i.test(path.basename(target))) continue;
        shell.writeShortcutLink(link, 'update', { target: path.join(folder, 'faber.exe'), cwd: folder, icon: path.join(folder, 'faber.exe'), iconIndex: 0 });
      } catch {
        // Somebody else's shortcut, or one that cannot be read.
      }
    }
  }
  // Told last: the shortcuts do not wait for a registry that is busy.
  if (failed !== undefined) throw failed;
}
