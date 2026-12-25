// The long inputs of old steps move to pages beside the conversation: nothing is lost when that goes wrong half way.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { longInputs } from '../../../src/engine/turns/inputs.ts';
import { realDisk } from '../../../src/lib/files.ts';
import type { Conversation, Message, ToolUse } from '../../../src/shared/model.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { transcriptStore } from '../../../src/store/transcript.ts';
import { temporaryFolder } from '../temp.ts';
import { exported, failure, step } from './support.ts';

const long = (letter: string): { content: string } => ({ content: letter.repeat(16_000) });
const withInput = (): Conversation => {
  const c = exported({ id: 'paged' });
  c.messages[1]!.tools = [step('call', { name: 'Write', input: long('a') })];
  return c;
};

test('when the record cannot be replaced after its inputs were paged, the old record keeps them whole', async () => {
  const dir = temporaryFolder('replace');
  await openArchive(dir).saveChecked(withInput());
  const full = { ...realDisk, rename: async (from: string, to: string) => (to.endsWith('paged.json') ? Promise.reject(failure('ENOSPC')) : realDisk.rename(from, to)) };
  const store = openArchive(dir, { disk: full });
  const changed = structuredClone((await store.get('paged'))!);
  const tool = changed.messages[1]!.tools![0]!;
  const kept = (await transcriptStore(join(dir, 'child-transcripts'), full).keepInput('paged', tool.id, tool.name, tool.input))!;
  changed.messages[1]!.tools = [{ ...tool, input: kept.input as ToolUse['input'], detail: kept.detail }];
  await assert.rejects(store.saveChecked(changed));
  assert.deepEqual(await openArchive(dir).get('paged'), withInput());
});

test('old steps sharing an id survive paging and saving', { timeout: 10_000 }, async () => {
  const dir = temporaryFolder('duplicate');
  const original = ['a', 'b'].map((letter) => step('call', { name: 'Write', input: long(letter) }));
  const c: Conversation = { id: 'paged', title: 'old', area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1,
    messages: [{ id: 'reply', role: 'assistant', at: 1, text: '', tools: original }] };
  const store = openArchive(dir);
  await store.saveChecked(c);
  const read = (await store.get('paged'))!;
  const tools = read.messages[0]!.tools!;
  assert.notEqual(tools[0]!.id, tools[1]!.id);
  assert.deepEqual((await store.historyPage('paged', 0, 1))!.messages[0]!.tools, tools);
  const done = Promise.withResolvers<void>();
  const inputs = longInputs({
    store: { archive: store },
    conversations: {
      get: () => read, leaving: () => false, hold: () => done.resolve,
      message: (_id: string, _reply: string, change: (m: Message) => void) => change(read.messages[0]!),
    },
    turns: { current: () => undefined },
    log: (line: string) => assert.fail(line),
  } as unknown as Services);
  inputs.shrink('paged');
  await done.promise;
  await inputs.settled();
  await store.saveChecked(read);
  const again = (await openArchive(dir).get('paged'))!;
  assert.equal(again.messages[0]!.tools!.length, 2);
  for (const [i, tool] of again.messages[0]!.tools!.entries()) {
    const { pages, bytes } = tool.detail!;
    assert.deepEqual(JSON.parse(await store.transcripts.readDetail('paged', tool.id, pages, bytes)), original[i]!.input);
  }
});

test('removal drains a live input save', async () => {
  const root = temporaryFolder('drain');
  const pages = transcriptStore(root);
  const writing = pages.keepInput('paged', 'call', 'Write', long('a'));
  await pages.removeConversation('paged');
  await writing;
  assert.equal(existsSync(join(root, 'paged')), false);
});

test('two different inputs paged at once under one call never share a page', async () => {
  for (let round = 0; round < 10; round += 1) {
    const pages = transcriptStore(temporaryFolder('twice'));
    const inputs = [long('a'), long('b')];
    const kept = await Promise.all(inputs.map((input) => pages.keepInput('c', 'same', 'Write', input)));
    let saved = 0;
    for (const [i, one] of kept.entries()) {
      if (!one) continue;
      saved += 1;
      assert.equal(await pages.readDetail('c', 'same', one.detail.pages, one.detail.bytes), JSON.stringify(inputs[i]), `round ${round}`);
    }
    assert.equal(saved, 1, 'exactly one is safely paged');
  }
});

test('a conversation deleted while its old inputs are being paged leaves no pages behind', async () => {
  const root = temporaryFolder('deleted');
  const pages = transcriptStore(root);
  const c = withInput();
  let record: Conversation | undefined = c;
  const paged = Promise.withResolvers<void>();
  const inputs = longInputs({
    store: { archive: { transcripts: { ...pages, keepInput: async (...of: Parameters<typeof pages.keepInput>) => {
      const kept = await pages.keepInput(...of);
      // The person deleted it while the disk answered.
      record = undefined;
      paged.resolve();
      return kept;
    } } } },
    conversations: { get: () => record, leaving: () => false, hold: () => () => {}, message: () => assert.fail('a deleted conversation is not changed') },
    turns: { current: () => undefined },
    log: (line: string) => assert.fail(line),
  } as unknown as Services);
  inputs.shrink('paged');
  await paged.promise;
  await inputs.settled();
  assert.equal(existsSync(join(root, 'paged')), false);
});
