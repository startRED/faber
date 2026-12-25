// Folders of chats, in `chat-groups.json`, and the move of a chat out of one into a project: two files that change together.
//
// The conversation's own file commits the move. Before anything is changed, `chat-group-move.json` keeps the groups as they
// were; whoever finds it later looks at the conversation: still a chat, the groups go back; already a project's, the move is
// done and only the journal goes.
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type Disk, writeFault } from '../lib/files.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import { charCount } from '../lib/text.ts';
import { list } from '../shared/codec/codec.ts';
import { chatGroup, groupMove } from '../shared/codec/store.ts';
import type { Area, Conversation } from '../shared/model.ts';
import type { ChatGroup, GroupMove } from '../shared/store.ts';
import { type ConversationsInside, MOVE_LOCK, conversationLock, snapshotOf } from './conversations.ts';
import { fault, isFault } from './fault.ts';
import { type KeptFile, keptFile, readKept, writeKept } from './kept.ts';
import { paced } from './pace.ts';
import { look } from './plain.ts';
import { loadMain } from './records.ts';

const MAX_FILES = 10;
const MAX_INSTRUCTIONS = 8000;
const MAX_BYTES = 5_000_000;

const uuid = (id: string): boolean => /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i.test(id);
/** The ids become folder names, and the sizes what every prompt of the group carries. */
const sound = ({ id, files, instructions }: ChatGroup): boolean =>
  uuid(id) && files.length <= MAX_FILES && files.every((f) => uuid(f.id)) && charCount(instructions) <= MAX_INSTRUCTIONS && files.reduce((sum, f) => sum + f.size, 0) <= MAX_BYTES;

/** A deletion cut before its group was saved left the files under another name: the group still has them. */
const restore = async (path: string): Promise<void> => {
  const staged = `${path}.removing`;
  if ((await look(path)) || !(await look(staged))) return;
  await rename(staged, path).catch((e: unknown) => {
    throw writeFault(e);
  });
};

export interface Groups extends KeptFile<readonly ChatGroup[]> {
  /** Where the files of each group lie, a folder each. */
  readonly folder: string;
  /** Finishes or takes back a move that was cut. */
  recover(): Promise<void>;
  /** The same for a conversation about to be saved with `area`, or removed, for who holds the lock of the moves. */
  settle(id: string, area?: Area): Promise<void>;
  /** The groups, with any cut move finished first, for who holds the lock of the moves. */
  current(): Promise<readonly ChatGroup[]>;
  /** Writes the groups without `id` around `commit`, which writes the conversation; the lock of the moves is held. */
  without(id: string, commit: () => Promise<void>): Promise<void>;
}

type Pending = GroupMove & { area: Area | undefined };

