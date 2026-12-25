// A chat moved to a project gets its copy by the project's rule of the moment its first turn there runs.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type CopyPort, copies, copiesWith } from '../../../src/engine/copies.ts';
import type { CopyNeeds } from '../../../src/engine/copies/needs.ts';
import type { Copies } from '../../../src/contract/ports.ts';
import type { LiveConversation } from '../../../src/contract/state.ts';
import { home } from '../../../src/projects/project/copy.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { WorkCopy } from '../../../src/shared/model.ts';
import { WINDOWS } from '../../../src/store/permissions/path.ts';
import { HEAD, type Repo, repository } from '../projects/repo.ts';
import { temporaryFolder } from '../temp.ts';
import { type World, conversation, message, rest, world } from './git_support.ts';

// Its real name: a copy is never made or removed through a link.
const base = realpathSync.native(temporaryFolder('copies-moved'));
const failsWith = (key: string) => (e: unknown): boolean => e instanceof Fail && e.key === key;
interface Setup extends World {
  readonly data: string;
  readonly root: string;
  readonly git: Repo;
  readonly port: CopyPort;
  start(): Promise<void>;
  stop(): Promise<void>;
  /** One sweep, an hour after the last, to its end. */
  swept(): Promise<void>;
  sent(id: string, more?: Partial<LiveConversation>): Promise<WorkCopy>;
}
let made = 0;
const setup = (needs: Partial<CopyNeeds> = {}): Setup => {
  const top = join(base, String(++made));
  const [data, root] = [join(top, 'data'), join(top, 'project')];
  for (const folder of [data, root]) mkdirSync(folder, { recursive: true });
  const git = repository(root);
  const w = world(data, git);
  w.projects.set('p', { id: 'p', name: 'Project', path: root, separateCopies: true });
  const { port, start, stop } = copiesWith(() => needs)(w.services);
  const own = port as Copies as CopyPort;
  const swept = async (): Promise<void> => {
    const before = w.logged.length;
    w.clock.tick(3_600_000);
    own.sweep();
    while (!w.logged.slice(before).some((line) => line.startsWith('copy sweep'))) await new Promise((done) => setTimeout(done, 2));
    await new Promise(setImmediate);
  };
  return {
    ...w, data, root, git, port: own, start: async () => start?.(), stop: async () => stop?.(), swept,
    async sent(id, more) {
      conversation(w, id, more);
      const copy = await own.ready(id, `${id}-a`);
      assert.ok(copy);
      return copy;
    },
  };
};
/** A conversation whose reply ended, with its copy. */
const idle = async (s: Setup, id: string, more?: Partial<LiveConversation>): Promise<WorkCopy> => {
  const copy = await s.sent(id, more);
  rest(s.records.get(id) ?? assert.fail());
  return copy;
};
const adds = (s: Setup): string[] => s.git.said().filter((line) => line.startsWith('worktree add'));
const until = async (what: () => boolean): Promise<void> => {
  while (!what()) await new Promise((done) => setTimeout(done, 2));
};

// ---- The first message ----

const earlier = [message('m1', 'user'), message('m2', 'assistant', { status: 'done' }), message('m3', 'user'), message('m4', 'assistant', { status: 'streaming' })];

test('a moved chat follows the copy rule current at its first project turn and at its warm-up', async () => {
  for (const onNow of [true, false]) {
    const s = setup();
    s.projects.set('p', { id: 'p', name: 'Project', path: s.root, separateCopies: onNow });
    conversation(s, 'moved', { messages: structuredClone(earlier) });
    assert.equal(s.port.due('moved'), onNow, 'a warm-up waits for the turn where a copy is due');
    const copy = await s.port.ready('moved', 'm4');
    assert.equal(copy !== null, onNow);
    assert.equal(s.records.get('moved')!.copy !== undefined, onNow);
  }
});

test('a moved chat makes its copy only at its next turn, also after a restart, and warming never starts in the folder', async () => {
  const s = setup();
  conversation(s, 'moved', { messages: earlier.slice(0, 2) });
  // Another engine over the same record, as after Faber was closed: nothing was made yet.
  const port = copiesWith(() => ({}))(s.services).port as Copies as CopyPort;
  assert.equal(s.records.get('moved')!.copy, undefined);
  assert.equal(port.due('moved'), true);
  s.records.get('moved')!.messages.push(...structuredClone(earlier.slice(2)));
  assert.ok(await port.ready('moved', 'm4'));
});
