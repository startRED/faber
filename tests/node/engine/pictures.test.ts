// The before and after pictures of an answer: which pages, when, what is kept, and what a changed record can never name.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { ANSWER_PICTURES_DIR, MAX_PICTURES_BYTES } from '../../../src/core/browser.ts';
import { buildChecks } from '../../../src/engine/checks.ts';
import { answersPages, pagesOf } from '../../../src/engine/pictures.ts';
import type { PicturePair } from '../../../src/shared/engine.ts';
import type { Area, Conversation, Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

const LOCAL = 'http://localhost:4321/';
const root = temporaryFolder('pictures');
let folders = 0;
const fresh = (): string => join(root, String((folders += 1)));

/** `hold`: the captures (from zero) that never answer. */
const open = async (hold: readonly number[] = []) => {
  const captures: string[] = [];
  const browser: ModuleFactory<'browser'> = () => ({
    port: {
      act: async () => assert.fail("nobody's tab is touched"),
      async capture(page) {
        const n = captures.push(page) - 1;
        return hold.includes(n) ? new Promise(() => {}) : Uint8Array.of(n);
      },
      edited: () => {},
      clear: () => {},
      heard: () => {},
    },
  });
  const d = await openDesk({ folder: fresh(), replaced: { browser, checks: buildChecks(() => null) } });
  const dirOf = (id: string): string => join(d.dataDir, 'attachments', id);
  return {
    ...d, captures, dirOf,
    /** The answer's record, once `ready` holds for it. */
    async record(id: string, reply: string, ready: (pair: PicturePair) => boolean): Promise<PicturePair[]> {
      const path = join(dirOf(id), ANSWER_PICTURES_DIR, `pictures-${reply}.json`);
      const read = (): PicturePair[] => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as PicturePair[]) : []);
      await until(() => read()[0] && ready(read()[0] as PicturePair));
      return read();
    },
  };
};
const tabs = (...urls: string[]): Partial<Conversation> => ({ browser: { tabs: urls.map((url, n) => ({ id: `t${n}`, url })), front: 't0' } as Conversation['browser'] & {} });

test('the pages are photographed as the answer starts and as it ends, in the conversation\'s attachments', async () => {
  const d = await open();
  const { id, turn } = await d.working('project', tabs(LOCAL));
  const answers = join(d.dirOf(id), ANSWER_PICTURES_DIR);
  await d.record(id, turn.reply, (pair) => pair.before !== null);
  d.done(id);
  const pairs = await d.record(id, turn.reply, (pair) => pair.after !== null);
  assert.deepEqual(pairs.map(({ before, after }) => [before, after]), [[`before-${turn.reply}-1.jpg`, `after-${turn.reply}-1.jpg`]]);
  assert.ok(!JSON.stringify(pairs).includes('localhost'), 'no address is kept');
  assert.deepEqual([...readFileSync(join(answers, `before-${turn.reply}-1.jpg`))], [0]);
  assert.deepEqual([...readFileSync(join(answers, `after-${turn.reply}-1.jpg`))], [1]);
  assert.deepEqual(d.captures, [LOCAL, LOCAL]);
  assert.deepEqual(await answersPages(d.dirOf(id)), { [turn.reply]: [{ page: 1, before: pairs[0]?.before, after: pairs[0]?.after }] });
  assert.ok(!readdirSync(answers).some((name) => name.endsWith('.tmp')));
});

test('an answer that ends never waits for the picture of before, nor a page that never comes', async () => {
  const d = await open([0]);
  const { id, turn } = await d.working('project', tabs(LOCAL));
  await until(() => d.captures.length === 1);
  d.done(id);
  const [pair] = await d.record(id, turn.reply, (one) => one.after !== null);
  assert.equal(pair?.before, null);

  const slow = await open([0]);
  const two = await slow.working('project', tabs(LOCAL, 'http://localhost:5000/'));
  await until(() => slow.captures.length === 1);
  slow.clock.tick(8_000);
  const pairs = await slow.record(two.id, two.turn.reply, () => true);
  assert.deepEqual(pairs.map((p) => p.before), [null, `before-${two.turn.reply}-2.jpg`]);
});

