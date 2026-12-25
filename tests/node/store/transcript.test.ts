// The pages of a helper's session and the whole input of a large step, kept beside the record.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { isFault } from '../../../src/store/fault.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { MAX_PAGE_BYTES, MAX_TEXT_CHUNK_BYTES, inputHash, pagePositions, splitText, transcriptStore } from '../../../src/store/transcript.ts';
import { realDisk } from '../../../src/lib/files.ts';
import { byteLength } from '../../../src/lib/text.ts';
import { revision } from '../../../src/lib/ids.ts';
import type { TranscriptEntry } from '../../../src/shared/store.ts';
import { parseJson } from '../../../src/shared/codec/codec.ts';
import { valueText } from '../../../src/shared/codec/json.ts';
import { temporaryFolder } from '../temp.ts';
import { failingDisk, recorded, step } from './support.ts';

const text = (at: number, value: string): TranscriptEntry => ({ at, kind: 'text', text: value });
const tool = (at: number, id: string): TranscriptEntry => ({ at, kind: 'tool', tool: id, text: '' });
const corrupt = (e: unknown): boolean => isFault(e, 'corrupt');

describe('what a record missed when Faber was cut off', () => {
  const begun = (root: string) => {
    const c = recorded({ id: 'c1' });
    const [edit, second] = c.messages[1]!.tools!;
    edit!.transcript = { pages: 0, failed: false };
    return { store: openArchive(root), c, edit: edit!, second: second! };
  };

  test('the pages after the count it saved are counted', async () => {
    const { store, c } = begun(temporaryFolder('store'));
    await store.saveChecked(c);
    await store.transcripts.appendPage('c1', 'edit1', 0, [text(0, 'saved page')]);
    await store.transcripts.appendPage('c1', 'edit1', 1, [text(0, 'another page')]);
    assert.equal((await store.get('c1'))!.messages[1]!.tools![0]!.transcript!.pages, 2);
  });

  test('the step a page names comes back', async () => {
    const { store, c, second } = begun(temporaryFolder('store'));
    const child = { ...second, parent: 'edit1' };
    c.messages[1]!.tools!.pop();
    await store.saveChecked(c);
    await store.transcripts.appendTool('c1', 'edit1', 0, child);
    await store.transcripts.appendPage('c1', 'edit1', 0, [tool(0, child.id)]);
    assert.deepEqual((await store.get('c1'))!.messages[1]!.tools![1], child);
  });

  test('a helper call it never got comes back with what it ran, once, and one without its message goes nowhere', async () => {
    const root = temporaryFolder('store');
    const { store, c, edit, second } = begun(root);
    const call = { ...edit, id: 'agent1', transcript: { pages: 0, failed: false } };
    await store.saveChecked(c);
    const pages = store.transcripts;
    await pages.appendCall('c1', 'r1', call);
    await pages.appendPage('c1', 'agent1', 0, [text(0, 'first words')]);
    await pages.appendTool('c1', 'agent1', 1, { ...second, id: 'step1', parent: 'agent1' });
    await pages.appendPage('c1', 'agent1', 1, [tool(0, 'step1')]);
    await pages.appendCall('c1', 'no-such-message', { ...call, id: 'lost' });
    await pages.appendPage('c1', 'lost', 0, [text(0, 'nowhere')]);
    const opened = (await openArchive(root).get('c1'))!;
    const tools = opened.messages[1]!.tools!;
    assert.equal(tools.length, c.messages[1]!.tools!.length + 2);
    assert.deepEqual(tools.find((t) => t.id === 'agent1')!.transcript, { pages: 2, failed: false });
    assert.ok(tools.some((t) => t.id === 'step1' && t.parent === 'agent1'));
    assert.ok(!tools.some((t) => t.id === 'lost'));
    // Saved with them and read again: nothing is added twice.
    await store.saveChecked(opened);
    assert.deepEqual((await openArchive(root).get('c1'))!.messages[1]!.tools, tools);
  });
});

