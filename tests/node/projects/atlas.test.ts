// The map of a whole project: its parts, which file uses which and what stays out of it. Plain files in a folder of the test's own.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { atlasOf, foreignIn, knownOf, usesIn, workedAt } from '../../../src/projects/atlas.ts';
import { type Box, mosaicOf, OPEN, type Part, partAt, partsOf, squares, wayTo } from '../../../ui/atlas-layout.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('atlas');
let made = 0;
const project = (files: Record<string, string>): string => {
  const at = join(root, String((made += 1)));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, path)), { recursive: true });
    writeFileSync(join(at, path), text);
  }
  return at;
};
const uses = (path: string, text: string, others: readonly string[]): string[] => {
  const paths = [path, ...others];
  return usesIn(path, text, knownOf(paths)).map((n) => paths[n]!);
};

test('a file uses what its language names, by path, by module or by class', () => {
  assert.deepEqual(uses('src/a.ts', "import { b } from './b.js'; import x from '../lib'; import fs from 'node:fs';", ['src/b.ts', 'lib/index.ts', 'src/fs.ts']), ['src/b.ts', 'lib/index.ts']);
  assert.deepEqual(uses('index.html', '<link href="style/app.css"><img src="/img/logo.png?v=2">', ['style/app.css', 'img/logo.png']), ['style/app.css', 'img/logo.png']);
  assert.deepEqual(uses('game/main.py', 'from game.boss import Boss\nfrom . import items\nimport os\n', ['game/boss.py', 'game/items.py']), ['game/boss.py', 'game/items.py']);
  assert.deepEqual(uses('src/main.rs', 'mod boss;\nuse crate::items::blade::Blade;', ['src/boss.rs', 'src/items/blade.rs']), ['src/boss.rs', 'src/items/blade.rs']);
  assert.deepEqual(uses('Content/NPCs/Guardian.cs', 'ModContent.ItemType<FogBlade>()', ['Content/Items/FogBlade.cs', 'Content/Items/Other.cs']), ['Content/Items/FogBlade.cs']);
  assert.deepEqual(uses('src/Main.server.luau', 'local Pets = require(script.Parent.Pets)', ['src/Pets.luau']), ['src/Pets.luau']);
  // Two classes of one name: neither is claimed.
  assert.deepEqual(uses('A.cs', 'new Boss()', ['x/Boss.cs', 'y/Boss.cs']), []);
});

test('copies, builds, logs and hidden folders stay out, and what was left is told', async () => {
  const at = project({
    'src/a.ts': "import './b.ts'", 'src/b.ts': '', 'node_modules/x/index.js': '', 'logs/1.txt': '', 'backup_2026/src/a.ts': '', '.env': 'SECRET=1',
    'copies/one/.git': 'gitdir: elsewhere', 'copies/one/a.ts': '', '.gitignore': '/private/\nsaves\n/release/\n*.log\n', 'private/x.ts': '', 'src/saves/x.ts': '', 'release/x.ts': '', 'tools/release/make.ts': '',
  });
  const { files, left, cut } = await atlasOf(at);
  assert.deepEqual(files.map(({ path }) => path).sort(), ['src/a.ts', 'src/b.ts', 'tools/release/make.ts'], 'a name from the top of the project is only the folder there');
  assert.deepEqual([left.sort(), cut], [['backup_2026', 'copies/one', 'logs', 'private', 'release', 'src/saves'], false]);
  assert.deepEqual(files.map(({ path, uses: to }) => [path, to.map((n) => files[n]!.path)]).sort(), [['src/a.ts', ['src/b.ts']], ['src/b.ts', []], ['tools/release/make.ts', []]]);
});

test('a Python kept inside the project is told and left out, and a project that is one itself is still drawn', async () => {
  const at = project({
    'main.py': '', 'tools/py/python.exe': '', 'tools/py/Lib/os.py': '', 'tools/packed/pyvenv.cfg': '', 'tools/packed/Lib/site-packages/x/a.py': '', 'tools/python.exe': '', 'tools/run.py': '',
  });
  const { files, left } = await atlasOf(at);
  assert.deepEqual([files.map(({ path }) => path).sort(), left.sort()], [['main.py', 'tools/python.exe', 'tools/run.py'], ['tools/packed', 'tools/py']]);
  const own = await atlasOf(project({ 'pyvenv.cfg': '', 'app.py': '' }));
  assert.ok(own.files.some(({ path }) => path === 'app.py'));
});

