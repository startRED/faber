// The last folders the person worked in and the environments they saved (named sets of folders). A folder is kept as its real
// path, so two spellings of one folder are one entry, and one Faber refuses is never kept. Whether a kept folder can still be
// used is asked again each time the list is shown.
import { stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { equalsIgnoringAsciiCase, takeChars, trim } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import type { FolderView, Recents, RecentsView, SavedEnvironment } from '../shared/store.ts';

/** How many recent folders are kept. */
export const MAX_RECENT = 5;
const MAX_ENVIRONMENTS = 12;
const MAX_FOLDERS = 8;
const MAX_NAME = 60;

/** The real path of a folder Faber may work in, null when it refuses it (`checkedFolder` of permissions). */
export type CheckedFolder = (path: string) => Promise<string | null>;

/** Paths are equal when they name the same place; on Windows letter case does not count. */
export const same = (a: string, b: string): boolean => (process.platform === 'win32' ? equalsIgnoringAsciiCase(a, b) : a === b);

const nameOf = (raw: string): string => takeChars(trim(raw), MAX_NAME);

/** What a file says, within the limits a save keeps: it may have been edited by hand. */
export const bounded = ({ folders, environments, ...rest }: Recents): Recents => ({
  ...rest,
  folders: folders.filter((f) => f !== '').slice(0, MAX_RECENT),
  environments: environments
    .map((e) => ({ ...e, name: nameOf(e.name), folders: e.folders.filter((f) => f !== '').slice(0, MAX_FOLDERS) }))
    .filter((e) => e.name !== '' && e.folders.length)
    .slice(0, MAX_ENVIRONMENTS),
});

export interface RecentsRules {
  /** Whether two spellings name one folder, also when a kept one has become a link to the other. */
  samePlace(a: string, b: string): Promise<boolean>;
  /** With the folder first, once, and the path it is kept by; undefined when it is refused and nothing changes. */
  used(recents: Recents, path: string): Promise<{ recents: Recents; path: string } | undefined>;
  forget(recents: Recents, path: string): Promise<Recents>;
  /** A project's folder moved: the environments point at the new place too. */
  replaceFolder(recents: Recents, old: string, now: string): Promise<{ recents: Recents; path: string } | undefined>;
  /** Saves an environment, over the one with the same name. Throws `Fail` with a key. */
  saveEnvironment(recents: Recents, id: string, name: string, folders: readonly string[]): Promise<Recents>;
  view(recents: Recents): Promise<RecentsView>;
}
export const forgetEnvironment = (recents: Recents, id: string): Recents => ({ ...recents, environments: recents.environments.filter((e) => e.id !== id) });
export const environment = (recents: Recents, id: string): SavedEnvironment | undefined => recents.environments.find((e) => e.id === id);

export const recentsRules = (checkedFolder: CheckedFolder): RecentsRules => {
  const samePlace = async (a: string, b: string): Promise<boolean> => same((await checkedFolder(a)) ?? a, (await checkedFolder(b)) ?? b);
  const without = async (folders: readonly string[], ...gone: readonly string[]): Promise<string[]> => {
    const left: string[] = [];
    for (const f of folders) {
      const matches = await Promise.all(gone.map((g) => samePlace(f, g)));
      if (!matches.includes(true)) left.push(f);
    }
    return left;
  };
  const shown = async (path: string): Promise<FolderView> => {
    const refused = (await checkedFolder(path)) === null;
    const there = !refused && (await stat(path).then((s) => s.isDirectory(), () => false));
    const reason = refused ? 'reason.recents.refused' : there ? null : 'reason.recents.gone';
    const parent = dirname(path);
    return { path, name: basename(path) || path, parent: parent === path || parent === '.' ? '' : parent, reason };
  };
  return {
    samePlace,
    async used(recents, path) {
      const real = await checkedFolder(path);
      if (real === null) return undefined;
      return { recents: { ...recents, folders: [real, ...(await without(recents.folders, real))].slice(0, MAX_RECENT) }, path: real };
    },
    forget: async (recents, path) => ({ ...recents, folders: await without(recents.folders, path) }),
    async replaceFolder(recents, old, now) {
      const real = await checkedFolder(now);
      if (real === null) return undefined;
      const moved = async (e: SavedEnvironment): Promise<SavedEnvironment> => ({ ...e, folders: await Promise.all(e.folders.map(async (f) => ((await samePlace(f, old)) ? real : f))) });
      return {
        recents: { ...recents, folders: [real, ...(await without(recents.folders, old, real))].slice(0, MAX_RECENT), environments: await Promise.all(recents.environments.map(moved)) },
        path: real,
      };
    },
    async saveEnvironment(recents, id, raw, folders) {
      const name = nameOf(raw);
      if (name === '') throw new Fail('error.environment.name');
      const stored: string[] = [];
      for (const folder of folders) {
        const real = await checkedFolder(folder);
        if (real === null) throw new Fail('error.workingFolder');
        if ((await without([real], ...stored)).length) stored.push(real);
      }
      if (!stored.length || stored.length > MAX_FOLDERS) throw new Fail('error.environment.folders');
      const { environments } = recents;
      const at = environments.findIndex((e) => e.name.toLowerCase() === name.toLowerCase());
      if (at < 0 && environments.length >= MAX_ENVIRONMENTS) throw new Fail('error.environment.full');
      const saved = { ...environments[at], id: environments[at]?.id ?? id, name, folders: stored };
      return { ...recents, environments: at < 0 ? [...environments, saved] : environments.with(at, saved) };
    },
    view: async ({ folders, environments }) => ({
      folders: await Promise.all(folders.map(shown)),
      environments: await Promise.all(environments.map(async ({ id, name, folders: inside }) => ({ id, name, folders: await Promise.all(inside.map(shown)) }))),
    }),
  };
};
