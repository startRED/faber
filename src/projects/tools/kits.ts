// One checked copy of everything switched on in the catalog; each session takes its own bounded part of it from memory. What
// is off, not installed, damaged or of another pin never enters the copy, and what a session gets is checked again at its start.
import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerLaunch } from '../../contract/driver.ts';
import type { Clock } from '../../lib/clock.ts';
import { missing, realDisk, replaceFile } from '../../lib/files.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { kitSelection, toolItem } from '../../shared/codec/projects.ts';
import { Fail } from '../../shared/failure.ts';
import type { SkillMode } from '../../shared/host.ts';
import type { KitReport } from '../../shared/model.ts';
import type { KitSelection, PluginDefinition, ToolItem } from '../../shared/projects.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { byCodePoint, byteLength } from '../../lib/text.ts';
import { frontValue } from '../project_skills/front.ts';
import { checkForLaunch, retained } from './kits/check.ts';
import { type Choice, choose, CONTEXT_BUDGET, eligible, isClaude, type Ready, type Shelf, usable, type Wants } from './kits/choose.ts';
import { keep, smallFile } from './kits/files.ts';
import { profileForItem, type UsageProfile } from './kits/profile.ts';
import { named, projectStacks } from './kits/selection.ts';
import { itemAt } from './stock.ts';
import { inProject, type Modes, readModes, wantedSomewhere, writeModes } from './kits/modes.ts';
import { InvalidItem, leftCopy, type Snapshot, snapshot, sourceDigest, sweep, uuidOf, type Wanted } from './kits/snapshot.ts';
import type { FindNode } from './node.ts';
import { hasMode, isComputer, launchName, ownerOf, serves, type ToolStore } from './kits/store.ts';

export { agentOverrides, checkedDescription, instructions, isClaude, resources, skillIndex } from './kits/choose.ts';
export { jobAllowsSkill } from './kits/selection.ts';
export { COMPUTER, hasMode, isComputer, launchName, ownerOf, serves } from './kits/store.ts';
export { useOf } from './kits/uses.ts';
export { inProject, modeOf } from './kits/modes.ts';
export type { AgentPart, PluginParts, Runtimes, ToolStore } from './kits/store.ts';
export { type Downloaded, type Installer, InstallRefused, type Refused } from './kits/installer.ts';

/** The person's own servers have their choice beside the catalog's; no id of an item has a slash. */
export const OWN_SERVER = 'mcp/';
const MAX_ALWAYS = 3;
const RETRY_FIRST = 1_000;
const RETRY_MAX = 60_000;
const SELECTION = 'selection.json';

/** The person's switches. Nothing when they cannot be read: then everything counts as off. */
async function readSelection(store: ToolStore): Promise<KitSelection | undefined> {
  const path = join(store.root, SELECTION);
  const off = await Promise.all(store.items.map(({ id }) => store.switchedOff(id)));
  const moved = store.items.filter((_, at) => off[at]).map(({ id }) => id);
  // A link or a folder in its place is there and cannot be read.
  const absent = await lstat(path).then(() => false, missing);
  const saved = absent ? { disabled: [], always: [] } : await smallFile(path).then((bytes) => bytes && parsed(bytes));
  return saved && { always: saved.always, disabled: [...new Set([...saved.disabled, ...moved])].sort(byteOrder) };
}
const parsed = (bytes: Buffer): KitSelection | undefined => {
  try {
    return decode(kitSelection, bytes.toString('utf8'));
  } catch {
    return undefined;
  }
};
/** Changes the switches; the caller holds the store. Throws when the saved ones cannot be read. */
export async function editSelection(store: ToolStore, change: (selection: KitSelection) => KitSelection): Promise<void> {
  const saved = await readSelection(store);
  if (!saved) throw new Error('Could not read catalog switches');
  const next = change(saved);
  await mkdir(store.root, { recursive: true });
  await replaceFile(realDisk, join(store.root, SELECTION), encode(kitSelection, next));
}
/** The server set of a session, for a thread that keeps the servers it began with. */
const serverKey = (items: readonly ToolItem[]): string => {
  const servers = items.filter(serves).sort((a, b) => byCodePoint(a.id, b.id));
  return servers.length === 0 ? 'servers:none' : `servers:${uuidOf(`[${servers.map((item) => encode(toolItem, item)).join(',')}]`)}`;
};

