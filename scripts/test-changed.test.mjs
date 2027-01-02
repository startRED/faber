import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, globSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { atOnce, closure, DURABILITY, failedAgain, importsOf, leftOut, LOCALE_RULES, ordered, PARTIAL, planScreen, pool, READERS, screenChecks, select, speaksOf, start } from './test-changed.mjs';

const files = {
  'tests/node/a.test.ts': "import { a } from '../../src/a.ts';",
  'tests/node/b.test.ts': "const b = await import('../../src/b.ts');",
  'scripts/s.test.mjs': "import { s } from './s.mjs';",
  'src/a.ts': "import data from './data.json' with { type: 'json' };\nexport { x } from './deep.ts';",
  'src/deep.ts': "new URL('./worker.ts', import.meta.url);",
  'src/worker.ts': '',
  'src/b.ts': "import path from 'node:path';",
  'src/data.json': '{}',
  'scripts/s.mjs': '',
};
const read = (file) => files[file] ?? null;
const graph = new Map(['tests/node/a.test.ts', 'tests/node/b.test.ts', 'scripts/s.test.mjs'].map((t) => [t, closure(t, read)]));

test('only relative names are imports', () => {
  assert.deepEqual(importsOf('src/b.ts', files['src/b.ts']), []);
  assert.deepEqual(importsOf('src/a.ts', files['src/a.ts']), ['src/data.json', 'src/deep.ts']);
});

test('a changed file picks the tests that import it, however far', () => {
  for (const file of ['src/a.ts', 'src/worker.ts', 'src/data.json']) {
    const { distance, ...chosen } = select([file], graph);
    assert.deepEqual(chosen, { node: ['tests/node/a.test.ts'], scripts: [], screen: false }, file);
  }
  assert.deepEqual(select(['src/b.ts'], graph).node, ['tests/node/b.test.ts']);
  assert.deepEqual(select(['scripts/s.mjs'], graph).scripts, ['scripts/s.test.mjs']);
});

test('a file no test imports may be read by path, so every Node test runs', () => {
  const every = ['tests/node/a.test.ts', 'tests/node/b.test.ts'];
  for (const file of ['src/guide.md', 'tests/fixtures/x.jsonl', 'native/prebuilt/x.node']) assert.deepEqual(select([file], graph).node, every, file);
});

test('a test that reads sources by path is picked although it imports none of them', () => {
  const scan = 'tests/node/slow_patterns.test.ts';
  const graph = new Map([[scan, new Map([[scan, 0]])], ['tests/node/a.test.ts', new Map([['src/projects/crash.ts', 1]])]]);
  assert.deepEqual(select(['src/projects/crash.ts'], graph).node, ['tests/node/a.test.ts', scan]);
  assert.deepEqual(select(['docs/a.md'], graph).node, []);
  for (const test of Object.keys(READERS)) assert.ok(existsSync(new URL(`../${test}`, import.meta.url)), `${test} is gone: take it out of READERS`);
});

test('the screen asks for the screen checks, pages for nothing', () => {
  const nothing = ({ node, scripts, screen }) => [node.length, scripts.length, screen];
  assert.deepEqual(nothing(select(['ui/App.tsx'], graph)), [0, 0, true]);
  assert.deepEqual(nothing(select(['docs/x.md', 'AGENTS.md'], graph)), [0, 0, false]);
  assert.deepEqual(select(['.github/workflows/x.yml'], graph).scripts, ['scripts/s.test.mjs']);
  const manifest = select(['package.json'], graph);
  assert.equal(manifest.node.length, 2);
  assert.equal(manifest.screen, true);
});

test('files at once follow the free memory, within the processors', () => {
  assert.equal(atOnce(100 * 2 ** 30, 16), 8);
  assert.equal(atOnce(100 * 2 ** 30, 4), 3);
  assert.equal(atOnce(1.5 * 2 ** 30, 16), 5);
  assert.equal(atOnce(0, 16), 2);
});

test('the tests never left out come first, then the nearest, the slowest first among them', () => {
  const near = select(['src/deep.ts'], graph);
  assert.equal(near.distance.get('tests/node/a.test.ts'), 2);
  const distance = new Map([['far', 3], ['slow', 1], ['quick', 1]]);
  assert.deepEqual(ordered(['read-by-path', 'far', 'quick', 'slow'], distance, { slow: 9, quick: 1 }), ['slow', 'quick', 'far', 'read-by-path']);
  assert.deepEqual(ordered(['far', 'slow', 'kept'], distance, { slow: 9 }, new Set(['kept'])), ['kept', 'slow', 'far']);
  assert.deepEqual(ordered(['far', 'slow', 'kept'], distance, { slow: 9 }, new Set(['kept']), new Map([['far', 1]])), ['kept', 'far', 'slow'], 'the one that speaks of the change comes before the nearest');
});

