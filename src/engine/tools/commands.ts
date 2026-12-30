// The Catalog screen (host/src/tools.rs): what ships, what is installed, and installing, switching or removing one by the
// person's own hand. The agent's way to the same installer is `toolbox.ts`.
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { HandlersOf } from '../../contract/handlers.ts';
import type { Services } from '../../contract/ports.ts';
import { asText, field } from '../../lib/json.ts';
import { home } from '../../projects/project_settings.ts';
import { inventory, type patientReader, plainFile } from '../../projects/tool_inventory.ts';
import { changeLine, homeOf, requiresNode } from '../../projects/toolbox.ts';
import { goalKits } from '../../projects/tools/catalog.ts';
import { COMPUTER, InstallRefused, serves } from '../../projects/tools/kits.ts';
import type { OwnRecord } from '../../projects/tools/own.ts';
import { Fail } from '../../shared/failure.ts';
import type { InstallOrigin, OpenHit, ToolRow } from '../../shared/host.ts';
import type { PluginDefinition, ToolInventoryRow, ToolItem } from '../../shared/projects.ts';
import type { decisionLog } from '../approvals/decision_log.ts';
import { type ComputerUse, serverLost, serverReplaced } from '../kits.ts';
import { projectOf } from '../project_settings.ts';
import type { Shop } from '../toolbox.ts';
import { whileInstalling } from './install_hold.ts';
import { saysPlugins } from './plugins.ts';
import { modeRows, ownRow, skillCommands } from './skills.ts';

type CatalogCommands = ReturnType<typeof skillCommands> & Pick<HandlersOf<'tools'>, 'tools_list' | 'tools_kits' | 'tools_install' | 'tools_prepare_replacement' | 'tools_replace' | 'tools_remove' | 'tools_set_enabled' | 'tools_restore' | 'tools_clear_removed'>;

/** Refusals of a checked package that the screen has words for; any other detail stays in the log. */
const SAID = new Set(['error.storage.unreachable', ...['integrity', 'scripts', 'native', 'host', 'size', 'tree', 'digest', 'uvMissing', 'python', 'space', 'vram'].map((what) => `error.tools.${what}`)]);
export const installError = (e: unknown): Fail => {
  if (e instanceof InstallRefused && e.why === 'node') return new Fail('error.tools.node');
  return new Fail(e instanceof InstallRefused && e.why === 'failed' && SAID.has(e.message) ? e.message : 'error.tools.install');
};

// ---- Who installed what ----

/** The newest part of the record read at most: it keeps itself under 200 KB, so this holds all of it. */
const RECORD_READ = 256 * 1024;
/** The end of a plain file, from the first whole line. */
async function endOf(path: string): Promise<string> {
  if (!(await plainFile(path))) return '';
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const skip = Math.max(0, size - RECORD_READ);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(Math.min(size, RECORD_READ)), 0, Math.min(size, RECORD_READ), skip);
    const text = buffer.subarray(0, bytesRead).toString('utf8');
    return skip === 0 ? text : text.slice(text.indexOf('\n') + 1 || text.length);
  } finally {
    await file.close();
  }
}
/** The agent's lines carry its conversation, the screen's carry none. The newest install that worked wins, unless a removal
 * came after it. What the record no longer mentions has no origin, never a guessed one. */
export async function installOrigins(dataDir: string): Promise<Map<string, InstallOrigin>> {
  const by = new Map<string, InstallOrigin>();
  for (const line of (await endOf(join(dataDir, 'self-changes.jsonl')).catch(() => '')).split('\n')) {
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const [id, conv] = [asText(field(entry, 'id')), asText(field(entry, 'conv'))];
    if (id === null) continue;
    const what = `${String(field(entry, 'kind'))} ${String(field(entry, 'result'))}`;
    if (what === 'tools.install installed') by.set(id, { ...(conv ? { conv } : {}), fullAccess: field(entry, 'how') === 'full_access' });
    else if (what === 'tools.remove removed') by.delete(id);
  }
  return by;
}

// ---- What the lists show ----

const partOf = (plugins: readonly PluginDefinition[], id: string): PluginDefinition | undefined => plugins.find((plugin) => plugin.id === id);

