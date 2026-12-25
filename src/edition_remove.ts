// What the test edition's uninstaller runs before it takes the program away: `<program> edition_remove.js <the folder of the
// applications' data>`. It removes the edition's own folder, and what a link in it leads to stays (src/store/removal.ts).
import path from 'node:path';
import { type Edition, editionAt, homeOf, installedPlaces, InstalledData, touches } from './edition.ts';
import { removeFolder } from './store/removal.ts';

export async function removeHome(edition: Edition | null, config: string | undefined, env: Readonly<Record<string, string | undefined>>): Promise<void> {
  if (!edition || !config || !path.isAbsolute(config)) throw new Error('only the test edition removes its data');
  const home = homeOf(edition, config);
  if (installedPlaces(env, config).some((place) => touches(home, place))) throw new InstalledData(home);
  // An antivirus, or a program the edition started and that is just ending, may hold a file for a moment.
  await removeFolder(home, 20_000);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  await removeHome(editionAt(path.resolve(import.meta.dirname, '..')), process.argv[2], process.env);
}
