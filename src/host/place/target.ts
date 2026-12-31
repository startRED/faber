// Whether Faber may live in a folder the person picked, and what it would be called there.
import { mkdir, readdir, rm, symlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { newEpoch } from '../../lib/ids.ts';
import { inPlace, type Layout, layoutOf } from '../../lib/place.ts';
import { openRoot, privateDir } from '../../native/index.ts';
import { home as personFolder } from '../../projects/project_settings.ts';
import { sameFolder } from '../../projects/project/git.ts';
import { Fail } from '../../shared/failure.ts';
import { checkedFolder } from '../../store/permissions.ts';
import { CHOICE_FILE } from '../../store/storage.ts';
import { localFolder } from '../folder.ts';
import { insideAProject, insideRepositoryOrStorage } from '../storage_choice.ts';
import { isThere } from './copy.ts';
import { windowsSays } from './windows.ts';

const empty = (folder: string): Promise<boolean> => readdir(folder).then((names) => names.length === 0, (error: NodeJS.ErrnoException) => error.code === 'ENOENT');

/** Private folders, links and file identities: what Faber needs of a disk. FAT and exFAT have none of them. */
async function fits(folder: string): Promise<boolean> {
  const probe = join(folder, `.faber-${newEpoch().slice(0, 12)}`);
  try {
    await privateDir(probe);
    (await openRoot(probe)).close();
    await symlink(folder, join(probe, 'link'), 'junction');
    return true;
  } catch {
    return false;
  } finally {
    await rm(join(probe, 'link'), { force: true }).catch(() => {});
    await rm(probe, { recursive: true, force: true }).catch(() => {});
  }
}

export interface Around {
  config: string;
  local: string;
  /** Where Faber is, its program's folder included. */
  now: readonly string[];
  projects: readonly string[];
}
/** The folder that will hold everything: the picked one when it is an empty `Faber`, else a `Faber` in it. Throws what to tell. */
export async function homeIn(picked: string, { now, projects }: Pick<Around, 'now' | 'projects'>): Promise<string> {
  const refused = (): Fail => new Fail('error.place.folder');
  const chosen = await localFolder(picked).catch(() => { throw refused(); });
  const home = /^faber$/i.test(basename(chosen)) && (await empty(chosen)) ? chosen : join(chosen, 'Faber');
  if (now.some((place) => inPlace(home, place) || inPlace(place, home))) throw new Fail('error.place.here');
  if (!(await empty(home))) throw new Fail('error.place.taken');
  const person = personFolder();
  // The rules for a project's folder refuse the system's own places too.
  if ((await checkedFolder(chosen)) === null && !(dirname(chosen) === chosen)) throw refused();
  if (person !== undefined && sameFolder(home, person)) throw refused();
  if ((await insideRepositoryOrStorage(chosen)) || insideAProject(home, projects)) throw refused();
  if (!(await fits(chosen))) throw new Fail('error.place.disk');
  return home;
}

/**
 * Makes the folders of a place. As in their own profile, its files are for this person, the administrators and the system, and
 * whatever is made below takes that over: `privateDir` says it for one folder only, and Chromium adds a line of its own that
 * would then be all its folders have.
 */
export async function makeHome(to: Layout, program?: string): Promise<void> {
  await mkdir(to.folder, { recursive: true });
  const said = await windowsSays('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
  const person = /S-1-[0-9-]+/.exec(said)?.[0];
  if (person === undefined) throw new Error('Windows did not say who this person is');
  const whole = [person, 'S-1-5-18', 'S-1-5-32-544'].map((who) => `*${who}:(OI)(CI)F`);
  await windowsSays('icacls.exe', [to.folder, '/inheritance:r', '/grant:r', ...whole]);
  // Not the chats' folder: without its record in the data, an empty one is somebody else's to the engine (relocation.ts).
  for (const folder of [to.data, to.window, ...(program === undefined ? [] : [program])]) await mkdir(folder, { recursive: true });
}
/** Nothing of a move may be written over something: neither data nor the choice of a storage folder kept beside it. */
export async function free(data: string, program: string | undefined, { config, local }: Pick<Around, 'config' | 'local'>): Promise<boolean> {
  const to = layoutOf(data, config, local);
  for (const path of [to.data, to.chat, to.window, join(dirname(data), CHOICE_FILE), ...(program === undefined ? [] : [program])]) if (await isThere(path)) return false;
  return true;
}
