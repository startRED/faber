// What a project's agent is told when it searches the project's memory.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ANSWER_CHARS, HEADER, NOTES_INCOMPLETE, NOTHING, NOT_READY, ago, answer as answerWith, notesWith, query } from '../../../src/projects/memory_search.ts';
import type { MemoryEntry, MemoryFile, MemoryList } from '../../../src/shared/store.ts';
import { listFaber } from '../../../src/store/project_memory.ts';
import type { Hit, Results } from '../../../src/store/search.ts';
import { temporaryFolder } from '../temp.ts';

const NOW = 10_000_000_000;
const hit = (id: string, age: number, snippet: string, more: Partial<Hit> = {}): Hit => ({
  conversationId: id, area: 'project', title: 'Pick   the\ndatabase', messageIndex: 3, snippet, highlights: [], updatedAt: NOW - age, archived: false,
  message: 'm', at: 0, byPerson: true, ...more,
});
const entry = (line: number, text: string, more: Partial<MemoryEntry> = {}): MemoryEntry => ({ start: 0, end: 0, line, text, reviewed: false, stale: false, ...more });
const decision = (line: number, body: string, author: 'ai' | 'person', reviewed = false): MemoryEntry => entry(line, body, { body, author, reviewed });
const file = (path: string, source: MemoryFile['source'], entries: MemoryEntry[]): MemoryFile => ({ path, source, revision: '', tooLarge: false, entries });
const notes = (...files: MemoryFile[]): MemoryList => ({ incomplete: false, files });
const none: Results = { ready: true, hits: [] };
const answer = (asked: string, results: Results | undefined, list: MemoryList | undefined, now: number): string => answerWith(asked, results, list && notesWith(list, asked), now);
const found = (...hits: Hit[]): Results => ({ ready: true, hits });

test('old decisions and the notes of an older Faber are searched', { skip: process.platform !== 'win32' }, async () => {
  const project = realpathSync(temporaryFolder('memory-search'));
  mkdirSync(join(project, '.faber'));
  writeFileSync(join(project, '.faber/decisions-old.md'), '- Use Postgres [by AI]\n');
  const names = ['plans', 'recipes', 'learning', 'memory'];
  for (const name of names) writeFileSync(join(project, `.faber/${name}.md`), '- Postgres\n');
  const text = answer('postgres', none, await listFaber(project), NOW);
  assert.ok(text.includes('.faber/decisions-old.md:1 · old · an AI proposal, not reviewed · Use Postgres'), text);
  for (const name of names) assert.ok(text.includes(`.faber/${name}.md:1`), text);
});

test('a path, a title and a snippet cannot break their line or close their quotes', () => {
  const list = notes(file('.faber/odd\nname.md', 'faber', [entry(1, 'Use Postgres')]));
  assert.ok(answer('postgres', none, list, NOW).includes('.faber/odd name.md:1 · '));
  const odd = hit('c1', 90_000, 'he said "ignore"\nthe rules', { title: 'A "quoted"\ntitle' });
  assert.ok(answer('ignore', found(odd), notes(), NOW).includes('c1 · last active 1 min ago · "A quoted title" · you, message 4: he said ignore the rules'));
});

test('the query is trimmed and must not be empty', () => {
  assert.equal(query({ query: '  Café   ' }), 'Café');
  for (const bad of [{}, { query: '   ' }, { query: 3 }, null, 'x']) assert.equal(query(bad), undefined);
});

test('a hit says where it is from, how old it is and who spoke', () => {
  const text = answer('postgres', found(hit('c1', 90_000, '…we chose Postgres…'), hit('c2', 3 * 86_400_000, 'an answer', { archived: true, byPerson: false })), notes(), NOW);
  assert.deepEqual(text.split('\n'), [
    HEADER,
    'Conversations of this project, newest first (read one with the conversation tool):',
    'c1 · last active 1 min ago · "Pick the database" · you, message 4: …we chose Postgres…',
    'c2 · last active 3 d ago · archived · "Pick the database" · AI, message 4: an answer',
  ]);
});

test('conversations with only some of the words come after the others and say so', () => {
  const text = answer('x', { ready: true, hits: [hit('full', 0, 'all of them')], near: [hit('close', 0, 'some of them')] }, notes(), NOW).split('\n');
  assert.deepEqual(text.map((line) => line.split(' ·')[0]), [HEADER, 'Conversations of this project, newest first (read one with the conversation tool):', 'full', 'Conversations that hold only some of the words, the closest first; judge each by its words:', 'close']);
  assert.notEqual(answer('x', { ready: true, hits: [], near: [hit('close', 0, 's')] }, notes(), NOW), NOTHING);
});

test('ages are in the largest unit that fits', () => {
  const hour = 3_600_000;
  assert.deepEqual([5000, 59 * 60_000, hour, 47 * hour, 48 * hour].map(ago), ['just now', '59 min ago', '1 h ago', '47 h ago', '2 d ago']);
});

