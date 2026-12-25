// A conversation that goes on by itself after an update or a crash has a message of the person's waiting: every save made
// while the run is admitted still holds that message and its files.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { installGate, RESUME_WAIT } from '../../../src/engine/install_gate.ts';
import type { WaitsPlus } from '../../../src/engine/waits.ts';
import type { Conversation, QueuedTurn } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('resume-queue');
const NEXT: QueuedTurn = { id: 'accepted', text: 'My next request', attachments: ['notes.txt'], choice: { vendor: 'claude' }, at: 2 };

/** A record on the disk whose reply was cut by a close, with a message waiting behind it. */
const cut = async (name: string) => {
  const first = await openDesk({ folder: join(root, `${name}-before`) });
  const { id, turn } = await first.working();
  await first.s.conversations.saved(id);
  const record = first.disk.get(id) as Conversation;
  Object.assign(record.messages.at(-1) as object, { status: 'stopped', closed: true });
  record.queued = [NEXT];
  return { id, reply: turn.reply, disk: first.disk };
};

for (const [name, why] of [['an update', 'wake.updated'], ['a crash', 'wake.resumed']] as const) {
  test(`while a conversation ${name} cut goes on by itself, every save keeps the waiting message and its files`, async () => {
    const at = await cut(why);
    const files = new Map<string, unknown>(why === 'wake.updated' ? [['resume-after-update.json', [[at.id, at.reply]]]] : []);
    const d = await openDesk({ folder: join(root, why), disk: at.disk, files });
    const saves: (readonly QueuedTurn[] | undefined)[] = [];
    const store = d.s.store.conversations as unknown as { write(c: Conversation): Promise<void> };
    const write = store.write.bind(store);
    store.write = (c) => (saves.push(structuredClone(c.queued)), write(c));
    if (why === 'wake.updated') await installGate(d.s, async () => null).resumeAfterUpdate();
    else await (d.s.waits as WaitsPlus).resumeCut({ updated: [], leaders: new Set() });
    d.clock.tick(RESUME_WAIT);
    await settled();
    await d.s.conversations.saved(at.id);
    assert.equal(d.s.conversations.get(at.id)?.messages.at(-2)?.wake?.why, why);
    assert.ok(saves.length > 0);
    for (const queued of saves) assert.deepEqual(queued?.map((q) => [q.id, q.text, q.attachments]), [[NEXT.id, NEXT.text, NEXT.attachments]]);
  });
}
