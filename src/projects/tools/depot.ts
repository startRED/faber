// The store as its changes see it: the files, what an install needs of the computer, and the one lock every change holds.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { retryBusy } from '../../lib/files.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import type { ToolItem } from '../../shared/projects.ts';
import type { Reach } from '../../store/install.ts';
import { type Downloaded, download } from './download.ts';
import { fileRoots } from './location.ts';
import type { FindNode } from './node.ts';
import { anyMisplaced } from './plain.ts';
import { downloadRuntime, type RuntimePorts } from './runtime.ts';
import { pluginOf, standsOn, type Stock } from './stock.ts';
import { readSwitches } from './switches.ts';

/** Hears of each change while the store is still held, so nobody reads the new files with the old list. */
export interface Hooks {
  /** `files`: they were written, so a tool under the same pin is looked at again. */
  changed(files?: boolean): Promise<void>;
  /** What the last check found wrong with an installed item. */
  statusOf(id: string): string | undefined;
}
/** Where a test cuts a change short: the store must then be whole, or be made whole by the next one. */
export type Step = 'stage' | 'journal' | 'published' | 'recovery';
export interface Depot extends Stock {
  readonly reach: Reach;
  /** A loopback server that answers for every host (`FABER_SETUP_SOURCE`, tests only). */
  readonly source?: string | undefined;
  readonly runtimes: RuntimePorts;
  /** Node, by its whole path. */
  readonly node: FindNode;
  hooks?: Hooks;
  fault?(step: Step): void | Promise<void>;
}

const locks = keyedMutex();
/** One change of a store at a time, whoever asks. Not to be asked again from inside. */
export const locked = <T>({ root }: Pick<Stock, 'root'>, work: () => Promise<T>): Promise<T> => locks.run(root, work);
/** Tells of a change. The change stands whatever its hearers do. */
export const tell = async ({ hooks }: Depot, files = false): Promise<void> => {
  await hooks?.changed(files).catch(() => {});
};
export const fetchItem = (depot: Depot, item: ToolItem): Promise<Downloaded> =>
  item.runtime ? downloadRuntime(depot, item, depot.runtimes, depot.reach, depot.source) : download(depot, item, depot.reach, depot.source);

/** Whether new sessions get it: its files stand where they are read, and the person left it on. */
export const enabled = async (depot: Stock, id: string): Promise<boolean> => (await standsOn(depot, id)) && !(await readSwitches(depot))?.disabled.includes(id);
/** Whether Node starts the item, or a server inside it. */
export const requiresNode = (depot: Stock, item: ToolItem): boolean => item.server !== undefined || (pluginOf(depot, item.id)?.parts.some(({ server }) => server) ?? false);
export const lacksNode = async (depot: Depot, item: ToolItem): Promise<boolean> => requiresNode(depot, item) && (await depot.node()) === undefined;

const SHELVES = ['', 'plugin', 'plugin/skills', 'servers', 'plugins', 'disabled', 'removed'];
/** Throws when a link or a file stands where one of the store's own folders goes. */
export async function checkShelves({ root }: Stock, ...more: readonly string[]): Promise<void> {
  if (await anyMisplaced([...SHELVES, ...more].map((name) => join(root, name)))) throw new Error('The tool store contains a linked or invalid directory');
}
/** Every store but Faber's own first. */
export const otherRoots = async (depot: Stock): Promise<string[]> => (await fileRoots(depot)).filter((root) => root !== depot.root);

export const MANIFEST = '{"name":"faber","description":"Skills Faber installed from its catalog, each from its own repository.","version":"1.0.0"}';
/** The manifest that makes the skills a plugin, so Claude Code calls each one `faber:<id>`. */
export async function writeManifest({ root }: Stock): Promise<void> {
  const folder = join(root, 'plugin/.claude-plugin');
  await mkdir(folder, { recursive: true });
  await retryBusy(() => writeFile(join(folder, 'plugin.json'), MANIFEST));
}
