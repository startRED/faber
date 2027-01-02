// Files, media and the window: what the engine answers with the desktop's main process. A command the window answers by itself
// (`screen_ready`, `visual_*`) never comes here (src/desktop/main.ts).
import { constants } from 'node:fs';
import { chmod, copyFile, open, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path';
import type { LeafFactory, Services } from '../contract/ports.ts';
import { newEpoch } from '../lib/ids.ts';
import { localFolder } from '../host/folder.ts';
import { failedView, type FileRef, literal, parse, view, viewAt } from '../projects/fileview.ts';
import { plainSize, read, readable } from '../projects/changes/files.ts';
import { opensOutside } from '../shared/opens.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, Project } from '../shared/model.ts';
import { checked, elsewhereChecked, folderJob, folderOf, onMap, shownFolder } from './library/folder.ts';
import { mediaOf } from './media.ts';
import { openFolders } from './projects.ts';
import { remember, rules } from './projects/recents.ts';

const CRASHES = 'crashes.jsonl';
/** The sections of Settings an agent may show, and the Catalog. */
const PANELS: ReadonlySet<string> = new Set(['general', 'projects', 'appearance', 'accounts', 'local', 'access', 'browser', 'voice', 'notifications', 'privacy', 'catalog']);
const IMAGES: Readonly<Record<string, string>> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};
const MAX_IMAGE = 8_000_000;

/** What a dialog gave; `otherwise` is the reason when it failed for anything but having no window. */
const picked = async (dialog: Promise<{ readonly path: string | null }>, otherwise: string): Promise<string | null> => {
  try {
    return (await dialog).path;
  } catch (error) {
    throw error instanceof Fail && error.key === 'error.host.noWindow' ? error : new Fail(otherwise);
  }
};
const isFile = (path: string): Promise<boolean> => stat(path).then((s) => s.isFile(), () => false);
const isFolder = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false);

