// What comes between the history and the disk in a test: the end of the process at some write, another program, a full disk.
//
// The calls are taken over once per file, and what a test asks for holds only for the work it runs `during` it. So nothing has
// to be given back: a test that fails, or that goes on after its time is over, changes no call of another one.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { type HeldFile, type ProtectedRoot, type SwapStage, openRoot } from '../../../../src/native/index.ts';
import type { RewindSavedConversation } from '../../../../src/shared/projects.ts';
import { CONVERSATION, Desk, message, newFolder } from './support.ts';

const WRITES = ['mutate', 'openRemovable', 'renameNew', 'removePreserved', 'privateCreate', 'removeOwned', 'replaceOwned'] as const;
const TAKEN = [...WRITES, 'finishSwap', 'openFile', 'openCaptured'] as const;
type Name = (typeof TAKEN)[number];
type Asked = readonly unknown[];
type Journal = (stage: SwapStage, file: HeldFile) => Promise<void>;
/** `real` makes the call, with these arguments or others. */
export type Between = (name: Name, real: (...asked: Asked) => Promise<unknown>, asked: Asked, root: ProtectedRoot) => Promise<unknown>;
const present = new AsyncLocalStorage<Between>();

const probe = await openRoot(newFolder('kind'));
probe.close();
const kind = Object.getPrototypeOf(probe) as Record<Name, (this: ProtectedRoot, ...asked: unknown[]) => Promise<unknown>>;
for (const name of TAKEN) {
  const real = kind[name];
  kind[name] = function (...asked) {
    const between = present.getStore();
    if (!between) return real.apply(this, asked);
    // The native side calls back for the journal, outside of the work that asked for the swap.
    const said = name === 'mutate' ? asked[4] as Journal : null;
    const whole = said ? [...asked.slice(0, 4), (...step: Parameters<Journal>) => present.run(between, () => said(...step))] : asked;
    return between(name, (...now) => real.apply(this, [...now]), whole, this);
  };
}
/** Runs the work with this in between, inside of what is there already. */
export const during = <T>(between: Between, work: () => Promise<T>): Promise<T> => {
  const outer = present.getStore();
  return present.run(outer ? (name, real, asked, root) => between(name, (...now) => outer(name, real, now, root), asked, root) : between, work);
};

const over = (): Promise<never> => Promise.reject(new Error('the process ended'));
/** The history's own records without the wait until the disk has them, which only a power cut could tell from the real ones. */
export const quickly: Between = async (name, real, asked, root) => {
  if (name !== 'replaceOwned') return real(...asked);
  const [path, , { bytes }] = asked as unknown as Parameters<ProtectedRoot['replaceOwned']>;
  writeFileSync(join(root.path, path), bytes);
};
export const isWrite = (name: string): boolean => (WRITES as readonly string[]).includes(name);
/** Every write from this one on fails, as if the process had ended. `whole`: it never got that far. */
export const endsAtWrite = async <T>(at: number, work: () => Promise<T>): Promise<{ readonly done: T | null; readonly whole: boolean }> => {
  let writes = 0;
  const done = await during((name, real, asked) => (isWrite(name) && ++writes >= at ? over() : real(...asked)), () => work().catch(() => null));
  return { done, whole: writes < at };
};
/** The process ends as this step of the first swap, or of the file's (`of`), has its word in the journal, or right before. */
export const endsAt = async <T>(at: SwapStage, work: () => Promise<T>, { of, before = false }: { readonly of?: string; readonly before?: boolean } = {}): Promise<{ readonly done: T | null; readonly ended: boolean }> => {
  let ended = false;
  const done = await during((name, real, asked) => {
    if (ended && name !== 'openFile' && name !== 'openCaptured') return over();
    if (name !== 'mutate') return real(...asked);
    const [path, expected, desired, temporary, said] = asked as [string, unknown, unknown, string, Journal];
    return real(path, expected, desired, temporary, async (stage: SwapStage, file: HeldFile) => {
      const now = stage === at && (of === undefined || of === path);
      if (now && before) ended = true;
      if (!ended) await said(stage, file);
      ended ||= now;
      if (ended) throw new Error('the process ended');
    });
  }, () => work().catch(() => null));
  return { done, ended };
};

/** Runs the case once for every write it can end at: `one` answers whether the process got to the end. Of `parts` that can run at
 * the same time this is the `part`th, and together they leave out no write. */
