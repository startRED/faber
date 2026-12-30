// Finding words in saved conversations, and the person's own prompts of the past.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { decode, toWire } from '../../../src/shared/codec/json.ts';
import { conversation as codec } from '../../../src/shared/codec/model.ts';
import { messageSearch } from '../../../src/shared/codec/store.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { isFault } from '../../../src/store/fault.ts';
import { type Hit, STORE_JOBS, type StoreJobs } from '../../../src/store/jobs.ts';
import { promptHistoryOf, recentFiles } from '../../../src/store/prompt_history.ts';
import { type Results, matches, searchOf } from '../../../src/store/search.ts';
import { type SearchMessage, WORD_LIMIT, hasPrefix, normalize, snippet, visible, vocabulary } from '../../../src/store/search_text.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { temporaryFolder } from '../temp.ts';
import { failingDisk, long, said, step } from './support.ts';

const chat = (id: string, texts: readonly (string | Message)[], more: Partial<Conversation> = {}): Conversation => ({
  ...decode(codec, JSON.stringify({ id, title: 'A title', area: 'chat', createdAt: 1, updatedAt: 1, messages: [] })),
  messages: texts.map((t, i) => (typeof t === 'string' ? said(String(i), t, 1) : t)),
  ...more,
});
const answer = (text: string, more: Partial<Message> = {}): Message => said('answer', text, 1, { role: 'assistant', status: 'done', ...more });
const fresh = () => {
  const root = temporaryFolder('search');
  return { root, directory: join(root, 'conversations'), store: openArchive(root) };
};
const ids = ({ hits }: Results): string[] => hits.map((h) => h.conversationId);
const put = (directory: string, c: { id: string }): void => writeFileSync(join(directory, `${c.id}.json`), JSON.stringify(c));

describe('words', () => {
  test('of the person and of the final answer alone, small and without accents', () => {
    const m: SearchMessage = { id: 'm', at: 1, role: 'assistant', text: '🦀 narration. CAFÉ com açúcar', status: 'done', activityEnd: '🦀 narration. '.length };
    assert.equal(normalize(visible(m)), 'cafe com acucar');
    assert.deepEqual(snippet(visible(m), ['cafe', 'acucar']), { snippet: 'CAFÉ com açúcar', highlights: [{ start: 0, end: 4 }, { start: 9, end: 15 }] });
    assert.equal(visible({ ...m, status: 'streaming' }), '');
    assert.notEqual(visible({ ...m, status: 'streaming', finishedAt: 2 }), '');
    assert.equal(visible({ ...m, wake: { why: 'wake.keepGoing' } }), '');
    assert.equal(visible({ ...m, activityEnd: 1 }), ' narration. CAFÉ com açúcar', 'a place inside a character');
    assert.equal(visible({ ...m, activityEnd: 1000 }), '');
    assert.equal(normalize('AÇÃO ÜBER déjà ΟΔΟΣ'), 'acao uber deja οδοσ');
  });

  test('match a note as they match a message', () => {
    assert.ok(matches('Ação: usar o Postgres', 'acao POSTG'));
    for (const [text, query] of [['Ação: usar o Postgres', 'acao mysql'], ['Postgres', 'stgres'], ['Postgres', ' ']] as const) assert.ok(!matches(text, query));
  });

  test('are kept sorted, once and within a limit that does not depend on their order', () => {
    const of = (text: string) => {
      const v = vocabulary();
      v.add(text);
      return v.done();
    };
    assert.deepEqual(of(`Café café,99 a ${'b'.repeat(32)} ${'c'.repeat(33)} end`), { words: `99\n${'b'.repeat(32)}\ncafe\nend`, complete: true });
    const all = Array.from({ length: WORD_LIMIT + 10 }, (_, i) => `word${String(i).padStart(5, '0')}`);
    const forward = of(all.join(' '));
    assert.deepEqual(forward, of(all.toReversed().join(' ')));
    assert.equal(forward.complete, false);
    assert.equal(forward.words.split('\n').length, WORD_LIMIT);
  });

  test('are found by their start as a look at each of them would', () => {
    const words = ['12', 'abc', 'abcd', 'az', 'cafe', 'café', 'end', 'über', '世界', '世界中', '中文'].sort();
    for (const token of [...words, '', '00', 'bb', 'z', 'é', '文', '𐀀']) {
      for (let end = 0; end <= token.length; end++) {
        const prefix = token.slice(0, end);
        assert.equal(hasPrefix(words.join('\n'), prefix), words.some((w) => w.startsWith(prefix)), prefix);
      }
    }
    assert.ok(!hasPrefix('', 'abc'));
  });

  test('are shown in a short piece that never cuts a character, each marked', () => {
    const found = snippet(`${'before '.repeat(20)}🦀 Café cafe\u0301 CAFÉ ${'after '.repeat(20)}`, ['cafe'])!;
    assert.ok([...found.snippet].length <= 82 && found.snippet.isWellFormed());
    assert.equal(found.highlights.length, 3);
    for (const { start, end } of found.highlights) assert.equal(normalize(found.snippet.slice(start, end)).trim(), 'cafe');
    assert.ok(found.snippet.startsWith('…') && found.snippet.endsWith('…'));
    assert.equal(snippet('one word', ['one', 'absent']), undefined);
    // A word the edge of the piece cuts is not marked as if it began there.
    const cut = snippet(`xx${'needle'.repeat(3)}${'🦀'.repeat(20)} needle`, ['needle'])!;
    assert.equal(cut.highlights.length, 1);
    assert.ok(cut.snippet.endsWith('needle') && cut.highlights[0]!.end === cut.snippet.length);
  });
});