export interface KitAsk extends Omit<Wants, 'stacks'> {
  /** Whose own rules for the skills hold. */
  readonly project?: string | undefined;
  readonly folder: string | undefined;
  /** The stacks of the project's manifests. */
  readonly stacks: readonly string[];
  /** Waits for a copy of today's catalog. A Chat starts with what is ready. */
  readonly wait: boolean;
  /** The tools of the thread this start goes on with, for the CLI that keeps a thread's servers. */
  readonly previous?: readonly string[];
}
export interface Kit {
  readonly choice: Choice;
  readonly report: KitReport;
  /** The servers the session has, by all that starts them. Nothing while no checked copy is there. */
  readonly servers: string | undefined;
  /** The shared copy it reads. */
  readonly identity: string | undefined;
  /** The folder Claude Code loads as a plugin: only the skills this project gets. */
  readonly plugin: string | undefined;
  release(): void;
}
export interface Kits {
  readonly store: ToolStore;
  /** Prepares the copy. Many asks become one. */
  prepare(): Promise<void>;
  /** Hears of a change of the store, after it: `installed` when files were written, so a tool under the same pin is looked at again. */
  changed(installed?: boolean): Promise<void>;
  kit(ask: KitAsk): Promise<Kit>;
  /** What is wrong with each installed tool, without waiting for a copy. */
  statuses(): Promise<Map<string, string>>;
  /** Why the copy that is there cannot be used as it is. */
  statusOf(id: string): string | undefined;
  /** Whether the copy is one Faber checked before: it works, and only a newer one is on offer. */
  older(id: string): boolean;
  /** Another number once what is installed or switched on is another thing. Whoever made the change is answered after it. */
  version(): number;
  selection(): Promise<KitSelection>;
  /** Installed and switched on now. Switches that cannot be read count as off. */
  on(id: string): Promise<boolean>;
  /** `editSelection` on this store. */
  edit(change: (selection: KitSelection) => KitSelection): Promise<void>;
  setAlways(id: string, always: boolean): Promise<void>;
  /** What differs in each project. */
  /** Nothing when the file is there and cannot be read: every skill is then off. */
  modes(): Promise<Modes | undefined>;
  /** How the AI uses a skill, in every project or in one; null there goes back to the rule for every project. The files of
   * one that is switched on stand in the store. */
  setMode(id: string, mode: SkillMode | null, project?: string): Promise<void>;
  /** One that came back after its place of Always was taken is left to the AI to choose there. */
  seat(id: string): Promise<void>;
  /** Installed items and plugin parts. */
  installed(): Promise<ReadonlyMap<string, string>>;
  /** Today's key of these servers, to know whether a saved thread's ones were taken back. */
  serverIdentity(ids: readonly string[], where: Pick<Wants, 'area' | 'permissions' | 'disabled'>): string;
  error(): string | undefined;
  close(): void;
}
export interface KitsParts {
  readonly clock: Clock;
  readonly node: FindNode;
  /** Free memory of the graphics card, for the runtimes that need it. */
  readonly vram: () => Promise<number | null>;
  /** The rows of Catalog say something else now. */
  readonly onChange?: () => void;
}