test('what is under way is given up when the conversation is removed, the engine closes or another answer starts', async () => {
  for (const how of ['removed', 'closed', 'next']) {
    const late = Promise.withResolvers<Uint8Array>();
    const d = await open();
    d.s.browser.capture = async () => late.promise;
    const { id, turn } = await d.working('project', tabs(LOCAL));
    await settled();
    if (how === 'removed') await d.s.conversations.remove(id);
    else if (how === 'closed') await d.engine.stop();
    else d.s.news.say('turnStarted', { ...turn, reply: 'other', vendor: 'claude' });
    late.resolve(Uint8Array.of(7));
    await new Promise((done) => setTimeout(done, 40));
    const path = join(d.dirOf(id), ANSWER_PICTURES_DIR, `pictures-${turn.reply}.json`);
    assert.ok(!existsSync(path), how);
    if (how === 'removed') assert.ok(!existsSync(d.dirOf(id)));
  }
});

test('no known page, a temporary conversation, the chat or full space: nothing is photographed', async () => {
  const cases: [Area, Partial<Conversation>, boolean][] = [
    ['project', {}, false], ['project', tabs('https://example.org/'), false], ['project', { ...tabs(LOCAL), temporary: true }, false],
    ['chat', tabs(LOCAL), false], ['project', tabs(LOCAL), true],
  ];
  for (const [area, more, full] of cases) {
    const d = await open();
    if (full) {
      const { id } = d.s.conversations.create({ area, projectId: 'p', choice: { vendor: 'claude' }, ...more });
      mkdirSync(d.dirOf(id), { recursive: true });
      writeFileSync(join(d.dirOf(id), 'site-full.jpg'), '');
      truncateSync(join(d.dirOf(id), 'site-full.jpg'), MAX_PICTURES_BYTES);
      await d.s.turns.sendByItself(id, 'Go.', { why: 'wake.asked' });
      await new Promise((done) => setTimeout(done, 40));
      d.done(id);
      await new Promise((done) => setTimeout(done, 40));
      assert.deepEqual(readdirSync(d.dirOf(id)), ['site-full.jpg']);
    } else {
      const { id } = await d.working(area, more);
      d.done(id);
      await new Promise((done) => setTimeout(done, 20));
      assert.ok(!existsSync(d.dirOf(id)));
    }
    assert.deepEqual(d.captures, []);
  }
});

test('a picture is never paired with one of another page', async () => {
  const d = await open();
  const { id, turn } = await d.working('project', tabs(LOCAL));
  await d.record(id, turn.reply, (pair) => pair.before !== null);
  const path = join(d.dirOf(id), ANSWER_PICTURES_DIR, `pictures-${turn.reply}.json`);
  writeFileSync(path, JSON.stringify([{ page: 'another', before: 'x', after: null }]));
  d.done(id);
  await until(() => d.captures.length === 2);
  await new Promise((done) => setTimeout(done, 40));
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), [{ page: 'another', before: 'x', after: null }]);
});

const said = (output: string, more: object = {}): Message => ({ id: 'm', role: 'assistant', text: '', at: 0, tools: [{ id: 'run', name: 'Bash', input: {}, output, ...more }] });
const filler = (n: number): Message[] => Array.from({ length: n }, (_, i) => ({ id: String(i), role: 'user', text: '', at: 0 }));

test('the pages are the tabs, the front one first, then what the last commands serve', () => {
  const c = (more: Partial<Conversation>): Conversation => ({ id: 'c', area: 'project', title: '', createdAt: 0, updatedAt: 0, messages: [], ...more }) as unknown as Conversation;
  assert.deepEqual(pagesOf(c({ messages: [said(`Local: ${LOCAL}`), ...filler(39)] }), []), [LOCAL]);
  assert.deepEqual(pagesOf(c({ messages: [said(`Local: ${LOCAL}`), ...filler(40)] }), []), [], 'older than forty messages');
  assert.deepEqual(pagesOf(c({ messages: [said(`Local: ${LOCAL}`, { declined: true }), said(`Local: ${LOCAL}`, { parent: 'x' }), said(`Local: ${LOCAL}`, { name: 'Read' })] }), []), []);
  const both = c({ ...tabs('http://localhost:4321/a#top', 'https://example.org/', 'http://localhost:4321/b'), messages: [said('Local: http://localhost:7000/'), said(`Local: ${LOCAL}`)] });
  assert.deepEqual(pagesOf(both, []), ['http://localhost:4321/a', 'http://localhost:4321/b', 'http://localhost:7000/'], 'one origin is not taken twice from the commands');
  assert.deepEqual(pagesOf(both, ['localhost']), []);
});