const everyWrite = async (t: TestContext, part: number, parts: number, one: (at: number) => Promise<boolean>): Promise<void> => {
  let [cases, whole] = [0, false];
  // They mostly wait for the disk, so a few at once.
  for (let at = part; !whole; at += 4 * parts) {
    // A test whose time is over must not go on beside the next ones.
    t.signal.throwIfAborted();
    const ends = await Promise.all([0, 1, 2, 3].map((more) => one(at + more * parts)));
    cases += ends.filter((end) => !end).length;
    whole = ends.includes(true);
  }
  t.diagnostic(`${cases} writes`);
};

export const leftovers = (s: Desk): string[] => readdirSync(s.folder).filter((name) => name.startsWith('.faber-rewind-'));
/** Two files and two messages, gone back and written down as done. */
export const wentBack = async (): Promise<{ s: Desk; id: string; whole: RewindSavedConversation }> => {
  const s = await Desk.start();
  s.git.names = ['a', 'b'];
  for (const name of s.git.names) s.write(name, `${name} before`);
  await s.capture('m1', 1);
  for (const name of s.git.names) s.write(name, `${name} after`);
  await s.seal(2);
  s.saved.messages.push(message('r1', { role: 'assistant', at: 2 }));
  const whole = structuredClone(s.saved);
  const { id } = await s.restore('m1', 'both', 3);
  await s.history.acknowledge(id);
  return { s, id, whole };
};
export const filesOf = (s: Desk): string[] => ['a', 'b'].map((name) => s.read(name));
export const LATER = ['a after', 'b after'];

/** A redo that ended at any write is finished by the next start, files and messages. */
export const redoEndsAnywhere = (t: TestContext, part: number, parts: number): Promise<void> => everyWrite(t, part, parts, (at) => during(quickly, async () => {
  const { s, id, whole } = await wentBack();
  const cut = await endsAtWrite(at, () => s.redo(id, 4));
  if (cut.whole) assert.ok(at > 10 && cut.done && !cut.done.partial);
  await s.reopen(5);
  // Before its first word reached the disk nothing had begun, and it is still offered as it was.
  if (s.history.recoveryFor(CONVERSATION)) await s.recover();
  else if (!cut.whole) assert.equal((await s.redo(id, 6)).partial, false, `write ${at}`);
  await s.history.acknowledge(id);
  assert.deepEqual([filesOf(s), s.saved.messages, leftovers(s)], [LATER, whole.messages, []], `write ${at}`);
  assert.deepEqual(s.history.redos(s.conversation, 7), [], `write ${at}: nothing is left to give back`);
  return cut.whole;
}));

const THING = ['thing'];
const FOLDER = ['thing/deep/two', 'thing/one'];
/** A file and a folder that change places lose nothing at any write the process ends at. */
export const placesEndAnywhere = (t: TestContext, was: 'file' | 'folder', step: 'restore' | 'redo', part = 1, parts = 1): Promise<void> => everyWrite(t, part, parts, (at) => during(quickly, async () => {
  const [had, has] = was === 'file' ? [THING, FOLDER] : [FOLDER, THING];
  const s = await Desk.start();
  for (const name of had) s.write(name, `before ${name}`);
  s.git.names = [...had];
  await s.capture('m1', 1);
  rmSync(s.path('thing'), { recursive: true });
  for (const name of has) s.write(name, `after ${name}`);
  s.git.names = [...has];
  await s.seal(2);
  if (step === 'redo') await s.history.acknowledge((await s.restore('m1', 'both', 3)).id);
  const saved = structuredClone(s.saved);
  const [offered] = s.history.redos(s.conversation, 3);
  const cut = await endsAtWrite(at, () => (step === 'restore' ? s.restore('m1', 'both', 3) : s.redo(offered?.id ?? '', 4)));
  if (!cut.whole) s.saved = saved;
  else assert.ok(at > 5 && cut.done && !cut.done.partial);
  await s.reopen(5);
  if (s.history.recoveryFor(CONVERSATION)) await s.recover();
  for (const journal of s.history.pending(CONVERSATION)) await s.history.acknowledge(journal.id);
  // Whatever was reached, undoing brings what the turn left, unless nothing had begun.
  for (const { id } of s.history.redos(s.conversation, 6)) {
    await s.redo(id, 6, [...had, ...has]);
    await s.history.acknowledge(id);
  }
  const there = readdirSync(s.folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;
  assert.deepEqual([has.map((name) => s.has(name) && s.read(name)), there], [has.map((name) => `after ${name}`), has.length], `${step}, write ${at}`);
  return cut.whole;
}));