test('every file of a big project is on the map, and its links lead to files that are there', async () => {
  const files: Record<string, string> = { 'src/main.ts': "import './p3/f3.ts'" };
  for (let n = 0; n < 700; n += 1) files[`src/p${n % 7}/f${n}.ts`] = `export const f = ${n};`;
  for (let n = 0; n < 320; n += 1) files[`art/${n}.png`] = '';
  const found = await atlasOf(project(files));
  assert.equal(found.files.length, 1021);
  const main = found.files.find(({ path }) => path === 'src/main.ts')!;
  assert.deepEqual(main.uses.map((n) => found.files[n]!.path), ['src/p3/f3.ts']);
});

test('what others made is told from the work of the project, the outermost folder of each', () => {
  const many = (at: string, kind: string, n = 24): string[] => Array.from({ length: n }, (_, i) => `${at}/f${i}.${kind}`);
  const paths = [...many('src', 'ts'), ...many('game/bin', 'dll'), ...many('game/data', 'pak'), 'app/extern/imgui/imgui.cpp', 'app/main.cpp', ...many('site/assets', 'png'), 'tools/helper.exe'];
  assert.deepEqual(foreignIn(paths), [{ at: 'game', files: 48 }, { at: 'app/extern', files: 1 }]);
  const built = Array.from({ length: 30 }, (_, n) => `page/assets/index-c9f3a1b${n}.js`);
  assert.deepEqual(foreignIn([...built, 'src/index-of-things.js']), [{ at: 'page', files: 30 }]);
});

test('files that came all at once were not worked on then, and a small project keeps its times', () => {
  const noon = Date.UTC(2026, 11, 1, 12);
  const copied = Array.from({ length: 60 }, (_, n) => noon + n * 500);
  assert.deepEqual(workedAt([...copied, noon + 864e5]).filter(Boolean), [noon + 864e5]);
  const days = Array.from({ length: 60 }, (_, n) => noon + n * 36e5);
  assert.deepEqual(workedAt(days), days);
  assert.deepEqual(workedAt([noon, noon, noon]), [noon, noon, noon]);
});

const atlasFor = (paths: readonly string[], foreign: string[] = []) => ({ files: paths.map((path, n) => ({ path, bytes: n * 40, at: 0, uses: [] })), foreign: foreign.map((at) => ({ at, files: 1 })) });
const many = (at: string, n: number, kind = 'ts'): string[] => Array.from({ length: n }, (_, i) => `${at}/f${i}.${kind}`);
const inside = (a: Box, b: Box) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
const apart = (a: Box, b: Box) => a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5;

test('folders are places inside places: one with nothing but a folder is both, and a path finds its way back', () => {
  const root = partsOf(atlasFor(['readme.md', 'web/app/a.ts', 'web/app/b.ts', 'docs/x.md', 'docs/old/y.md']));
  assert.deepEqual(root.parts.map(({ name }) => name).sort(), ['docs', 'web/app']);
  assert.deepEqual(wayTo(root, 'docs/old').map(({ at }) => at), ['', 'docs', 'docs/old']);
  assert.deepEqual([partAt(root, 'web')?.at, partAt(root, 'web/app')?.at, partAt(root, 'gone')], ['web/app', 'web/app', undefined]);
});

test('rectangles fill their box, never over each other, and the small ones keep the line of a name', () => {
  for (const box of [{ x: 0, y: 0, w: 1200, h: 800 }, { x: 5, y: 9, w: 420, h: 900 }]) {
    const all = squares([900, 500, 300, 60, 40, 40, 40], box, 10, { w: 118, h: 62, low: 36 });
    assert.equal(all.length, 7);
    for (const [n, one] of all.entries()) {
      assert.ok(one.h >= 35.9, `${one.h}`);
      for (const other of all.slice(n + 1)) assert.ok(apart(one, other));
    }
    assert.ok(Math.abs(all.reduce((sum, { w, h }) => sum + (w + 10) * (h + 10), 0) / (box.w * box.h) - 1) < 0.02);
  }
});

