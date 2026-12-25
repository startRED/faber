import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { Fail } from '../../../src/shared/failure.ts';
import { parseJson } from '../../../src/shared/codec/codec.ts';
import { encode, encodePretty } from '../../../src/shared/codec/json.ts';
import { conversation as codec } from '../../../src/shared/codec/model.ts';
import { messagesBefore, snapshotOf, windowOf } from '../../../src/store/conversations.ts';
import { editable, share } from '../../../src/store/messages.ts';
import { freezeRecord, guard, loadMain, nothingKnown, prepare, SPLIT } from '../../../src/store/records.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { realDisk } from '../../../src/lib/files.ts';
import { temporaryFolder } from '../temp.ts';
import { exported, failingDisk, long, partFiles, recorded, said, step } from './support.ts';

const base = temporaryFolder('store-conversations');
let folders = 0;
const root = (): string => join(base, String(folders++));
const mainOf = (dir: string, id = 'long'): string => join(dir, 'conversations', `${id}.json`);
const rejects = (work: Promise<unknown>, key: string): Promise<void> => assert.rejects(work, (e) => e instanceof Fail && e.key === key);

describe('a conversation on the disk', () => {
  test('an attachment made read-only during cleanup keeps the private pages', { skip: process.platform !== 'win32' }, async (t) => {
    const dir = root();
    const store = openArchive(dir);
    await store.saveChecked({ id: 'chat', temporary: true, area: 'chat', title: 'Private', createdAt: 0, updatedAt: 1, sessions: {}, messages: [] });
    await store.transcripts.appendDetail('chat', 'call', 'private');
    const file = join(dir, 'attachment');
    writeFileSync(file, 'private');
    const real = fs.lstat;
    t.mock.method(fs, 'lstat', (async (name: string, options: never) => {
      const found = await real(name, options);
      if (name === file) chmodSync(file, 0o444);
      return found;
    }) as never);
    syncBuiltinESMExports();
    try {
      await assert.rejects(store.removeTemporaryChecked('chat', async () => [file]));
      assert.equal(await store.transcripts.readDetail('chat', 'call', 1, 7), 'private');
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      chmodSync(file, 0o644);
    }
  });

  test('a split head paces the newest tool list', async () => {
    const dir = root();
    const tools = Array.from({ length: 5 }, (_, n) => step(String(n), { output: 'x'.repeat(1 << 20) }));
    const messages = [said('a', 'first'), said('b', 'next'), said('c', '', 2, { role: 'assistant', tools })];
    await openArchive(dir).saveChecked(recorded({ id: 'long', messages }));
    assert.ok(partFiles(dir).length);
    let checks = 0;
    const head = await loadMain(join(dir, 'conversations'), 'long', () => void checks++);
    assert.ok(checks >= tools.length);
    assert.deepEqual(head?.messages.at(-1)?.tools, tools);
  });

  test('is created, listed, opened again and written compact', async () => {
    const dir = root();
    const c = recorded({ id: 'c1' });
    // An empty list and none are one value: the file leaves both out.
    delete c.queued;
    const store = openArchive(dir);
    await store.saveChecked(c);
    assert.equal(readFileSync(mainOf(dir, 'c1'), 'utf8'), encode(codec, c));
    const again = openArchive(dir);
    assert.deepEqual(await again.get('c1'), c);
    assert.deepEqual((await again.list()).map((r) => [r.id, r.title]), [['c1', c.title]]);
    assert.equal(await again.get('../c1'), undefined);
    assert.equal(await again.get('none'), undefined);
  });

  test('an old pretty file still loads and is compact after a save', async () => {
    const dir = root();
    const store = openArchive(dir);
    writeFileSync(mainOf(dir, 'c1'), encodePretty(codec, recorded({ id: 'c1', title: 'Old' })));
    const c = (await store.get('c1'))!;
    c.title = 'Saved';
    await store.saveChecked(c);
    assert.ok(!/\n|": /.test(readFileSync(mainOf(dir, 'c1'), 'utf8').slice(0, 300)));
    assert.deepEqual(await store.get('c1'), c);
  });

  test('a reply at work is saved again and again without reading its finished steps again', async (t) => {
    // The guard of the test below reads them.
    guard.steps = false;
    t.after(() => void (guard.steps = true));
    const dir = root();
    const store = openArchive(dir);
    let read = 0;
    // Finished steps are frozen; this one also counts who asks for its output.
    const watched = Object.freeze(Object.defineProperty({ ...step('s0') }, 'output', { enumerable: true, get: () => (read++, 'watched') }));
    const tools = Array.from({ length: 300 }, (_, i) => (i === 5 ? watched : Object.freeze(step(`s${i + 1}`, { input: { 7: i, b: 1, 2: '\u00e9' }, output: 'line\n'.repeat(400) }))));
    const c = recorded({ id: 'c1' });
    c.messages.push(said('reply', '', 1, { role: 'assistant', status: 'streaming', tools }));
    await store.saveChecked(c);
    const once = read;
    assert.ok(once > 0);
    const reply = c.messages.at(-1)!;
    for (let i = 0; i < 3; i++) {
      reply.text += ' and more';
      reply.tools = [...reply.tools!.slice(0, -1), { ...reply.tools!.at(-1)!, output: `changed ${i}` }, Object.freeze(step(`later${i}`))];
      await store.saveChecked(c);
      assert.equal(read, once);
      const whole = encode(codec, c);
      read = once;
      assert.equal(readFileSync(mainOf(dir, 'c1'), 'utf8'), whole);
    }
  });

  test('a finished step changed in place after a save ends the test that did it', async () => {
    const source = (file: string): string => JSON.stringify(new URL(file, import.meta.url).href);
    // In a thread of its own: what the guard throws would end this test too.
    const worker = new Worker(
      `(async () => {
        const [{ openArchive }, { recorded, said, step }] = await Promise.all([import(${source('../../../src/store/archive.ts')}), import(${source('./support.ts')})]);
        const { guard } = await import(${source('../../../src/store/records.ts')});
        guard.steps = true;
        const store = openArchive(${JSON.stringify(root())});
        const tools = Array.from({ length: 10 }, (_, i) => Object.freeze(step('s' + i, { input: { at: i } })));
        const c = recorded({ id: 'c1' });
        c.messages.push(said('reply', '', 1, { role: 'assistant', status: 'streaming', tools }));
        await store.saveChecked(c);
        await store.saveChecked(c);
        tools[3].input.at = 'elsewhere';
        await store.saveChecked(c);
      })();`,
      { eval: true },
    );
    const told = await new Promise<string>((done) => void worker.once('error', (e: Error) => done(e.message)).once('exit', () => done('nothing')));
    assert.match(told, /^the step s3 changed in place/);
  });

  test('what is kept of a save goes with its part, and five seconds after the last save of that conversation', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const folder = join(root(), 'conversations');
    const [c, other] = [long(12), recorded({ id: 'other' })];
    c.messages[1]!.tools = [Object.freeze(step('s1'))];
    const [known, busy] = [nothingKnown(), nothingKnown()];
    const save = async (one: typeof c, of: typeof known): Promise<void> => (await prepare(realDisk, folder, freezeRecord(one), of, () => undefined)).done();
    await save(c, known);
    assert.ok(known.homes.has(c.messages[1]!));
    assert.deepEqual(c.messages.filter((m) => known.texts!.messages.has(m)), [], 'no save writes a part again');
    assert.equal(known.texts!.steps.has(c.messages[1]!.tools[0]!), false);
    t.mock.timers.tick(3000);
    other.messages = ['a', 'b', 'c'].map((id, i) => said(id, id, i));
    await save(other, busy);
    assert.deepEqual(other.messages.map((m) => busy.texts!.messages.has(m)), [true, false, false], 'what the next save of the main file writes again');
    t.mock.timers.tick(3000);
    assert.equal(known.texts, undefined, 'another conversation at work does not hold it');
    assert.ok(busy.texts);
  });

  test('keeps the earlier messages of a long one in parts and reads back whole', async () => {
    const dir = root();
    const c = long(12);
    await openArchive(dir).saveChecked(c);
    assert.ok(statSync(mainOf(dir)).size < SPLIT, 'the main file holds only the newest messages');
    assert.ok(partFiles(dir).length > 1);
    const store = openArchive(dir);
    assert.deepEqual(await store.get('long'), c);
    assert.deepEqual((await store.head('long'))?.messages.map((m) => m.id), ['m10', 'm11']);
    assert.deepEqual(await store.mentioning('m3'), ['long']);
    c.messages.length = 1;
    await store.saveChecked(c);
    assert.ok(!existsSync(join(dir, 'conversations/long.parts')), 'a short conversation is one file again');
    assert.deepEqual(await openArchive(dir).get('long'), c);
  });

  test('a save writes only the parts whose messages changed', async () => {
    const dir = root();
    await openArchive(dir).saveChecked(long(12));
    const store = openArchive(dir);
    const c = (await store.get('long'))!;
    const before = partFiles(dir);
    editable(c, 11).text = 'changed';
    c.messages.push(said('new', 'short', 99));
    await store.saveChecked(c);
    assert.deepEqual(partFiles(dir), before, 'earlier messages are not written again');
    editable(c, 0).text = 'edited';
    // A reading by someone else does not make the next save forget which parts are current.
    const other = (await store.get('long'))!;
    await store.saveChecked(c);
    const after = partFiles(dir);
    assert.equal(after.length, before.length);
    assert.equal(after.filter((p) => before.includes(p)).length, before.length - 1, 'one part was replaced and none left over');
    assert.deepEqual(await openArchive(dir).get('long'), c);
    // The copy read meanwhile has the old words: saving it says so, and is whole too.
    await store.saveChecked(other);
    assert.equal((await openArchive(dir).get('long'))!.messages[0]!.text, other.messages[0]!.text);
    c.messages.shift();
    await store.saveChecked(c);
    assert.deepEqual(await openArchive(dir).get('long'), c);
    await store.removeChecked('long');
    assert.ok(!existsSync(join(dir, 'conversations/long.parts')));
    assert.equal(await store.get('long'), undefined);
  });

  test('growing a message at a time never loses one, whatever goes to parts', async () => {
    const dir = root();
    const store = openArchive(dir);
    const c = long(1);
    for (let n = 1; n <= 14; n++) {
      c.messages.push(said(`m${n}`, `${n} ${'x'.repeat(700_000)}`, n));
      editable(c, n - 1).text += ' and more';
      await store.saveChecked(c);
      assert.deepEqual(await openArchive(dir).get('long'), c, `after message ${n}`);
      const main = readFileSync(mainOf(dir), 'utf8');
      assert.ok(partFiles(dir).every((p) => main.includes(p)), 'no part is left over');
    }
  });

  test('a settled message cannot change without its save knowing', async () => {
    const dir = root();
    const store = openArchive(dir);
    const c = long(12);
    await store.saveChecked(c);
    assert.throws(() => (c.messages[0]!.text = 'silently'), TypeError);
    // One still streaming stays free wherever it is, and its part is written again every time.
    c.messages[3] = { ...c.messages[3]!, role: 'assistant', status: 'streaming' };
    await store.saveChecked(c);
    c.messages[3]!.text = 'goes on';
    await store.saveChecked(c);
    assert.equal((await openArchive(dir).get('long'))!.messages[3]!.text, 'goes on');
  });

  test('a branch and its origin change the messages they share apart', async () => {
    const dir = root();
    const store = openArchive(dir);
    const c = long(8);
    await store.saveChecked(c);
    const branch = { ...c, id: 'branch', messages: share(c.messages) };
    editable(branch, 7).text = 'the branch';
    await store.saveChecked(branch);
    await store.saveChecked(c);
    assert.deepEqual(await openArchive(dir).get('long'), c);
    assert.deepEqual(await openArchive(dir).get('branch'), branch);
    assert.notEqual(c.messages[7]!.text, 'the branch');
  });

  test('is saved as it was at the call, however it changes meanwhile', async () => {
    const dir = root();
    const store = openArchive(dir);
    const c = long(8, { title: 'Before' });
    const saving = store.saveChecked(c);
    c.title = 'After';
    editable(c, 7).text = 'after';
    c.messages.push(said('later', 'later'));
    await saving;
    const read = (await openArchive(dir).get('long'))!;
    assert.deepEqual([read.title, read.messages.length, read.messages[7]!.text === 'after'], ['Before', 8, false]);
  });

  test('a delayed snapshot never replaces a newer one or brings a deleted conversation back', async () => {
    const dir = root();
    const store = openArchive(dir);
    const c = recorded({ id: 'c1', title: 'Old' });
    const old = { generation: store.nextGeneration('c1'), snapshot: snapshotOf(c) };
    c.title = 'New';
    await store.saveChecked(c);
    await store.savePrepared('c1', old.snapshot, old.generation);
    assert.equal((await store.get('c1'))?.title, 'New');
    const late = { generation: store.nextGeneration('c1'), snapshot: snapshotOf(c) };
    await store.removeChecked('c1');
    await store.savePrepared('c1', late.snapshot, late.generation);
    assert.equal(existsSync(mainOf(dir, 'c1')), false);
    await rejects(store.savePrepared('other', late.snapshot, 1), 'error.store.corrupt');
    await rejects(store.saveChecked({ ...c, id: '../out' }), 'error.store.corrupt');
  });

  test('two saves at once leave the later one', async () => {
    const dir = root();
    const store = openArchive(dir);
    const c = long(8);
    const first = store.saveChecked(c);
    c.messages.push(said('m8', 'last'));
    await Promise.all([first, store.saveChecked(c)]);
    assert.deepEqual(await openArchive(dir).get('long'), c);
  });
});