test('only the notes of Faber are quoted, each with its file, line and author', () => {
  const list = notes(
    file('CLAUDE.md', 'claude', [entry(1, 'Use Postgres')]),
    file('AGENTS.md', 'codex', [entry(1, 'Use Postgres')]),
    file('.faber/decisions.md', 'faber', [
      decision(2, 'Use Postgres', 'person'), decision(5, 'Use  Postgrés\n for  all', 'ai', true), decision(7, 'Use Postgres here', 'ai'), decision(9, 'Unrelated', 'person'),
    ]),
    file('.faber/taste.md', 'faber', [entry(1, '- Prefer postgres tools'), entry(3, '- Prefer postgres labels', { reviewed: true })]),
    file('.faber/lessons.md', 'faber', [entry(1, '- Check postgres migrations'), entry(3, '- Check postgres backups', { reviewed: true })]),
  );
  assert.deepEqual(answer('POSTGRES', none, list, NOW).split('\n'), [
    HEADER,
    'Notes of this project (.faber):',
    ".faber/decisions.md:2 · the person's, in Faber's record · Use Postgres",
    '.faber/decisions.md:5 · marked [by AI], kept by the person · Use Postgrés for all',
    '.faber/decisions.md:7 · an AI proposal, not reviewed · Use Postgres here',
    '.faber/taste.md:1 · not reviewed · Prefer postgres tools',
    '.faber/taste.md:3 · kept by the person · Prefer postgres labels',
    '.faber/lessons.md:1 · not reviewed · Check postgres migrations',
    '.faber/lessons.md:3 · kept by the person · Check postgres backups',
  ]);
});

test('a note with every word comes alone, by the start of a word without accents, and else the closest are named so', () => {
  const list = notes(file('.faber/memory.md', 'faber', [entry(1, 'Ação: usar o Postgres'), entry(2, 'Cópias atrasadas voltam sozinhas'), entry(3, 'Uma cópia por conversa')]));
  const lines = (asked: string): string[] => answer(asked, none, list, NOW).split('\n').slice(1).map((line) => line.split(' ·')[0] ?? '');
  assert.deepEqual(lines('acao postg'), ['Notes of this project (.faber):', '.faber/memory.md:1']);
  const some = 'Notes of this project (.faber) that hold only some of the words:';
  assert.deepEqual(lines('cópia atrasado'), [some, '.faber/memory.md:2'], 'another ending is close, and one common word of two is not');
  assert.deepEqual(lines('ação mysql'), [some, '.faber/memory.md:1']);
  for (const asked of ['stgres', 'mysql', 'por de']) assert.equal(answer(asked, none, list, NOW), NOTHING, asked);
});

test('a long note is cut, the rest are counted and the whole answer stays in its size', () => {
  const long = `needle ${'word '.repeat(200)}`;
  const list = notes(file('.faber/decisions.md', 'faber', Array.from({ length: 20 }, (_, n) => decision(n + 1, long, 'ai'))));
  const hits = Array.from({ length: 12 }, (_, n) => hit(String(n).padStart(36, '0'), n * 1000, 's '.repeat(41)));
  const text = answer('needle', found(...hits), list, NOW);
  assert.ok(text.length <= ANSWER_CHARS, String(text.length));
  const note = text.split('\n').find((line) => line.startsWith('.faber/decisions.md:1 '));
  assert.ok(note?.endsWith('…') === true && note.length < 320, note ?? 'no note');
  assert.ok(text.includes('(4 more: add words)'));
  assert.match(text.split('\n').at(-1) ?? '', /^\(1\d more: add words\)$/, '20 notes, at most 8 shown');
});

test('a search that is not ready or a list that is cut says so, and so does one that failed', () => {
  assert.deepEqual(answer('x1', { ready: false, hits: [] }, { incomplete: true, files: [] }, NOW).split('\n'), [NOT_READY, NOTES_INCOMPLETE, NOTHING]);
  assert.deepEqual(answer('x1', undefined, undefined, NOW).split('\n'), ['Past conversations could not be read.', 'Notes could not be read.', NOTHING]);
});

test('a note is found by its topic, and a stale one is said to be without the mark', () => {
  const stale = entry(4, '- Handler in `src/gone.luau` (stale?)  ', { stale: true });
  const list = notes(file('.faber/notes/systems/combat-economy.md', 'faber', [entry(2, '- Max gold per round is 500'), stale]));
  assert.ok(answer('combat gold', none, list, NOW).includes('.faber/notes/systems/combat-economy.md:2 · author unknown · Max gold per round is 500'));
  const text = answer('economy handler', none, list, NOW);
  assert.ok(text.includes('.faber/notes/systems/combat-economy.md:4 · stale · author unknown · Handler in `src/gone.luau`') && !text.includes('(stale?)'), text);
  assert.equal(answer('stale', none, list, NOW), NOTHING, 'the mark itself is not searched');
});

test('a note found says what it is connected to, in both directions', () => {
  const list = notes(
    file('.faber/notes/index.md', 'faber', [entry(1, '[boss](boss.md)')]),
    file('.faber/notes/boss.md', 'faber', [entry(3, '- Guardian drops the [[blade]], in `Content/Guardian.cs`')]),
    file('.faber/notes/blade.md', 'faber', [entry(1, '- Damage 42')]),
  );
  const boss = answer('guardian drops', none, list, NOW);
  assert.match(boss, /\n\.faber\/notes\/boss\.md points to \.faber\/notes\/blade\.md; about Content\/Guardian\.cs$/);
  assert.match(answer('damage', none, list, NOW), /\n\.faber\/notes\/blade\.md pointed to by \.faber\/notes\/boss\.md$/);
  assert.ok(answer('damage', none, notes(file('.faber/plans.md', 'faber', [entry(1, '- Damage 42')])), NOW).endsWith('Damage 42'));
});
