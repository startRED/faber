// What the test edition's uninstaller runs before it takes the program away: `<program> edition_remove.js <the folder of the
// applications' data>`. It removes the data folder the edition marked as its own, and what a link in it leads to stays
// (src/store/removal.ts).
import { readdir, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { type Edition, editionAt, homeOf, installedPlaces, InstalledData, isOwn, MARK, touches } from './edition.ts';
import { retryBusy } from './lib/files.ts';
import { removeEntry, removeFolder } from './store/removal.ts';

export async function removeHome(edition: Edition | null, config: string | undefined, env: Readonly<Record<string, string | undefined>>): Promise<void> {
  if (!edition || !config || !path.isAbsolute(config)) throw new Error('only the test edition removes its data');
  const home = homeOf(edition, config);
  if (installedPlaces(env, config).some((place) => touches(home, place))) throw new InstalledData(home);
  const data = path.join(home, 'data');
  // Through a link its files are somebody else's, whatever a mark in there says.
  if (installedPlaces(env, config).some((place) => touches(data, place))) throw new InstalledData(data);
  if (isOwn(edition, data)) {
    // The mark goes last: a removal that is cut can be done again. An antivirus, or a program the edition started and that is
    // just ending, may hold a file for a moment.
    await removeFolder(`${data}-chat-work`, 20_000);
    for (const name of await readdir(data)) if (name !== MARK) await removeEntry(path.join(data, name), 20_000);
    await removeFolder(data, 20_000);
  }
  // What somebody else put beside it stays, and the folder with it.
  await retryBusy(() => rmdir(home)).catch(() => {});
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  await removeHome(editionAt(path.resolve(import.meta.dirname, '..')), process.argv[2], process.env);
}