test('numbers a step was given are written again as they were, wherever the message lies', async () => {
  const dir = root();
  const store = openArchive(dir);
  const spelled = '{"big":12345678901234567890,"list":[1e+16,5.0,-0.0],"whole":5.0}';
  const c = long(5);
  c.messages.splice(1, 0, { id: 'exact', role: 'assistant', text: '', at: 1, status: 'done', tools: [step('t', { input: parseJson(spelled) })] });
  const written = (): string => [mainOf(dir), ...partFiles(dir).map((f) => readFileSync(join(dir, 'conversations/long.parts', f), 'utf8'))].join('');
  await store.saveChecked(c);
  assert.ok(written().includes(spelled), 'a first save');
  const opened = (await store.get('long'))!;
  editable(opened, 1).text = 'changed';
  await store.saveChecked(opened);
  assert.ok(written().includes(spelled) && written().includes('changed'), 'a message read, copied to change it and written again');
  assert.equal((await openArchive(dir).get('long'))!.messages[1]!.text, 'changed');
});

describe('the window of an open conversation', () => {
  test('holds the last forty and what came before them on request', () => {
    const c = exported({ messages: Array.from({ length: 100 }, (_, n) => said(`m${n}`, 'x', n)) });
    const window = windowOf(c);
    assert.deepEqual([window.messages.length, window.earlier, window.messages[0]!.id], [40, 60, 'm60']);
    assert.deepEqual(messagesBefore(c, 'm60')?.map((m) => m.id), Array.from({ length: 40 }, (_, n) => `m${n + 20}`));
    assert.deepEqual(messagesBefore(c, 'm5')?.length, 5);
    assert.deepEqual(messagesBefore(c, 'm0'), []);
    assert.equal(messagesBefore(c, 'gone'), undefined);
    assert.equal(windowOf(exported()).earlier, undefined);
  });
});

