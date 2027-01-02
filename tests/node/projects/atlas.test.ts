// The map of a whole project: its parts, which file uses which and what stays out of it. Plain files in a folder of the test's own.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { areasOf, atlasOf, knownOf, MOST_AREAS, MOST_DRAWN, REST, usesIn } from '../../../src/projects/atlas.ts';
import { layoutOf } from '../../../ui/atlas-layout.ts';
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

test('the folder that holds the work is opened into its own parts, and the parts stay few', () => {
  const many = (at: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${at}/f${i}.ts`);
  const paths = ['main.ts', ...many('src/bosses', 10), ...many('src/items', 8), 'src/one/x.ts', ...many('docs', 4)];
  assert.deepEqual([...new Set(areasOf(paths))].sort(), ['', 'docs', 'src', 'src/bosses', 'src/items']);
  const wide = Array.from({ length: 40 }, (_, n) => many(`part${n}`, 3)).flat();
  const areas = new Set(areasOf(wide));
  assert.ok(areas.size === MOST_AREAS && areas.has(REST), 'the ones that do not fit share one place');
});

test('copies, builds, logs and hidden folders stay out, and what was left is told', async () => {
  const at = project({
    'src/a.ts': "import './b.ts'", 'src/b.ts': '', 'node_modules/x/index.js': '', 'logs/1.txt': '', 'backup_2026/src/a.ts': '', '.env': 'SECRET=1',
    'copies/one/.git': 'gitdir: elsewhere', 'copies/one/a.ts': '', '.gitignore': '/private/\nsaves\n', 'private/x.ts': '', 'src/saves/x.ts': '',
  });
  const { files, left, total, cut } = await atlasOf(at, []);
  assert.deepEqual(files.map(({ path }) => path).sort(), ['src/a.ts', 'src/b.ts']);
  assert.deepEqual([left.sort(), total, cut], [['backup_2026', 'copies/one', 'logs'], 2, false]);
  assert.deepEqual(files.map(({ path, uses: to }) => [path, to.map((n) => files[n]!.path)]).sort(), [['src/a.ts', ['src/b.ts']], ['src/b.ts', []]]);
});

test('a Python kept inside the project is told and left out, and a project that is one itself is still drawn', async () => {
  const at = project({
    'main.py': '', 'tools/py/python.exe': '', 'tools/py/Lib/os.py': '', 'tools/packed/pyvenv.cfg': '', 'tools/packed/Lib/site-packages/x/a.py': '', 'tools/python.exe': '', 'tools/run.py': '',
  });
  const { files, left } = await atlasOf(at, []);
  assert.deepEqual([files.map(({ path }) => path).sort(), left.sort()], [['main.py', 'tools/python.exe', 'tools/run.py'], ['tools/packed', 'tools/py']]);
  const own = await atlasOf(project({ 'pyvenv.cfg': '', 'app.py': '' }), []);
  assert.ok(own.files.some(({ path }) => path === 'app.py'));
});

test('a big project draws a part of its files, counts them all and always draws what the notes name', async () => {
  const files: Record<string, string> = {};
  for (let n = 0; n < 700; n += 1) files[`src/p${n % 7}/f${n}.ts`] = n === 3 ? 'x' : `export const f = ${n}; // ${'x'.repeat(90)}`;
  for (let n = 0; n < 320; n += 1) files[`art/${n}.png`] = '';
  const found = await atlasOf(project(files), ['src/p3/f3.ts']);
  assert.equal(found.total, 1020);
  assert.ok(found.files.length <= MOST_DRAWN + 8 * found.areas.length);
  assert.ok(found.files.some(({ path }) => path === 'src/p3/f3.ts'));
  assert.equal(found.areas.find(({ at }) => at === 'art')?.files, 320, 'the pictures past the limit of a folder are counted');
  assert.ok(found.files.every((file) => file.uses.every((n) => found.files[n] !== undefined)));
});

test('the picture fits its window, no part lies over another and every file is inside its own', async () => {
  const files: Record<string, string> = { 'readme.md': '# x' };
  for (let n = 0; n < 120; n += 1) files[`src/p${n % 9}/f${n}.ts`] = 'x'.repeat(n * 40);
  const atlas = await atlasOf(project(files), []);
  for (const box of [{ w: 640, h: 560 }, { w: 1200, h: 900 }, { w: 340, h: 420 }]) {
    const { areas, files: dots } = layoutOf(atlas, box);
    for (const [n, a] of areas.entries()) {
      assert.ok(a.x - a.r >= -1 && a.x + a.r <= box.w + 1 && a.y - a.r >= -1 && a.y + a.r <= box.h + 1, `part ${n} in ${box.w}`);
      for (const b of areas.slice(n + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r);
    }
    for (const [n, dot] of dots.entries()) {
      const home = areas[atlas.files[n]!.area]!;
      assert.ok(Math.hypot(dot.x - home.x, dot.y - home.y) + dot.r <= home.r + 0.5);
    }
  }
});
