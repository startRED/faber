// The installed tools as the kits read them. Lane installs writes the store itself (`projects/tools.ts` and its folder); until
// it hands one over there is no catalog, and nothing here stands in for it.
import type { ServerLaunch } from '../../../contract/driver.ts';
import type { PluginDefinition, ToolItem } from '../../../shared/projects.ts';

export interface AgentPart {
  readonly name: string;
  readonly path: string;
  readonly description: string;
}
/** `tools/plugin_delivery.rs` and `verify_definition` of `tools/plugins.rs`: the commands and agents a plugin brings. */
export interface PluginParts {
  /** The plugin's files in the store are the pinned ones. */
  verified(plugin: PluginDefinition): Promise<boolean>;
  /** They were read and are others: damage, not a file that could not be read. */
  changed(plugin: PluginDefinition): Promise<boolean>;
  /** Copies the parts into a snapshot, whose room they take. */
  copy(target: string, plugins: readonly PluginDefinition[], room: { left: number }): Promise<void>;
  /** The snapshot's `commands` and `agents` hold exactly these plugins' parts, unchanged. */
  intact(root: string, plugins: readonly PluginDefinition[]): Promise<boolean>;
  agents(root: string, plugins: readonly PluginDefinition[]): Promise<AgentPart[]>;
}
/** `tools/runtime.rs`: programs Faber installs whole, such as a speech voice or the control of the computer. */
export interface Runtimes {
  /** Checks every file of the installed runtime. */
  verified(item: ToolItem): Promise<boolean>;
  /** The same, from the last whole check when nothing changed since. */
  verifiedCached(item: ToolItem): Promise<boolean>;
  /** The line that tells a session how to run it. */
  line(item: ToolItem): Promise<string>;
  /** How the CLIs start the one that is a tool server. */
  launch(item: ToolItem): Promise<ServerLaunch>;
}
export interface ToolStore {
  /** `<data>/tools`. */
  readonly root: string;
  /** What the person sees in Catalog. */
  readonly items: readonly ToolItem[];
  /** The same with each plugin taken apart into its skills and servers (`plugins::expand`). */
  readonly resources: readonly ToolItem[];
  readonly plugins: readonly PluginDefinition[];
  /** What is installed and with which commit: an item, or a plugin for all its parts. */
  installed(): Promise<ReadonlyMap<string, string>>;
  /** Whether the item's files stand in the folder of switched-off copies. */
  switchedOff(id: string): Promise<boolean>;
  /** Where the store keeps this item: Faber's data, or the drive the person moved it to. */
  sourceRoot(id: string): Promise<string>;
  /** The folder of a skill's or a server's own files, a plugin part's included. */
  source(item: ToolItem): Promise<string>;
  /** Every folder that may hold unfinished copies. */
  fileRoots(): Promise<readonly string[]>;
  /** Finishes or undoes a replacement that was cut short. Answers the tools for which it can do neither: they reach no
   * session. Throws when the store cannot be used. */
  recover(): Promise<ReadonlySet<string>>;
  /** One change of the store at a time. */
  locked<T>(work: () => Promise<T>): Promise<T>;
  readonly parts: PluginParts;
  readonly runtimes: Runtimes;
}

/** The runtime that sees the screen and operates Windows apps, so only the person switches it on. */
export const COMPUTER = 'computer-control';
export const isComputer = (item: ToolItem): boolean => item.runtime?.capability === 'computer';
/** Whether the CLIs start it as a tool server: an npm server, or the one that controls the computer. */
export const serves = (item: ToolItem): boolean => item.server !== undefined || isComputer(item);
/** Whether the person says how the AI uses it (a skill), and not only on or off. */
export const hasMode = (store: Pick<ToolStore, 'plugins'>, item: ToolItem): boolean => !serves(item) && !item.runtime && !store.plugins.some((plugin) => plugin.id === item.id);
export const launchName = (item: Pick<ToolItem, 'id'>): string => `faber-${item.id}`;
/** What installs a resource: itself, or the plugin it is a part of. */
export const ownerOf = (store: Pick<ToolStore, 'plugins'>, id: string): string => store.plugins.find((plugin) => id.startsWith(`${plugin.id}--`))?.id ?? id;
export const hasNativeParts = (plugins: readonly PluginDefinition[]): boolean => plugins.some((plugin) => plugin.parts.some(({ kind }) => kind === 'command' || kind === 'agent'));
