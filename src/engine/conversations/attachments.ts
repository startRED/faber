// The files a person attached to a message, in the folder where the agent can open them. A temporary chat keeps a list of
// its own, written before any of their contents, so what it leaves behind after a crash is found and removed, and only that.
import { lstat, mkdir, open, realpath, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { missing } from '../../lib/files.ts';
import { Fail } from '../../shared/failure.ts';
import type { Attachment } from '../../shared/store.ts';
import { hostWriteAllowed } from '../../store/permissions.ts';
import { decoded, saveFiles, validateAttachments } from '../../store/workspace.ts';

type Around = Pick<Services, 'conversations' | 'dataDir' | 'newId'>;
interface Place {
  /** What the file rules are judged from. */
  readonly root: string;
  readonly folder: string;
}
/** A chat keeps them in its working folder; a project's are in the data folder, never among the person's own files. */
const placeOf = (root: string, { id, area }: Read): Place => {
  return { root, folder: area === 'chat' ? join(root, 'attachments') : join(root, 'attachments', id) };
};

const refused = (): Fail => new Fail('error.projectSandbox');
const gone = (): Fail => new Fail('error.conversationGone');

/** One private file: empty until the record on the disk says whose it is. */
const saveOwned = async (s: Around, c: Read, { root, folder }: Place, { name, base64 }: Attachment): Promise<string> => {
  const bytes = decoded(base64);
  const extension = extname(basename(name.replaceAll('\\', '/')));
  const stem = `${c.id}-${s.newId()}`;
  const path = join(folder, stem + (stem.length + extension.length <= 255 && /^\.[A-Za-z0-9]+$/.test(extension) ? extension : ''));
  if (!bytes || !hostWriteAllowed(root, relative(root, path))) throw refused();
  const file = await open(path, 'wx').catch(() => {
    throw refused();
  });
  try {
    s.conversations.edit(c.id, 'conversations', (r) => void (r.temporaryAttachments = [...(r.temporaryAttachments ?? []), path]));
    await s.conversations.saved(c.id);
    if (s.conversations.get(c.id) !== c) throw gone();
    await file.writeFile(bytes).catch(() => {
      throw refused();
    });
  } finally {
    await file.close();
  }
  return path;
};

/** Saves the files of a message, all or none of them wanted, and answers the names they got. */
export const saveAttachments = async (s: Around, id: string, files: readonly Attachment[]): Promise<string[]> => {
  const c = await s.conversations.open(id);
  const release = s.conversations.hold(id);
  const saved: string[] = [];
  try {
    const place = placeOf(c.area === 'chat' ? await s.conversations.folder(id) : s.dataDir, c);
    if (c.temporary) {
      validateAttachments([], files);
      if (!hostWriteAllowed(place.root, relative(place.root, place.folder))) throw refused();
      await mkdir(place.folder, { recursive: true }).catch(() => {
        throw refused();
      });
      for (const file of files) saved.push(await saveOwned(s, c, place, file));
    } else saved.push(...(await saveFiles(place.root, place.folder, files)));
    if (saved.length !== files.length) throw refused();
    // Deleted meanwhile: its folder is gone already, so nothing else would remove these.
    if (s.conversations.get(id) !== c) throw gone();
    return saved.map((path) => basename(path));
  } catch (e) {
    if (s.conversations.get(id) !== c) await Promise.all(saved.map((path) => rm(path, { force: true }).catch(() => {})));
    throw e;
  } finally {
    release();
  }
};

/** Anything about a temporary chat's files that is not as Faber left it stops the deletion. */
export const ownedFiles = async (root: string, c: Read): Promise<string[]> => {
  const files = c.temporaryAttachments ?? [];
  if (!files.length) return [];
  const { folder } = placeOf(root, c);
  const doubt = (): Fail => new Fail('error.chat.deleteFailed');
  const linked = async (path: string): Promise<boolean> => lstat(path).then((found) => found.isSymbolicLink(), (e: unknown) => {
    if (missing(e)) return false;
    throw doubt();
  });
  if ((await linked(join(root, 'attachments'))) || (await linked(folder))) throw doubt();
  const expected = await realpath(folder).catch(() => undefined);
  const owned = new Set<string>();
  for (const path of files) {
    if (!isAbsolute(path) || path.split(/[\\/]/).includes('..')) throw doubt();
    const found = await lstat(path).catch((e: unknown) => {
      if (missing(e)) return undefined;
      throw doubt();
    });
    if (!found) continue;
    const real = await realpath(path);
    if (!found.isFile() || expected === undefined || dirname(real) !== expected || !basename(path).startsWith(`${c.id}-`)) throw doubt();
    if (!hostWriteAllowed(root, join(relative(root, folder), basename(path)))) throw doubt();
    owned.add(real);
  }
  return [...owned];
};
