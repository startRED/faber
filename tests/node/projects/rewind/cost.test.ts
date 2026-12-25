// What the history does for a project of a thousand files: how much it reads and writes, always; how long it takes, how much
// memory it holds and how long it keeps the engine's loop, only when asked and alone on the PC:
//   FABER_COST=1 node --expose-gc --test tests/node/projects/rewind/cost.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindingsOf, handOver, openHistory } from '../../../../src/engine/rewind/history.ts';
import { openRoot } from '../../../../src/native/index.ts';
import { gitNames } from '../../../../src/projects/rewind.ts';
import { RETENTION } from '../../../../src/projects/rewind/budget.ts';
import type { Conversation } from '../../../../src/shared/model.ts';
import { CONVERSATION, Desk, Listing, message, newFolder } from './support.ts';

const MEASURED = process.env.FABER_COST === '1';
const MIB = 1024 * 1024;
const FILES = 1000;
const FILE_BYTES = 16 * 1024;

/** Bytes that do not compress, the same for the same seed. */
const payload = (seed: number): Buffer => {
  const bytes = Buffer.alloc(FILE_BYTES);
  let state = Math.imul(seed, 2_654_435_761) | 1;
  for (let i = 0; i < bytes.length; i += 4) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes.writeInt32LE(state, i);
  }
  return bytes;
};
const names = Array.from({ length: FILES }, (_, i) => `file-${String(i).padStart(4, '0')}.bin`);
const change = (folder: string, round: number): void => names.slice(0, 8).forEach((name, i) => writeFileSync(join(folder, name), payload(FILES + round * 8 + i + 1)));
const rss = (): number => {
  globalThis.gc?.();
  return process.memoryUsage().rss / MIB;
};
/** `within`: milliseconds it may take. */
const measured = async <T>(name: string, within: number, work: () => Promise<T>): Promise<T> => {
  if (!MEASURED) return work();
  const [before, start] = [rss(), performance.now()];
  let peak = before;
  const timer = setInterval(() => void (peak = Math.max(peak, process.memoryUsage().rss / MIB)), 1);
  const result = await work();
  const wall = performance.now() - start;
  clearInterval(timer);
  console.log(`rewind_cost ${name}: wall_ms=${wall.toFixed(1)} rss_mib=${before.toFixed(1)} peak_rss_mib=${peak.toFixed(1)} after_rss_mib=${rss().toFixed(1)}`);
  assert.ok(wall <= within, `${name} took ${wall} ms`);
  return result;
};

test('a thousand files are read once, saved in one write, and only what changed goes back', async () => {
  const desk = await Desk.start();
  names.forEach((name, i) => desk.write(name, payload(i + 1)));
  desk.git.names = names;
  const root = await openRoot(desk.folder);
  // A volume that keeps no journal of changes gives no token: there every file is read again.
  const reused = (await root.openCaptured(names[0] ?? '')).token !== null;
  root.close();
  const { history } = desk;
  const seen = (): number[] => {
    const { filesRead, filesReused, bytesRead, objectsWritten, objectFlushes } = history.work;
    history.resetWork();
    return [filesRead, filesReused, bytesRead, objectsWritten, objectFlushes];
  };
  const all = [FILES, 0, FILES * FILE_BYTES, FILES, 1];
  const eight = reused ? [8, FILES - 8, 8 * FILE_BYTES, 8, 1] : all;

  history.resetWork();
  const point = await measured('cold_capture_durable', 2000, () => desk.capture('question', 1));
  assert.deepEqual([seen(), point.coverage.saved, point.coverage.incomplete, desk.git.calls.length], [all, FILES, false, 2]);
  await measured('seal_unchanged_durable', reused ? 1000 : 2000, () => desk.seal(2));
  assert.deepEqual([seen(), desk.git.calls.length], [reused ? [0, FILES, 0, 0, 0] : all, 4]);
  change(desk.folder, 0);
  history.resetWork();
  await measured('warm_capture_durable', reused ? 250 : 2000, () => desk.capture('second', 3));
  assert.deepEqual([history.work.fullCleanups, history.work.filesDeleted], [0, 0], 'nothing is tidied up while a message waits');
  assert.deepEqual(seen(), eight);
  change(desk.folder, 1);
  await measured('seal_eight_changed_durable', reused ? 1000 : 2000, () => desk.seal(4));
  assert.deepEqual(seen(), eight);

  // They changed between the two turns, so going back over them has to be asked for.
  const result = await measured('restore_eight_durable', 1000, () => desk.restore('question', 'files', 5, names.slice(0, 8)));
  assert.deepEqual([result.restored.length, result.partial, result.failed.length], [8, false, 0]);
  assert.deepEqual([history.work.objectsWritten, history.work.objectFlushes], [0, 0], 'what a restore replaces is saved already');
  await history.acknowledge(result.id);
  names.slice(0, 8).forEach((name, i) => assert.ok(readFileSync(desk.path(name)).equals(payload(i + 1))));

  history.resetWork();
  await measured('cleanup_expired', 1000, () => history.cleanup(RETENTION + 6));
  assert.ok(history.work.filesDeleted > 0);
  assert.deepEqual([history.list(CONVERSATION).length, history.redoRoot(result.id), desk.packs().length, readdirSync(desk.folder).length], [0, undefined, 0, FILES]);
});