export function toolLists(s: Services, shop: Shop | undefined, reader: ReturnType<typeof patientReader>, search: (query: string) => Promise<OpenHit[]>): Pick<HandlersOf<'tools'>, 'tools_search' | 'tools_inventory'> {
  /** Faber's own installed tools as rows among what the CLIs have. */
  const catalogRows = async ({ kits }: Shop): Promise<ToolInventoryRow[]> => {
    const [statuses, installed, { disabled }] = [await kits.statuses(), await kits.store.installed(), await kits.selection()];
    return kits.store.items.filter(({ id }) => installed.has(id)).map((item) => {
      const status = statuses.get(item.id);
      const kind = partOf(kits.store.plugins, item.id) ? 'plugin' : serves(item) ? 'server' : 'skill';
      return { name: item.id, kind, source: 'catalog', location: homeOf(item), enabled: !disabled.includes(item.id), catalogId: item.id, ...(status === undefined ? {} : { status }) };
    });
  };
  return {
    /** Only known skill folders and the record of plugins are read; no CLI is started. */
    async tools_inventory({ projectId }) {
      const project = projectId == null ? undefined : projectOf(s, projectId).path;
      return reader(project !== undefined, async () => inventory(shop ? await catalogRows(shop) : [], home(), project));
    },
    /** The public directories, only when the person submits a search and live web search is on. Nothing here installs a hit. */
    async tools_search({ query }) {
      if ((s.store.settings.now().webSearch ?? 'live') !== 'live') throw new Fail('error.tools.searchOff');
      return search(query).catch(() => {
        throw new Fail('error.tools.searchUnavailable');
      });
    },
  };
}

/** How long the sessions that hold a program get to end, and how often the removal is tried meanwhile. */
const LET_GO = 10_000;
const TRY_EVERY = 200;

