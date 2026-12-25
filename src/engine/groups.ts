// Folders of chats: their instructions and bounded local copies of their knowledge files (groups.rs). Every change that
// touches files goes through one lock, and a file is removed only after the list that no longer names it is saved.
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { writeFault } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { charCount, trim } from '../lib/text.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { Fail } from '../shared/failure.ts';
import type { Attachment, ChatGroup, GroupFile } from '../shared/store.ts';
import { hostWriteAllowed } from '../store/permissions.ts';

const MAX_BYTES = 5_000_000;
const MAX_FILES = 10;
const UUID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;
const CONTROL = /\p{Cc}/gu;

const groupName = (raw: string): string => {
  const clean = trim(raw.replace(CONTROL, ''));
  if (!clean || charCount(clean) > 120) throw new Fail('error.groupName');
  return clean;
};

const mime = (name: string, bytes: Uint8Array): string => {
  const extension = /[^.]\.([^.]*)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  if (extension === 'png') return 'image/png';
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'webp') return 'image/webp';
  if (extension !== 'bmp' && extension !== 'avif' && !bytes.includes(0)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return 'text/plain';
    } catch {
      // Not words: refused below.
    }
  }
  throw new Fail('error.groupFileType');
};

const fault = (e: unknown): never => {
  throw writeFault(e);
};
/** Renames what is about to be deleted, so a save that fails can bring it back. False when there is nothing. */
const stage = (path: string, staged: string): Promise<boolean> =>
  rename(path, staged).then(
    () => true,
    (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? false : fault(e)),
  );
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

export function groupsPart(s: Services): { handlers: Pick<HandlersOf<'library'>, 'create_chat_group' | 'save_chat_group' | 'add_chat_group_files' | 'remove_chat_group_file' | 'remove_chat_group' | 'move_chat_to_group' | 'new_group_chat'> } {
  const locks = keyedMutex();
  const folder = join(s.dataDir, 'chat-groups');
  const one = <T>(work: () => Promise<T>): Promise<T> => locks.run('groups', work);
  const listed = (): void => s.news.say('listed', {});
  const found = (groups: readonly ChatGroup[], id: string): ChatGroup => {
    const group = groups.find((g) => g.id === id);
    if (!group) throw new Fail('error.groupGone');
    return group;
  };
  /** One change of one group; answers it as saved. */
  const change = async (id: string, edit: (group: ChatGroup) => ChatGroup): Promise<ChatGroup> => {
    const groups = await s.store.groups.change((all) => {
      found(all, id);
      return all.map((g) => (g.id === id ? edit(g) : g));
    });
    return found(groups, id);
  };

  const chatOf = async (id: string): Promise<void> => {
    const record = await s.conversations.open(id).catch(() => undefined);
    if (record?.area !== 'chat') throw new Fail('error.conversationGone');
  };
  const place = async (conversation: string, groupId: string | null | undefined): Promise<void> => {
    await chatOf(conversation);
    await s.store.groups.change((all) => {
      if (groupId != null) found(all, groupId);
      return all.map((g) => {
        const others = g.conversationIds.filter((c) => c !== conversation);
        return { ...g, conversationIds: g.id === groupId ? [...others, conversation] : others };
      });
    });
    listed();
  };

  const write = async (path: string, bytes: Uint8Array): Promise<void> => {
    const file = await open(path, 'wx').catch(fault);
    try {
      await file.writeFile(bytes).catch(fault);
      await file.sync().catch(fault);
    } finally {
      await file.close().catch(() => {});
    }
  };

  const addFiles = async (id: string, files: readonly Attachment[]): Promise<ChatGroup> => {
    const group = found(s.store.groups.now(), id);
    if (group.files.length + files.length > MAX_FILES) throw new Fail('error.groupFiles');
    let total = group.files.reduce((sum, f) => sum + f.size, 0);
    const incoming = files.map(({ name: asked, base64 }): { file: GroupFile; bytes: Buffer } => {
      if (base64.length > Math.ceil(MAX_BYTES / 3) * 4) throw new Fail('error.groupFiles');
      const bytes = Buffer.from(base64, 'base64');
      // Only the standard form, padded: Node would read past anything else.
      if (bytes.toString('base64') !== base64) throw new Fail('error.groupFileType');
      total += bytes.length;
      if (total > MAX_BYTES) throw new Fail('error.groupFiles');
      const last = asked.replaceAll('\\', '/').split('/').at(-1) ?? 'file';
      const name = [...last.replace(CONTROL, '')].slice(0, 240).join('');
      if (!name) throw new Fail('error.groupFileType');
      return { file: { id: s.newId(), mime: mime(name, bytes), name, size: bytes.length }, bytes };
    });
    const dir = join(folder, group.id);
    await mkdir(dir, { recursive: true }).catch(fault);
    const written: string[] = [];
    try {
      for (const { file, bytes } of incoming) {
        const path = join(dir, file.id);
        written.push(path);
        await write(path, bytes);
      }
      const saved = await change(id, (g) => ({ ...g, files: [...g.files, ...incoming.map((i) => i.file)] }));
      listed();
      return saved;
    } catch (e) {
      for (const path of written) await rm(path, { force: true }).catch(() => {});
      throw e;
    }
  };

  const removeFile = async (id: string, fileId: string): Promise<ChatGroup> => {
    const group = found(s.store.groups.now(), id);
    if (!UUID.test(fileId)) throw new Fail('error.groupGone');
    const path = join(folder, id, fileId);
    const staged = `${path}.removing`;
    if (!group.files.some((f) => f.id === fileId)) {
      if (!(await exists(staged))) throw new Fail('error.groupGone');
      await rm(staged).catch(fault);
      return group;
    }
    const moved = await stage(path, staged);
    let saved: ChatGroup;
    try {
      saved = await change(id, (g) => ({ ...g, files: g.files.filter((f) => f.id !== fileId) }));
    } catch (e) {
      if (moved) await rename(staged, path).catch(fault);
      throw e;
    }
    if (moved) await rm(staged).catch(fault);
    listed();
    return saved;
  };

  const removeGroup = async (id: string): Promise<void> => {
    if (!UUID.test(id)) throw new Fail('error.groupGone');
    const dir = join(folder, id);
    const staged = `${dir}.removing`;
    if (!s.store.groups.now().some((g) => g.id === id)) {
      if (!(await exists(staged))) throw new Fail('error.groupGone');
      await rm(staged, { recursive: true }).catch(fault);
      return listed();
    }
    const moved = await stage(dir, staged);
    try {
      await s.store.groups.change((all) => all.filter((g) => g.id !== id));
    } catch (e) {
      if (moved) await rename(staged, dir).catch(fault);
      throw e;
    }
    if (moved) await rm(staged, { recursive: true }).catch(fault);
    listed();
  };

  return {
    handlers: {
      create_chat_group: ({ name }) =>
        one(async () => {
          const group: ChatGroup = { id: s.newId(), name: groupName(name), instructions: '', files: [], conversationIds: [] };
          await s.store.groups.change((all) => [...all, group]);
          listed();
          return group;
        }),
      save_chat_group: async ({ id, name, instructions }) => {
        const named = name == null ? undefined : groupName(name);
        if (instructions != null && charCount(instructions) > 8000) throw new Fail('error.groupInstructions');
        return one(async () => {
          const saved = await change(id, (g) => ({ ...g, ...(named === undefined ? {} : { name: named }), ...(instructions == null ? {} : { instructions }) }));
          listed();
          return saved;
        });
      },
      add_chat_group_files: ({ id, files }) => one(() => addFiles(id, files)),
      remove_chat_group_file: ({ id, fileId }) => one(() => removeFile(id, fileId)),
      remove_chat_group: ({ id }) => one(() => removeGroup(id)),
      move_chat_to_group: ({ conversationId, groupId }) => one(() => place(conversationId, groupId)),
      new_group_chat: ({ groupId }) =>
        one(async () => {
          const { id } = s.conversations.create({ area: 'chat' });
          try {
            await s.conversations.saved(id);
            await place(id, groupId);
          } catch (e) {
            await s.conversations.remove(id).catch(() => {});
            throw e;
          }
          return s.conversations.get(id) as never;
        }),
    },
  };
}

