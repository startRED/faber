// What changes the store. Lane installs writes it (`tools.rs`, `tools/replacement.rs`, `tools/runtime.rs`, `tools/npm.rs`); the
// Catalog screen and the agent's `catalog` tool both go through it, so one Node check, host list, digest check and lock hold.
import type { ReplacementPlan, ToolItem } from '../../../shared/projects.ts';
import type { GoalKit } from '../../toolbox/search.ts';

/** Why nothing was installed; the store is as it was. `held`: the agent may not now, and the text is the sentence it hears.
 * `failed`: the text is an `error.*` key, or a detail that is never shown. */
export class InstallRefused extends Error {
  readonly why: 'node' | 'held' | 'failed';
  constructor(why: 'node' | 'held' | 'failed', text = '') {
    super(text);
    this.why = why;
  }
}
/** Whether the call of the agent is answered as done, and with which sentence. */
export interface Refused {
  readonly ok: boolean;
  readonly text: string;
}
/** A replacement that is downloaded and checked, and not yet in the place of the old copy. */
export interface Downloaded {
  /** Puts it there while the store is held. `authorized` is asked last, right before the first file moves. */
  replace(authorized: () => boolean): Promise<void>;
  /** Drops the files. Harmless after `replace`. */
  discard(): Promise<void>;
}
/**
 * Every change follows the switches file of `kits.ts` (`editSelection`) and is made under the store's lock. For the `agent`
 * the checks are made again under it: it never repairs, brings back or discards a copy, nor touches the computer's control.
 * The kits hear of a change before it answers.
 */
export interface Installer {
  /** The goals of `tools.json`. */
  readonly goals: readonly GoalKit[];
  /** It is, pin for pin, what this Faber came with: only that is installed without a card under Full access. */
  shipped(item: ToolItem): boolean;
  /** Node is needed and this computer has none. */
  lacksNode(item: ToolItem): Promise<boolean>;
  uvAvailable(): Promise<boolean>;
  runtimeAvailable(item: ToolItem): boolean;
  downloadSize(item: ToolItem): number;
  /** Of the whole catalog, in one look: something of it is on the disk, whatever the ledger says. One whose drive cannot be
   * seen now counts. Asked of each tool by itself, the store was checked again for every one. */
  hasCopies(): Promise<ReadonlySet<string>>;
  /** An agent removed it and Undo is offered: whether it was on. */
  removedEnabled(id: string): Promise<boolean | undefined>;
  /** Its drive is not connected. */
  unreachable(id: string): Promise<boolean>;

  /** Why the agent may not install it: Faber holds something of it already. */
  held(item: ToolItem): Promise<Refused | undefined>;
  /** Why the agent may not switch it: it must be installed, of today's pin and whole. */
  whyNotSwitch(id: string): Promise<string | undefined>;
  whyNotRemove(id: string): Promise<string | undefined>;

  /** Rejects with `InstallRefused`. */
  install(item: ToolItem, by: 'person' | 'agent'): Promise<void>;
  setEnabled(id: string, enabled: boolean, by: 'person' | 'agent'): Promise<void>;
  /** Keeps a copy for Undo. */
  remove(id: string, by: 'person' | 'agent'): Promise<void>;
  restore(id: string): Promise<void>;
  /** Drops what Undo kept: for the start of Faber. */
  clearRemoved(): Promise<void>;
  /** The same as Catalog opens: what an agent removed stays. */
  clearRemovedForCatalog(): Promise<void>;

  /** The copy that is there now, exactly, for the person to confirm its replacement. Downloads nothing. */
  capture(id: string): Promise<ReplacementPlan>;
  /** Rejects when the copy is no longer the confirmed one, or the plan (which the screen sends back) names another pin than
   * today's catalog. */
  check(plan: ReplacementPlan): Promise<void>;
  /** Rejects with `InstallRefused`. */
  download(plan: ReplacementPlan): Promise<Downloaded>;
  /** The person's own replacement, from the check to the end. Rejects with `InstallRefused`. */
  replace(plan: ReplacementPlan): Promise<void>;
}
