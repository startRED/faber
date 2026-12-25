// A small catalog on disk, laid out as Faber's own store, for the tests of what sessions get of it. Installing belongs to
// lane installs; here the files are simply written. A plugin has no commands or agents and a runtime is one pinned file.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import type { Clock } from '../../../../src/lib/clock.ts';
import { keyedMutex } from '../../../../src/lib/mutex.ts';
import { folderDigest } from '../../../../src/projects/tools/kits/files.ts';
import { type Kit, type KitAsk, type Kits, kits, type ToolStore } from '../../../../src/projects/tools/kits.ts';
import type { ToolItem, ToolServer } from '../../../../src/shared/projects.ts';
import { temporaryFolder } from '../../temp.ts';

export const NODE = process.platform === 'win32' ? 'C:\\fixture\\node.exe' : '/fixture/node';
export const heldClock = (): Clock & { at: number } => {
  const clock = { at: 1_000_000, now: () => clock.at, steady: () => clock.at, after: () => () => {} };
  return clock;
};
export const item = (id: string, job = 'debugging', over: Partial<ToolItem> = {}): ToolItem =>
  ({ id, job, tier: 'more', license: 'MIT', repo: 'test/fixture', commit: 'pin', path: 'skills', digest: '', chatSafe: false, ...over });
export const server = (over: Partial<ToolServer> = {}): ToolServer => ({ package: 'fixture', version: '1', entry: 'run.js', args: [], env: {}, ...over });

export interface Shop {
  readonly dir: string;
  readonly root: string;
  readonly items: ToolItem[];
  readonly store: ToolStore;
  readonly kits: Kits;
  readonly clock: ReturnType<typeof heldClock>;
  /** How often Catalog was told to read its rows again. */
  readonly told: () => number;
  folder(id: string): string;
  enable(id: string, on: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  /** Another Faber start on the same files. */
  again(): Shop;
  ask(request: string, over?: Partial<KitAsk>): Promise<Kit>;
  /** Runs once, when the copy of this item's files begins. */
  whileCopying(id: string, work: () => Promise<void>): void;
}

export type Files = Record<string, string>;
export async function shop(specs: readonly (readonly [ToolItem, Files])[], { vram = null, dir: given }: { vram?: number | null; dir?: string } = {}): Promise<Shop> {
  // Before the folder's own end, which would find a copy still being made in it.
  const made: Kits[] = [];
  after(async () => {
    for (const one of made) {
      one.close();
      await one.prepare();
    }
  });
  const dir = given ?? realpathSync(temporaryFolder('kits'));
  const root = join(dir, 'tools');
  const items: ToolItem[] = [];
  for (const [one, files] of specs) {
    const folder = placeOf(root, one);
    for (const [rel, text] of Object.entries(files)) {
      const file = join(folder, rel);
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, text);
    }
    items.push({ ...one, digest: await folderDigest(folder) });
  }
  writeFileSync(join(root, 'installed.json'), JSON.stringify(Object.fromEntries(items.map(({ id, commit }) => [id, commit]))));
  return opened(dir, items, vram, made);
}
/** Skills whose text is so many letters. */
export const skills = (...specs: readonly (readonly [string, string, number])[]): Promise<Shop> => shop(specs.map(([id, job, length]) => [item(id, job), { 'SKILL.md': 'x'.repeat(length) }]));

const placeOf = (root: string, { id, server: own, runtime }: ToolItem): string =>
  runtime ? join(root, 'runtimes', id, 'instructions') : own ? join(root, 'servers', id) : join(root, 'plugin', 'skills', id);

function opened(dir: string, items: ToolItem[], vram: number | null, all: Kits[]): Shop {
  const root = join(dir, 'tools');
  const lock = keyedMutex();
  const clock = heldClock();
  let told = 0;
  const hooks = new Map<string, { asked: number; work: () => Promise<void> }>();
  const payload = (one: ToolItem): string => join(root, 'runtimes', one.id, 'payload');
  const whole = async (one: ToolItem): Promise<boolean> => existsSync(payload(one)) && readFileSync(payload(one), 'utf8') === one.runtime!.sha256;
  const store: ToolStore = {
    root,
    items,
    resources: items,
    plugins: [],
    async installed() {
      const ledger = JSON.parse(readFileSync(join(root, 'installed.json'), 'utf8')) as Record<string, string>;
      return new Map(Object.entries(ledger));
    },
    switchedOff: async (id) => existsSync(join(root, 'disabled', id)),
    sourceRoot: async () => root,
    async source(one) {
      const hook = hooks.get(one.id);
      // The first ask is the check of the store's own files; the second is the copy.
      if (hook && ++hook.asked === 2) {
        hooks.delete(one.id);
        await hook.work();
      }
      return placeOf(root, one);
    },
    fileRoots: async () => [root],
    recover: async () => new Set<string>(),
    locked: (work) => lock.run('store', work),
    parts: {
      verified: async () => true,
      changed: async () => false,
      copy: async () => {},
      intact: async (at) => !existsSync(join(at, 'commands')) && !existsSync(join(at, 'agents')),
      agents: async () => [],
    },
    runtimes: {
      verified: whole,
      verifiedCached: whole,
      line: async (one) => `Installed audio runtime ${one.id}: ${one.runtime!.capability}; command ${JSON.stringify(payload(one))}; licence ${one.license}. Use the installed one.\n`,
      launch: async (one) => ({ name: `faber-${one.id}`, command: payload(one), args: ['-I'], env: {} }),
    },
  };
  const made = kits(store, { clock, node: () => NODE, vram: async () => vram, onChange: () => told++ });
  all.push(made);
  return {
    dir, root, items, store, kits: made, clock,
    told: () => told,
    folder: (id) => placeOf(root, items.find((one) => one.id === id)!),
    async enable(id, on) {
      await store.locked(() => made.edit((saved) => ({ ...saved, disabled: on ? saved.disabled.filter((one) => one !== id) : [...saved.disabled, id] })));
      await made.changed();
    },
    async remove(id) {
      const { [id]: _gone, ...ledger } = JSON.parse(readFileSync(join(root, 'installed.json'), 'utf8')) as Record<string, string>;
      writeFileSync(join(root, 'installed.json'), JSON.stringify(ledger));
      rmSync(placeOf(root, items.find((one) => one.id === id)!), { recursive: true });
      await made.changed();
    },
    again: () => opened(dir, items, vram, all),
    ask: (request, over) => made.kit({ vendor: 'codex', area: 'project', permissions: 'ask', request, disabled: [], folder: undefined, stacks: [], wait: true, ...over }),
    whileCopying: (id, work) => void hooks.set(id, { asked: 0, work }),
  };
}
/** Writes a new file in the place of one that may have a second name in a copy. */
export function rewrite(path: string, text: string): void {
  writeFileSync(`${path}.new`, text);
  renameSync(`${path}.new`, path);
}
