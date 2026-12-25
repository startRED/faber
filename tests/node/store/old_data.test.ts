// Records other versions of Faber left, opened and saved by this one. `chat-of-a-later-faber.json` has every field of a chat of
// 2.0, and in every object that is not a map a field no Faber has yet. `folder-of-2.0.json` is what else a data folder of 2.0 holds,
// as 2.0 itself left it after ordinary work on made data: the text of each file by its path.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { cloned, keepingUnknown, parseJson } from '../../../src/shared/codec/codec.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { decode, encode, toWire } from '../../../src/shared/codec/json.ts';
import { conversation as codec } from '../../../src/shared/codec/model.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { recordsWith } from '../../../src/projects/rewind/records.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { editable } from '../../../src/store/messages.ts';
import { SPLIT } from '../../../src/store/records.ts';
import { openStore } from '../../../src/store/store.ts';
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

test('a later field named like a number stays too, and nothing beside it is lost', async () => {
  const numbered = (text: string): string => text.replaceAll('"laterField"', '"7"');
  for (const [name, more] of [['numbered', []], ['numbered-parts', [said('long', 'x'.repeat(SPLIT))]]] as const) {
    const world = holding(name, more);
    const file = join(base, name, 'conversations', `${id}.json`);
    writeFileSync(file, numbered(world.saved()));
    const c = await opened(world);
    c.title = 'Renamed';
    await world.store.saveChecked(c);
    if (!more.length) assert.equal(world.saved(), numbered(written).replace('"title":"Conversation 1"', '"title":"Renamed"'));
    else assert.ok(partFiles(join(base, name), id).length, 'the chat is in parts now');
    const again = parseJson(encode(keepingUnknown(codec), await opened({ ...world, store: openArchive(join(base, name)) }))) as { title: string; messages: object[] };
    const expected = parseJson(numbered(written)) as typeof again;
    expected.title = 'Renamed';
    expected.messages.unshift(...more);
    assert.deepEqual(again, expected);
  }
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

const folder = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/folder-of-2.0.json'), 'utf8')) as Record<string, string>;
/** The names of the files, and the text of each. */
const filesIn = (dir: string): Record<string, string> =>
  Object.fromEntries((readdirSync(dir, { recursive: true }) as string[]).filter((name) => statSync(join(dir, name)).isFile()).sort().map((name) => [name.replaceAll('\\', '/'), readFileSync(join(dir, name), 'utf8')]));

test('every file 2.0 left holds the same after this Faber opened the folder, and after it wrote each one again', async () => {
  const dir = join(base, 'folder');
  for (const [name, text] of Object.entries(folder)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const store = await openStore(dir, { parts: { sanitizeLedger }, clock: testClock(1_700_000_100_000) });
  const project = 'bakery';
  try {
    assert.ok(store.settings.now().userName && store.projects.now().length && store.groups.now().length && store.localModels.now());
    assert.ok((await store.lessons.read(project)).length);
    await store.settled();
    for (const [name, text] of Object.entries(folder)) assert.equal(filesIn(dir)[name], text, `${name} after it was opened`);

    const lessons = await store.lessons.read(project);
    const written = ['settings', 'projects', 'chat-groups', 'recents', 'local-models', 'auto-learned', 'tool-checks', 'budget', 'faber-trust/own-mcp/servers', 'faber-trust/lessons'].map((name) => join(dir, `${name}.json`));
    // The same value writes nothing, a copy of it does: the file is then another one.
    const file = (name: string): bigint => statSync(name, { bigint: true }).ino;
    const before = written.map(file);
    for (const kept of [store.settings, store.projects, store.groups, store.recents, store.localModels, store.learned, store.toolChecks, store.ledger, store.ownServers]) await (kept as typeof store.recents).change((now) => (Array.isArray(now) ? [...now] : { ...now }) as typeof now);
    await store.lessons.change(project, () => lessons);
    written.forEach((name, i) => assert.notEqual(file(name), before[i], `${name} was not written`));
    await store.settled();
  } finally {
    await store.close();
  }
  const now = filesIn(dir);
  for (const [name, text] of Object.entries(folder)) assert.equal(now[name], text, `${name} after it was written`);
});
