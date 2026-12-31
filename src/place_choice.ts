// What the installer runs once the program is in place, as `<program> place_choice.js set <folder>`, for a person who put Faber's
// data somewhere else on the first install; and the uninstaller, `place_choice.js clear`, once the person ticked the box for the
// application's data: the window's folder and what is made again go, also from there. The conversations stay, and so does the
// file that says where they are.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { holdsData, layoutOf, localFolderOf, placeIn, readPlace, roamingFolder, savePlace } from './lib/place.ts';
import { removeFolder } from './store/removal.ts';

type Env = Readonly<Record<string, string | undefined>>;
const configOf = (env: Env): string => {
  const config = roamingFolder(env);
  if (!config || !path.isAbsolute(config)) throw new Error('Windows names no folder for the data of applications');
  return config;
};

/** The first start makes the folders and says whose they are (src/desktop/start.ts). Data an earlier Windows left there goes on. */
export async function choose(home: string, env: Env): Promise<void> {
  if (!path.isAbsolute(home)) throw new Error('not a whole path');
  const config = configOf(env);
  if (readPlace(config).at !== 'default') throw new Error('Faber already has a place');
  await mkdir(home, { recursive: true });
  await savePlace(config, { version: 1, data: placeIn(path.resolve(home)).data, fresh: true });
}

export async function clear(env: Env): Promise<void> {
  const config = configOf(env);
  const found = readPlace(config);
  if (found.at !== 'saved') return;
  const { data } = found.file;
  const { window, compiled, updates } = layoutOf(data, config, localFolderOf(env));
  // At the usual place the uninstaller itself removes them.
  if (updates !== undefined) for (const folder of [window, compiled, updates]) await removeFolder(folder, 20_000).catch(() => {});
  // Nobody ever wrote there: nothing to find again.
  if (found.file.fresh && !holdsData(data)) await savePlace(config, { version: 1, data: path.join(config, 'Faber') });
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [what, home = ''] = process.argv.slice(2);
  await (what === 'set' ? choose(home, process.env) : clear(process.env));
}
