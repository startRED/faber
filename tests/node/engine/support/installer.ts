// What changes the store, for the tests of who may change it. It writes down what it is asked and keeps the files of the
// little shop of `tool_store.ts` in step; downloading and moving files belong to lane installs and are proven there.
import type { ReplacementPlan, ToolItem } from '../../../../src/shared/projects.ts';
import { type Installer, type InstallRefused, type Refused } from '../../../../src/projects/tools/kits.ts';
import type { Shop } from '../../projects/support/tool_store.ts';

export interface Bench {
  readonly installer: Installer;
  /** What was asked of it, in order: `install careful agent`. */
  readonly did: string[];
  /** What the tests turn. */
  readonly state: {
    shipped: boolean;
    noNode: boolean;
    held?: Refused;
    unwilling?: string;
    refusal?: InstallRefused;
    /** The stored copy is not the confirmed one any more. */
    moved?: boolean;
    unreachable?: boolean;
    old: string;
    /** Work waits here until the test lets it go. */
    gate?: Promise<void>;
  };
}
export function fakeInstaller(shop: Shop): Bench {
  const did: string[] = [];
  const state: Bench['state'] = { shipped: true, noNode: false, old: 'older' };
  const found = (id: string): ToolItem => shop.items.find((item) => item.id === id)!;
  const act = async (line: string): Promise<void> => {
    did.push(line);
    await state.gate;
    if (state.refusal) throw state.refusal;
  };
  const installer: Installer = {
    goals: [],
    shipped: () => state.shipped,
    lacksNode: async () => state.noNode,
    uvAvailable: async () => false,
    runtimeAvailable: () => true,
    downloadSize: () => 5,
    hasCopies: async () => new Set((await shop.store.installed()).keys()),
    removedEnabled: async (id) => (did.some((line) => line.startsWith(`remove ${id}`)) ? true : undefined),
    unreachable: async () => state.unreachable ?? false,
    held: async () => state.held,
    whyNotSwitch: async () => state.unwilling,
    whyNotRemove: async () => state.unwilling,
    install: ({ id }, by) => act(`install ${id} ${by}`),
    async setEnabled(id, enabled, by) {
      await act(`${enabled ? 'enable' : 'disable'} ${id} ${by}`);
      await shop.enable(id, enabled);
    },
    async remove(id, by) {
      await act(`remove ${id} ${by}`);
      await shop.remove(id);
    },
    restore: (id) => act(`restore ${id}`),
    clearRemoved: () => act('clear all'),
    clearRemovedForCatalog: () => act('clear'),
    capture: async (id): Promise<ReplacementPlan> => ({ item: found(id), plugin: null, old_commit: state.old, enabled: true, disabled_location: false, old_digest: 'd', selection: null, previous_receipt: null }),
    async check() {
      if (state.moved) throw new Error('moved');
    },
    async download({ item }) {
      await act(`download ${item.id}`);
      return {
        async replace(authorized) {
          if (!authorized()) throw new Error('not allowed');
          did.push(`replace ${item.id}`);
        },
        discard: async () => void did.push(`discard ${item.id}`),
      };
    },
    async replace(plan) {
      if (state.moved) throw new Error('moved');
      await act(`replace ${plan.item.id} person`);
    },
  };
  return { installer, did, state };
}