describe('a search', () => {
  const rayleigh = 'Air scatters light. This is Rayleigh scattering: shorter wavelengths scatter more.';

  test('finds a word in the middle of a long answer of its area, before and after the index is ready', async () => {
    for (const area of ['chat', 'project'] as const) {
      const { root, store: first } = fresh();
      await first.saveChecked(chat('physics', ['Why is the sky blue?', answer(`${'earlier words '.repeat(5000)}${rayleigh}${' later words'.repeat(5000)}`), ...Array.from({ length: 200 }, () => 'A newer message. '.repeat(100))], { area, title: 'Physics' }));
      const { search } = openArchive(root);
      assert.equal((await search.query('Rayleigh', area)).ready, false);
      await search.start();
      const { ready, hits } = await search.query('RAYLEI,wavel', area);
      assert.ok(ready);
      assert.deepEqual([hits.length, hits[0]!.conversationId, hits[0]!.messageIndex, hits[0]!.title, hits[0]!.area], [1, 'physics', 1, 'Physics', area]);
      assert.ok(hits[0]!.snippet.includes('wavelengths') && hits[0]!.highlights.length);
      assert.deepEqual(ids(await search.query('Rayleigh missingword', area)), []);
      assert.deepEqual(ids(await search.query('Rayleigh', area === 'chat' ? 'project' : 'chat')), []);
    }
  });

  test('finds a word in a part of a long conversation', async () => {
    const { root, store } = fresh();
    const c = long(9, { area: 'chat' });
    c.messages[1]!.text += ' needle here';
    await store.saveChecked(c);
    const { search } = openArchive(root);
    await search.start();
    const { hits } = await search.query('needle', 'chat');
    assert.deepEqual(hits.map((h) => h.messageIndex), [1]);
  });

  test('follows a save, a removal and a file that someone else removed', async () => {
    const { directory, store } = fresh();
    const c = chat('c', ['Why?', answer(rayleigh)]);
    await store.saveChecked(c);
    await store.search.start();
    c.messages[1]!.text = 'The corrected answer mentions café and açúcar.';
    c.title = 'Renamed';
    await store.saveChecked(c);
    // Before its words are read again, and after.
    for (const wait of [false, true]) {
      if (wait) await store.search.settled();
      assert.deepEqual(ids(await store.search.query('Rayleigh', 'chat')), []);
      assert.equal((await store.search.query('CAFE acucar', 'chat')).hits[0]!.title, 'Renamed');
    }
    await store.removeChecked('c');
    assert.deepEqual(ids(await store.search.query('cafe', 'chat')), []);
    await store.saveChecked(chat('other', ['needle']));
    await store.search.settled();
    rmSync(join(directory, 'other.json'));
    assert.deepEqual(ids(await store.search.query('needle', 'chat')), []);
  });

  test('never looks at steps, thinking, attachments or narration, and passes a damaged file', async () => {
    const { directory, store } = fresh();
    const hidden = answer('hiddennarration. Final visible words.', { activityEnd: 'hiddennarration. '.length, thinking: 'hiddenthinking', attachments: ['hiddenattachment.txt'], tools: [step('t', { input: { command: 'hiddeninput' }, output: 'hiddentool' })] });
    await store.saveChecked(chat('c', ['Question', hidden]));
    writeFileSync(join(directory, 'broken.json'), '{');
    await store.search.start();
    for (const word of ['hiddennarration', 'hiddenthinking', 'hiddenattachment', 'hiddentool', 'hiddeninput']) assert.deepEqual(ids(await store.search.query(word, 'chat')), [], word);
    assert.deepEqual(ids(await store.search.query('visible words', 'chat')), ['c']);
  });

  test('wants every word in one message and gives thirty conversations, the newest first', async () => {
    const { directory, store } = fresh();
    await store.saveChecked(chat('split', ['café', 'words']));
    assert.deepEqual(ids(await store.search.query('cafe words', 'chat')), []);
    await store.saveChecked(chat('prefix', ['decafewords', 'CAFÉ, wordsmith', 'café words']));
    const { hits } = await store.search.query('CAFE,word', 'chat');
    assert.deepEqual(hits.map((h) => [h.messageIndex, h.snippet]), [[1, 'CAFÉ, wordsmith']]);
    assert.deepEqual(ids(await store.search.query('afe', 'chat')), []);
    for (let i = 0; i < 60; i++) {
      await store.saveChecked(chat(`many-${i}`, ['needle', 'needle'], { updatedAt: i }));
      // One that no longer matches must not use up a place.
      if (i >= 50) put(directory, chat(`many-${i}`, ['edited']));
    }
    const found = await store.search.query('needle', 'chat');
    assert.deepEqual(ids(found), Array.from({ length: 30 }, (_, i) => `many-${49 - i}`));
    assert.ok(found.hits.every((h) => h.messageIndex === 0));
    assert.deepEqual(ids(await store.search.query('  ', 'chat')), []);
  });

  test('leaves a temporary conversation out, also one that was not when it was read', async () => {
    const { store } = fresh();
    const secret = chat('private', ['secretword']);
    await store.saveChecked(secret);
    await store.saveChecked(chat('ordinary', ['publicword']));
    await store.search.start();
    assert.deepEqual(ids(await store.search.query('secretword', 'chat')), ['private']);
    secret.temporary = true;
    await store.saveChecked(secret);
    assert.deepEqual(ids(await store.search.query('secretword', 'chat')), []);
    assert.deepEqual(ids(await store.search.query('publicword', 'chat')), ['ordinary']);
    assert.deepEqual(await store.search.promptHistory('private', 'chat'), ['publicword']);
  });

  test('stops before the next file when it is not wanted any more', async () => {
    const { directory, store } = fresh();
    for (const id of ['a', 'b']) await store.saveChecked(chat(id, ['needle']));
    const cancel = new AbortController();
    let opened = 0;
    const jobs: StoreJobs = { ...STORE_JOBS, hitIn: (...asked) => (opened++, cancel.abort(), STORE_JOBS.hitIn(...asked)) };
    const search = searchOf(directory, jobs);
    await search.start();
    assert.equal((await search.query('needle', 'chat', cancel.signal)).hits.length, 1);
    assert.equal(opened, 1);
    assert.deepEqual(ids(await search.query('needle', 'chat', cancel.signal)), []);
  });

  test('says it cannot read when the folder cannot be read', async () => {
    const search = searchOf(join(temporaryFolder('search'), 'absent'), STORE_JOBS);
    await search.start();
    await assert.rejects(search.query('word', 'chat'), (e) => isFault(e, 'read'));
  });
});