test('a test speaks of a change by the rarer names and quoted words of its lines', () => {
  const texts = { a: "says('wake.updated')", b: 'settings', c: 'keepAwake', ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`all${i}`, 'commonName'])) };
  const said = speaksOf(Object.keys(texts), "+  const x = why === 'wake.updated' && commonName;\n-  keepAwake", (file) => texts[file]);
  assert.deepEqual([...said], [['a', 1], ['c', 1]]);
});

test('past the budget nothing starts, and a run that left files out never reads as passed', async () => {
  let now = 0;
  const times = { b: 4, c: 40, d: 1 };
  const run = async (file) => {
    now += { a: 8, b: 4, d: 1 }[file];
    return file !== 'd';
  };
  const done = await pool(['a', 'b', 'c', 'd'], { width: 1, budget: 20, times, run, clock: () => now });
  assert.deepEqual(done, { ran: ['a', 'b', 'd'], failed: ['d'], left: ['c'] });
  const said = leftOut(done.left, 4);
  assert.ok(said.startsWith(`${PARTIAL}: this run is partial`) && said.includes('1 of 4 test files were left out:\n  c\n') && said.includes('npm run test:all'), said);
  const screen = leftOut([], 4, ['tests/ui/pin.check.ts'], 9);
  assert.ok(screen.startsWith(PARTIAL) && screen.includes('1 of 9 screen check files were left out:\n  tests/ui/pin.check.ts\n'), screen);
  assert.equal(leftOut([], 4), '');
  const many = leftOut(Array.from({ length: 300 }, (_, n) => `t${n}`), 400);
  assert.ok(many.includes('300 of 400') && many.includes('  t4\n  and 295 more') && !many.includes('  t5\n'), many);
  assert.deepEqual((await pool(['a', 'b'], { width: 2, run: async () => true, clock: () => 0 })).left, []);
});

test('almost out of memory, two files go on at once; with memory back they all do', async () => {
  let [now, most] = [0, 0];
  const run = async () => {
    most = Math.max(most, ++now);
    await new Promise(setImmediate);
    now--;
    return true;
  };
  const files = ['a', 'b', 'c', 'd', 'e', 'f'];
  const nap = () => new Promise(setImmediate);
  assert.deepEqual((await pool(files, { width: 5, run, nap, tight: () => true, clock: () => 0 })).ran.sort(), files);
  assert.equal(most, 2);
  let looks = 0;
  await pool([...files, 'g', 'h'], { width: 4, run, nap, tight: () => ++looks < 4, clock: () => 0 });
  assert.equal(most, 4);
});

test('a file that is never left out runs past the budget, and one that runs too long is cut and counts as left out', async () => {
  let now = 0;
  const limits = [];
  const run = async (file, limit) => {
    limits.push([file, limit]);
    now += 30;
    return file === 'slow' ? 'cut' : true;
  };
  const done = await pool(['slow', 'kept', 'late'], { width: 1, budget: 40, cut: 48, must: new Set(['kept']), times: {}, run, clock: () => now });
  assert.deepEqual(done, { ran: ['kept'], failed: [], left: ['late', 'slow'] });
  assert.deepEqual(limits, [['slow', 48], ['kept', undefined]]);
});

const screens = {
  'tests/ui/pin.check.ts': "import { check } from './check.ts';\nimport '../../ui/Pin.tsx';\ncheck(1); check(2);",
  'tests/ui/app.check.ts': "import '../../ui/App.tsx';\ncheck(1);",
  'tests/ui/i18n.check.ts': "check(1);",
  'tests/ui/mojibake.check.ts': "check(1);",
  'tests/ui/words.check.ts': "check(t('a.said'));",
  'tests/ui/check.ts': '',
  'ui/Pin.tsx': "import './pin.css';\nt('pin.title');",
  'ui/pin.css': '',
  'ui/App.tsx': "import './Pin.tsx';\nt('app.title');",
};
const checks = new Map(Object.keys(screens).filter((f) => f.endsWith('.check.ts')).map((f) => [f, closure(f, (file) => screens[file] ?? null)]));
const sources = new Map(Object.entries(screens).filter(([f]) => f.endsWith('.ts') || f.endsWith('.tsx')));
const asked = (changed, keys) => {
  const { must, distance } = screenChecks(changed, checks, sources, keys);
  return [must, Object.fromEntries(distance)];
};