const answersIn = (): { dir: string; answers: string; put(name: string, text?: string): void } => {
  const dir = join(fresh(), 'c');
  const answers = join(dir, ANSWER_PICTURES_DIR);
  mkdirSync(answers, { recursive: true });
  return { dir, answers, put: (name, text = '0') => writeFileSync(join(answers, name), text) };
};

test('a record gives back only the names Faber writes, of files that are there', async () => {
  const { dir, answers, put } = answersIn();
  for (const name of ['before-a-1.jpg', 'after-a-1.jpg', 'after-a-2.jpg', 'secret.jpg']) put(name);
  put('pictures-a.json', JSON.stringify([
    { page: 'x', before: 'before-a-1.jpg', after: 'after-a-1.jpg' },
    { page: 'y', before: '../secret.jpg', after: 'after-a-2.jpg' },
    { page: 'z', before: 'before-a-3.jpg', after: null },
  ]));
  put('pictures-empty.json', '[{"page":"x","before":null,"after":null}]');
  put('pictures-bad id.json', '[{"page":"x","before":"before-a-1.jpg","after":null}]');
  assert.deepEqual(await answersPages(dir), { a: [{ page: 1, before: 'before-a-1.jpg', after: 'after-a-1.jpg' }, { page: 2, before: null, after: 'after-a-2.jpg' }] });
  assert.deepEqual(await answersPages(join(answers, 'none')), {});
});

test('a big record is never read, only three pages count, and only the newest answers are looked at', async () => {
  const { dir, answers, put } = answersIn();
  const one = (name: string): object => ({ page: 'x', before: null, after: name });
  put('after-big-1.jpg');
  put('pictures-big.json', JSON.stringify([one('after-big-1.jpg')]) + ' '.repeat(64 * 1024));
  for (let n = 1; n <= 4; n += 1) put(`after-four-${n}.jpg`);
  put('pictures-four.json', JSON.stringify([1, 2, 3, 4].map((n) => one(`after-four-${n}.jpg`))));
  const all = await answersPages(dir);
  assert.deepEqual(Object.keys(all), ['four']);
  assert.equal(all.four?.length, 3);
  utimesSync(join(answers, 'pictures-four.json'), 1, 1);
  for (let n = 0; n < 502; n += 1) {
    put(`after-m${n}-1.jpg`);
    put(`pictures-m${n}.json`, JSON.stringify([one(`after-m${n}-1.jpg`)]));
  }
  const newest = await answersPages(dir);
  assert.equal(Object.keys(newest).length, 500);
  assert.ok(!('four' in newest));
});

test('no link is followed', async (t) => {
  const { dir, answers, put } = answersIn();
  const outside = answersIn();
  outside.put('after-a-1.jpg');
  put('pictures-a.json', '[{"page":"x","before":null,"after":"after-a-1.jpg"}]');
  outside.put('pictures-a.json', '[{"page":"x","before":null,"after":"after-a-1.jpg"}]');
  // A junction needs no right on Windows; a link to a file does.
  const linked = join(fresh(), 'd');
  mkdirSync(linked, { recursive: true });
  symlinkSync(outside.answers, join(linked, ANSWER_PICTURES_DIR), 'junction');
  assert.deepEqual(await answersPages(linked), {});
  try {
    symlinkSync(join(outside.answers, 'after-a-1.jpg'), join(answers, 'after-a-1.jpg'), 'file');
  } catch {
    return t.skip('this account may not make links');
  }
  assert.deepEqual(await answersPages(dir), {});
});
