// The catalog of a running engine: the store on this computer, and the kits its sessions read.
import type { Services, ToolRuntime } from '../../contract/ports.ts';
import { choiceOf } from '../../host/storage_choice.ts';
import { availableVramMb } from '../../native/index.ts';
import { kits } from '../../projects/tools/kits.ts';
import { ownSkills } from '../../projects/tools/own.ts';
import { nodeOnPath } from '../../projects/tools/node.ts';
import { type StoreOptions, tools, type Tools } from '../../projects/tools.ts';
import type { Shop } from '../toolbox.ts';
import { testSource } from './test_source.ts';

export interface OwnShop extends Shop {
  readonly installer: Tools;
  /** Finishes what a crash left, drops what Undo kept, and has the copy for the first session ready. */
  open(): Promise<void>;
}

/** The `Faber-storage` folder of the drive the person chose, none for Faber's own data. */
const chosen = async (s: Services): Promise<string | undefined> => (await choiceOf(s)).configuration().fresh ?? undefined;

/** The store writes on the drive the person chose, which may change while Faber runs. Each opening is of the same files under
 * the same lock; only where new ones go differs. */
function onChosenDrive(s: Services, options: Partial<StoreOptions>, place: typeof chosen): Tools {
  const base: StoreOptions = {
    data: s.dataDir,
    reach: { version: s.version },
    // A test names its own source; the store refuses one that is not this computer.
    source: testSource(s),
    ...options,
  };
  const first = tools(base);
  let hooks: Parameters<Tools['listen']>[0] | undefined;
  let last: { readonly at: string | undefined; readonly store: Tools } = { at: undefined, store: first };
  const now = async (): Promise<Tools> => {
    const at = await place(s);
    if (at !== last.at) {
      last = { at, store: at === undefined ? first : tools({ ...base, newStorage: at }) };
      if (hooks) last.store.listen(hooks);
    }
    return last.store;
  };
  return {
    ...first,
    listen(heard) {
      hooks = heard;
      first.listen(heard);
      last.store.listen(heard);
    },
    fileRoots: async () => (await now()).fileRoots(),
    recover: async () => (await now()).recover(),
    prune: async () => (await now()).prune(),
    install: async (...asked) => (await now()).install(...asked),
    installFrom: async (...asked) => (await now()).installFrom(...asked),
    remove: async (...asked) => (await now()).remove(...asked),
    restore: async (...asked) => (await now()).restore(...asked),
    clearRemoved: async () => (await now()).clearRemoved(),
    clearRemovedForCatalog: async () => (await now()).clearRemovedForCatalog(),
    removedEnabled: async (...asked) => (await now()).removedEnabled(...asked),
    capture: async (...asked) => (await now()).capture(...asked),
    check: async (...asked) => (await now()).check(...asked),
    download: async (...asked) => (await now()).download(...asked),
    replace: async (...asked) => (await now()).replace(...asked),
    replaceFrom: async (...asked) => (await now()).replaceFrom(...asked),
  };
}

/** `options` and `place`: for a test. */
export function ownShop(s: Services, options: Partial<StoreOptions> = {}, place = chosen): OwnShop {
  const node = options.node ?? nodeOnPath;
  const vram = options.runtimes?.vram ?? availableVramMb;
  const store = onChosenDrive(s, { ...options, node }, place);
  const skills = ownSkills(store, s.clock);
  const own = kits(skills.store, { clock: s.clock, node, vram, onChange: () => s.tell({ type: 'catalog' }) });
  store.listen(own);
  return {
    kits: own,
    own: skills,
    peek: (id) => store.peek(id),
    installer: store,
    node,
    vram,
    async open() {
      await store.clearRemoved().catch(() => s.log('the catalog: Undo recovery or cleanup failed'));
      await skills.tidy().catch(() => s.log('the catalog: removed skills could not be tidied'));
      await own.prepare();
    },
  };
}

/** A program the catalog installs, for Faber's own use of it (dictation). */
export const ownRuntime = ({ kits: own, installer }: OwnShop): ToolRuntime => ({
  place: (id) => installer.runtimeInterpreter(id),
  async facts(id) {
    const item = own.store.items.find((one) => one.id === id);
    const uv = await installer.uvAvailable();
    return item ? { available: installer.runtimeAvailable(item), uv, size: installer.downloadSize(item) } : { available: false, uv, size: 0 };
  },
});
