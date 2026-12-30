// The curated tools on this computer: what is installed, and every way it changes. One store for the whole engine; the kits of
// the sessions read it, and the Catalog screen and the agent's `catalog` tool change it through the same functions.
import { join } from 'node:path';
import type { Reach } from '../store/install.ts';
import { availableVramMb, spawn } from '../native/index.ts';
import type { PluginDefinition, ReplacementPlan, ToolItem } from '../shared/projects.ts';
import { catalog, find, goalKits, pluginCatalog } from './tools/catalog.ts';
import { type Depot, enabled, fetchItem, type Hooks, lacksNode, locked, type Step } from './tools/depot.ts';
import { downloadReplacement, held, install, installFrom } from './tools/installing.ts';
import type { Sources } from './tools/download.ts';
import { type Installer, InstallRefused } from './tools/kits/installer.ts';
import { type ToolStore } from './tools/kits/store.ts';
import { checkRoot, fileRoots, locationUnavailable, sourceRoot, usable } from './tools/location.ts';
import { type FindNode, nodeOnPath } from './tools/node.ts';
import { pluginParts } from './tools/plugin_delivery.ts';
import { expand, itemOf as pluginItem, partSource } from './tools/plugins.ts';
import { prune } from './tools/prune.ts';
import { clearRemoved, clearRemovedForCatalog, remove, removedEnabled, restore, whyNotRemoveNow } from './tools/removal.ts';
import { capture, check, recoverAll, replaceFrom } from './tools/replacement.ts';
import { available, downloadSize, findUv, interpreterOf, launchOf, lineOf, type RuntimePorts, spaceAt, verify, verifyCached } from './tools/runtime.ts';
import { sameItem } from './tools/same.ts';
import { stage } from './tools/stage.ts';
import { disabledCopy, folderOf, hasFiles, installed, itemOf, present, type Stock } from './tools/stock.ts';
import { setEnabled, whyNotSwitchNow } from './tools/switching.ts';

export type { Hooks, Step } from './tools/depot.ts';
export { InstallRefused } from './tools/kits/installer.ts';

export interface StoreOptions {
  /** Faber's data folder. */
  readonly data: string;
  /** The storage folder on the drive the person chose for what is installed from now on; a function when the choice may
   * change while the store is open. */
  readonly newStorage?: string | undefined | (() => Promise<string | undefined>);
  readonly reach: Reach;
  /** `FABER_SETUP_SOURCE`: a loopback server that answers for every download host, for the tests of the whole app. */
  readonly source?: string | undefined;
  /** Another catalog (tests). */
  readonly items?: readonly ToolItem[];
  readonly plugins?: readonly PluginDefinition[];
  /** Node by its whole path; looked up on PATH by default. */
  readonly node?: FindNode;
  readonly runtimes?: RuntimePorts;
  /** Cuts a change short (tests). */
  readonly fault?: (step: Step) => void | Promise<void>;
}
export interface Tools extends ToolStore, Installer {
  /** The kits hear of each change. Once, right after both are made. */
  listen(hooks: Hooks): void;
  enabled(id: string): Promise<boolean>;
  /** `hasCopies` of one. Rejects when that cannot be told. */
  hasCopy(id: string): Promise<boolean>;
  /** `install` with files that were already brought. */
  installFrom(item: ToolItem, sources: Sources): Promise<void>;
  /** `download` and its `replace` with files that were already brought. */
  replaceFrom(plan: ReplacementPlan, sources: Sources, authorized?: () => boolean): Promise<void>;
  /** The person's own replacement, from the check to the end. Rejects with `InstallRefused`. */
  replace(plan: ReplacementPlan): Promise<void>;
  /** `clearRemoved` as Catalog opens: what an agent removed stays. */
  clearRemovedForCatalog(): Promise<void>;
  /** An installed Python runtime's folder and its checked interpreter, for Faber's own use of it (dictation). */
  runtimeInterpreter(id: string): Promise<{ folder: string; command: string } | undefined>;
  /** The checked files of a skill that is not installed, in a folder that goes with `done`. */
  peek(id: string): Promise<{ readonly folder: string; done(): Promise<void> }>;
  /** Checks every file and throws out what is not the catalog's. The checked ids, or nothing when that could not be done whole. */
  prune(): Promise<ReadonlySet<string> | undefined>;
}

const thisComputer: RuntimePorts = { uv: findUv, start: spawn, vram: availableVramMb, space: spaceAt };
function stockOf({ data, newStorage, items = catalog(), plugins = pluginCatalog() }: StoreOptions): Stock {
  const all = [...items, ...plugins.map(pluginItem).filter(({ id }) => !items.some((item) => item.id === id))];
  const newRoot = async (): Promise<string | undefined> => {
    const storage = typeof newStorage === 'function' ? await newStorage() : newStorage;
    return storage === undefined ? undefined : join(storage, 'tools');
  };
  return { data, root: join(data, 'tools'), newRoot, items: all, plugins, resources: expand(all, plugins) };
}
const failed = (e: unknown): InstallRefused => (e instanceof InstallRefused ? e : new InstallRefused('failed', e instanceof Error ? e.message : String(e)));