export const groupsFile = async (dataDir: string, conversations: string, disk: Disk, locks: KeyedMutex): Promise<Groups> => {
  const path = join(dataDir, 'chat-groups.json');
  const folder = join(dataDir, 'chat-groups');
  const journal = join(dataDir, 'chat-group-move.json');
  const all = list(chatGroup);

  /** The journal of a move that was cut. One that says nothing is set aside: it must not stop what has no part in it. */
  const cutMove = async (): Promise<GroupMove | undefined> => {
    try {
      const pending = await readKept(journal, groupMove);
      if (pending && !uuid(pending.conversationId)) throw fault('corrupt');
      return pending;
    } catch (e) {
      if (!isFault(e, 'corrupt')) throw e;
      await rename(journal, `${journal}.damaged`).catch(() => {});
      return undefined;
    }
  };
  /** What to do with it, by the area its conversation has on the disk. */
  const settled = async (move: GroupMove): Promise<Pending> => {
    try {
      return { ...move, area: (await loadMain(conversations, move.conversationId, paced()))?.area };
    } catch (e) {
      if (!isFault(e, 'corrupt')) throw e;
      return { ...move, area: undefined };
    }
  };
  const pendingMove = async (): Promise<Pending | undefined> => {
    const move = await cutMove();
    return move && settled(move);
  };
  /** A conversation that is gone or damaged tells nothing, and the groups' own file, whole either way, stays as it is. */
  const finish = async ({ area, groups, conversationId }: Pending): Promise<void> => {
    // A later group edit must not be overwritten when the missing chat comes back.
    if (area === undefined && groups.some((g) => g.conversationIds.includes(conversationId))) throw fault('corrupt');
    if (area === 'chat') await writeKept(disk, path, all, groups);
    await rm(journal, { force: true }).catch((e: unknown) => {
      throw writeFault(e);
    });
  };
  const recover = async (): Promise<void> => {
    const pending = await pendingMove();
    if (pending) await finish(pending);
  };

  const kept = await keptFile<readonly ChatGroup[]>({
    path,
    locks,
    // Every save of a conversation holds this lock for its last step, so none can fall between the two files of a move.
    key: MOVE_LOCK,
    none: () => [],
    async read() {
      const pending = await pendingMove();
      const groups = pending?.area === 'chat' ? pending.groups : await readKept(path, all);
      // A way back that is blocked still shows the groups as they were; a change must first get through it.
      if (pending?.area !== undefined) await finish(pending).catch(() => {});
      if (!groups) return undefined;
      if (!groups.every(sound)) throw fault('corrupt');
      for (const { id, files } of groups) {
        await restore(join(folder, id));
        for (const file of files) await restore(join(folder, id, file.id));
      }
      return groups;
    },
    async write(groups) {
      // What could not be read back would take every group with it.
      if (!groups.every(sound)) throw fault('corrupt');
      await writeKept(disk, path, all, [...groups]);
    },
    before: recover,
  });
  const current = async (): Promise<readonly ChatGroup[]> => {
    await recover();
    await kept.inside.look();
    return kept.inside.value();
  };
  return {
    ...kept,
    folder,
    current,
    recover: () => locks.run(MOVE_LOCK, recover),
    async settle(id, area) {
      // Every save of every conversation comes by here: only the one the journal names has to wait for it.
      const move = await cutMove().catch(() => undefined);
      if (move?.conversationId !== id) return;
      const pending = await settled(move);
      if (area === undefined || pending.area !== area) await finish(pending);
    },
    async without(id, commit) {
      const groups = await current();
      if (!groups.some((g) => g.conversationIds.includes(id))) return commit();
      await writeKept(disk, journal, groupMove, { conversationId: id, groups: [...groups] });
      try {
        await kept.inside.put(groups.map((g) => ({ ...g, conversationIds: g.conversationIds.filter((c) => c !== id) })));
      } catch (e) {
        // The new file may be in place already, when only the last flush failed: the journal puts the old groups back.
        await recover().catch(() => {});
        await kept.inside.look(true);
        throw e;
      }
      try {
        await commit();
      } catch (e) {
        // A way back that fails too leaves the journal, for the next who reads.
        await recover().catch(() => {});
        await kept.inside.look(true);
        throw e;
      }
      // The conversation is the project's now: all that is left is to tidy.
      await rm(journal, { force: true }).catch(() => {});
    },
  };
};

/**
 * Saves a chat as a project's conversation and takes it out of its group, both or neither; the group's files are not
 * touched. `ready` runs before anything is written and may refuse. False: a newer record was written meanwhile.
 */
export const moveChatToProject =
  (groups: Groups, { saves, write, exists }: ConversationsInside, locks: KeyedMutex) =>
  async (c: Conversation, generation: number, ready: () => Promise<void> = async () => {}): Promise<boolean> => {
    const snapshot = snapshotOf(c);
    const mine = saves(c.id);
    mine.next = Math.max(mine.next, generation);
    return locks.run(conversationLock(c.id), () =>
      locks.run(MOVE_LOCK, async () => {
        await groups.current();
        if (mine.written === Infinity || !(await exists(c.id))) throw fault('corrupt');
        if (mine.written >= generation) return false;
        await ready();
        await write(snapshot, generation, true, (replace) => groups.without(c.id, replace));
        return true;
      }),
    );
  };
