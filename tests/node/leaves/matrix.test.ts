// The rule of src/projects/tools/fate.ts against every state a cut move leaves: whatever becomes of the list, with the
// drive here or away and whatever the person does next, a file of theirs in a tool is never gone.
import assert from 'node:assert/strict';
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

/** Whether a file of this name is anywhere under `folder`. */
const anywhere = (folder: string, name: string): boolean =>
  readdirSync(folder, { withFileTypes: true }).some((entry) => (entry.isDirectory() ? anywhere(join(folder, entry.name), name) : entry.name === name));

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
  const snaps: string[] = [];
  const seen = new Set<string>();
  const shot = (): void => {
    const state = [data, drive].map((root) => (readdirSync(root, { recursive: true }) as string[]).sort().join()).join('|')
      + ['journal.json'].map((name) => (existsSync(join(data, 'storage-move', name)) ? readFileSync(join(data, 'storage-move', name), 'utf8') : '')).join();
    if (seen.has(state)) return;
    seen.add(state);
    const to = fresh();
    cpSync(data, join(to, 'data'), { recursive: true });
    cpSync(drive, join(to, 'drive'), { recursive: true });
    snaps.push(to);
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
  for (const [at, snap] of snaps.entries()) {
    console.error(`list ${list}, state ${at + 1} of ${snaps.length}, ${lost.length} lost so far${lost.length ? `: ${lost.at(-1)}` : ''}`);
    for (const away of [false, true]) {
      for (const action of ACTIONS) {
        const name = `state ${at}, list ${list}, drive ${away ? 'away' : 'here'}, then ${action}`;
        for (const [from, to] of [[join(snap, 'data'), data], [join(snap, 'drive'), drive]] as const) {
          rmSync(to, { recursive: true, force: true });
          rmSync(`${to}.away`, { recursive: true, force: true });
          cpSync(from, to, { recursive: true });
        }
        spoil(join(data, 'tools/installed.json'));
        if (away) renameSync(drive, `${drive}.away`);
        const start = async (): Promise<void> => {
          await recover(data, disk).catch(() => {});
          await store().prune();
        };
        await start();
        if (action === 'remove another') await store().remove('other', 'person').catch(() => {});
        if (action === 'install another') await store().installFrom(third, more).catch((e: unknown) => {
          // With the chosen drive away nothing new can be put on it.
          if (!away || (e as Error).message !== 'error.storage.unreachable') lost.push(`${name}: locked, ${(e as Error).message}`);
        });
        if (away) renameSync(`${drive}.away`, drive);
        await start();
        await store().remove('other', 'person').catch(() => {});
        await removeOld(data).catch(() => {});
        await start();
        if (!anywhere(data, 'mine.txt') && !anywhere(drive, 'mine.txt')) lost.push(`${name}: the file is gone`);
      }
    }
  }
  assert.deepEqual(lost, []);
}