describe('damage', () => {
  test('a large part rejects trailing bytes', async () => {
    const dir = root();
    const messages = Array.from({ length: 5 }, (_, n) => said(String(n), 'x'.repeat(1 << 20), n));
    await openArchive(dir).saveChecked({ id: 'long', title: '', area: 'chat', sessions: {}, createdAt: 0, updatedAt: 4, messages });
    const part = join(dir, 'conversations/long.parts', partFiles(dir)[0]!);
    writeFileSync(part, readFileSync(part, 'utf8') + 'junk');
    assert.equal(await openArchive(dir).get('long'), undefined);
  });

  test('a lost part is a damaged conversation and a strange name is never opened', async () => {
    const dir = root();
    await openArchive(dir).saveChecked(long(12));
    const name = partFiles(dir)[0]!;
    renameSync(join(dir, 'conversations/long.parts', name), join(dir, 'kept.json'));
    const store = openArchive(dir);
    assert.equal(await store.get('long'), undefined);
    assert.deepEqual(await store.list(), [], 'one failed read may be a file being written');
    assert.equal((await store.list())[0]?.reason, 'reason.conversation_damaged');
    writeFileSync(mainOf(dir), readFileSync(mainOf(dir), 'utf8').replace(name, '../../kept.json'));
    assert.equal(await openArchive(dir).get('long'), undefined);
  });

  test('a main file with parts that someone else wrote again or cut is never a short conversation', async () => {
    const dir = root();
    await openArchive(dir).saveChecked(long(12));
    const main = readFileSync(mainOf(dir), 'utf8');
    const cases = [JSON.stringify(JSON.parse(main), null, 2), main.slice(0, -1), main.replace(/"newest":\d+/, '"newest":5'), main.replace(/"count":\d+/, '"count":1')];
    for (const text of cases) {
      writeFileSync(mainOf(dir), text);
      assert.equal(await openArchive(dir).get('long'), undefined);
    }
    assert.ok(partFiles(dir).length > 0);
    writeFileSync(mainOf(dir), main);
    assert.equal((await openArchive(dir).get('long'))?.messages.length, 12);
  });

  test('bytes that are not text are damage, in the main file and in a part', async () => {
    const dir = root();
    await openArchive(dir).saveChecked(long(12));
    const part = join(dir, 'conversations/long.parts', partFiles(dir)[0]!);
    const bytes = readFileSync(part);
    bytes[bytes.length - 100_001] = 0xff;
    writeFileSync(part, bytes);
    assert.equal(await openArchive(dir).get('long'), undefined);
  });

  test('parts without their conversation are removed at the start', async () => {
    const dir = root();
    await openArchive(dir).saveChecked(long(12));
    await openArchive(dir).startScan();
    assert.ok(partFiles(dir).length > 0);
    rmSync(mainOf(dir));
    await openArchive(dir).startScan();
    assert.ok(!existsSync(join(dir, 'conversations/long.parts')));
  });

  test('a long conversation in one file, as an older Faber left it, is read a message at a time', async () => {
    const dir = root();
    const store = openArchive(dir);
    const c = long(12);
    c.messages[3]!.text = 'quotes " and \\" and ends in \\';
    c.messages[4]!.tools = [{ id: 't', name: 'X', input: { messages: [1, [2, { messages: ['"],[' ] }]] } }];
    for (const text of [encode(codec, c), encodePretty(codec, c)]) {
      writeFileSync(mainOf(dir), text);
      assert.deepEqual(await store.get('long'), c);
    }
    const text = encode(codec, c);
    for (const broken of [text.slice(0, -1), text.replace('"id":"m5"', '"id":5'), text.replace(',{"id":"m5"', ',,{"id":"m5"'), `${text}x`]) {
      writeFileSync(mainOf(dir), broken);
      assert.equal(await store.get('long'), undefined);
    }
  });
});