export function kits(store: ToolStore, { clock, node, vram, onChange = () => {} }: KitsParts): Kits {
  let generation = 0;
  let installed: ReadonlyMap<string, string> = new Map();
  /** The catalog as this PC has it: an installed skill whose pin moved on is the one Faber checked at its old pin. */
  let onDisk: readonly ToolItem[] = store.resources;
  /** The switches as the shared copy follows them: what some project wants is in it, whatever the rule for the others. */
  let selection: KitSelection = { disabled: [], always: [] };
  /** The rule for every project, and what differs in some. */
  let rule: KitSelection = selection;
  let modes: Modes = {};
  let failed = new Set<string>();
  /** The tools whose cut replacement could not be undone. */
  let stuck: ReadonlySet<string> = new Set();
  let error: string | undefined;
  let ready: Ready | undefined;
  /** The items of the last copy made, which is not made again while nothing changed. */
  let attempted: string | undefined;
  let retryAt: number | undefined;
  let retryDelay = 0;
  let memory: number | undefined;
  let closed = false;

  const isPart = (item: ToolItem): boolean => ownerOf(store, item.id) !== item.id;
  const installedNow = async (): Promise<Map<string, string>> => {
    const own = new Map(await store.installed());
    for (const item of store.resources) if (isPart(item) && own.has(ownerOf(store, item.id))) own.set(item.id, item.commit);
    return own;
  };
  /** The switches with each plugin's own for its parts, and what differs in a project: each file is read once, so both say the same. */
  const switches = async (): Promise<{ readonly chosen: KitSelection; readonly differs: Modes }> => {
    const [saved, differs] = [await readSelection(store), await readModes(store.root)];
    // Neither file says less than it knows: with one unreadable, nothing the person may have turned off there is offered.
    if (!saved) return { chosen: { disabled: [...store.items, ...store.resources].map((item) => item.id), always: [] }, differs: {} };
    if (!differs) return { chosen: withParts({ disabled: [...saved.disabled, ...store.items.filter((item) => hasMode(store, item) && !saved.disabled.includes(item.id)).map((item) => item.id)], always: [] }), differs: {} };
    return { chosen: withParts(saved), differs };
  };
  const withParts = (saved: KitSelection): KitSelection => {
    const parts = (ids: readonly string[]): string[] => [...ids, ...store.resources.filter((item) => isPart(item) && ids.includes(ownerOf(store, item.id))).map((item) => item.id)];
    return { disabled: parts(saved.disabled), always: parts(saved.always) };
  };
  const drop = (): void => {
    ready?.snapshot?.release();
    ready = undefined;
  };
  /** One at a time, so an older reading never lands over a newer switch. */
  let reading: Promise<unknown> = Promise.resolve();
  const refresh = (force = false): Promise<void> => {
    const mine = reading.then(async () => {
      const [items, { chosen, differs: own }] = [await installedNow(), await switches()];
      const said = (map: ReadonlyMap<string, string>, { disabled, always }: KitSelection, different: Modes): string => JSON.stringify([[...map].sort(([a], [b]) => byteOrder(a, b)), [...disabled].sort(byteOrder), [...always].sort(byteOrder), different]);
      if (force || said(items, chosen, own) !== said(installed, rule, modes)) {
        generation += 1;
        drop();
        error = attempted = retryAt = undefined;
        failed = new Set();
        retryDelay = 0;
      }
      installed = items;
      rule = chosen;
      modes = own;
      const away = new Set<string>();
      for (const id of chosen.disabled) if (!wantedSomewhere(own, id) || (await store.switchedOff(id))) away.add(id);
      selection = { ...chosen, disabled: chosen.disabled.filter((id) => away.has(id)) };
      onDisk = store.resources.map((item) => itemAt(item, items.get(item.id)));
    });
    reading = mine.catch(() => {});
    return mine;
  };

  const seen = (): string => JSON.stringify([error, [...failed].sort(byteOrder), ready?.snapshot?.root]);
  /** Says a change of the rows once, and nothing when nothing changed. */
  const telling = (work: () => void): void => {
    const before = seen();
    work();
    if (seen() !== before && !closed) onChange();
  };
  const isOn = (id: string): boolean => installed.has(id) && !selection.disabled.includes(id);
  const wantedNow = async (): Promise<Wanted> => {
    const items = onDisk.filter((item) => isOn(item.id));
    if (memory === undefined && items.some((item) => item.runtime?.min_vram_mb !== undefined)) memory = (await vram().catch(() => null)) ?? undefined;
    const fits = ({ runtime }: ToolItem): boolean => runtime?.min_vram_mb === undefined || (memory !== undefined && memory >= runtime.min_vram_mb);
    return { items: items.filter(fits), plugins: store.plugins.filter((plugin) => isOn(plugin.id)) };
  };
  const partsOf = (plugin: string): string[] => store.resources.filter((item) => item.id.startsWith(`${plugin}--`)).map((item) => item.id);

  /** The items whose files are the pinned ones; the others join `damaged`. Throws when one cannot be read. */
  const sound = async ({ items, plugins }: Wanted, damaged: Set<string>): Promise<{ items: ToolItem[]; plugins: PluginDefinition[] }> => {
    const good: PluginDefinition[] = [];
    let unread = false;
    for (const plugin of plugins) {
      if (damaged.has(plugin.id)) partsOf(plugin.id).forEach((id) => damaged.add(id));
      else if (await store.parts.verified(plugin)) good.push(plugin);
      else if (await store.parts.changed(plugin)) [plugin.id, ...partsOf(plugin.id)].forEach((id) => damaged.add(id));
      else unread = true;
    }
    if (unread) throw new Error('The plugin source could not be checked');
    const right = async (item: ToolItem): Promise<boolean> => (item.runtime === undefined || (await store.runtimes.verified(item))) && (await sourceDigest(store, item)) === item.digest;
    const [programs, others] = [items.filter((item) => item.runtime !== undefined), items.filter((item) => item.runtime === undefined)];
    const wrong = new Set<string>();
    const check = async (some: readonly ToolItem[]): Promise<void> => {
      for (const item of some) if (!damaged.has(item.id) && !(await right(item))) wrong.add(item.id);
    };
    // The programs are hundreds of megabytes in a few files, the others thousands of small ones: neither waits for the other.
    // Both have ended before an error is told, so nothing still reads what is changed next.
    const ended = await Promise.allSettled([check(programs), check(others)]);
    // What is known to be wrong is said even when another one could not be read.
    for (const id of wrong) damaged.add(id);
    for (const one of ended) if (one.status === 'rejected') throw one.reason;
    return { items: items.filter((item) => !damaged.has(item.id)), plugins: good };
  };
  const copied = async (wanted: { items: ToolItem[]; plugins: PluginDefinition[] }, damaged: Set<string>, at: number): Promise<Snapshot | undefined> => {
    const current = async (): Promise<boolean> => {
      await refresh();
      return generation === at;
    };
    for (;;) {
      try {
        return await snapshot(store, wanted, { node, current, replacing: () => void (ready?.unchecked && drop()) });
      } catch (e) {
        if (!(e instanceof InvalidItem)) throw e;
        damaged.add(e.id);
        wanted.items = wanted.items.filter((item) => item.id !== e.id);
      }
    }
  };
  /** The words of each skill, from the copy a session reads. */
  const read = async (items: readonly ToolItem[], copy: Snapshot | undefined): Promise<Pick<Ready, 'texts' | 'profiles'>> => {
    const texts = new Map<string, string>();
    const profiles = new Map<string, UsageProfile>();
    if (copy?.skills === undefined) return { texts, profiles };
    for (const item of items.filter((one) => !serves(one))) {
      const folder = join(copy.skills, item.id);
      const bytes = await smallFile(join(folder, 'SKILL.md'));
      if (!bytes) throw new Error('Unreadable catalog instructions');
      const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      const whole = `\nCatalog skill ${item.id} (supporting files: ${folder}):\n${body}\n`;
      // One larger than a session's whole budget is never given whole: its index line leads to the file.
      texts.set(item.id, item.runtime ? await store.runtimes.line(item) : byteLength(body) <= CONTEXT_BUDGET ? whole : 'x'.repeat(CONTEXT_BUDGET + 1));
      profiles.set(item.id, profileForItem(item, frontValue(body, 'description') ?? ''));
    }
    return { texts, profiles };
  };

  /** Resolved once the copy an earlier start left may be used; gone when the first whole check ended. Every file of the catalog
   * is read in that check, which takes minutes while something else keeps the disk busy: no conversation waits for it. */
  let early: PromiseWithResolvers<void> | undefined = Promise.withResolvers<void>();
  const earlier = async (wanted: Wanted, at: number): Promise<Ready | undefined> => {
    if (stuck.size > 0) return undefined;
    const snapshot = await leftCopy(store, wanted, node);
    if (!snapshot) return undefined;
    const items = wanted.items.filter((item) => item.runtime === undefined);
    try {
      return { generation: at, items, snapshot, servers: snapshot.servers, ...(await read(items, snapshot)), unchecked: wanted.items.filter((item) => item.runtime !== undefined) };
    } catch {
      snapshot.release();
      return undefined;
    }
  };
  /** Waits for the copy this session may use: the earlier start's, unless it asks for a program, which nobody checked yet. */
  const copyFor = async (wants: Omit<KitAsk, 'folder' | 'wait' | 'previous'>): Promise<void> => {
    const whole = prepare();
    await Promise.race([whole, ...(early ? [early.promise] : [])]);
    if (!ready?.unchecked) return whole;
    // A switch turned since that copy was found counts.
    await refresh().catch(() => {});
    const asks = (item: ToolItem): boolean =>
      eligible(item, wants) && (isComputer(item) || named(wants.request, item) || selection.always.includes(item.id) || inProject(rule, modes, wants.project).always.includes(item.id) || wants.skills?.includes(item.id) === true || wants.opened?.includes(item.id) === true);
    if (!ready?.unchecked || ready.unchecked.some(asks)) await prepare();
  };

  const fail = (): void => {
    drop();
    attempted = undefined;
    error = 'error.tools.snapshot';
    retryDelay = Math.min(RETRY_MAX, Math.max(RETRY_FIRST, retryDelay * 2));
    retryAt = clock.steady() + retryDelay;
  };
  const prepareOnce = async (): Promise<Wanted | undefined> => {
    try {
      const left = await store.recover();
      const same = left.size === stuck.size && [...left].every((id) => stuck.has(id));
      stuck = left;
      await refresh(!same);
    } catch {
      generation += 1;
      telling(fail);
      return undefined;
    }
    const at = generation;
    const wanted = await wantedNow();
    const asked = JSON.stringify(wanted);
    if (attempted === asked) return wanted;
    if (early && !ready) {
      const left = await earlier(wanted, at);
      if (left && generation === at && !closed) {
        ready = left;
        early.resolve();
      } else left?.snapshot?.release();
    }
    const damaged = new Set(stuck);
    let next: Ready | undefined;
    let copy: Snapshot | undefined;
    try {
      const good = await sound(wanted, damaged);
      copy = await copied(good, damaged, at);
      const computer: ServerLaunch[] = [];
      for (const item of good.items) if (isComputer(item)) computer.push(await store.runtimes.launch(item));
      next = { generation: at, items: good.items, snapshot: copy, servers: [...(copy?.servers ?? []), ...computer], ...(await read(good.items, copy)) };
    } catch {
      copy?.release();
    }
    if (generation !== at || closed) {
      next?.snapshot?.release();
      return undefined;
    }
    telling(() => {
      if (!next) fail();
      else {
        drop();
        ready = next;
        attempted = asked;
        error = retryAt = undefined;
        retryDelay = 0;
      }
      failed = damaged;
    });
    return wanted;
  };

  let running: Promise<void> | undefined;
  let again = false;
  const prepare = (): Promise<void> => {
    if (closed || (retryAt !== undefined && retryAt > clock.steady())) return running ?? Promise.resolve();
    again = true;
    running ??= (async () => {
      while (again && !closed) {
        again = false;
        const wanted = await prepareOnce();
        early = undefined;
        await sweep(store, wanted).catch(() => {});
      }
    })().finally(() => {
      running = undefined;
    });
    return running;
  };

  /** Claude Code shows every skill of a folder it loads, with a room of its own for their descriptions: many skills no project
   * asked for push out the words of the ones that fit. So it gets a folder with these alone, hard links to the shared copy's
   * files. Without one the index says where each file is. */
  const views = keyedMutex();
  const viewFor = async ({ ready: from, loaded, plugins }: Choice): Promise<Snapshot | undefined> => {
    if (!from?.snapshot) return undefined;
    const wanted = { items: from.items.filter((item) => loaded.includes(item.id)), plugins: from.snapshot.plugins.filter((one) => plugins.includes(one.id)) };
    // One at a time: conversations opened together want the same folder, and the second finds the one the first made.
    return views.run('view', () => snapshot(store, wanted, { node, current: async () => generation === from.generation })).catch(() => undefined);
  };
  const shelf = (project?: string): Shelf => ({ resources: onDisk, installed, selection: { ...selection, always: inProject(rule, modes, project).always }, failed, error, ready: ready?.generation === generation ? ready : undefined });
  const note = (damaged: readonly string[], unread: boolean): void =>
    telling(() => {
      for (const id of damaged) [id, ...partsOf(id)].forEach((one) => failed.add(one));
      if (!unread) return;
      error = 'error.tools.snapshot';
      attempted = undefined;
      retryAt ??= clock.steady() + RETRY_FIRST;
    });
  const older = (id: string): boolean => !failed.has(id) && store.items.some((item) => item.id === id && itemAt(item, installed.get(id)) !== item);
  const statusOf = (id: string): string | undefined => {
    const item = store.items.find((one) => one.id === id);
    if (item && installed.has(id) && installed.get(id) !== item.commit && !older(id)) return 'error.tools.update';
    return failed.has(id) ? 'error.tools.reinstall' : undefined;
  };

  const self: Kits = {
    store,
    prepare,
    async changed(files = false) {
      await refresh(files);
      void prepare();
    },
    async kit(asked) {
      const { folder, wait, previous = [], project, ...ask } = asked;
      const stacks = await projectStacks(folder, ask.stacks);
      if (wait) await copyFor({ ...ask, project });
      else await refresh().catch(() => {});
      const wants: Wants = { ...ask, disabled: [...ask.disabled, ...inProject(rule, modes, project).disabled], stacks };
      const choice = choose(shelf(project), wants);
      // Kept from here on: nothing below may sweep what is being checked.
      const releaseShared = choice.ready?.snapshot ? keep(choice.ready.snapshot.root) : () => {};
      let view: Snapshot | undefined;
      const release = (): void => {
        view?.release();
        releaseShared();
      };
      try {
        let { choice: now, damaged, unread } = await checkForLaunch(store, choice);
        // The earlier start's copy is used whole or not at all: the check under way makes another.
        const again = async (): Promise<Kit> => {
          release();
          await prepare();
          return self.kit(asked);
        };
        const left = wait && choice.ready?.unchecked !== undefined;
        if (left && (damaged.length > 0 || unread)) return await again();
        note(damaged, unread);
        if (previous.length > 0 && choice.servers.length === 0) {
          // Judged by the copy this start took: the whole check may have put another in its place meanwhile.
          const kept = await retained(store, { ...shelf(project), ready: choice.ready?.generation === generation ? choice.ready : undefined }, now, previous);
          if (left && kept && (kept.damaged.length > 0 || kept.unread)) return await again();
          if (kept) {
            note(kept.damaged, kept.unread);
            now = kept.choice;
          }
        }
        if (now.plugin && isClaude(ask.vendor)) {
          view = await viewFor(now);
          if (!view?.plugin) now = { ...now, plugin: false };
        }
        if (!wait) void prepare();
        const has = (id: string): boolean => now.skillIds.includes(id) || now.servers.some(({ name }) => name === launchName({ id }));
        const why = damaged.length > 0 ? 'error.tools.reinstall' : unread ? 'error.tools.snapshot' : (choice.report.error ?? error ?? previous.map(statusOf).find((one) => one !== undefined));
        const { error: _old, ...report } = choice.report;
        return {
          choice: now,
          report: { ...report, ids: report.ids.filter(has), ...(why === undefined ? {} : { error: why }) },
          servers: now.catalogReady ? serverKey((now.ready?.items ?? []).filter((item) => now.servers.some(({ name }) => name === launchName(item)))) : undefined,
          identity: now.ready?.snapshot && uuidIn((view ?? now.ready.snapshot).root),
          plugin: now.plugin ? (view ?? now.ready?.snapshot)?.root : undefined,
          release,
        };
      } catch (e) {
        release();
        throw e;
      }
    },
    async statuses() {
      await refresh();
      if (attempted === undefined) void prepare();
      return new Map([...failed, ...installed.keys()].flatMap((id) => {
        const why = statusOf(id);
        return why === undefined ? [] : [[id, why]];
      }));
    },
    statusOf,
    older,
    version: () => generation,
    selection: async () => (await readSelection(store)) ?? { disabled: [], always: [] },
    on: async (id) => (await installedNow()).has(id) && !(await switches()).chosen.disabled.includes(id),
    edit: (change) => editSelection(store, change),
    async setAlways(id, always) {
      if (!store.items.some((item) => item.id === id)) throw new Fail('error.tools.unknown');
      await store.locked(() => self.edit((saved) => {
        const rest = saved.always.filter((one) => one !== id);
        if (always && rest.length >= MAX_ALWAYS) throw new Error('At most three catalog items can be always on');
        return { ...saved, always: always ? [...rest, id].sort(byteOrder) : rest };
      }));
      await self.changed();
    },
    modes: () => readModes(store.root),
    async setMode(id, mode, project) {
      if (!id.startsWith(OWN_SERVER) && !store.items.some((item) => item.id === id && hasMode(store, item))) throw new Fail('error.tools.unknown');
      await store.locked(async () => {
        const [saved, own] = [await readSelection(store), await readModes(store.root)];
        if (!saved || !own) throw new Fail('error.tools.toggle');
        const next = { selection: saved, modes: own };
        if (project === undefined) {
          const others = (ids: readonly string[]): string[] => ids.filter((one) => one !== id);
          next.selection = { disabled: mode === 'off' ? [...others(saved.disabled), id].sort(byteOrder) : others(saved.disabled), always: mode === 'always' ? [...others(saved.always), id].sort(byteOrder) : others(saved.always) };
        } else {
          const { [id]: _, ...rest } = own[project] ?? {};
          next.modes = { ...own, [project]: mode === null ? rest : { ...rest, [id]: mode } };
        }
        const has = await installedNow();
        const over = (where?: string): boolean => inProject(next.selection, next.modes, where).always.filter((one) => has.has(one)).length > MAX_ALWAYS;
        // A project that goes back to the rule for every project may take in an Always of that rule.
        if ((mode === 'always' || mode === null) && (project === undefined ? [undefined, ...Object.keys(next.modes)].some(over) : over(project))) throw new Fail('error.tools.own.always');
        if (project === undefined) await self.edit(() => next.selection);
        else await writeModes(store.root, next.modes);
      });
      await self.changed();
    },
    async seat(id) {
      const has = await installedNow();
      // A project that is full gives it up alone; the rule for every project goes first, for the others follow it.
      for (const where of [undefined, ...Object.keys((await readModes(store.root)) ?? {})]) {
        const [saved, own] = [await readSelection(store), await readModes(store.root)];
        if (!saved || !own) return;
        const { always } = inProject(saved, own, where);
        if (always.includes(id) && always.filter((one) => has.has(one)).length > MAX_ALWAYS) await self.setMode(id, 'auto', where);
      }
    },
    installed: installedNow,
    serverIdentity: (ids, where) => serverKey(store.resources.filter((item) => serves(item) && ids.includes(item.id) && usable(shelf(), item, where) && eligible(item, where))),
    error: () => error,
    close() {
      closed = true;
      drop();
    },
  };
  return self;
}
const uuidIn = (root: string): string => root.slice(Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\')) + 1);
