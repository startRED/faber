// Which folders touch, and whether the last run left a restore half done.
import { lstatSync, readdirSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { withoutLast } from '../../lib/text.ts';
import { hexName, uuidName } from '../../projects/rewind/store.ts';
import { Fail } from '../../shared/failure.ts';

const spelled = (path: string): string => {
  const plain = withoutLast(path.replaceAll('\\', '/').replace(/^\/\/\?\//, ''), '/');
  return process.platform === 'win32' ? plain.toLowerCase() : plain;
};
/** The same folder, or one inside the other. */
export const overlap = (a: string, b: string): boolean => {
  const [one, other] = [spelled(a), spelled(b)];
  return one === other || one.startsWith(`${other}/`) || other.startsWith(`${one}/`);
};
/** The files of a point go back only to the folder they came from. */
export const sameFolder = async (current: string, saved: string): Promise<void> => {
  const [now, then] = await Promise.all([current, saved].map((path) => realpath(path).catch(() => null)));
  if (now === null || now !== then) throw new Fail('error.rewind.folderChanged');
};

/** True, false when nothing is there, and a throw for anything that is no plain folder. */
const folderThere = (path: string): boolean => {
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (found && !found.isDirectory()) throw new Error('not a folder');
  return found !== undefined;
};
/**
 * Is a restore's journal there, or something that cannot be told apart from one? Then nothing may start before it is finished.
 * Asked while the engine is put together, before anything of the last run goes on: a look at the names of one folder per project.
 */
export const pendingRecovery = (data: string): boolean => {
  const root = join(data, 'rewind');
  try {
    if (!folderThere(root)) return false;
    return readdirSync(root).some((name) => {
      const journals = join(root, name, 'journals');
      return hexName(name.toLowerCase(), 64) && folderThere(join(root, name)) && folderThere(journals) && readdirSync(journals).some((file) => file.endsWith('.json') && uuidName(file.slice(0, -5).toLowerCase()));
    });
  } catch {
    return true;
  }
};
/** The history was used here before. */
export const historyThere = (data: string): boolean => lstatSync(join(data, 'rewind'), { throwIfNoEntry: false }) !== undefined;
