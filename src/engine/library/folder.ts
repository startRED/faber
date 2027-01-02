// Where a conversation works, without making anything: what `@` lists and where its delivered files are looked for.
import { lstat, readlink } from 'node:fs/promises';
import { join, parse, resolve, sep } from 'node:path';
import { workers, type Workers } from '../../lib/workers.ts';
import type { Services } from '../../contract/ports.ts';
import { elsewhere, type FileRef } from '../../projects/fileview.ts';
import { nativePath } from '../../projects/project/git.ts';
import { WINDOWS } from '../../store/permissions/path.ts';
import type { Read } from '../../contract/state.ts';

/** A missing project gives undefined, a refused copy gives null. */
export const folderOf = async (s: Services, c: Pick<Read, 'id' | 'area' | 'projectId' | 'copy' | 'workingFolder'>): Promise<string | null | undefined> => {
  if (c.area === 'chat') return c.workingFolder ?? join(s.chatDir, c.id);
  const project = s.store.projects.now().find((p) => p.id === c.projectId);
  return project && (c.copy ? s.copies.folder(c.id, c.copy) : project.path);
};

/** How the project map names what it shows: `map:` and the id of a project, or of a conversation with a copy of its own. */
export const onMap = (id: string): string | undefined => (id.startsWith('map:') ? id.slice(4) : undefined);
/** The folder a view on the screen reads files from. */
export const shownFolder = async (s: Services, id: string): Promise<string | null> => {
  const at = onMap(id);
  if (at === undefined) return s.conversations.folder(id);
  // Resolved, as a conversation's is: the folder the person added may stand behind a link.
  if (s.projects.get(at)) return s.projects.folder(at);
  // Only a conversation of a project has a copy to show; a chat's folder is no map.
  return s.conversations.listed().some((row) => row.id === at && row.area === 'project') ? s.conversations.folder(at) : null;
};

// A disconnected drive must not hold up the worker that saves conversations.
export async function folderJob<T>(s: Services, check: (pool: Workers) => Promise<T>): Promise<T | undefined> {
  if (s.folderWorker === null) return undefined;
  const pool = (s.folderWorker ??= workers());
  const late = Promise.withResolvers<undefined>();
  const cancel = s.clock.after(10_000, () => {
    late.resolve(undefined);
    if (s.folderWorker !== pool) return;
    delete s.folderWorker;
    void pool.close().catch(() => {});
  });
  try {
    const result = await Promise.race([check(pool), late.promise]);
    return s.folderWorker === pool ? result : undefined;
  } catch (error) {
    if (s.folderWorker === pool) throw error;
    return undefined;
  } finally {
    cancel();
  }
}

/** Checked like a launch checks it: a link put there since may lead somewhere that is not allowed. */
export async function checked(s: Services, folder: string | null | undefined, file?: string): Promise<string | undefined> {
  if (folder == null) return undefined;
  if (file !== undefined) return folderJob(s, (pool) => pool.run('insideFolder', folder, file));
  return (await folderJob(s, (pool) => pool.run('checkedFolder', folder))) ?? undefined;
}

/** Where the links on the way of a folder really lead, each read without following it: asking the system would already touch
 * the network a link points at. Null when one leaves the disks of this PC. */
async function onThisPc(path: string): Promise<string | null> {
  let at = parse(resolve(path)).root;
  let rest = resolve(path).slice(at.length).split(sep).filter(Boolean);
  for (let links = 0; rest.length; ) {
    const next = join(at, rest[0]!);
    if (!(await lstat(next)).isSymbolicLink()) {
      at = next;
      rest = rest.slice(1);
      continue;
    }
    const target = resolve(at, nativePath(await readlink(next)));
    if ((links += 1) > 16 || (WINDOWS && !/^[a-z]:\\/i.test(target))) return null;
    at = parse(target).root;
    rest = [...target.slice(at.length).split(sep).filter(Boolean), ...rest.slice(1)];
  }
  return at;
}

/** The file a reply names by its whole path, outside the conversation's folder: the folder where the disk really has it,
 * judged again there, since a link on the way may lead to a protected place. */
export async function elsewhereChecked(s: Services, raw: string): Promise<{ root: string; at: FileRef } | null> {
  const written = elsewhere(raw);
  const real = written && (await onThisPc(written.root).catch(() => null));
  if (!real || elsewhere(join(real, written.at.path))?.at.path !== written.at.path) return null;
  const root = await checked(s, real);
  return root === undefined ? null : { root: nativePath(root), at: written.at };
}