describe('pages', () => {
  test('hold a long text in any language, cut between characters', async () => {
    const root = join(temporaryFolder('store'), 'pages');
    const original = `${'Olá 🌎 '.repeat(3000)}${'日本語 '.repeat(3000)}${'مرحبا '.repeat(3000)}`;
    const pieces = splitText(original);
    assert.ok(pieces.length > 1 && pieces.every((p) => byteLength(p) <= MAX_TEXT_CHUNK_BYTES && p.isWellFormed()));
    const store = transcriptStore(root);
    for (const [page, piece] of pieces.entries()) await store.appendPage('c1', 'child/unsafe:call', page, [text(17, piece)]);
    const again = transcriptStore(root);
    const read = [];
    for (let page = 0; page < pieces.length; page++) read.push(...(await again.readPage('c1', 'child/unsafe:call', page))!);
    assert.deepEqual(read, pieces.map((p) => text(17, p)));
    assert.equal(read.map((e) => e.text).join(''), original);
  });

  test('are written once: the same page again is fine and another in its place is refused', async () => {
    const store = transcriptStore(join(temporaryFolder('store'), 'pages'));
    await store.appendPage('c1', 'call', 0, [text(1, 'first')]);
    await store.appendPage('c1', 'call', 0, [text(1, 'first')]);
    await assert.rejects(store.appendPage('c1', 'call', 0, [text(2, 'different')]), (e) => isFault(e, 'write'));
    assert.deepEqual(await store.readPage('c1', 'call', 0), [text(1, 'first')]);
  });

  test('a disk that fails leaves the page before it and no file of its own', async () => {
    for (const at of [1, 2]) {
      const root = join(temporaryFolder('store'), 'pages');
      const store = transcriptStore(root);
      await store.appendPage('c1', 'call', 0, [text(0, 'saved')]);
      await assert.rejects(transcriptStore(root, failingDisk(at, 'EIO')).appendPage('c1', 'call', 1, [text(1, 'new')]), (e) => isFault(e, 'write'));
      await assert.rejects(transcriptStore(root, failingDisk(at)).appendPage('c1', 'call', 1, [text(1, 'new')]), (e) => isFault(e, 'full'));
      assert.deepEqual(await store.readPage('c1', 'call', 0), [text(0, 'saved')]);
      assert.equal(await store.readPage('c1', 'call', 1), undefined);
      assert.deepEqual(readdirSync(join(root, 'c1', revision('call'))), ['00000000000000000000.json']);
    }
  });

  test('refuse what does not fit, what makes no sense and what is damaged', async () => {
    const root = join(temporaryFolder('store'), 'pages');
    const store = transcriptStore(root);
    for (const wrong of [
      [text(0, 'x'.repeat(MAX_TEXT_CHUNK_BYTES + 1))],
      Array.from({ length: 129 }, () => text(0, '')),
      Array.from({ length: 9 }, () => text(0, 'x'.repeat(MAX_TEXT_CHUNK_BYTES))),
      [{ at: 0, kind: 'text' as const, tool: 'x', text: '' }],
      [{ at: 0, kind: 'tool' as const, text: '' }],
    ]) {
      await assert.rejects(store.appendPage('c1', 'call', 0, wrong), corrupt);
    }
    await store.appendPage('c1', 'call', 0, [text(0, 'valid')]);
    const page = join(root, 'c1', revision('call'), '00000000000000000000.json');
    for (const bytes of ['not json', ' '.repeat(MAX_PAGE_BYTES + 1), '{"version":2,"entries":[]}']) {
      writeFileSync(page, bytes);
      await assert.rejects(store.readPage('c1', 'call', 0), corrupt);
    }
  });

  test('a strange id is refused before any folder is made', async () => {
    const base = temporaryFolder('store');
    const root = join(base, 'pages');
    const store = transcriptStore(root);
    for (const [conversation, call] of [['../outside', 'call'], ['', 'call'], ['a'.repeat(129), 'call'], ['c1', ''], ['c1', 'x'.repeat(1025)]] as const) {
      await assert.rejects(store.appendPage(conversation, call, 0, [text(0, 'x')]), corrupt);
    }
    assert.ok(!existsSync(root) && !existsSync(join(base, 'outside')));
  });

  test('a folder replaced by a link is not followed', async () => {
    const base = temporaryFolder('store');
    const root = join(base, 'pages');
    const elsewhere = join(base, 'elsewhere');
    const store = transcriptStore(root);
    await store.appendPage('c1', 'call', 0, [text(0, 'mine')]);
    rmSync(join(root, 'c1'), { recursive: true });
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(root, 'c1'), 'junction');
    await assert.rejects(store.appendPage('c1', 'call', 0, [text(0, 'mine')]), corrupt);
    assert.deepEqual(readdirSync(elsewhere), []);
  });
});

