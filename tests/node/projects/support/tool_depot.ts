// The real store of catalog tools over a folder of the test: archives written by hand, no network and no program.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { after, mock } from 'node:test';
import { realDisk } from '../../../../src/lib/files.ts';
import { type StoreOptions, type Tools, tools } from '../../../../src/projects/tools.ts';
import type { Sources } from '../../../../src/projects/tools/download.ts';
import { type Kits, kits } from '../../../../src/projects/tools/kits.ts';
import type { ToolItem } from '../../../../src/shared/projects.ts';
import { temporaryFolder } from '../../temp.ts';
import { digestFor, type Files, net, repoZip, saved, SKILL, still } from './tool_files.ts';
import { heldClock, NODE } from './tool_store.ts';

const base = realpathSync(temporaryFolder('tools'));
let count = 0;
export const fresh = (): string => {
  const folder = join(base, `${count++}`);
  mkdirSync(folder);
  return folder;
};
export const open = (data: string, options: Partial<StoreOptions>): Tools =>
  tools({ data, items: [], plugins: [], reach: net({}, null), node: () => NODE, runtimes: still, ...options });

export const read = (...path: string[]): string => readFileSync(join(...path), 'utf8');
export const put = (path: string, text: string | Uint8Array): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
export const change = (path: string, over: object): void => writeFileSync(path, JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), ...over }));
export const names = (...path: string[]): string[] => (existsSync(join(...path)) ? readdirSync(join(...path)).sort() : []);

/** A skill of one repository, pinned to `text`, and the archive that brings it. */
export async function skill(dir: string, over: Partial<ToolItem> = {}, text = SKILL, more: Files = []): Promise<{ item: ToolItem; sources: Sources }> {
  const files: Files = [['SKILL.md', text], ...more];
  const item: ToolItem = { id: 'careful', job: 'debugging', tier: 'more', license: 'MIT', repo: 'owner/repo', commit: '0123', path: 'skills/careful', chatSafe: false, ...over, digest: await digestFor(dir, files) };
  const inside = item.path === '' ? '' : `${item.path}/`;
  return { item, sources: { archive: saved(dir, repoZip([...files.map(([name, body]) => [`${inside}${name}`, body] as const), ['README.txt', 'not the skill']])), packages: new Map() } };
}
/** The kits of a store, which hear of its changes; closed when the file's tests end. */
export function listening(store: Tools): Kits {
  const made = kits(store, { clock: heldClock(), node: () => NODE, vram: async () => null });
  store.listen(made);
  after(async () => {
    made.close();
    await made.prepare();
  });
  return made;
}
/** A store with one skill installed, and where it lies. */
export async function shelf(options: Partial<StoreOptions> = {}): Promise<{ data: string; root: string; store: Tools; item: ToolItem; sources: Sources }> {
  const data = fresh();
  const { item, sources } = await skill(join(data, 'made'));
  const store = open(data, { items: [item], ...options });
  await store.installFrom(item, sources);
  return { data, root: join(data, 'tools'), store, item, sources };
}
/** Makes the disk refuse the new contents of every file of this name, as a full one does, until the answer is called. */
export function refuseWrites(name: string): () => void {
  const rename = realDisk.rename;
  const held = mock.method(realDisk, 'rename', (from: string, to: string) => (basename(to) === name ? Promise.reject(new Error('disk full')) : rename(from, to)));
  return () => held.mock.restore();
}
