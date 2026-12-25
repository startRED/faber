// The curated catalog that ships with this version of Faber: where each tool lives and the digest its files must have. Nothing
// is bundled; `tools.json` holds only addresses and pins, and a newer commit enters only with a new catalog.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Codec, def, json, list, req, str, struct } from '../../shared/codec/codec.ts';
import { decode, encode, fromWire } from '../../shared/codec/json.ts';
import { pluginDefinition, toolItem } from '../../shared/codec/projects.ts';
import { isRecord } from '../../lib/json.ts';
import type { PluginDefinition, ToolItem } from '../../shared/projects.ts';
import { expand, itemOf } from './plugins.ts';
import { validateRuntime } from './runtime/pins.ts';
import { COMPUTER, isComputer } from './kits/store.ts';

/** A goal and the catalog items that help with it, in recommended order. contract-request: `ToolKit` in `src/shared`. */
export interface GoalKit {
  id: string;
  for: string;
  items: string[];
}
export interface Catalog {
  readonly items: readonly ToolItem[];
  readonly kits: readonly GoalKit[];
  readonly plugins: readonly PluginDefinition[];
}
interface CatalogFile {
  kits: GoalKit[];
  skills: ToolItem[];
  servers: ToolItem[];
  plugins: PluginDefinition[];
  runtimes: unknown[];
}
const catalogFile: Codec<CatalogFile> = struct<CatalogFile>({
  kits: req(list(struct<GoalKit>({ id: req(str), for: req(str), items: req(list(str)) }, { strict: true }))),
  skills: req(list(toolItem)),
  servers: def(list(toolItem), () => []),
  plugins: def(list(pluginDefinition), () => []),
  runtimes: def(list(json), () => []),
}, { strict: true });

const ITEM_FIELDS = new Set(['id', 'cliName', 'job', 'tier', 'license', 'repo', 'commit', 'path', 'digest', 'server', 'chatSafe', 'runtime']);
/** A runtime runs a program Faber sets up itself, so its row says nothing Faber does not know. */
function runtimeItem(value: unknown): ToolItem {
  if (!isRecord(value)) throw new Error('Runtime must be an item');
  if (Object.keys(value).some((key) => !ITEM_FIELDS.has(key))) throw new Error('Unknown runtime item field');
  const item = fromWire(toolItem, value);
  if (item.runtime === undefined) throw new Error('Missing runtime descriptor');
  validateRuntime(item.runtime);
  const computer = isComputer(item);
  const wrong = item.server !== undefined || item.chatSafe || item.cliName !== undefined || item.job !== (computer ? 'computer' : 'audio');
  if (wrong || (computer && (item.id !== COMPUTER || item.runtime.kind !== 'python'))) throw new Error('Invalid runtime item');
  return item;
}
/** Throws for a catalog that is not whole: an unknown field, a runtime without its pins or a kit that names no item. */
export function parseCatalog(source: string): Catalog {
  const { kits, skills, servers, plugins, runtimes } = decode(catalogFile, source);
  const items = [...skills.filter((item) => item.server === undefined), ...servers.filter((item) => item.server !== undefined), ...plugins.map(itemOf), ...runtimes.map(runtimeItem)];
  const known = new Set(items.map(({ id }) => id));
  for (const kit of kits) for (const id of kit.items) if (!known.has(id)) throw new Error(`Unknown catalog item ${id} in kit ${kit.id}`);
  return { items, kits, plugins };
}

let loaded: Catalog | undefined;
/** The shipped catalog, read once. A damaged one is empty: Faber then offers nothing rather than something unpinned. */
function shipped(): Catalog {
  try {
    return (loaded ??= parseCatalog(readFileSync(join(import.meta.dirname, 'tools.json'), 'utf8')));
  } catch {
    return (loaded = { items: [], kits: [], plugins: [] });
  }
}
export const catalog = (): readonly ToolItem[] => shipped().items;
export const goalKits = (): readonly GoalKit[] => shipped().kits;
export const pluginCatalog = (): readonly PluginDefinition[] => shipped().plugins;
export const find = (id: string): ToolItem | undefined => catalog().find((item) => item.id === id);
let expanded: readonly ToolItem[] | undefined;
/** The catalog with each plugin taken apart into its skills and servers. */
export const resources = (): readonly ToolItem[] => (expanded ??= expand(catalog(), pluginCatalog()));
export const findResource = (id: string): ToolItem | undefined => resources().find((item) => item.id === id);

/** The path of an item's archive on its host. */
export function archivePath({ server, repo, commit }: ToolItem): string {
  return server ? `/${server.package}/-/${server.package.split('/').at(-1)}-${server.version}.tgz` : `/${repo}/archive/${commit}.zip`;
}
/** The repository's archive at the pinned commit (GitHub sends it on to another of its hosts), a server's package or a
 * runtime's own release. */
export const archiveUrl = (item: ToolItem): string => item.runtime?.source ?? `https://${item.server ? 'registry.npmjs.org' : 'github.com'}${archivePath(item)}`;
/** Where a person reads about it before installing it. */
export function home({ runtime, repo, commit, path }: ToolItem): string {
  if (!runtime) return `https://github.com/${repo}/tree/${commit}/${path}`;
  return repo.startsWith('kenney.nl/') ? `https://kenney.nl/assets/${repo.slice('kenney.nl/'.length)}` : `https://github.com/${repo}`;
}
export const sameItem = (a: ToolItem, b: ToolItem): boolean => encode(toolItem, a) === encode(toolItem, b);
