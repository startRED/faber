// The rooms of a project and the pictures of its answers. From `engine/src/engine/rooms.rs` and the reads of `pictures.rs`.
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { scan } from '../../../src/core/map.ts';
import { type Changed, MOST_ROOMS, MOST_SCREENS, partOf, rooms, screenName } from '../../../src/engine/rooms.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import type { Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { projectsBench } from './support/projects.ts';

const root = temporaryFolder('rooms');
let made = 0;
const itemsOf = async (files: readonly string[]) => {
  const at = join(root, String((made += 1)));
  for (const file of files) {
    mkdirSync(dirname(join(at, file)), { recursive: true });
    writeFileSync(join(at, file), file.endsWith('package.json') ? '{ "scripts": { "dev": "vite" } }' : file.endsWith('.rs') ? 'pub fn run() {}\n' : 'export function Thing() {}\n');
  }
  return scan(at);
};
const summary = async (files: readonly string[]) => rooms(await itemsOf(files), [], {}).map((r) => [r.name, r.kind, r.at]);

test('the rooms are the screens and the major parts of a project', async () => {
  const files = ['package.json', 'src/pages/index.tsx', 'src/pages/Login.tsx', 'src/pages/settings/index.tsx', 'src/components/Button.tsx', 'src/components/Card.tsx', 'src/lib/api.ts', 'server/main.rs', 'server/routes.rs', 'node_modules/dep/index.js', 'tests/app.test.ts'];
  assert.deepEqual(await summary(files), [
    ['', 'screen', 'src/pages/index.tsx'], ['Login', 'screen', 'src/pages/Login.tsx'], ['settings', 'screen', 'src/pages/settings/index.tsx'],
    ['server', 'part', 'server'], ['components', 'part', 'src/components'], ['lib', 'part', 'src/lib'],
  ]);
  // With no folder of screens a few screen files are each a room; many are left to their parts.
  assert.deepEqual(await summary(['ui/App.tsx', 'ui/Settings.tsx', 'ui/api.ts']), [['App', 'screen', 'ui/App.tsx'], ['Settings', 'screen', 'ui/Settings.tsx'], ['ui', 'part', 'ui']]);
  assert.deepEqual(await summary(Array.from({ length: 20 }, (_, n) => `ui/Screen${n}.tsx`)), [['ui', 'part', 'ui']]);
});

test('they stay a short list however big the project', async () => {
  const two = (n: number): string => String(n).padStart(2, '0');
  const files = [...Array.from({ length: 30 }, (_, n) => [`part${two(n)}/a.rs`, `src/pages/Page${two(n)}.tsx`]).flat(), ...Array.from({ length: 5 }, (_, n) => `part00/x${n}.rs`)];
  const list = rooms(await itemsOf(files), [], {});
  assert.equal(list.length, MOST_ROOMS);
  assert.equal(list.filter((r) => r.kind === 'screen').length, MOST_SCREENS);
  assert.ok(list.some((r) => r.at === 'part00'), 'the heaviest part always makes the list');
});

