// Random turns, edits of the person's, cuts, restores and redos over a few names that are now files and now folders. The same
// seeds every time; for others: FABER_WALK=<first seed>:<how many>. A failure names its seed and what was done.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { type ProtectedRoot, openRoot } from '../../../../src/native/index.ts';
import type { RewindResult } from '../../../../src/shared/projects.ts';
import { CONVERSATION, Desk, newFolder } from './support.ts';

const [FIRST = 1, COUNT = 48] = (process.env.FABER_WALK ?? '1:48').split(':').map(Number);
const AT_ONCE = 4;
const NAMES = ['d', 'd/x', 'd/x/deep', 'd/y', 't', 't/one', 'n'];

const random = (seed: number): (() => number) => {
  let state = Math.imul(seed, 2_654_435_761) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};
const blob = (text: string): string => createHash('sha256').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
type Files = Map<string, string>;
const filesOf = (folder: string): Files => new Map(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name)).map((path): [string, string] => [path.slice(folder.length + 1).replaceAll('\\', '/'), readFileSync(path, 'utf8')]).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Every write of the case after this many fails, as if its process had ended. */
const cut = new AsyncLocalStorage<{ left: number }>();

class Walk {
  readonly #next: () => number;
  readonly #desk: Desk;
  readonly done: string[] = [];
  #texts = 0;
  #clock = 1;
  /** What git has in its index: it goes on naming these when they are gone. */
  readonly #tracked: Set<string>;