describe('the index', () => {
  test('believes a save or a removal during the first reading over the older file it read', async () => {
    const { directory, store } = fresh();
    for (const id of ['updated', 'removed']) await store.saveChecked(chat(id, ['old']));
    let during = true;
    const search = searchOf(directory, {
      ...STORE_JOBS,
      async wordsOf(folder, id) {
        const words = await STORE_JOBS.wordsOf(folder, id);
        if (during && id === 'updated') {
          const newer = chat('updated', ['new']);
          put(directory, newer);
          search.saved(newer, false);
          search.removed('removed');
          during = false;
        }
        return words;
      },
    });
    await search.start();
    await search.settled();
    assert.deepEqual(ids(await search.query('new', 'chat')), ['updated']);
    assert.deepEqual(ids(await search.query('old', 'chat')), []);
  });

  test('keeps the words between starts, reads again only what changed, and forgets a deleted conversation', async () => {
    const { root, directory, store } = fresh();
    for (const id of ['same', 'changed', 'gone', 'broken']) await store.saveChecked(chat(id, [`${id}word`]));
    await store.saveChecked(chat('private', ['privateword'], { temporary: true }));
    const same = join(directory, 'same.json');
    utimesSync(same, 1000, 1000);
    await searchOf(directory, STORE_JOBS).start();
    const folder = join(root, 'search-words');
    assert.deepEqual(readdirSync(folder).sort(), ['broken.txt', 'changed.txt', 'gone.txt', 'same.txt'], 'nothing of a temporary one');

    // `same` cannot be read any more, under the length and time it had: only its kept words can answer.
    await store.saveChecked(chat('changed', ['another subject altogether']));
    writeFileSync(join(folder, 'broken.txt'), readFileSync(join(folder, 'broken.txt'), 'utf8').slice(0, -3));
    writeFileSync(same, ' '.repeat(statSync(same).size));
    utimesSync(same, 1000, 1000);
    rmSync(join(directory, 'gone.json'));
    const next = searchOf(directory, { ...STORE_JOBS, hitIn: async (_folder, id) => ({ conversationId: id, updatedAt: 0 }) as Hit });
    await next.start();
    assert.deepEqual(ids(await next.query('sameword', 'chat')), ['same'], 'read from the kept words');
    assert.deepEqual(ids(await next.query('changedword', 'chat')), []);
    assert.deepEqual(ids(await next.query('altogether', 'chat')), ['changed']);
    assert.deepEqual(ids(await next.query('brokenword', 'chat')), ['broken'], 'a file cut short is made again');
    assert.deepEqual(readdirSync(folder).sort(), ['broken.txt', 'changed.txt', 'same.txt']);
    next.removed('same');
    for (let i = 0; i < 200 && existsSync(join(folder, 'same.txt')); i++) await new Promise((done) => setTimeout(done, 5));
    assert.equal(existsSync(join(folder, 'same.txt')), false);
  });

  test('the words of a conversation deleted while they are kept do not come back', async (t) => {
    const { root, directory, store } = fresh();
    await store.saveChecked(chat('gone', ['goneword']));
    const { rename } = fsp;
    t.mock.method(fsp, 'rename', async (from: string, to: string) => {
      rmSync(join(directory, 'gone.json'));
      await rename(from, to);
    });
    syncBuiltinESMExports();
    try {
      await STORE_JOBS.wordsOf(directory, 'gone');
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(existsSync(join(directory, 'gone.json')), false, 'it was deleted in between');
    assert.deepEqual(readdirSync(join(root, 'search-words')), []);
  });

  test('a link in the place of the kept words is not cleaned', async () => {
    const { root, directory } = fresh();
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, 'notes.txt'), 'mine');
    symlinkSync(elsewhere, join(root, 'search-words'), 'junction');
    await searchOf(directory, STORE_JOBS).start();
    assert.deepEqual(readdirSync(elsewhere), ['notes.txt']);
  });

  test('reads the words of a conversation once it is quiet, and searches its file until then', async () => {
    const { directory, store } = fresh();
    const c = chat('c', ['before']);
    await store.saveChecked(c);
    let read = 0;
    const heard = Promise.withResolvers<void>();
    const search = searchOf(directory, { ...STORE_JOBS, wordsOf: (...asked) => (read++, read > 1 && heard.resolve(), STORE_JOBS.wordsOf(...asked)) }, 1000);
    await search.start();
    c.messages[0]!.text = 'latest';
    await store.saveChecked(c);
    for (let i = 0; i < 8; i++) {
      search.saved(c, false);
      await new Promise((done) => setTimeout(done, 5));
    }
    assert.equal(read, 1, 'no reading while it is being saved');
    assert.deepEqual(ids(await search.query('latest', 'chat')), ['c']);
    // The index's own timer never keeps the process up.
    const up = setTimeout(() => heard.reject(new Error('its words were never read')), 10_000);
    await heard.promise;
    clearTimeout(up);
    search.stop();
    await search.settled();
  });

  test('one saved while another waited is read when its own time is over', async (t) => {
    const { directory, store } = fresh();
    const [first, second] = [chat('first', ['one']), chat('second', ['two'])];
    for (const c of [first, second]) await store.saveChecked(c);
    const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
    const heard = Promise.withResolvers<void>();
    let read = 0;
    const search = searchOf(directory, { ...STORE_JOBS, wordsOf: (...asked) => (++read === 4 && heard.resolve(), STORE_JOBS.wordsOf(...asked)) }, 1000);
    await search.start();
    const waits = t.mock.method(globalThis, 'setTimeout');
    search.saved(first, false);
    await pause(400);
    search.saved(second, false);
    const up = setTimeout(() => heard.reject(new Error('they were never read')), 10_000);
    await heard.promise;
    clearTimeout(up);
    const asked = waits.mock.calls.map(({ arguments: [, ms] }) => ms!).filter((ms) => ms !== 400 && ms !== 10_000);
    // A slow disk may use up the rest of the second one's time: it is then read with no wait at all.
    assert.ok(asked.length >= 1 && asked.slice(1).every((ms) => ms <= 700), `waited ${asked.join(', ')} ms`);
    search.stop();
    await search.settled();
  });

  test('reads a conversation saved many times over once, and a failed save changes nothing', async () => {
    const { root, directory, store } = fresh();
    let read = 0;
    const search = searchOf(directory, { ...STORE_JOBS, wordsOf: (...asked) => (read++, STORE_JOBS.wordsOf(...asked)) });
    await search.start();
    const c = chat('c', ['latest']);
    await store.saveChecked(c);
    for (let i = 0; i < 10; i++) search.saved(c, false);
    await search.settled();
    assert.ok(read <= 2, `${read} readings`);
    assert.deepEqual(ids(await search.query('latest', 'chat')), ['c']);
    const failing = openArchive(root, { disk: failingDisk(1, 'ENOSPC', true) });
    await failing.search.start();
    c.messages[0]!.text = 'never saved';
    await assert.rejects(failing.saveChecked(c));
    assert.deepEqual(ids(await failing.search.query('latest', 'chat')), ['c']);
  });

  test('gives up the words of the oldest when they are too many, and finds them in the files', async () => {
    const { directory, store } = fresh();
    for (let i = 0; i < 28; i++) {
      const words = Array.from({ length: WORD_LIMIT }, (_, w) => `word${String(i).padStart(8, '0')}${String(w).padStart(20, '0')}`);
      put(directory, chat(`diverse-${i}`, [words.join(' ')], { updatedAt: i }));
    }
    let opened: string[] = [];
    const search = searchOf(directory, { ...STORE_JOBS, hitIn: (folder, id, asked) => (opened.push(id), STORE_JOBS.hitIn(folder, id, asked)) });
    await search.start();
    assert.deepEqual(ids(await search.query('word00000000', 'chat')), ['diverse-0']);
    assert.ok(!opened.includes('diverse-27') && opened.length < 6, `opened ${opened}`);
    opened = [];
    const overflow = Array.from({ length: WORD_LIMIT + 10 }, (_, i) => `token${String(i).padStart(5, '0')}`);
    await store.saveChecked(chat('overflow', [overflow.join(' ')]));
    search.saved(chat('overflow', []), false);
    await search.settled();
    assert.deepEqual(ids(await search.query('token20009', 'chat')), ['overflow']);
  });
});