export function tools(options: StoreOptions): Tools {
  const { reach, source, node = nodeOnPath, runtimes = thisComputer, fault } = options;
  const depot: Depot = { ...stockOf(options), reach, source, node, runtimes, ...(fault ? { fault } : {}) };
  const { root, items, resources, plugins } = depot;
  const rootOf = (id: string): Promise<string> => sourceRoot(depot, id);
  const folder = (item: ToolItem): Promise<string> => folderOf(depot, item);
  const parentOf = (id: string): string => plugins.find((plugin) => id.startsWith(`${plugin.id}--`))?.id ?? id;
  const self: Tools = {
    root, items, resources, plugins,
    goals: goalKits(),

    installed: () => installed(depot),
    switchedOff: async (id) => present(await disabledCopy(depot, id)),
    sourceRoot: rootOf,
    // A runtime's own files are checked apart: what its digest pins is the folder of its instructions.
    source: async (item) => partSource(await rootOf(parentOf(item.id)), item) ?? (item.runtime ? join(await folder(item), 'instructions') : folder(item)),
    fileRoots: () => fileRoots(depot),
    recover: () => locked(depot, () => recoverAll(depot)),
    locked: (work) => locked(depot, work),
    parts: pluginParts(rootOf),
    runtimes: {
      verified: async (item) => verify(await folder(item), item),
      verifiedCached: async (item) => verifyCached(await folder(item), item),
      line: async (item) => lineOf(item, await folder(item)),
      launch: async (item) => launchOf(item, await folder(item)),
    },

    shipped(item) {
      const own = find(item.id);
      return own !== undefined && sameItem(own, item);
    },
    lacksNode: (item) => lacksNode(depot, item),
    uvAvailable: async () => (await runtimes.uv()) !== undefined,
    runtimeAvailable: (item) => item.runtime === undefined || available(item),
    downloadSize,
    hasCopy: (id) =>
      locked(depot, async () => {
        const item = itemOf(depot, id);
        if (!item) throw new Error('Unknown tool');
        await checkRoot(depot, root);
        await checkRoot(depot, await rootOf(id));
        return hasFiles(depot, item);
      }),
    hasCopies: () =>
      locked(depot, async () => {
        await checkRoot(depot, root);
        const seen = new Map<string, Promise<boolean>>([[root, Promise.resolve(true)]]);
        const has = async (item: ToolItem): Promise<boolean> => {
          const at = await rootOf(item.id);
          if (!seen.has(at)) seen.set(at, usable(depot, at));
          return !(await seen.get(at)) || hasFiles(depot, item).catch(() => true);
        };
        const there = await Promise.all(items.map(has));
        return new Set(items.filter((_, i) => there[i]).map(({ id }) => id));
      }),
    removedEnabled: (id) => removedEnabled(depot, id),
    unreachable: (id) => locationUnavailable(depot, id),
    held: (item) => held(depot, item),
    whyNotSwitch: (id) => locked(depot, () => whyNotSwitchNow(depot, id)),
    whyNotRemove: (id) => locked(depot, () => whyNotRemoveNow(depot, id)),

    install: (item, by) => install(depot, item, by),
    setEnabled: (id, on, by) => setEnabled(depot, id, on, by === 'agent'),
    remove: (id, by) => remove(depot, id, by === 'agent'),
    restore: (id) => restore(depot, id),
    clearRemoved: () => clearRemoved(depot),
    clearRemovedForCatalog: () => clearRemovedForCatalog(depot),
    capture: (id) => capture(depot, id),
    check: (plan) => check(depot, plan),
    download: (plan) => downloadReplacement(depot, plan),

    listen: (hooks) => void (depot.hooks = hooks),
    enabled: (id) => enabled(depot, id),
    installFrom: (item, sources) => installFrom(depot, item, sources),
    replaceFrom: (plan, sources, authorized) => replaceFrom(depot, plan, sources, authorized),
    async replace(plan) {
      try {
        await check(depot, plan);
        const downloaded = await downloadReplacement(depot, plan);
        await downloaded.replace(() => true).finally(() => downloaded.discard());
      } catch (e) {
        throw failed(e);
      }
    },
    async runtimeInterpreter(id) {
      const item = itemOf(depot, id);
      if (!item?.runtime || !(await installed(depot)).has(id)) return undefined;
      const own = await folder(item);
      const command = await interpreterOf(own, item);
      return command === undefined ? undefined : { folder: own, command };
    },
    async peek(id) {
      const item = itemOf(depot, id);
      if (!item || item.server || item.runtime || plugins.some((plugin) => plugin.id === id)) throw new Error('Not a skill');
      const sources = await fetchItem(depot, item);
      try {
        const made = await stage(depot, root, item, sources);
        return { folder: made.path, done: () => made.done() };
      } finally {
        await sources.done();
      }
    },
    prune: () => locked(depot, () => prune(depot)),
  };
  return self;
}