test('the map fits any window: everything is in its own region, nothing lies over another and every file is counted', () => {
  const paths = ['readme.md', ...many('src/bosses', 30), ...many('src/items', 90), 'src/main.ts', ...many('art', 60, 'png'), ...many('docs', 9, 'md'), ...Array.from({ length: 30 }, (_, n) => many(`p${n}`, 3)).flat()];
  const { files } = atlasFor(paths);
  const root = partsOf(atlasFor(paths));
  for (const box of [{ w: 1400, h: 860 }, { w: 700, h: 520 }, { w: 380, h: 320 }]) {
    const { regions, tiles, more } = mosaicOf(root, box, files, () => 1);
    const whole = { x: 0, y: 0, ...box };
    const outer = regions.filter(({ deep }) => deep === 1);
    for (const [n, one] of outer.entries()) {
      assert.ok(inside(one, whole), `${one.part.at} in ${box.w}`);
      for (const other of outer.slice(n + 1)) assert.ok(apart(one, other), `${one.part.at} ${other.part.at} in ${box.w}`);
    }
    const homes = [...regions, ...more.filter(({ h }) => h > 30)];
    for (const tile of tiles) assert.ok(homes.some((home) => inside(tile, home)), `${files[tile.file]!.path} in ${box.w}`);
    for (const [n, tile] of tiles.entries()) for (const other of tiles.slice(n + 1)) assert.ok(apart(tile, other));
    for (const one of more) assert.equal(Object.values(one.kinds).reduce((sum, n) => sum + n, 0) >= (one.h > 30 ? 1 : one.count), true);
  }
});

test('a file that is asked for is drawn, one that is not leaves, and the open one always has a place', () => {
  const paths = [...many('src/a', 200), ...many('src/b', 50), ...many('art', 3, 'png'), 'notes/only.md'];
  const { files } = atlasFor(paths);
  const root = partsOf(atlasFor(paths));
  const box = { w: 620, h: 700 };
  const wanted = new Set([150, paths.length - 1]);
  const found = mosaicOf(root, box, files, (n) => (wanted.has(n) ? 1 : 0));
  assert.deepEqual(found.tiles.map(({ file }) => file).sort((a, b) => a - b), [150, paths.length - 1]);
  assert.ok(!found.regions.some(({ part }) => part.at === 'art' || part.at === 'src/b'), 'a folder with nothing of it is not an empty box');
  for (const open of [150, 249, 251, paths.length - 1]) assert.ok(mosaicOf(root, box, files, (n) => (n === open ? OPEN : 1)).tiles.some(({ file }) => file === open), paths[open]!);
});

test('what others made is a name while there is work to show, and opens when the person goes in or nothing else is there', () => {
  const paths = [...many('src', 60), ...many('art', 60, 'png'), ...many('docs', 60, 'md'), ...Array.from({ length: 8 }, (_, n) => many(`part${n}`, 30)).flat(), ...many('game/x', 300, 'pak'), ...many('game/y', 300, 'dll')];
  const { files } = atlasFor(paths);
  const root = partsOf(atlasFor(paths, ['game']));
  const shownIn = (place: Part, box = { w: 1000, h: 700 }) => mosaicOf(place, box, files, () => 1).tiles.filter(({ file }) => paths[file]!.startsWith('game/')).length;
  assert.equal(shownIn(root), 0);
  assert.ok(shownIn(partAt(root, 'game')!) > 10);
  const little = partsOf(atlasFor(['readme.md', ...many('game/x', 300, 'pak'), ...many('game/y', 300, 'dll')], ['game']));
  assert.ok(mosaicOf(little, { w: 1000, h: 700 }, files, () => 1).tiles.length > 10);
});
