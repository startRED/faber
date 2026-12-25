// The files an install brings, before anything of them is unpacked. They stay private to the store and go away with the
// install, however it ends.
import { mkdir, open } from 'node:fs/promises';
import { Fail } from '../../shared/failure.ts';
import type { ToolItem } from '../../shared/projects.ts';
import { downloadWith, loopbackOrigin, type Reach, type Writer } from '../../store/install.ts';
import { archivePath, archiveUrl } from './catalog.ts';
import { type TemporaryCopy, temporaryCopy } from './kits/files.ts';
import { checkRoot, external, sourceRoot } from './location.ts';
import { validId } from './names.ts';
import { downloadTree, dropFiles } from './npm.ts';
import { itemOf as pluginItem, validateDefinition } from './plugins.ts';
import { sameItem } from './same.ts';
import { hasFiles, ledger, pluginOf, removedCopy, type Stock, taken } from './stock.ts';
import { ARCHIVE_LIMIT } from './unpack.ts';

/** What an install is made from: its archive, and the packages by the part or the place they are for. */
export interface Sources {
  readonly archive: string;
  readonly packages: ReadonlyMap<string, string>;
}
export interface Downloaded extends Sources {
  /** Deletes what is left of the download. */
  done(): Promise<void>;
}

export const TOO_LARGE = 'The archive is too large';
/** Writes a new file and stops before the first byte over `limit`. */
export const capped = (limit: number) => async (path: string): Promise<Writer> => {
  const file = await open(path, 'w');
  let left = limit;
  return {
    async write(bytes) {
      if ((left -= bytes.length) < 0) throw new Error(TOO_LARGE);
      await file.writeFile(bytes);
    },
    close: () => file.close(),
  };
};
/** The network of an install. A `source` answers for every host, and must be this computer. */
export function reachOf(reach: Reach, source: string | undefined, refused: () => Error): Reach {
  if (source === undefined) return reach;
  const loopback = loopbackOrigin(source);
  if (loopback === null) throw refused();
  return { ...reach, loopback };
}

/** Whether something of the item stands in the store, a copy kept for Undo included. */
export const occupied = async (stock: Stock, item: ToolItem): Promise<boolean> => {
  await checkRoot(stock, await sourceRoot(stock, item.id));
  return (await hasFiles(stock, item)) || taken(await removedCopy(stock, item.id));
};
/** The store that will keep the item: where it is, or the drive chosen for new ones. */
export async function downloadRoot(stock: Stock, item: ToolItem): Promise<string> {
  const now = await sourceRoot(stock, item.id);
  if (now !== stock.root && !(await external(stock, now))) throw new Fail(validId(item.id) ? 'error.storage.unreachable' : 'error.tools.install');
  if (Object.hasOwn(await ledger(stock), item.id) || (await occupied(stock, item))) return now;
  const chosen = await stock.newRoot();
  if (chosen === undefined) return stock.root;
  await checkRoot(stock, chosen).catch(() => {
    throw new Fail('error.storage.unreachable');
  });
  return chosen;
}

/** Brings a skill's, a server's or a plugin's archives. */
export async function download(stock: Stock, item: ToolItem, ports: Reach, source?: string): Promise<Downloaded> {
  const plugin = pluginOf(stock, item.id);
  if (plugin) {
    validateDefinition(plugin);
    if (!sameItem(pluginItem(plugin), item)) throw new Error('The plugin source does not match the catalog');
  }
  const reach = reachOf(ports, source, () => new Error('The test source is not a loopback address'));
  const root = await downloadRoot(stock, item);
  await checkRoot(stock, root);
  await mkdir(root, { recursive: true });
  const files: TemporaryCopy[] = [];
  const packages = new Map<string, string>();
  const parts = (plugin?.parts ?? []).flatMap(({ id, server }) => (server ? [[id, server] as const] : []));
  try {
    for (const [id, own] of [[undefined, item] as const, ...parts]) {
      if (own.server?.tree?.length) {
        if (id !== undefined) throw new Fail('error.tools.tree');
        await downloadTree(own.server, root, reach, { files, packages });
        continue;
      }
      const file = await temporaryCopy(root, '.download-');
      files.push(file);
      await downloadWith(reach.loopback ? `${reach.loopback}${archivePath(own)}` : archiveUrl(own), file.path, reach, capped(ARCHIVE_LIMIT));
      if (id !== undefined) packages.set(id, file.path);
    }
  } catch (e) {
    await dropFiles(files);
    throw e;
  }
  return { archive: files[0]!.path, packages, done: () => dropFiles(files) };
}