/**
 * What a chat of this group sends along: the paths of its text files, copied once under the chat's folder, and its pictures.
 * For the turn that sends (answer.rs); wired by the lane of turns.
 */
export async function groupFiles(dataDir: string, group: ChatGroup, cwd: string): Promise<{ paths: string[]; images: { mediaType: string; base64: string }[] }> {
  const paths: string[] = [];
  const images: { mediaType: string; base64: string }[] = [];
  for (const file of group.files) {
    const bytes = await readBounded(join(dataDir, 'chat-groups', group.id, file.id));
    if (bytes.length !== file.size) throw new Fail('error.store.corrupt');
    const mediaType = mime(file.name, bytes);
    if (mediaType.startsWith('image/')) {
      images.push({ mediaType, base64: bytes.toString('base64') });
      continue;
    }
    // Each immutable copy gets one path, so resuming never fills the chat with duplicate files.
    const relative = `attachments/group-${group.id}/${file.id}.txt`;
    const path = join(cwd, relative);
    if (!hostWriteAllowed(cwd, relative)) throw new Fail('error.projectSandbox');
    await mkdir(join(path, '..'), { recursive: true }).catch(fault);
    const out = await open(path, 'w').catch(fault);
    try {
      await out.writeFile(bytes).catch(fault);
    } finally {
      await out.close().catch(() => {});
    }
    paths.push(`${relative} (${file.name})`);
  }
  return { paths, images };
}

async function readBounded(path: string): Promise<Buffer> {
  const handle = await open(path, 'r').catch(() => {
    throw new Fail('error.store.read');
  });
  try {
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) return buffer.subarray(0, length);
      length += bytesRead;
      if (length === buffer.length) return buffer;
    }
  } catch {
    throw new Fail('error.store.read');
  } finally {
    await handle.close().catch(() => {});
  }
}
