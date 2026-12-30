// The last look before a CLI starts: every file it will be shown is read again and must be the pinned one. A file that could
// not be read is no proof of damage, and never marks a tool for reinstalling.
import type { ToolItem } from '../../../shared/projects.ts';
import { type Choice, instructions, usable } from './choose.ts';
import { folderDigest, plainWay } from './files.ts';
import { folderOf, pluginIntact, sourceDigest } from './snapshot.ts';
import { isComputer, launchName, serves, type ToolStore } from './store.ts';

export interface Checked {
  readonly choice: Choice;
  /** Tools whose own files are no longer the pinned ones. */
  readonly damaged: readonly string[];
  /** Something could not be read, or only the shared copy is wrong. */
  readonly unread: boolean;
}

const NOTHING = { plugin: false, skills: undefined, skillIds: [], servers: [], listed: [], elsewhere: [], loaded: [], inline: [], runtimes: [], plugins: [] } as const;

/** `right`: the pinned files. `damaged`: the store's own are others. `unread`: neither could be said. */
type State = 'right' | 'damaged' | 'unread';
async function stateOfItem(store: ToolStore, root: string, item: ToolItem): Promise<State> {
  const runtimeRight = item.runtime === undefined || (await store.runtimes.verifiedCached(item));
  if (runtimeRight) {
    // Not copied into the snapshot: it starts from the store's environment, checked just above.
    if (isComputer(item)) return 'right';
    const folder = folderOf(root, item);
    const actual = (await plainWay(root, folder)) ? await folderDigest(folder).catch(() => undefined) : undefined;
    if (actual === item.digest) return 'right';
    if (actual === undefined) return 'unread';
  }
  return sourceDigest(store, item).then((actual) => (actual === item.digest ? 'unread' : 'damaged'), () => 'unread' as const);
}

export async function checkForLaunch(store: ToolStore, choice: Choice): Promise<Checked> {
  const { ready } = choice;
  if (!ready?.snapshot) return { choice: { ...choice, ...NOTHING }, damaged: [], unread: false };
  const { root, plugins } = ready.snapshot;
  const damaged: string[] = [];
  const excluded = new Set<string>();
  const badPlugins: string[] = [];
  let unread = false;
  let { plugin } = choice;
  // Every kit folder is looked at again, with or without plugins: a file nothing placed drops the folder.
  const whole = await store.parts.intact(root, plugins);
  for (const one of plugins) {
    if (whole && (await store.parts.verified(one))) continue;
    badPlugins.push(one.id);
    if (await store.parts.changed(one)) damaged.push(one.id);
    else unread = true;
  }
  // Programs nobody checked yet are never offered, and their words stand in the folder all the same.
  const held = [...ready.items, ...(ready.unchecked ?? [])].filter((item) => !isComputer(item));
  if (badPlugins.length > 0) plugin = false;
  else if (plugin && !(whole && (await pluginIntact(root, held)))) {
    plugin = false;
    unread = true;
  }
  const used = (item: ToolItem): boolean =>
    serves(item)
      ? choice.servers.some(({ name }) => name === launchName(item))
      : [choice.listed, choice.elsewhere, choice.runtimes, choice.skillIds].some((ids) => ids.includes(item.id));
  for (const item of ready.items) {
    if (badPlugins.some((id) => item.id.startsWith(`${id}--`))) {
      excluded.add(item.id);
      continue;
    }
    if (!used(item)) continue;
    const state = await stateOfItem(store, root, item);
    if (state === 'right') continue;
    if (state === 'damaged') damaged.push(item.id);
    else unread = true;
    excluded.add(item.id);
  }
  const left = (ids: readonly string[]): string[] => ids.filter((id) => !excluded.has(id));
  const names = new Set([...excluded].map((id) => launchName({ id })));
  const checked: Choice = {
    ...choice,
    plugin,
    skillIds: left(choice.skillIds),
    listed: left(choice.listed),
    elsewhere: left(choice.elsewhere),
    loaded: left(choice.loaded),
    inline: left(choice.inline),
    runtimes: left(choice.runtimes),
    plugins: choice.plugins.filter((id) => !badPlugins.includes(id)),
    servers: choice.servers.filter(({ name }) => !names.has(name)),
  };
  const nothing = checked.skillIds.length + checked.listed.length + checked.elsewhere.length + checked.plugins.length === 0;
  return { choice: { ...checked, ...(nothing ? { skills: undefined, plugin: false } : {}), inline: instructions(checked).inline }, damaged, unread };
}

/** The servers a saved Codex thread already has, for a request that asked for none: the thread keeps them, with the paths of
 * today's copy and after the same check. Nothing when one of them may not go on. */
export async function retained(store: ToolStore, shelf: Parameters<typeof usable>[0], choice: Choice, previous: readonly string[]): Promise<Checked | undefined> {
  const { ready, wants } = choice;
  if (!ready?.snapshot || shelf.ready !== ready) return undefined;
  const items = shelf.resources.filter((item) => serves(item) && previous.includes(item.id));
  const launches = ready.servers.filter(({ name }) => items.some((item) => name === launchName(item)));
  if (launches.length !== items.length || !items.every((item) => usable(shelf, item, wants))) return undefined;
  for (const item of items) {
    const state = await stateOfItem(store, ready.snapshot.root, item);
    if (state !== 'right') return { choice, damaged: state === 'damaged' ? [item.id] : [], unread: state === 'unread' };
  }
  // The thread's servers count among the tools a session may have; what no longer fits goes.
  let count = items.length;
  const inline = choice.inline.filter((id) => ready.items.some((item) => item.id === id && item.runtime !== undefined) || ++count <= 6);
  const next = { ...choice, servers: launches, inline };
  const kept = instructions(next).inline;
  return { choice: { ...next, inline: kept, skillIds: choice.skillIds.filter((id) => !choice.inline.includes(id) || kept.includes(id)) }, damaged: [], unread: false };
}
