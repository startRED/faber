// The rule of src/projects/tools/fate.ts against every state a cut move leaves: whatever becomes of the list, with the
// drive here or away and whatever the person does next, a file of theirs in a tool is never gone.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import test, { describe } from 'node:test';
import { recover, removeOld, run } from '../../../src/projects/tools/moving.ts';
import { fresh, open, put, shelf, skill } from '../projects/support/tool_depot.ts';

const LISTS = {
  good: () => {},
  missing: (list: string) => rmSync(list, { force: true }),
  damaged: (list: string) => writeFileSync(list, '{"careful":'),
  'one bad line': (list: string) => writeFileSync(list, JSON.stringify({ ...JSON.parse(readFileSync(list, 'utf8')), x: '' })),
};
const ACTIONS = ['nothing', 'remove another', 'install another'] as const;

/** All that is under a folder, by its path: the bytes of a file, null for a folder. */
type Tree = readonly (readonly [name: string, bytes: string | null])[];
interface Disks { readonly data: Tree; readonly drive: Tree; readonly away: boolean }
function treeOf(root: string): Tree {
  return readdirSync(root, { recursive: true, withFileTypes: true }).map((entry) => {
    const path = join(entry.parentPath, entry.name);
    assert.ok(entry.isFile() || entry.isDirectory(), `${path} is neither a file nor a folder`);
    return [relative(root, path), entry.isFile() ? readFileSync(path, 'latin1') : null] as const;
  }).sort(([a], [b]) => (a < b ? -1 : 1));
}
/** Makes the folder hold this and nothing else. */
function lay(root: string, tree: Tree): void {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root);
  // Sorted, so a folder comes before what is in it.
  for (const [name, bytes] of tree) bytes === null ? mkdirSync(join(root, name)) : writeFileSync(join(root, name), bytes, 'latin1');
}

/** Two folders and every state a killed move leaves them in. */
async function cutMoves() {
  const made = await shelf();
  const target = join(fresh(), 'Faber-storage');
  put(join(target, '.faber-owner'), made.data);
  const { item: other, sources } = await skill(join(made.data, 'two'), { id: 'other' });
  const { item: third, sources: more } = await skill(join(made.data, 'three'), { id: 'third' });
  const store = (): ReturnType<typeof open> => open(made.data, { items: [made.item, other, third], newStorage: target });
  await open(made.data, { items: [made.item, other] }).installFrom(other, sources);
  put(join(made.root, 'plugin/skills/careful/mine.txt'), 'the person\'s');

  // The disk as a killed process leaves it: a copy of it at every step and every flush of a move.
  const [data, drive] = [made.data, dirname(target)];
  const snaps: Disks[] = [];
  const seen = new Set<string>();
  const shot = (): void => {
    const state = [data, drive].map((root) => (readdirSync(root, { recursive: true }) as string[]).sort().join()).join('|')
      + ['journal.json'].map((name) => (existsSync(join(data, 'storage-move', name)) ? readFileSync(join(data, 'storage-move', name), 'utf8') : '')).join();
    if (seen.has(state)) return;
    seen.add(state);
    snaps.push({ data: treeOf(data), drive: treeOf(drive), away: false });
  };
  shot();
  await run(data, target, shot, { free: async () => Infinity, flush: async () => shot() });
  shot();
  assert.ok(snaps.length > 8, `${snaps.length} states`);
  return { data, drive, snaps, store, third, more };
}

describe('storage move recovery', { concurrency: 4 }, () => {
  for (const [list, spoil] of Object.entries(LISTS)) test(`a cut move, list ${list}, the drive here or away, and then anything: the person's file is never gone`, () => checkMoves(list, spoil));
});

async function checkMoves(list: string, spoil: (path: string) => void): Promise<void> {
  // The records contain absolute paths, so each concurrent replay needs its own snapshots.
  const { data, drive, snaps, store, third, more } = await cutMoves();
  const disk = { free: async () => Infinity, flush: async () => {} };
  const lost: string[] = [];
  const away = `${drive}.away`;
  /** What each folder holds now, so that only another content is written. */
  const held = new Map<string, Tree>();
  const hold = (root: string, tree: Tree | null): void => {
    if (tree && held.get(root) === tree) return;
    held.delete(root);
    if (!tree) return rmSync(root, { recursive: true, force: true });
    lay(root, tree);
    held.set(root, tree);
  };
  // Every step reads nothing but the disk, and most cut states come out of the first start as the same one: what a step makes
  // of two equal disks is found out once. Only the random end of a damaged list's name, which nothing reads, tells some apart.
  const made = new Map<string, { readonly disks: Disks; readonly failed: string | null }>();
  const after = async (step: string, disks: Disks, work: () => Promise<unknown>): Promise<{ readonly disks: Disks; readonly failed: string | null }> => {
    const key = `${step} ${JSON.stringify(disks).replace(/(installed\.json\.damaged-)[0-9a-f]{8}/g, '$1')}`;
    const known = made.get(key);
    if (known) return known;
    const [here, gone] = disks.away ? [away, drive] : [drive, away];
    hold(data, disks.data);
    hold(gone, null);
    hold(here, disks.drive);
    held.clear();
    const failed = await work().then(() => null, (e: unknown) => (e as Error).message);
    assert.ok(!existsSync(gone), 'nothing makes the drive that is away');
    const now = { data: treeOf(data), drive: treeOf(here), away: disks.away };
    held.set(data, now.data).set(here, now.drive);
    const result = { disks: now, failed };
    made.set(key, result);
    return result;
  };
  const start = async (disks: Disks): Promise<Disks> => (await after('start', disks, async () => {
    await recover(data, disk).catch(() => {});
    await store().prune();
  })).disks;
  const removeOther = async (disks: Disks): Promise<Disks> => (await after('remove', disks, () => store().remove('other', 'person'))).disks;
  for (const [at, snap] of snaps.entries()) {
    console.error(`list ${list}, state ${at + 1} of ${snaps.length}, ${lost.length} lost so far${lost.length ? `: ${lost.at(-1)}` : ''}`);
    hold(data, snap.data);
    held.clear();
    spoil(join(data, 'tools/installed.json'));
    const spoiled = treeOf(data);
    for (const isAway of [false, true]) {
      const started = await start({ data: spoiled, drive: snap.drive, away: isAway });
      for (const action of ACTIONS) {
        const name = `state ${at}, list ${list}, drive ${isAway ? 'away' : 'here'}, then ${action}`;
        let now = started;
        if (action === 'remove another') now = await removeOther(now);
        if (action === 'install another') {
          const { disks, failed } = await after('install', now, () => store().installFrom(third, more));
          // With the chosen drive away nothing new can be put on it.
          if (failed !== null && (!isAway || failed !== 'error.storage.unreachable')) lost.push(`${name}: locked, ${failed}`);
          now = disks;
        }
        now = await start({ ...now, away: false });
        now = await removeOther(now);
        now = (await after('remove old', now, () => removeOld(data))).disks;
        now = await start(now);
        if (![...now.data, ...now.drive].some(([path, bytes]) => bytes !== null && basename(path) === 'mine.txt')) lost.push(`${name}: the file is gone`);
      }
    }
  }
  if (process.env.FABER_TEST_TIMES) console.log(`list ${list}: ${made.size} steps ran`);
  assert.deepEqual(lost, []);
}