describe('the search of a project’s agent', () => {
  const mine = (id: string, texts: readonly (string | Message)[], updatedAt: number, more: Partial<Conversation> = {}): Conversation => chat(id, texts, { area: 'project', projectId: 'a', updatedAt, ...more });

  test('sees that project’s other conversations alone, the newest first, up to its limit', async () => {
    const { store } = fresh();
    const { projectId: _, ...loose } = mine('loose', ['zebra without a project'], 8);
    for (const c of [
      mine('asking', ['zebra now'], 9),
      ...[0, 1, 2, 3].map((i) => mine(`mine-${i}`, ['A zebra here'], 1 + i)),
      mine('archived', ['zebra long ago'], 0, { archivedAt: 5 }),
      mine('theirs', ['zebra elsewhere'], 7, { projectId: 'b' }),
      chat('chat', ['zebra chatter'], { updatedAt: 8 }),
      loose,
      mine('here', ['zebra on this PC', answer('Done', { vendor: 'local' })], 9),
    ]) {
      await store.saveChecked(c);
    }
    const asked = (project: string, limit: number): Promise<Results> => store.search.queryProject('zebra', project, 'asking', limit);
    const all = await asked('a', 10);
    assert.deepEqual(ids(all), ['mine-3', 'mine-2', 'mine-1', 'mine-0', 'archived']);
    assert.deepEqual(ids(await asked('a', 2)), ['mine-3', 'mine-2']);
    assert.deepEqual(ids(await asked('a', 0)), []);
    assert.deepEqual(ids(await asked('b', 10)), ['theirs']);
    assert.deepEqual(ids(await asked('none', 10)), []);
    const last = all.hits.at(-1)!;
    assert.deepEqual([last.archived, last.byPerson, last.updatedAt, all.hits[0]!.archived], [true, true, 0, false]);
    assert.equal((await store.search.query('zebra', 'project')).hits.length, 9, 'the person’s own search sees them all');
    const [shown] = (toWire(messageSearch, all) as { hits: object[] }).hits;
    assert.deepEqual(Object.keys(shown!).sort(), ['area', 'conversationId', 'highlights', 'messageIndex', 'snippet', 'title']);
  });

  test('gives the closest when few hold every word, the most telling words first', async () => {
    const { store } = fresh();
    const none = Array.from({ length: 6 }, (_, i) => mine(`other-${i}`, [`uma conversa sobre a tela ${i}`], 20 + i));
    for (const c of [
      ...none,
      mine('best', ['oi', `${'antes '.repeat(60)}as cópias atrasadas da base`], 2),
      mine('spread', ['uma cópia nova', 'chegou atrasado'], 3),
      mine('one', ['a base da tela'], 4),
      mine('theirs', ['cópia atrasada base antiga'], 9, { projectId: 'b' }),
      mine('here', ['cópia atrasada', answer('feito', { vendor: 'local' })], 9),
    ]) {
      await store.saveChecked(c);
    }
    await store.search.start();
    await store.search.settled();
    const ask = (words: string): Promise<Results> => store.search.queryProject(words, 'a', 'asking', 12);
    const { hits, near = [] } = await ask('cópia atrasada da base antiga');
    assert.deepEqual([hits, near.map((h) => h.conversationId)], [[], ['best', 'spread']]);
    assert.deepEqual([near[0]!.messageIndex, near[0]!.snippet.includes('atrasadas')], [1, true]);
    assert.deepEqual((await ask('conversa tela')).near, undefined, 'enough hold them all');
    assert.deepEqual((await ask('zebra listrada')).near, []);
    assert.equal((await store.search.query('cópia atrasada base antiga', 'project')).near, undefined, 'the person’s own search stays exact');
  });

  test('says which words are the person’s: not an answer’s, nor the brief of another agent', async () => {
    const { store } = fresh();
    await store.saveChecked(mine('answered', ['a question', answer('the zebra answer', { tools: [step('t', { output: 'zebra with toolonly' })] })], 4));
    await store.saveChecked(mine('started', ['zebra brief'], 3, { startedBy: 'parent' }));
    await store.saveChecked(mine('later', ['the brief', 'then a zebra'], 2, { startedBy: 'parent' }));
    await store.saveChecked(mine('own', ['zebra question', 'a later zebra'], 1));
    const { hits } = await store.search.queryProject('zebra', 'a', '', 5);
    assert.deepEqual(hits.map((h) => [h.conversationId, h.messageIndex, h.byPerson]), [['answered', 1, false], ['started', 0, false], ['later', 1, true], ['own', 0, true]]);
    assert.deepEqual(ids(await store.search.queryProject('toolonly', 'a', '', 5)), []);
  });
});

