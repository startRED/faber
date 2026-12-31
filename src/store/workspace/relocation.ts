// The one private folder of all chats lives outside the data folder, where a chat's own commands could reach Faber's files.
// Which folder it is stands in a record inside the data folder: a start opens exactly that one, moves it there the first time,
// and refuses, naming the place, whenever what it finds is not what was recorded. Nothing is ever copied, replaced or made
// again over work that is missing. Windows; `unix_chat.ts` does it elsewhere.
import { win32 } from 'node:path';
import { missing } from '../../lib/files.ts';
import { newId } from '../../lib/ids.ts';
import { type MemoryDirectory, NativeError, type RefusalWhy, openMemoryDirectory } from '../../native/index.ts';
import { type Codec, req, str, struct, u32 } from '../../shared/codec/codec.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { utf8 } from '../fault.ts';
import { equalsIgnoringAsciiCase } from '../../lib/text.ts';

export const RECORD = 'chat-workspace.json';
const MAX_RECORD = 4096;

interface Record {
  version: number;
  data_parent: string;
  workspace_parent: string;
  workspace_leaf: string;
  root: string;
}
const recordCodec: Codec<Record> = struct<Record>(
  { version: req(u32), data_parent: req(str), workspace_parent: req(str), workspace_leaf: req(str), root: req(str) },
  { strict: true },
);

export type Stage = 'beforeRecord' | 'recorded' | 'moved';

const plain = (path: string): string => path.replace(/^\\\\\?\\(?=[A-Za-z]:)/, '');
/** A state of the folders the person is told about, with the place. */
const refusal = (why: RefusalWhy, path: string): NativeError => new NativeError('PermissionDenied', `${why}: ${plain(path)}`, { refusal: { why, path: plain(path) } });
/** A place no person made: a wrong call. */
const refused = (): NativeError => new NativeError('PermissionDenied', 'not a place for a workspace');

/** The identity of the folder `leaf`; undefined when there is none. */
const identityOf = async (parent: MemoryDirectory, leaf: string): Promise<string | undefined> => {
  let child: MemoryDirectory;
  try {
    child = await parent.under(leaf);
  } catch (e) {
    if (missing(e)) return undefined;
    throw e;
  }
  try {
    return await child.identity();
  } finally {
    child.close();
  }
};
const insideOf = (path: string, folder: string): boolean => {
  const parts = (p: string): string[] => plain(p).split(/[\\/]/).filter((part) => part !== '');
  const [inner, outer] = [parts(path), parts(folder)];
  return outer.every((part, i) => inner[i] !== undefined && equalsIgnoringAsciiCase(part, inner[i]));
};

const readRecord = async (data: MemoryDirectory, damaged: () => NativeError): Promise<Record | undefined> => {
  let file;
  try {
    file = await data.file(RECORD, false);
  } catch (e) {
    if (missing(e)) return undefined;
    throw e;
  }
  try {
    const bytes = await file.read(0, MAX_RECORD + 1);
    if (bytes.length > MAX_RECORD) throw damaged();
    return decode(recordCodec, utf8(bytes));
  } catch (e) {
    throw e instanceof NativeError ? e : damaged();
  } finally {
    file.close();
  }
};
/** Written whole and flushed under another name first; the record is there only once it is complete. */
const writeRecord = async (data: MemoryDirectory, record: Record): Promise<void> => {
  const file = await data.file(`chat-workspace-${newId()}.tmp`, true);
  try {
    try {
      await file.write(0, Buffer.from(encode(recordCodec, record)));
      await file.sync();
      await data.publish(file, RECORD);
    } catch (e) {
      await data.discard(file).catch(() => {});
      throw e;
    }
  } finally {
    file.close();
  }
};

/**
 * Puts the chats' folder at `leaf` in `workspaceParent`, which must exist, and answers its path. The parts of the data folder
 * that are missing are made through held parents. A start cut at any step goes on from there at the next.
 */