test('opening looks at each saved path once, however many points name it', async () => {
  const desk = await Desk.start();
  const some = names.slice(0, 200);
  some.forEach((name, i) => desk.write(name, `file ${i}`));
  desk.git.names = some;
  for (const [turn, name] of some.slice(0, 4).entries()) {
    await desk.capture(`question-${turn}`, 2 + turn * 2);
    desk.write(name, `turn ${turn}`);
    await desk.seal(3 + turn * 2);
  }
  const reopened = await desk.reopen(20);
  assert.deepEqual([reopened.list(CONVERSATION).length, reopened.work.pathChecks], [4, 200]);
});

test('the engine goes on while a big project is read and a long conversation goes back', { skip: MEASURED ? false : 'measured alone: FABER_COST=1' }, async () => {
  const [folder, data] = [newFolder('project'), newFolder('data')];
  names.forEach((name, i) => writeFileSync(join(folder, name), payload(i + 1)));
  const git = new Listing();
  git.names = names;
  // Near the most one restore can take back: its record keeps the messages and may have 32 MiB.
  const messages = Array.from({ length: 2800 }, (_, i) => message(`m${i}`, { role: i % 2 ? 'assistant' : 'user', text: 'What was said here. '.repeat(500) }));
  const conversation = { id: CONVERSATION, title: '', area: 'project', createdAt: 1, updatedAt: 1, sessions: {}, messages } as unknown as Conversation;
  const used = (): number => (({ user, system }) => (user + system) / 1000)(process.threadCpuUsage());
  const held = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    globalThis.gc?.();
    await new Promise((done) => setTimeout(done, 50));
    // In processor time, so that other programs on the PC do not count as this loop being held.
    let [last, longest, going] = [used(), 0, true];
    const look = (): void => {
      const now = used();
      longest = Math.max(longest, now - last);
      last = now;
      if (going) setImmediate(look);
    };
    look();
    const start = performance.now();
    const result = await work();
    const wall = performance.now() - start;
    going = false;
    look();
    console.log(`rewind_cost loop ${name}: wall_ms=${wall.toFixed(1)} longest_ms=${longest.toFixed(1)} rss_mib=${rss().toFixed(1)}`);
    assert.ok(longest <= 50, `${name} held the loop for ${longest} ms`);
    return result;
  };
  const before = rss();
  const thread = await held('open', () => openHistory({ data, at: 1, names: gitNames(git.executor), lost: () => {} }));
  console.log(`rewind_cost the thread holds ${(rss() - before).toFixed(1)} MiB`);
  await held('capture', () => thread.call('capture', { root: folder, conversation: CONVERSATION, rest: bindingsOf(conversation), message: 'm2', turn: 'm3', at: 1, unknownAuthor: false }));
  change(folder, 0);
  await held('seal', async () => {
    assert.ok((await thread.call('scan', { root: folder, at: 2, writers: [], cursors: [] })).ready);
    await thread.call('publish', 2);
  });
  const handed = await held('hand over 28 MB', () => handOver(conversation));
  const request = { conversationId: CONVERSATION, messageId: 'm2', mode: 'both', savedVersions: [] } as const;
  const done = await held('restore', () => thread.call('restore', { ...request, savedVersions: [] }, handed, 3));
  assert.equal(done.result.restored.length, 8);
  await thread.close();
  console.log(`rewind_cost after the thread ended ${rss().toFixed(1)} MiB, before it ${before.toFixed(1)}`);
});