describe('the prompts of the past', () => {
  const at = (text: string, when: number): Message => said(`m${when}`, text, when);

  test('come from the open conversation and then from the newest of the same area and project', async () => {
    for (const area of ['chat', 'project'] as const) {
      const { root, store } = fresh();
      const project = area === 'project' ? { projectId: 'one' } : {};
      const save = (id: string, messages: Message[], more: Partial<Conversation> = {}): Promise<void> => store.saveChecked(chat(id, messages, { area, ...project, updatedAt: messages.at(-1)!.at, ...more }));
      await save('open', [at('own older', 1), at('own newest', 2)]);
      await save('recent', [at('other older', 20), at('other newest', 90)]);
      await save('middle', [at('other middle', 50)]);
      await save('wrong-area', [at('wrong area', 100)], { area: area === 'chat' ? 'project' : 'chat' });
      if (area === 'project') await save('wrong-project', [at('wrong project', 100)], { projectId: 'two' });
      ['open', 'middle', 'recent'].forEach((id, i) => utimesSync(join(root, 'conversations', `${id}.json`), i + 1, i + 1));
      const reopened = openArchive(root);
      for (const ready of [false, true]) {
        if (ready) await reopened.search.start();
        const read = (id?: string): Promise<string[]> => reopened.search.promptHistory(id, area, project.projectId);
        assert.deepEqual(await read('open'), ['own newest', 'own older', 'other newest', 'other older', 'other middle'], `ready ${ready}`);
        assert.deepEqual(await read(), ['other newest', 'other older', 'other middle', 'own newest', 'own older'], `ready ${ready}`);
      }
    }
  });

  test('are the person’s own words as typed, whatever else a file holds', async () => {
    const { directory, store } = fresh();
    writeFileSync(join(directory, 'broken.json'), '{');
    writeFileSync(
      join(directory, 'open.json'),
      JSON.stringify({
        id: 'open', area: 'chat', asides: [{ question: 'side question', answer: 'side answer' }],
        messages: [
          { role: 'user', text: '  keep these spaces\n', at: 1, attachments: { ignored: 'attachment' } },
          { role: 'user', text: 'keep going', at: 2, wake: { why: 'wake.keepGoing' } },
          { role: 'assistant', text: { ignored: 'reply' } },
          { role: 'user', text: '  ', at: 4 },
        ],
      }),
    );
    assert.deepEqual(await store.search.promptHistory('open', 'chat'), ['  keep these spaces\n']);
    rmSync(join(directory, 'open.json'));
    assert.deepEqual(await store.search.promptHistory('open', 'chat'), []);
  });

  test('come once each, the newest copy, two hundred at most', async () => {
    const { store } = fresh();
    await store.saveChecked(chat('open', [at('repeated', 1), at('repeated', 2)]));
    await store.saveChecked(chat('other', [...Array.from({ length: 250 }, (_, i) => at(`other ${i}`, i + 10)), ...Array.from({ length: 250 }, (_, i) => at('repeated', i + 1000))]));
    const history = await store.search.promptHistory('open', 'chat');
    assert.deepEqual([history.length, history[0], history[1], history[199]], [200, 'repeated', 'other 249', 'other 51']);
  });

  test('take two megabytes at most, pass a file that is too long and nothing when cancelled', async () => {
    const { directory, store } = fresh();
    await store.saveChecked(chat('oversized', ['must not be read'], { updatedAt: 100 }));
    appendFileSync(join(directory, 'oversized.json'), ' '.repeat(17 << 20));
    await store.saveChecked(chat('valid', ['kept'], { updatedAt: 10 }));
    assert.deepEqual(await store.search.promptHistory(undefined, 'chat'), ['kept']);
    assert.deepEqual(await store.search.promptHistory(undefined, 'chat', undefined, AbortSignal.abort()), []);
    await store.saveChecked(chat('large', ['a', 'b', 'c'].map((c, i) => at(c.repeat(1 << 20), i)), { updatedAt: 200 }));
    assert.deepEqual((await store.search.promptHistory('large', 'chat')).map((t) => [t[0], t.length]), [['c', 1 << 20], ['b', 1 << 20]]);
  });

  test('of a long conversation come from its newest parts that fit', async () => {
    const { store } = fresh();
    const c = long(40, { area: 'chat' });
    c.messages.forEach((m, i) => i % 3 && Object.assign(m, { role: 'assistant' }));
    c.messages.forEach((m, i) => i % 3 || (m.text = `prompt ${i}`));
    await store.saveChecked(c);
    const history = await store.search.promptHistory('long', 'chat');
    assert.equal(history[0], 'prompt 39');
    assert.ok(history.length > 5 && history.length < 13, `${history}`);
  });

  test('ask the scope of the first bytes, wherever an older file has it, and stop at the limit', async () => {
    const directory = join(temporaryFolder('search'), 'c');
    mkdirSync(directory);
    const file = (id: string, text: string): void => writeFileSync(join(directory, `${id}.json`), text);
    const filler = ' '.repeat(1 << 20);
    file('foreign', `{"id":"foreign","area":"project","projectId":"other","messages":[${filler}]}`);
    const asked = { area: 'project', projectId: 'wanted', budget: 64 << 20 } as const;
    assert.ok((await STORE_JOBS.promptsOf(directory, 'foreign', asked)).read <= 8192);
    file('late', `{"messages":[{"role":"user","text":"found","at":1}],"area":"project","id":"late","projectId":"wanted"}`);
    assert.deepEqual((await STORE_JOBS.promptsOf(directory, 'late', asked)).prompts, ['found']);
    file('none', `{"messages":[{"role":"user","text":"no project","at":1}],"area":"project","id":"none"}`);
    assert.deepEqual((await STORE_JOBS.promptsOf(directory, 'none', { area: 'project', budget: 64 << 20 })).prompts, ['no project']);
    assert.deepEqual((await STORE_JOBS.promptsOf(directory, 'none', { ...asked, budget: 10 })).read, 0);
    file('full', JSON.stringify({ id: 'full', area: 'chat', messages: Array.from({ length: 200 }, (_, n) => ({ role: 'user', text: `prompt ${n}`, at: n })) }));
    const opened: string[] = [];
    const jobs = { promptsOf: (...of: Parameters<StoreJobs['promptsOf']>) => (opened.push(of[1]), STORE_JOBS.promptsOf(...of)) };
    assert.equal((await promptHistoryOf(directory, jobs, ['full', 'late'], 'chat')).length, 200);
    assert.deepEqual(opened, ['full'], 'an older one is not opened once there are enough');
    assert.deepEqual((await recentFiles(directory, 'none'))[0], 'none');
  });
});