describe('copies for a branch', () => {
  test('a page added during the scan leaves its siblings intact', { skip: process.platform !== 'win32' }, async (t) => {
    const root = temporaryFolder('late-page');
    const store = transcriptStore(root);
    const folder = join(root, 'chat');
    mkdirSync(folder);
    writeFileSync(join(folder, 'first'), 'private');
    const real = fs.readdir;
    t.mock.method(fs, 'readdir', (async (path: string, options: never) => {
      const entries = await real(path, options);
      if (path === folder) writeFileSync(join(folder, 'late'), 'private');
      return entries;
    }) as never);
    syncBuiltinESMExports();
    try {
      await assert.rejects(store.removeConversation('chat', 'temporary'), (e) => isFault(e, 'write'));
      assert.deepEqual(readdirSync(folder).sort(), ['first', 'late']);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    await store.removeConversation('chat', 'temporary');
    assert.ok(!existsSync(folder));
  });

  test('failed temporary cleanup preserves the previous write state', async () => {
    const root = temporaryFolder('retry');
    const store = transcriptStore(root);
    const blocked = join(root, 'chat');
    const write = () => store.appendDetail('chat', 'call', 'private');
    for (const removed of [false, true]) {
      writeFileSync(blocked, 'blocked');
      await assert.rejects(store.removeConversation('chat', 'temporary'), corrupt);
      rmSync(blocked);
      if (removed) await assert.rejects(write(), (e) => isFault(e, 'write'));
      else {
        await write();
        await store.removeConversation('chat', 'temporary');
      }
    }
  });

  test('temporary cleanup defers a live writer while standalone removal drains it', async (t) => {
    const root = temporaryFolder('draining');
    const store = transcriptStore(root);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const writing = store.keepInput('chat', 'call', 'Write', 'x'.repeat(16_000));
    await assert.rejects(store.removeConversation('chat', 'temporary'), (e) => isFault(e, 'write'));
    const draining = store.removeConversation('chat');
    t.mock.timers.tick(500);
    await Promise.all([writing, draining]);
    assert.equal(existsSync(join(root, 'chat')), false);
  });

  test('a stalled detail write keeps the record for retry', async (t) => {
    const store = transcriptStore(temporaryFolder('stalled'));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const writing = store.appendDetail('branch', 'call', 'private');
    let deleted = false;
    const remove = () => store.removeConversation('branch', async () => { deleted = true; });
    const removing = remove();
    t.mock.timers.tick(500);
    await assert.rejects(removing, (e) => isFault(e, 'write'));
    assert.equal(deleted, false);
    await writing;
    await remove();
    assert.equal(deleted, true);
  });

  test('a deleted branch stays gone through pending and late detail copies', async () => {
    const root = temporaryFolder('branch');
    const store = transcriptStore(root);
    const pages = await store.appendDetail('parent', 'call', 'private');
    const copy = () => store.copyDetails('parent', 'branch', [['call', pages]]);
    await Promise.all([copy(), store.removeConversation('branch')]);
    await assert.rejects(copy(), (e) => isFault(e, 'write'));
    assert.equal(existsSync(join(root, 'branch')), false);
  });

  test('take the calls named and outlive their origin', async () => {
    const store = transcriptStore(join(temporaryFolder('store'), 'pages'));
    await store.appendPage('parent', 'chosen', 0, [text(1, 'kept')]);
    await store.appendPage('parent', 'chosen', 1, [tool(2, 'run')]);
    await store.appendPage('parent', 'other', 0, [text(2, 'not copied')]);
    await store.copyCalls('parent', 'branch', [['chosen', 2]]);
    await store.removeConversation('parent');
    assert.equal(await store.readPage('parent', 'chosen', 0), undefined);
    assert.deepEqual(await store.readPage('branch', 'chosen', 0), [text(1, 'kept')]);
    assert.deepEqual(await store.readPage('branch', 'chosen', 1), [tool(2, 'run')]);
    assert.equal(await store.readPage('branch', 'other', 0), undefined);
  });

  test('say when a page is missing', async () => {
    const store = transcriptStore(join(temporaryFolder('store'), 'pages'));
    await store.appendPage('parent', 'call', 0, [text(0, 'there')]);
    await assert.rejects(store.copyCalls('parent', 'branch', [['call', 2]]), corrupt);
  });
});

describe('a large input', () => {
  test('and the pages of the same call lie side by side', async () => {
    const store = transcriptStore(temporaryFolder('store'));
    const input = `{"content":"${'á🌎'.repeat(6000)}"}`;
    const bytes = byteLength(input);
    await store.appendPage('parent', 'call', 0, [text(0, 'helper')]);
    const pages = await store.appendDetail('parent', 'call', input);
    await store.copyCalls('parent', 'branch', [['call', 1]]);
    await store.copyDetails('parent', 'branch', [['call', pages]]);
    await store.removeConversation('parent');
    assert.equal(await store.readDetail('branch', 'call', pages, bytes), input);
    assert.equal((await store.readPage('branch', 'call', 0))![0]!.text, 'helper');
    await assert.rejects(store.readDetail('branch', 'call', pages + 1, bytes), corrupt);
  });

  test('is copied for a branch many pages at a time, and one that fails leaves nothing still being written', async () => {
    const root = temporaryFolder('store');
    let [now, most, fails] = [0, 0, false];
    const store = transcriptStore(root, {
      ...realDisk,
      write: async (path, text) => {
        most = Math.max(most, ++now);
        try {
          if (fails && path.includes('00000002')) throw new Error('full');
          await realDisk.write(path, text);
          await new Promise((done) => setTimeout(done, 5));
        } finally {
          now--;
        }
      },
    });
    const inputs = Array.from({ length: 5 }, (_, i) => `${i}`.repeat(20_000));
    const calls: [string, number][] = [];
    for (const [i, input] of inputs.entries()) calls.push([`call ${i}`, await store.appendDetail('parent', `call ${i}`, input)]);
    most = 0;
    await store.copyDetails('parent', 'branch', calls);
    assert.ok(most > 4, `${most} at once`);
    for (const [i, [call, pages]] of calls.entries()) assert.equal(await store.readDetail('branch', call, pages, 20_000), inputs[i]);
    fails = true;
    await assert.rejects(store.copyDetails('parent', 'other', calls));
    assert.equal(now, 0);
  });

  test('leaves the record short, keeps what the engine reads of it and every number as it was', async () => {
    const root = temporaryFolder('store');
    const store = transcriptStore(root);
    const long = 'á🌎'.repeat(2000);
    const original = `{"command":"${long}","content":"${long}","file_path":"${long}","ratio":5.0,"seed":12345678901234567890}`;
    const input = parseJson(original);
    const kept = (await store.keepInput('c1', 'call', 'Write', input))!;
    const short = kept.input as Record<string, string>;
    assert.equal(short.file_path, long);
    assert.equal(short.command, long);
    assert.ok(byteLength(short.content!) < 270);
    assert.match(valueText(short), /"ratio":5\.0,"seed":12345678901234567890\}$/);
    assert.equal(valueText(input), original, 'the input given is not touched');
    assert.equal(await store.readDetail('c1', 'call', kept.detail.pages, kept.detail.bytes), original);
    assert.equal(kept.detail.hash, inputHash(input));
    const helper = (await store.keepInput('c1', 'helper', 'Helper', { prompt: long, brief: long, other: long }))!.input as Record<string, string>;
    assert.equal(helper.prompt, long);
    assert.equal(helper.brief, long);
    assert.ok(byteLength(helper.other!) < 270);
    for (const at of [1, 2]) assert.equal(await transcriptStore(root, failingDisk(at)).keepInput('c1', 'failure', 'Write', input), undefined, 'the input stays whole in the record');
  });
});

test('the revision of a journal changes with a new page', async () => {
  const store = transcriptStore(temporaryFolder('store'));
  const c = recorded({ id: 'c1' });
  c.messages[1]!.tools![0]!.transcript = { pages: 0, failed: false };
  await store.appendPage('c1', 'edit1', 0, [text(0, 'one')]);
  const before = await store.recoveryRevision('c1');
  assert.ok(before);
  assert.equal(await store.recoveryRevision('c1'), before);
  await store.appendPage('c1', 'edit1', 1, [text(0, 'two')]);
  assert.notEqual(await store.recoveryRevision('c1'), before);
  assert.equal(await store.hasMore('c1', pagePositions(c.messages)), true);
  c.messages[1]!.tools![0]!.transcript = { pages: 2, failed: false };
  assert.equal(await store.hasMore('c1', pagePositions(c.messages)), false);
  await store.appendCall('c1', 'r1', step('new'));
  assert.equal(await store.hasMore('c1', pagePositions(c.messages)), true);
});
