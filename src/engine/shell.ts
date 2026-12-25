// Files, media and the window: what the engine answers with the desktop's main process. A command the window answers by itself
// (`screen_ready`, `visual_*`) never comes here (src/desktop/main.ts).
import { constants } from 'node:fs';
import { copyFile, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path';
import type { LeafFactory, Services } from '../contract/ports.ts';
import { newEpoch } from '../lib/ids.ts';
import { localFolder } from '../host/folder.ts';
import { failedView, view } from '../projects/fileview.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, Project } from '../shared/model.ts';
import { mediaOf } from './media.ts';
import { checkedFolder, forbiddenFolder, workingRoot } from '../store/permissions.ts';
import { recentsRules } from '../store/recents.ts';
import { insideFolder } from '../store/workspace.ts';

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
    await rename(beside, target);
  } catch {
    await rm(beside, { force: true }).catch(() => {});
    throw new Fail('error.file.save');
  }
}

/** The folder a chat's own files are in; null for a conversation that is gone or works in a project. */
async function chatFiles(s: Services, id: string): Promise<string | null> {
  try {
    if ((await s.conversations.open(id)).area !== 'chat') return null;
    return await s.conversations.folder(id);
  } catch (error) {
    if (error instanceof Fail && error.key !== 'error.host.notPorted') return null;
    throw error;
  }
}
/** A file of that folder the screen may ask for. */
async function chatFile(s: Services, id: string, path: string): Promise<{ root: string; file: string } | null> {
  const root = await chatFiles(s, id);
  const file = root === null ? undefined : await insideFolder(root, path);
  return root !== null && file !== undefined && (await isFile(file)) ? { root, file } : null;
}

/** The folder any conversation works in, checked now; null when it has none or it is refused. */
const workFolder = (s: Services, id: string): Promise<string | null> =>
  s.conversations.folder(id).then(checkedFolder).catch(() => null);

/** The folder a chat will work in: any the person picks, but the system's and the ones that hold sign-ins and keys. */
async function chosenFolder(path: string): Promise<string> {
  if (await forbiddenFolder(path)) throw new Fail('error.workingFolder');
  const real = workingRoot(path);
  if (real === null || !(await isFolder(real))) throw new Fail('error.chatFolder');
  return real;
}

/** Only before the first message: from then on its files and its CLI's session belong to the folder it has. */
async function setChatFolder(s: Services, id: string | null, path: string | null): Promise<Conversation> {
  const locked = async (): Promise<void> => {
    const record = id === null ? null : await s.conversations.open(id);
    if (record && (record.area !== 'chat' || record.messages.length > 0)) throw new Fail('error.chatFolderLocked');
  };
  await locked();
  const folder = path === null ? undefined : await chosenFolder(path);
  // The disk took a while: a message may have been sent since.
  await locked();
  const chat = id ?? s.conversations.create({ area: 'chat' }).id;
  s.sessions.retire(chat, true);
  // Until src/engine/projects.ts is written: then `s.projects.workIn(chat, folder ?? null)`.
  s.conversations.edit(chat, 'projects', (record) => {
    if (folder === undefined) delete record.workingFolder;
    else record.workingFolder = folder;
  });
  // A session belongs to the folder it began in.
  s.sessions.forgetAll(chat);
  s.news.say('listed', { conversation: chat });
  if (folder !== undefined) await noteFolder(s, folder);
  const { sessionStartCards: _cards, codexGoalIntent: _intent, ...shown } = s.conversations.get(chat) ?? (await s.conversations.open(chat));
  return { ...shown, messages: [] };
}
/** Remembering is a courtesy: choosing a folder never fails because the list could not be written. */
async function noteFolder(s: Services, folder: string): Promise<void> {
  const rules = recentsRules(checkedFolder);
  try {
    for (let kept = false; !kept; ) {
      const before = s.store.recents.now();
      const used = await rules.used(before, folder);
      if (!used) return;
      // Looking at the folders takes a while: what another folder or environment added meanwhile is taken in first.
      await s.store.recents.change((now) => {
        kept = now === before;
        return kept ? used.recents : now;
      });
    }
  } catch {
    s.log('the recent folders were not saved');
  }
}

export const shell: LeafFactory<'shell'> = (s) => ({
  handlers: {
    ...mediaOf(s).handlers,
    async open_folders({ paths }) {
      const opened: Project[] = [];
      let why: unknown = new Fail('error.environment.folders');
      // From the last to the first, so the first one ends up the most recent.
      for (const path of paths.toReversed()) {
        await s.projects.openFolder(path).then((project) => opened.unshift(project), (error: unknown) => (why = error));
      }
      if (opened.length === 0) throw why;
      return opened;
    },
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
      const file = folder === null ? undefined : await insideFolder(folder, path);
      if (file !== undefined && (await stat(file).then(() => true, () => false))) await s.shell('reveal', { path: file });
    },
    async read_file_at({ id, path }) {
      const folder = await workFolder(s, id);
      return folder === null ? failedView('error.file.missing') : view(folder, path).catch(() => failedView('error.file.read'));
    },
    async read_image({ id, path }) {
      const kind = IMAGES[extname(path).toLowerCase()];
      const found = kind === undefined ? null : await chatFile(s, id, path);
      if (!found) return null;
      const under = relative(found.root, found.file);
      if (under === '' || under.startsWith('..') || isAbsolute(under)) return null;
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
    update_status: () => s.shell('updateStatus', null),
    update_check: () => s.shell('updateCheck', null),
    update_restart: () => s.shell('updateRestart', null),
    draft_dirty: ({ dirty }) => s.shell('draftDirty', { dirty }),
    game_in_front: async () => !s.test && (await s.shell('gameInFront', null)),
  },
});