test('a room carries its recent changes, the answer to go back to, its picture and the light of the newest', async () => {
  const items = await itemsOf(['src/pages/Login.tsx', 'src/pages/Home.tsx', 'src/components/Button.tsx', 'src/components/Card.tsx', 'README.md']);
  const changed = (message: string, answer: [string, number] | null, files: string[], newest: boolean): Changed => ({ message, files, newest, ...(answer && { answer: { id: answer[0], index: answer[1] } }) });
  const page = { page: 1, before: 'before-a2-1.jpg', after: 'after-a2-1.jpg' };
  const pictures = { a2: [page], a3: [{ page: 1, before: null, after: 'after-a3-1.jpg' }] };
  const list = rooms(items, [
    changed('q3', ['a3', 5], ['src/pages/Login.tsx', 'src/components/Card.tsx', 'README.md'], true),
    changed('q2', ['a2', 3], ['src/pages/Login.tsx', 'src/components/Button.tsx'], false),
    changed('q1', ['a1', 1], ['src/pages/Home.tsx'], false),
  ], pictures);
  const at = (list: ReturnType<typeof rooms>, file: string) => list.find((r) => r.at === file)!;
  assert.deepEqual(at(list, 'src/pages/Login.tsx'), {
    name: 'Login', kind: 'screen', at: 'src/pages/Login.tsx', recent: ['src/pages/Login.tsx'], touched: true,
    changedBy: { message: 'q3', answer: 'a3', index: 5 },
    // The newest answer kept only an after picture: the room shows the newest pair.
    picture: { answer: 'a2', page },
  });
  assert.ok(at(list, 'src/components').touched);
  assert.deepEqual(at(list, 'src/components').recent, ['src/components/Card.tsx', 'src/components/Button.tsx']);
  const home = at(list, 'src/pages/Home.tsx');
  assert.deepEqual([home.touched, home.picture, home.changedBy?.index], [false, undefined, 1]);
  // An answer that is not the newest message lights nothing, and a prompt with no answer yet offers no way back.
  const waiting = at(rooms(items, [changed('q4', null, ['src/pages/Home.tsx'], false)], pictures), 'src/pages/Home.tsx');
  assert.deepEqual([waiting.touched, waiting.changedBy, waiting.recent], [false, undefined, ['src/pages/Home.tsx']]);
});

test('names and parts follow the folders', () => {
  assert.deepEqual(['app/page.tsx', 'app/login/page.tsx', 'src/routes/+page.svelte', 'src/views/Cart.vue'].map(screenName), ['', 'login', '', 'Cart']);
  assert.deepEqual(['src/main.rs', 'engine/src/x.rs', 'package.json'].map(partOf), ['src', 'engine', undefined]);
});

test('the pictures of the answers are only plain files with the names Faber gives them', async () => {
  const b = await projectsBench();
  const { id } = b.s.conversations.create({ area: 'chat' });
  const folder = b.folder(`data/attachments/${id}/answer-pictures`, {
    'before-a-1.jpg': 'x', 'after-a-1.jpg': 'x', 'after-a-2.jpg': 'x', 'after-c-1.jpg': 'x',
    'pictures-a.json': JSON.stringify([{ page: 'http://x', before: 'before-a-1.jpg', after: 'after-a-1.jpg' }, { page: null, before: 'before-a-2.jpg', after: 'after-a-2.jpg' }, { before: '../../../secret.jpg', after: null }]),
    'pictures-empty.json': '[{"page":"x","before":null,"after":null}]',
    'pictures-bad id.json': '[]',
    'pictures-broken.json': '[{"before":5}]',
    'pictures-c.json': JSON.stringify([{ before: null, after: 'after-c-1.jpg' }]),
    [`pictures-big.json`]: ' '.repeat(65 * 1024),
  });
  utimesSync(join(folder, 'pictures-c.json'), 1, 1);
  const pages = await b.ask('answer_pictures', { id });
  assert.deepEqual(pages, { a: [{ page: 1, before: 'before-a-1.jpg', after: 'after-a-1.jpg' }, { page: 2, before: null, after: 'after-a-2.jpg' }], c: [{ page: 1, before: null, after: 'after-c-1.jpg' }] });
  assert.deepEqual(await b.ask('answer_pictures', { id: '..' }), {});
  assert.deepEqual(await b.ask('answer_pictures', { id: 'nobody' }), {});
  const linked = b.s.conversations.create({ area: 'chat' }).id;
  symlinkSync(join(b.data, 'attachments', id), join(b.data, 'attachments', linked), 'junction');
  assert.deepEqual(await b.ask('answer_pictures', { id: linked }), {}, 'a link leads nowhere');
});