export function catalogCommands(s: Services, { kits, own, peek, installer, vram, node }: Shop, log: ReturnType<typeof decisionLog>, computer?: ComputerUse): CatalogCommands {
  const { store } = kits;
  /** What installs, updates and leaves is the catalog's own, also under a version of the person's. */
  const shipped = own?.base ?? store;
  const known = (id: string): ToolItem => {
    const item = shipped.items.find((one) => one.id === id);
    if (!item) throw new Fail('error.tools.unknown');
    return item;
  };
  /** A failure never shows its own words: they may name a path. */
  const or = async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (e) {
      s.log(`the catalog: ${key} (${e instanceof Error ? e.name : 'unknown'})`);
      throw new Fail(key);
    }
  };
  /** In the agent's own record, with no conversation: the list then says "by you". One that cannot be written undoes nothing. */
  const note = (item: Pick<ToolItem, 'id' | 'commit'>, kind: 'install' | 'remove'): Promise<boolean> =>
    log(changeLine({ at: s.clock.now(), kind, item, how: 'catalog', result: kind === 'install' ? 'installed' : 'removed', conversation: '' }));
  const pause = (ms: number): Promise<void> => new Promise((done) => void s.clock.after(ms, done));

  const row = async (item: ToolItem, all: { modeOf: Awaited<ReturnType<typeof modeRows>>; records: ReadonlyMap<string, OwnRecord>; there: ReadonlyMap<string, string>;  statuses: Map<string, string>; copies: ReadonlySet<string> | undefined; installed: ReadonlyMap<string, string>; disabled: readonly string[]; by: Map<string, InstallOrigin>; nodeAvailable: boolean; uvAvailable: boolean; claudePlugins: boolean | undefined; memory: number | null }): Promise<ToolRow> => {
    const { id, runtime } = item;
    const plugin = partOf(store.plugins, id);
    const installed = all.installed.has(id);
    const mine = all.records.get(id);
    const written = mine && mine.removedAt === undefined ? mine : undefined;
    const removedEnabled = written ? undefined : await installer.removedEnabled(id);
    const installedBy = installed ? all.by.get(id) : undefined;
    return {
      id, cliName: item.cliName ?? null, job: item.job, tier: item.tier, license: item.license, repo: item.repo, home: written && !shipped.items.some((one) => one.id === id) ? '' : homeOf(shipped.items.find((one) => one.id === id) ?? item),
      installed,
      ...all.modeOf(item),
      ...(written && own ? { own: ownRow(own, id, written, all.there) } : {}),
      // Unknown counts as there: the screen then offers a repair, never a second copy.
      hasCopy: written !== undefined || (all.copies?.has(id) ?? true),
      ...(removedEnabled === undefined ? {} : { removedEnabled }),
      ...(installed && kits.older(id) ? { status: 'error.tools.update', older: true } : { status: all.statuses.get(id) ?? null }),
      enabled: installed && !all.disabled.includes(id),
      version: item.server?.version ?? item.commit,
      nodeAvailable: all.nodeAvailable,
      server: serves(item),
      ...(plugin && all.claudePlugins !== undefined ? { claudePluginsAvailable: all.claudePlugins } : {}),
      ...(plugin ? { pluginParts: plugin.parts.map((part) => ({ id: part.id, kind: part.kind })) } : {}),
      requiresNode: requiresNode(item, plugin),
      runtime: runtime ?? null,
      uvAvailable: all.uvAvailable,
      runtimeAvailable: runtime === undefined || installer.runtimeAvailable(item),
      ...(runtime ? { runtimeFits: runtime.min_vram_mb === undefined || (all.memory !== null && all.memory >= runtime.min_vram_mb) } : {}),
      runtimeDownloadSize: installer.downloadSize(item),
      ...(installedBy ? { installedBy } : {}),
    };
  };

  /** New sessions get it; the ones that run keep what they have. */
  const install = (id: string, checkRevoked: () => void): Promise<void> =>
    whileInstalling(s, async () => {
      const item = known(id);
      checkRevoked();
      await installer.install(item, 'person').catch((e: unknown) => {
        s.log(`the install of ${id} failed`);
        throw installError(e);
      });
      await note(item, 'install');
      await kits.seat(id);
    });
  /** The original of a version the person saves: brought first when it is not here, from the copy kept for Undo when there is one. */
  const original = async (id: string, checkRevoked: () => void): Promise<void> => {
    if (!shipped.items.some((item) => item.id === id) || (await shipped.installed()).has(id)) return;
    checkRevoked();
    await installer.restore(id).catch(() => {});
    if (!(await shipped.installed()).has(id)) return install(id, checkRevoked);
    await kits.seat(id);
  };

  return {
    ...(own ? skillCommands(s, { kits, own, peek, original, enable: (id) => or('error.tools.toggle', () => installer.setEnabled(id, true, 'person')).then(() => kits.seat(id)), disable: (id) => or('error.tools.toggle', () => installer.setEnabled(id, false, 'person')) }) : {}),
    tools_list: () =>
      or('error.tools.read', async () => {
        const needsMemory = store.items.some(({ runtime }) => runtime?.min_vram_mb !== undefined);
        const [statuses, copies, installed, { disabled }, by, uvAvailable, program, memory] = await Promise.all([kits.statuses(), installer.hasCopies().catch(() => undefined), store.installed(), kits.selection(), installOrigins(s.dataDir), installer.uvAvailable(), node(), needsMemory ? vram() : null]);
        const [modeOf, records, there] = await Promise.all([modeRows(kits), own ? own.records().catch(() => new Map<string, OwnRecord>()) : new Map<string, OwnRecord>(), shipped.installed()]);
        const all = { modeOf, records, there, statuses, copies, installed, disabled, by, uvAvailable, claudePlugins: saysPlugins(s, 'claude'), memory, nodeAvailable: program !== undefined };
        return Promise.all(store.items.map((item) => row(item, all)));
      }),
    async tools_kits() {
      return goalKits().map(({ id, items }) => ({ id, items: [...items] }));
    },
    tools_install: ({ id }, { checkRevoked }) => install(id, checkRevoked),
    /** The exact copy that is there, for the person to confirm its replacement. */
    async tools_prepare_replacement({ id }) {
      known(id);
      const plan = await installer.capture(id).catch(async () => {
        throw new Fail((await installer.unreachable(id)) ? 'error.storage.unreachable' : 'error.tools.install');
      });
      return { plan, from: plan.old_commit, to: plan.item.commit, enabled: plan.enabled };
    },
    /** The confirmed copy is looked at before the download and again right before the files move. */
    tools_replace: ({ plan }, { checkRevoked }) =>
      whileInstalling(s, async () => {
        checkRevoked();
        if (plan.item.id === COMPUTER) computer?.endAll();
        await installer.replace(plan).catch((e: unknown) => {
          s.log(`the replacement of ${plan.item.id} failed`);
          throw installError(e);
        });
        serverReplaced(s, plan.item);
      }),
    async tools_remove({ id }, { checkRevoked }) {
      known(id);
      checkRevoked();
      const until = s.clock.steady() + LET_GO;
      for (;;) {
        // Windows keeps the folder of a program that runs: its sessions end first, which takes them a moment.
        if (id === COMPUTER) computer?.endAll();
        const removed = await installer.remove(id, 'person').then(() => true, () => false);
        if (removed) break;
        if (id !== COMPUTER || s.clock.steady() >= until || !(await store.installed()).has(id)) throw new Fail('error.tools.remove');
        await pause(TRY_EVERY);
      }
      await note({ id, commit: '' }, 'remove');
      // A session that holds what was removed loses it now.
      computer?.revoke();
      serverLost(s, known(id));
    },
    async tools_set_enabled({ id, enabled }, { checkRevoked }) {
      known(id);
      checkRevoked();
      await or('error.tools.toggle', () => installer.setEnabled(id, enabled, 'person'));
      if (enabled) await kits.seat(id);
      computer?.revoke();
      if (!enabled) serverLost(s, known(id));
    },
    async tools_restore({ id }, { checkRevoked }) {
      known(id);
      checkRevoked();
      await or('error.tools.restore', () => installer.restore(id));
      await kits.seat(id);
    },
    /** On entering Catalog, before a removal in this visit can offer Undo. */
    tools_clear_removed: () => or('error.tools.remove', () => installer.clearRemovedForCatalog()),
  };
}