  constructor(seed: number, desk: Desk) {
    this.#next = random(seed);
    this.#desk = desk;
    for (const name of ['d/x', 'd/y', 't', 'n']) if (this.#chance(0.8)) desk.write(name, `first ${name}`);
    this.#tracked = new Set([...filesOf(desk.folder).keys()].filter(() => this.#chance(0.6)));
  }
  #chance(of: number): boolean {
    return this.#next() < of;
  }
  #some(names: readonly string[], of: number): string[] {
    return names.filter(() => this.#chance(of));
  }
  /** One to three changes: a text, a removal, a file in the place of a folder or the other way round. */
  #change(who: string): void {
    for (let left = 1 + Math.floor(this.#next() * 3); left > 0; left--) {
      const name = NAMES[Math.floor(this.#next() * NAMES.length)] as string;
      const path = this.#desk.path(name);
      if (this.#chance(0.3)) {
        rmSync(path, { recursive: true, force: true });
        this.done.push(`${who} removes ${name}`);
        continue;
      }
      for (let above = dirname(name); above !== '.'; above = dirname(above)) if (lstatSync(this.#desk.path(above), { throwIfNoEntry: false })?.isFile()) rmSync(this.#desk.path(above));
      if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) rmSync(path, { recursive: true });
      this.#desk.write(name, `${who} ${++this.#texts}`);
      this.done.push(`${who} writes ${name} ${this.#texts}`);
    }
  }
  #list(): void {
    this.#desk.git.names = [...new Set([...this.#tracked, ...filesOf(this.#desk.folder).keys()])];
  }
  /** What the history holds, by the names of the bytes. */
  #saved(): Set<string> {
    const { journals } = this.#desk.history;
    return new Set([...journals.values()].flatMap(({ operations, retained }) => [...operations.flatMap(({ before }) => before?.oid ?? []), ...retained.map(([, image]) => image.oid)]));
  }
  /** Nothing that was there is lost, nothing stays beside the files, and nothing waits. */
  #check(before: Files, untouched: readonly string[]): void {
    const now = filesOf(this.#desk.folder);
    const [there, saved] = [new Set(now.values()), this.#saved()];
    for (const [name, text] of before) assert.ok(there.has(text) || saved.has(blob(text)), `lost: ${name} with "${text}"`);
    for (const name of untouched) assert.equal(now.get(name), before.get(name), `${name} was to stay`);
    assert.deepEqual([...now.keys()].filter((name) => name.includes('.faber-rewind-')), [], 'nothing is left beside the files');
    assert.equal(this.#desk.history.recoveryFor(CONVERSATION), false, 'nothing is left to finish');
  }
  /** A restore or a redo, whole or cut at some write, and then what the next start makes of it. */
  async #back(what: string, run: () => Promise<RewindResult>, ownNames: readonly string[], chosen: readonly string[]): Promise<RewindResult | null> {
    const desk = this.#desk;
    const [before, saved] = [filesOf(desk.folder), structuredClone(desk.saved)];
    const own = ownNames.filter((name) => before.has(name) && !chosen.includes(name));
    const store = { left: this.#chance(0.5) ? Math.floor(this.#next() * 40) : Infinity };
    this.done.push(`${what}, chosen ${chosen.join(' ') || 'nothing'}, ${store.left} writes`);
    const result = await cut.run(store, run).catch((error: unknown) => {
      if (store.left >= 0) throw error;
      return null;
    });
    if (store.left >= 0 && result) {
      assert.equal(result.recovery, false, 'an uncut one is finished');
      await desk.history.acknowledge(result.id);
      this.#check(before, [...own, ...[...result.kept, ...result.failed].filter((name) => before.has(name))]);
      return result;
    }
    // The process ended, and the person may do more before Faber starts again.
    desk.saved = saved;
    const late: Files = this.#chance(0.4) ? (this.#change('late'), filesOf(desk.folder)) : before;
    await desk.reopen(++this.#clock);
    if (desk.history.recoveryFor(CONVERSATION)) await desk.recover();
    for (const { id } of desk.history.pending(CONVERSATION)) await desk.history.acknowledge(id);
    // What the person removed or wrote over after the cut is not there to be kept.
    this.#check(new Map([...late].filter(([name]) => !name.includes('.faber-rewind-'))), late === before ? own : []);
    return null;
  }
  async run(): Promise<void> {
    const desk = this.#desk;
    const start: Files[] = [];
    const turns = this.#chance(0.4) ? 2 : 1;
    let edited = false;
    for (let turn = 1; turn <= turns; turn++) {
      start.push(filesOf(desk.folder));
      this.#list();
      await desk.capture(`m${turn}`, ++this.#clock);
      this.#change('ai');
      this.#list();
      await desk.seal(++this.#clock);
      if (turn < turns && this.#chance(0.3)) edited = (this.#change('person'), true);
    }
    const left = filesOf(desk.folder);
    if (this.#chance(0.5)) edited = (this.#change('person'), true);
    const now = filesOf(desk.folder);
    const own = [...now].filter(([name, text]) => left.get(name) !== text).map(([name]) => name);
    const to = Math.floor(this.#next() * turns);
    const chosen = this.#chance(0.3) ? this.#some(NAMES, 0.5) : [];
    const first = await this.#back(`back to m${to + 1}`, () => desk.restore(`m${to + 1}`, 'both', ++this.#clock, chosen), own, chosen);
    // With nobody else in the folder everything is as it was, and what is undone is all there again.
    if (first && !edited) assert.deepEqual([filesOf(desk.folder), first.partial], [start[to], false], 'all of it went back');
    const again = this.#chance(0.4);
    const middle = filesOf(desk.folder);
    if (again) this.#change('person');
    const since = [...filesOf(desk.folder)].filter(([name, text]) => middle.get(name) !== text).map(([name]) => name);
    const [offered] = desk.history.redos(desk.conversation, this.#clock);
    if (!offered) return;
    const back = this.#chance(0.3) ? this.#some(NAMES, 0.5) : [];
    const second = await this.#back('undone', () => desk.redo(offered.id, ++this.#clock, back), since, back);
    if (first && second && !edited && !again) assert.deepEqual([filesOf(desk.folder), second.partial], [left, false], 'all of it was undone');
  }
}

test('random turns, edits, cuts, restores and redos lose nothing, leave nothing behind and end', { timeout: 300_000 }, async (t) => {
  const probe = await openRoot(newFolder('kind'));
  probe.close();
  const kind = Object.getPrototypeOf(probe) as ProtectedRoot;
  for (const name of ['mutate', 'openRemovable', 'renameNew', 'removePreserved', 'privateCreate', 'removeOwned', 'replaceOwned'] as const) {
    const real = kind[name] as (...args: unknown[]) => Promise<unknown>;
    t.mock.method(kind, name, function (this: ProtectedRoot, ...args: unknown[]) {
      const now = cut.getStore();
      if (now && --now.left < 0) return Promise.reject(new Error('the process ended'));
      if (name !== 'replaceOwned') return real.apply(this, args);
      // The history's own records, without the wait until the disk has them.
      const [path, , { bytes }] = args as Parameters<ProtectedRoot['replaceOwned']>;
      mkdirSync(dirname(join(this.path, path)), { recursive: true });
      return Promise.resolve(writeFileSync(join(this.path, path), bytes));
    } as never);
  }
  const failed: string[] = [];
  let seed = FIRST;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (seed < FIRST + COUNT) {
      const mine = seed++;
      const walk = new Walk(mine, await Desk.start());
      await walk.run().catch((error: unknown) => failed.push(`seed ${mine}: ${error instanceof Error ? error.message : String(error)}\n  ${walk.done.join('\n  ')}`));
    }
  }));
  assert.equal(failed.length, 0, `${failed.length} of ${COUNT}\n${failed.slice(0, 5).join('\n')}`);
});