test('a change on screen asks for the checks that import it, the direct ones nearest', () => {
  assert.deepEqual(asked(['ui/Pin.tsx']), [[], { 'tests/ui/pin.check.ts': 1, 'tests/ui/app.check.ts': 2 }]);
  assert.deepEqual(asked(['ui/pin.css']), [[], { 'tests/ui/pin.check.ts': 2, 'tests/ui/app.check.ts': 3 }]);
  assert.deepEqual(asked(['tests/ui/words.check.ts']), [['tests/ui/words.check.ts'], {}]);
  // What no check reaches by imports may be anywhere: all of them, as far.
  assert.equal(Object.keys(asked(['ui/main.tsx'])[1]).length, checks.size);
});

test('a change of words asks for the rules of the languages and the checks that say or draw those words', () => {
  assert.deepEqual(asked(['ui/locales/en.ts'], ['pin.title']), [LOCALE_RULES, { 'tests/ui/pin.check.ts': 1, 'tests/ui/app.check.ts': 2 }]);
  assert.deepEqual(asked(['ui/locales/en.ts'], ['a.said']), [LOCALE_RULES, { 'tests/ui/words.check.ts': 0 }]);
});

test('the screen checks fit the time: what may not be skipped, then the nearest, and the rest is named', () => {
  const selected = { must: ['m'], distance: new Map([['far', 2], ['small', 1], ['big', 1]]) };
  const cost = (file) => ({ m: 1, big: 3, small: 1, far: 2 })[file];
  assert.deepEqual(planScreen(selected, cost, 5), { files: ['big', 'm', 'small'], left: ['far'] });
  // The nearest runs even when it alone is longer than the time.
  assert.deepEqual(planScreen({ must: [], distance: new Map([['big', 1], ['far', 2]]) }, cost, 1), { files: ['big'], left: ['far'] });
});

test('only the tests run without the flush to disk: the app never loads that file, the durability tests keep the flush', () => {
  const product = [...globSync('src/**/*.{ts,js,cjs}'), ...globSync('installer/{windows,smoke,cli}/**/*.{ts,nsi,nsh,c}'), 'scripts/dist.mjs', 'vite.config.ts'];
  assert.ok(product.length > 200, 'the sources of the app were not found');
  for (const file of product) assert.ok(!readFileSync(file, 'utf8').includes('test-no-fsync'), file);
  const { main, scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.ok(![main, ...Object.values(scripts)].some((line) => line.includes('test-no-fsync')), 'no command loads it but npm test');
  for (const file of DURABILITY) assert.ok(existsSync(file), file);
});

/** A program that does what the test says, when it says: nothing is started. */
const program = () => {
  const stream = () => Object.assign(new EventEmitter(), { destroy() { this.destroyed = true; } });
  const child = Object.assign(new EventEmitter(), { stdout: stream(), stderr: stream(), ended: 0 });
  const options = { env: {}, spawner: () => child, end: () => void (child.ended += 1) };
  return { child, options };
};

test('a file that never ends is ended at the cap, failed and not left out, and a budget still cuts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [limit, seconds, expected] of [[undefined, 300, { cut: false, hung: true }], [40, 40, { cut: true, hung: false }]]) {
    const { child, options } = program();
    const done = start(['a.test.ts'], { ...options, limit, cap: 300 });
    t.mock.timers.tick(seconds * 1000 - 1);
    assert.equal(child.ended, 0);
    t.mock.timers.tick(1);
    assert.equal(child.ended, 1);
    child.emit('exit', null);
    child.emit('close', null);
    const { cut, hung } = await done;
    assert.deepEqual({ cut, hung }, expected);
  }
});

test('a program that ended is not waited for when something it started holds its output', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { child, options } = program();
  const done = start(['a.test.ts'], { ...options, cap: 3 });
  child.stdout.emit('data', 'ok 1');
  child.emit('exit', 0);
  t.mock.timers.tick(4999);
  assert.equal(child.stdout.destroyed, undefined);
  t.mock.timers.tick(1);
  assert.deepEqual([child.stdout.destroyed, child.stderr.destroyed], [true, true]);
  child.emit('close', 0);
  const { code, output, hung } = await done;
  // It ended in time: the cap that passed while its output stayed open says nothing of it.
  assert.deepEqual([code, hung, child.ended], [0, false, 0]);
  assert.match(output, /^ok 1[^]*still holds its output/);
});

test('a test that failed runs once more alone: only one that fails again, or more than a chance, fails the proof', async () => {
  const said = [];
  const ran = [];
  const run = async (file) => (ran.push(file), file !== 'broken');
  assert.deepEqual(await failedAgain(['busy', 'broken'], run, (line) => said.push(line)), ['broken']);
  assert.deepEqual(ran, ['busy', 'broken']);
  assert.match(said.join(), /second try, alone: busy\./);
  assert.deepEqual(await failedAgain(['a', 'b', 'c'], run), ['a', 'b', 'c']);
  assert.equal(ran.length, 2);
});
