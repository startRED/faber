// Records other versions of Faber left, opened and saved by this one. `chat-of-a-later-faber.json` has every field of a chat of
// 2.0, and in every object that is not a map a field no Faber has yet.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cloned, keepingUnknown, parseJson } from '../../../src/shared/codec/codec.ts';
import { decode, encode, toWire } from '../../../src/shared/codec/json.ts';
import { conversation as codec } from '../../../src/shared/codec/model.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { recordsWith } from '../../../src/projects/rewind/records.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { editable } from '../../../src/store/messages.ts';
import { SPLIT } from '../../../src/store/records.ts';
import { temporaryFolder } from '../temp.ts';
import { partFiles, said } from './support.ts';

const base = temporaryFolder('store-old-data');
const written = readFileSync(join(import.meta.dirname, 'fixtures/chat-of-a-later-faber.json'), 'utf8');
const { id } = JSON.parse(written) as Conversation;
const laterIn = (text: string): number => text.split('"laterField"').length - 1;
const EVERY = 536;

/** A store whose folder holds that chat, with `more` messages before its own. */
const holding = (name: string, more: readonly object[] = []) => {
  const file = join(base, name, 'conversations', `${id}.json`);
  mkdirSync(join(base, name, 'conversations'), { recursive: true });
  writeFileSync(file, written.replace('"messages":[', () => `"messages":[${more.map((m) => `${JSON.stringify(m)},`).join('')}`));
  return { store: openArchive(join(base, name)), saved: () => readFileSync(file, 'utf8') };
};
const opened = async ({ store }: ReturnType<typeof holding>): Promise<Conversation> => (await store.get(id))!;

test('a chat a later Faber wrote keeps every field this one does not know, at every level, when it is saved', async () => {
  assert.equal(laterIn(written), EVERY);
  const world = holding('whole');
  const c = await opened(world);
  c.title = 'Renamed';
  await world.store.saveChecked(c);
  assert.equal(world.saved(), written.replace('"title":"Conversation 1"', '"title":"Renamed"'));
});

test('they stay in a chat in parts, and in an earlier message that changes', async () => {
  const [half, long] = [{ ...said('early', 'é'.repeat(200)), laterField: 1 }, { ...said('long', 'x'.repeat(SPLIT)), laterField: 2 }];
  const world = holding('parts', [half, long]);
  const first = await opened(world);
  first.title = 'In parts';
  await world.store.saveChecked(first);
  assert.ok(partFiles(join(base, 'parts'), id).length, 'the chat is in parts now');
  const again = await opened({ ...world, store: openArchive(join(base, 'parts')) });
  editable(again, 0).text = 'Changed';
  editable(again, 3).text = 'Changed too';
  await world.store.saveChecked(again);
  const whole = parseJson(encode(keepingUnknown(codec), await opened({ ...world, store: openArchive(join(base, 'parts')) }))) as { title: string; messages: object[] };
  const expected = parseJson(written) as typeof whole;
  expected.title = 'In parts';
  Object.assign(expected.messages[1]!, { text: 'Changed too' });
  expected.messages.unshift({ ...half, text: 'Changed' }, long);
  assert.deepEqual(whole, expected);
  assert.ok(!/earlierMessages.*earlierMessages|newestMessages.*newestMessages/.test(world.saved()), 'names of the file itself are no fields of the chat');
});

test('they stay in copies, whole and one level deep', () => {
  const c = decode(keepingUnknown(codec), written);
  const text = (value: Conversation): string => encode(keepingUnknown(codec), value);
  assert.equal(text(cloned(c)), written);
  assert.notEqual(cloned(c).messages[0], c.messages[0]);
  assert.equal(text({ ...c, messages: c.messages.map((m): Message => ({ ...m })) }), written);
});

test('nobody but the store sees them', () => {
  const c = decode(keepingUnknown(codec), written);
  assert.equal(laterIn(JSON.stringify(toWire(codec, c))), 0);
  assert.equal(laterIn(JSON.stringify(c)), 0);
  assert.deepEqual(decode(codec, encode(codec, c)), decode(codec, written));
});

test('an undo on the disk keeps them for the redo of another day', () => {
  const { journal } = recordsWith();
  const { messages } = JSON.parse(written) as { messages: object[] };
  const chat = (...held: object[]) => ({ messages: held, piece_values: [], sessions: {}, tentative: {}, choice: null, plan: null, context: null, summary: null, queued: [] });
  const file = {
    id: 'j', conversation: id, point: null, message_id: null, mode: null, folder: 'C:/a', root: 'C:/a', root_identity: [], at: 1, expires: 2, operations: [],
    before: chat(...messages), after: chat(), files_done: true, conversation_done: true, redo: false, retained: [], partial: false,
  };
  const again = encode(journal, decode(journal, JSON.stringify(file)));
  assert.ok(laterIn(JSON.stringify(messages)) > 400);
  assert.equal(laterIn(again), laterIn(JSON.stringify(messages)));
});