export const relocate = async (dataDir: string, workspaceParent: string, leaf: string, stage: (stage: Stage) => void | Promise<void> = () => {}): Promise<string> => {
  if (leaf === '' || leaf === '.' || leaf === '..' || /[\\/:]/.test(leaf)) throw refused();
  const parent = await openMemoryDirectory(workspaceParent);
  let data: MemoryDirectory | undefined;
  try {
    data = await openMemoryDirectory(dataDir, { create: true });
    return await settle(data, parent, leaf, stage);
  } finally {
    data?.close();
    parent.close();
  }
};

const settle = async (data: MemoryDirectory, parent: MemoryDirectory, leaf: string, stage: (stage: Stage) => void | Promise<void>): Promise<string> => {
  const own = await data.resolvedPath();
  const destination = win32.join(await parent.resolvedPath(), leaf);
  const [source, record] = [win32.join(own, 'chat'), win32.join(own, RECORD)];
  if (insideOf(destination, own) || insideOf(own, destination)) throw refused();
  const damaged = (): NativeError => refusal('damaged', record);
  /** The folders on the disk are not the recorded ones: which one the person is told about. */
  const unlike = (from: string | undefined, to: string | undefined): NativeError =>
    from === undefined && to === undefined ? refusal('missing', destination) : to === undefined ? refusal('copied', source) : refusal('copied', destination);

  let kept = await readRecord(data, damaged);
  if (!kept) {
    if ((await identityOf(parent, leaf)) !== undefined) throw refusal('leftover', destination);
    let root = await identityOf(data, 'chat');
    if (root === undefined) {
      const made = await data.createUnder('chat');
      try {
        root = await made.identity();
      } finally {
        made.close();
      }
    }
    kept = { version: 1, data_parent: await data.identity(), workspace_parent: await parent.identity(), workspace_leaf: leaf, root };
    await stage('beforeRecord');
    await writeRecord(data, kept);
  }
  if (kept.version !== 1) throw damaged();
  let [from, to] = [await identityOf(data, 'chat'), await identityOf(parent, leaf)];
  if (kept.data_parent !== (await data.identity()) || kept.workspace_parent !== (await parent.identity()) || kept.workspace_leaf !== leaf) throw unlike(from, to);
  await stage('recorded');
  [from, to] = [await identityOf(data, 'chat'), await identityOf(parent, leaf)];
  if (from === kept.root && to === undefined) {
    await data.relocateDirectory('chat', parent, leaf, kept.root);
    await stage('moved');
  } else if (from !== undefined || to !== kept.root) {
    // The recorded folder is in one of the two places, and something else stands in the other.
    if (from === kept.root) throw refusal('leftover', destination);
    if (from !== undefined && to === kept.root) throw refusal('leftover', source);
    throw unlike(from, to);
  }
  [from, to] = [await identityOf(data, 'chat'), await identityOf(parent, leaf)];
  if (from !== undefined || to !== kept.root) throw unlike(from, to);
  return destination;
};

/**
 * Writes the record of a data folder whose files were copied from another place, with the chats' folder beside it: a copy has
 * identities of its own. Only for a caller that made both copies itself; there must be no record.
 */
export const adopt = async (dataDir: string, workspaceParent: string, leaf: string): Promise<void> => {
  const parent = await openMemoryDirectory(workspaceParent);
  try {
    const data = await openMemoryDirectory(dataDir);
    try {
      let root = await identityOf(parent, leaf);
      if (root === undefined) {
        const made = await parent.createUnder(leaf);
        try {
          root = await made.identity();
        } finally {
          made.close();
        }
      }
      await writeRecord(data, { version: 1, data_parent: await data.identity(), workspace_parent: await parent.identity(), workspace_leaf: leaf, root });
    } finally {
      data.close();
    }
  } finally {
    parent.close();
  }
};

/** The same, holding the folder until the answer is closed: it is checked again once held, before any work starts in it. */
export const open = async (dataDir: string, destination: string): Promise<{ path: string; held: MemoryDirectory }> => {
  const [parent, leaf] = [win32.dirname(destination), win32.basename(destination)];
  if (parent === destination || leaf === '') throw refused();
  const path = await relocate(dataDir, parent, leaf);
  const held = await openMemoryDirectory(path);
  try {
    await relocate(dataDir, parent, leaf);
  } catch (e) {
    held.close();
    throw e;
  }
  return { path, held };
};