describe('a disk that fails', () => {
  /** Every disk operation of one save (two parts and the main file) fails once, in turn. */
  const everyStep = async (code: string, key: string): Promise<number> => {
    let step = 1;
    for (; ; step++) {
      const dir = root();
      const c = long(12);
      await openArchive(dir).saveChecked(c);
      const files = readdirSync(join(dir, 'conversations'), { recursive: true }).sort();
      const disk = failingDisk(step, code);
      const store = openArchive(dir, { disk });
      const changed = (await store.get('long'))!;
      for (const at of [0, 5]) editable(changed, at).text = 'edited';
      changed.messages.push(said('new', 'y'.repeat(4_000_000)), said('newer', 'short'));
      const failed = await store.saveChecked(changed).then(() => undefined, (e: unknown) => e);
      if (disk.steps.length < step) {
        assert.equal(failed, undefined);
        return step - 1;
      }
      assert.ok(failed instanceof Fail);
      assert.equal(failed.key, key);
      const flushedMain = disk.steps[step - 1]!.startsWith('flush') && step === disk.steps.length && disk.steps[step - 2]!.endsWith('long.json');
      // The last flush comes after the new file took its place: whole either way, never a mix.
      assert.deepEqual(await openArchive(dir).get('long'), flushedMain ? changed : c, `step ${step}: ${disk.steps[step - 1]}`);
      if (!flushedMain) assert.deepEqual(readdirSync(join(dir, 'conversations'), { recursive: true }).sort(), files, 'a try that fails leaves nothing behind');
      // The next one that works writes it all.
      await store.saveChecked(changed);
      assert.deepEqual(await openArchive(dir).get('long'), changed);
      const main = readFileSync(mainOf(dir), 'utf8');
      assert.ok(partFiles(dir).every((p) => main.includes(p)));
      rmSync(dir, { recursive: true });
    }
  };
  test('full at any step leaves the conversation as it was and says the disk is full', async () => {
    assert.equal(await everyStep('ENOSPC', 'error.store.full'), 9);
  });
  test('refused at any step leaves the conversation as it was and says it was not saved', async () => {
    assert.equal(await everyStep('EIO', 'error.store.write'), 9);
  });

  test('cut off between any two steps, the conversation opens whole at the next start', async () => {
    for (let step = 1; ; step++) {
      const dir = root();
      const c = long(12);
      await openArchive(dir).saveChecked(c);
      // A process that dies runs nothing more: neither the later steps nor the cleaning up.
      const disk = failingDisk(step, 'EIO', true);
      const store = openArchive(dir, { disk: { ...disk, remove: async () => {} } });
      const changed = (await store.get('long'))!;
      editable(changed, 0).text = 'edited';
      await store.saveChecked(changed).catch(() => {});
      const done = disk.steps.length < step;
      const read = await openArchive(dir).get('long');
      const isNew = read?.messages[0]!.text === 'edited';
      assert.deepEqual(read, isNew ? changed : c);
      // What the cut left lying around is gone after one good save.
      await openArchive(dir).saveChecked(changed);
      const main = readFileSync(mainOf(dir), 'utf8');
      assert.ok(partFiles(dir).every((p) => main.includes(p)));
      if (done) break;
      rmSync(dir, { recursive: true });
    }
  });

  test('a file that stays refused costs the wait once, not at every save', async () => {
    let asked = 0;
    const denied = async (): Promise<void> => {
      asked++;
      throw Object.assign(new Error('denied'), { code: 'EACCES' });
    };
    const store = openArchive(root(), { disk: { ...failingDisk(Infinity), rename: denied } });
    await rejects(store.saveChecked(recorded({ id: 'c1' })), 'error.store.write');
    assert.equal(asked, process.platform === 'win32' ? 9 : 1);
    asked = 0;
    await rejects(store.saveChecked(recorded({ id: 'c1' }), false), 'error.store.write');
    assert.equal(asked, 1);
  });

  test('a first save that fails leaves no conversation and no part', async () => {
    const dir = root();
    const store = openArchive(dir, { disk: failingDisk(4) });
    await rejects(store.saveChecked(long(12)), 'error.store.full');
    assert.deepEqual(partFiles(dir), []);
    assert.deepEqual(await store.list(), []);
  });
});

describe('time', () => {
  test('saving and opening a long conversation never holds the loop for long', async () => {
    const dir = root();
    const store = openArchive(dir);
    const steps = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, name: 'Bash', input: { command: 'x' }, ok: true, output: 'line\n'.repeat(4_000) }));
    const c = exported({ id: 'long', messages: Array.from({ length: 40 }, (_, n) => said(`m${n}`, 'words', n, { role: 'assistant', tools: structuredClone(steps) })) });
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 1);
    await store.saveChecked(c);
    assert.deepEqual((await store.get('long'))!.messages.length, 40);
    clearInterval(beat);
    // 32 MB at once would take several hundred; the margin is for a busy machine.
    assert.ok(longest < 200, `held for ${longest} ms`);
  });
});