test('a conversation shows the rooms its answers changed; a chat has none', async () => {
  const asked: string[] = [];
  const answerChanges = async (_: string, message: string) => {
    asked.push(message);
    return { files: [{ path: 'src/pages/Login.tsx' }] };
  };
  const b = await projectsBench({ more: { changes: (() => ({ port: { answerChanges } })) as unknown as ModuleFactory<'changes'> } });
  const { id: projectId } = await b.projects.openFolder(b.folder('site', { 'src/pages/Login.tsx': 'export function Login() {}\n' }));
  // Whole points: the store never writes one it could not read back.
  const point = (messageId: string, unavailable: boolean) => ({ id: `p${messageId}`, messageId, turnId: `t${messageId}`, at: 1, sealed: true, cursor: { entry: null, turn: null }, coverage: { saved: 1, skipped: 0, unavailable, incomplete: false } });
  const messages = [
    { id: 'q1', role: 'user', text: '', at: 1, rewind: point('q1', true) }, { id: 'a1', role: 'assistant', text: '', at: 1 },
    { id: 'q2', role: 'user', text: '', at: 1, rewind: point('q2', false) }, { id: 'a2', role: 'assistant', text: '', at: 1 },
  ] as unknown as Message[];
  const { id } = b.s.conversations.create({ area: 'project', projectId, messages });
  const [login] = await b.ask('project_rooms', { id });
  assert.deepEqual([login?.name, login?.touched, login?.changedBy], ['Login', true, { message: 'q2', answer: 'a2', index: 3 }]);
  assert.deepEqual(asked, ['q2'], 'a point that kept nothing is not read');
  assert.deepEqual(await b.ask('project_rooms', { id: b.s.conversations.create({ area: 'chat' }).id }), []);
  assert.deepEqual(await b.ask('project_rooms', { id: 'nobody' }), []);
});

test('the map of a whole project joins its files, its notes and what the last conversations changed', async () => {
  const b = await projectsBench();
  const folder = b.folder('game', {
    'src/boss.js': "import { blade } from './items/blade.js';\n", 'src/items/blade.js': 'export const blade = 42;\n', 'docs/a.md': '# a\n',
    '.faber/notes/index.md': '# Map\n\n- [[balance]]\n', '.faber/notes/balance.md': '- The blade does 42 (`src/items/blade.js`).\n',
  });
  const { id: projectId } = await b.projects.openFolder(folder);
  const edit = (file: string, more: object = {}) => ({ id: file, name: 'Edit', input: { file_path: file }, ...more });
  const messages = [
    { id: 'q1', role: 'user', text: '', at: 1 },
    { id: 'a1', role: 'assistant', text: '', at: 1, wrapUp: { recap: 'The blade is stronger.', done: true }, tools: [edit(join(folder, 'src', 'items', 'blade.js')), edit(join(folder, 'docs/a.md'), { declined: true }), edit('C:/elsewhere/x.js'), edit(join(folder, '.faber/notes/balance.md'))] },
  ] as unknown as Message[];
  const { id } = b.s.conversations.create({ area: 'project', projectId, title: 'Blade', messages });
  b.s.conversations.create({ area: 'project', projectId, title: 'A helper', startedBy: id, messages } as unknown as Parameters<typeof b.s.conversations.create>[0]);
  const atlas = await b.ask('project_atlas', { projectId });
  const named = (path: string) => atlas.files.findIndex((file) => file.path === path);
  assert.deepEqual(atlas.files[named('src/boss.js')]?.uses, [named('src/items/blade.js')]);
  assert.deepEqual(atlas.notes.map(({ path, files }) => [path, files]), [['.faber/notes/balance.md', ['src/items/blade.js']], ['.faber/notes/index.md', []]]);
  assert.match(atlas.notes[0]!.text, /does 42/);
  assert.deepEqual(atlas.work.map(({ title, files, recap }) => [title, files, recap]), [['Blade', ['src/items/blade.js'], 'The blade is stronger.']]);
  await assert.rejects(async () => b.ask('project_atlas', { projectId: 'nobody' }));
});