/** Copies the file whole beside the target first, so a full disk never leaves half of it there. */
async function saveCopy(source: string, target: string): Promise<void> {
  const beside = join(dirname(target), `.faber-${newEpoch().slice(0, 12)}`);
  try {
    await copyFile(source, beside, constants.COPYFILE_EXCL);
    if (process.platform === 'win32') await chmod(beside, 0o600);
    const file = await open(beside, 'r+');
    try {
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(beside, target);
  } catch {
    await rm(beside, { force: true }).catch(() => {});
    throw new Fail('error.file.save');
  }
}

/** The folder the files a chat made are in, also after it moved to a project: its cards still name them. Null for one that is gone. */
async function chatFiles(s: Services, id: string): Promise<string | null> {
  try {
    const c = await s.conversations.open(id);
    if (c.area === 'chat') return await s.conversations.folder(id);
    const folder = await folderOf(s, { ...c, area: 'chat' });
    return (await checked(s, folder)) ?? null;
  } catch (error) {
    if (error instanceof Fail && error.key !== 'error.host.notPorted') return null;
    throw error;
  }
}
/** A file of that folder the screen may ask for. */
async function chatFile(s: Services, id: string, path: string): Promise<{ root: string; file: string } | null> {
  const root = await chatFiles(s, id);
  const file = await checked(s, root, path);
  return root !== null && file !== undefined && (await isFile(file)) ? { root, file } : null;
}

/** The folder any conversation works in, checked now; null when it has none or it is refused. */
const workFolder = (s: Services, id: string): Promise<string | null> =>
  s.conversations.folder(id).then(async (folder) => (await checked(s, folder)) ?? null).catch(() => null);

/** The same for a view, which may also be the project map. */
const viewFolder = (s: Services, id: string): Promise<string | null> =>
  shownFolder(s, id).then(async (folder) => (await checked(s, folder)) ?? null).catch(() => null);

/** Where a file a reply names is: in the conversation's folder, or in another one of this PC that Faber may read. What the
 * project map shows stays in the project: the files that name others there may come from anyone. */
async function linked(s: Services, id: string, raw: string): Promise<{ root: string; at: FileRef; outside: boolean } | null> {
  const folder = await viewFolder(s, id);
  const inside = folder === null ? null : parse(folder, raw, readable);
  if (folder !== null && inside) return { root: folder, at: inside, outside: false };
  if (onMap(id) !== undefined) return null;
  const other = await elsewhereChecked(s, raw);
  return other && { ...other, outside: true };
}

/** What a page may bring with it, by its name. */
const PARTS: Readonly<Record<string, string>> = {
  ...IMAGES, '.avif': 'image/avif', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
};
const MAX_PARTS = 60;
/** Together, as bytes: written as text they grow by a third, and a whole page may have 8 MiB. */
const PARTS_BYTES = 5 * 1024 * 1024;

/** The place of `name` as a page in `dir` writes it; null when it leaves `root` or is no file. */
function beside(dir: string, name: string): string | null {
  const bare = name.replace(/[?#].*$/, '');
  let plain: string;
  try { plain = decodeURIComponent(bare); } catch { plain = bare; }
  // `/assets/app.js` is written for a site whose first folder is the page's own.
  const parts = plain.startsWith('/') || dir === '' ? [] : dir.split('/');
  if (plain.startsWith('/') && dir !== '') parts.push(...dir.split('/'));
  for (const part of plain.replaceAll('\\', '/').split('/')) {
    if (part === '..') { if (parts.pop() === undefined) return null; } else if (part !== '' && part !== '.') parts.push(part);
  }
  return parts.join('/') || null;
}

/** The folder a chat will work in: any the person picks, but the system's and the ones that hold sign-ins and keys. */
async function chosenFolder(s: Services, path: string): Promise<string> {
  if ((await checked(s, path)) === undefined) throw new Fail('error.workingFolder');
  const real = await folderJob(s, (pool) => pool.run('workingRoot', path));
  if (real == null || !(await isFolder(real))) throw new Fail('error.chatFolder');
  return real;
}

/** Only before the first message: from then on its files and its CLI's session belong to the folder it has. */
async function setChatFolder(s: Services, id: string | null, path: string | null): Promise<Conversation> {
  const locked = async (): Promise<void> => {
    const record = id === null ? null : await s.conversations.open(id);
    if (record && (record.area !== 'chat' || record.messages.length > 0)) throw new Fail('error.chatFolderLocked');
  };
  await locked();
  const folder = path === null ? undefined : await chosenFolder(s, path);
  // The disk took a while: a message may have been sent since.
  await locked();
  if (id === null) s.sessions.dropDraft();
  const chat = id ?? s.conversations.create({ area: 'chat' }).id;
  s.sessions.retire(chat, true);
  s.projects.workIn(chat, folder ?? null);
  // A session belongs to the folder it began in.
  s.sessions.forgetAll(chat);
  s.news.say('listed', { conversation: chat });
  if (folder !== undefined) await remember(s, (now) => rules(s).used(now, folder));
  // Kept from now on, also before its first message.
  await s.conversations.saved(chat);
  const { sessionStartCards: _cards, codexGoalIntent: _intent, ...shown } = s.conversations.get(chat) ?? (await s.conversations.open(chat));
  return { ...shown, messages: [] };
}

/** The window answers these itself (src/desktop/main.ts): one that comes here was sent where there is none. */
const noWindow = (): never => {
  throw new Fail('error.host.noWindow');
};

export const shell: LeafFactory<'shell'> = (s) => ({
  handlers: {
    ...mediaOf(s).handlers,
    screen_ready: noWindow,
    visual_open: noWindow,
    visual_page: noWindow,
    visual_close: noWindow,
    open_folders: ({ paths }) => openFolders(s.projects, paths),
    async show_project({ id }) {
      const project = s.projects.get(id);
      if (!project) throw new Fail('error.project.notFound');
      await s.shell('reveal', { path: await localFolder(project.path) });
    },
    async open_log_folder() {
      const crashes = join(s.dataDir, CRASHES);
      // A test never opens the file manager.
      if (!s.test) await s.shell('reveal', { path: (await isFile(crashes)) ? crashes : s.dataDir });
      return s.dataDir;
    },
    show_panel({ panel }) {
      if (!PANELS.has(panel)) throw new Fail('error.host.badArgs');
      s.tell({ type: 'showPanel', panel });
    },
    async chat_folder({ id, scratch, path }) {
      if (scratch) return setChatFolder(s, id ?? null, null);
      // A hidden run never opens a native dialog.
      if (path === undefined || path === null) {
        if (process.env['FABER_HIDDEN'] === '1') throw new Fail('error.chatFolder');
      }
      const folder = path ?? (await picked(s.shell('pickFolder', null), 'error.chatFolder'));
      return folder === null ? null : setChatFolder(s, id ?? null, folder);
    },
    async save_file({ id, path }) {
      const found = await chatFile(s, id, path);
      if (!found) return false;
      const target = await picked(s.shell('pickSave', { filter: null, name: basename(found.file) }), 'error.file.save');
      if (target === null) return false;
      // The dialog may have been open for long: what stands there now is judged again.
      const now = await chatFile(s, id, path);
      if (!now) throw new Fail('error.file.save');
      await saveCopy(now.file, target);
      return true;
    },
    async show_file({ id, path }) {
      const folder = await workFolder(s, id);
      const file = await checked(s, folder, path);
      if (file !== undefined && (await stat(file).then(() => true, () => false))) await s.shell('reveal', { path: file });
    },
    async read_file_at({ id, path }) {
      const folder = await workFolder(s, id);
      return folder === null ? failedView('error.file.missing') : view(folder, path).catch(() => failedView('error.file.read'));
    },
    async read_linked_file({ id, path }) {
      const found = await linked(s, id, path);
      if (!found) return failedView('error.file.outside');
      const shown = await viewAt(found.root, found.at).catch(() => failedView('error.file.read'));
      return found.outside && shown.path !== '' ? { ...shown, path: join(found.root, found.at.path).replaceAll('\\', '/') } : shown;
    },
    async page_parts({ id, page, names }) {
      const folder = await viewFolder(s, id);
      const found = page != null ? await linked(s, id, page) : folder === null ? null : { root: folder, at: { path: '' } };
      const parts: Record<string, string> = {};
      if (!found) return parts;
      const dir = found.at.path.split('/').slice(0, -1).join('/');
      let room = PARTS_BYTES;
      for (const name of new Set(names.slice(0, MAX_PARTS))) {
        const named = beside(dir, name);
        const path = named === null ? undefined : literal(found.root, named, readable)?.path;
        const type = path === undefined ? undefined : PARTS[extname(path).toLowerCase()];
        if (path === undefined || type === undefined || room <= 0) continue;
        const bytes = await read(found.root, path, room, readable).catch(() => undefined);
        if (!bytes || bytes.length > room) continue;
        room -= bytes.length;
        parts[name] = `data:${type};base64,${bytes.toString('base64')}`;
      }
      return parts;
    },
    async open_linked_file({ id, path, reveal }) {
      const found = await linked(s, id, path);
      const file = found && join(found.root, found.at.path);
      // A plain file with no link on its way: a harmless name may lead to a program.
      if (!file || !(reveal || opensOutside(file)) || (await plainSize(found.root, found.at.path, readable)) === null || !(await isFile(file))) return false;
      await s.shell(reveal ? 'reveal' : 'openFile', { path: file });
      return true;
    },
    async read_image({ id, path }) {
      const kind = IMAGES[extname(path).toLowerCase()];
      const found = kind === undefined ? null : await chatFile(s, id, path);
      if (!found) return null;
      const under = relative(found.root, found.file);
      if (under === '' || under === '..' || /^\.\.[\\/]/.test(under) || isAbsolute(under)) return null;
      // An agent writes in this folder: a link named `x.png` must not hand the screen a key file from elsewhere.
      const file = await s.native.openPlainFile(found.root, under).catch(() => null);
      if (!file) return null;
      try {
        const bytes = await file.read(0, MAX_IMAGE + 1);
        return bytes.length > MAX_IMAGE ? null : `data:${kind};base64,${bytes.toString('base64')}`;
      } finally {
        await file.close();
      }
    },
    async open_link({ url }) {
      if (!/^https?:\/\//.test(url)) throw new Fail('error.link.web');
      await s.shell('openLink', { url });
    },
    // With no window Faber never updates itself, so there is nothing to report.
    update_status: () =>
      s.shell('updateStatus', null).catch((e: unknown) => {
        if (e instanceof Fail && e.key === 'error.host.noWindow') return { phase: 'none' as const };
        throw e;
      }),
    update_check: () => s.shell('updateCheck', null),
    update_restart: () => s.shell('updateRestart', null),
    draft_dirty: ({ dirty }) => s.shell('draftDirty', { dirty }),
    game_in_front: async () => !s.test && (await s.shell('gameInFront', null)),
  },
});
