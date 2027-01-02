import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anchors, links, mentions, NOTE_BYTES, problems, MAX_LINES, READ_FIRST } from './docs.mjs';

/** A tree of files for `problems`. */
function tree(files) {
  const has = (f) => f in files || Object.keys(files).some((k) => k.startsWith(`${f}/`));
  return problems(Object.keys(files), (f) => files[f], has);
}

const index = '# Docs\n\n| Page | Read it when |\n| :-- | :-- |\n| [a.md](a.md) | A |\n| [design/b.md](design/b.md) | B |\n';

test('a small, listed, correctly linked tree has no problem', () => {
  assert.deepEqual(
    tree({
      'docs/README.md': index,
      'docs/a.md': '# A\n\nSee [b](design/b.md#two-words).\n',
      'docs/design/b.md': '# B\n\n## Two words\n',
      'AGENTS.md': 'Read [a](docs/a.md).\n',
      'ui/x.ts': '// The look (docs/design/b.md#two-words).\n',
    }),
    [],
  );
});

test('a page past the limit fails until it splits, except the named large pages', () => {
  const long = '# A\n' + 'line\n'.repeat(MAX_LINES);
  const found = tree({ 'docs/README.md': index, 'docs/a.md': long, 'docs/design/b.md': '# B\n' });
  assert.equal(found.length, 1);
  assert.match(found[0], /^docs\/a\.md: \d+ lines/);
  assert.deepEqual(
    tree({ 'docs/README.md': `${index}| [decisions.md](decisions.md) | D |\n| [product-map.md](product-map.md) | M |\n| [security-r97-review.md](security-r97-review.md) | S |\n`, 'docs/a.md': '# A\n', 'docs/design/b.md': '# B\n', 'docs/decisions.md': long, 'docs/product-map.md': long, 'docs/security-r97-review.md': long }),
    [],
  );
});

test('a page missing from the index fails, history does not', () => {
  const found = tree({
    'docs/README.md': index,
    'docs/a.md': '# A\n',
    'docs/design/b.md': '# B\n',
    'docs/dev/c.md': '# C\n',
    'docs/history/research/old.md': '# Old\n'.repeat(500),
  });
  assert.deepEqual(found, ['docs/dev/c.md: in no note of .faber/notes/ and not in docs/README.md; add a row that says when to read it']);
});

/** A tree with a map: the index, one note and what the note names. */
const mapped = (more = {}) => tree({
  'docs/README.md': '# Docs\n\nThe map is [the index](../.faber/notes/index.md).\n',
  'docs/a.md': '# A\n',
  'docs/decisions.md': '| R7 | 2026-10-11 | Two areas. | Owner |\n',
  'ui/Thread.tsx': '',
  'src/engine/turns.ts': '',
  'src/engine/turns/queue.ts': '',
  '.faber/notes/index.md': '| [turns](turns.md) | T |\n',
  '.faber/notes/turns.md': '- `ui/Thread.tsx`, `src/engine/turns.ts`: parts in `src/engine/turns/`.\n\n| [a](../../docs/a.md) | A |\n| [decisions](../../docs/decisions.md) | D |\n\n- R7: Two areas.\n',
  ...more,
});

test('a page with its row in a note of the map needs none in docs/README.md', () => assert.deepEqual(mapped(), []));

test('a screen file or an engine module no note names fails; a file in the folder of a module does not', () => {
  assert.deepEqual(mapped({ 'ui/New.tsx': '', 'src/engine/fresh.ts': '', 'src/engine/turns/more.ts': '', 'ui/helper.ts': '' }), [
    'ui/New.tsx: in no note of .faber/notes/; name it in the note of its part',
    'src/engine/fresh.ts: in no note of .faber/notes/; name it in the note of its part',
  ]);
});

test('a note that names a gone file, page or decision fails, and so does a page with two homes', () => {
  const found = mapped({
    '.faber/notes/index.md': '| [turns](turns.md) | T |\n| [b](b.md) | B |\n',
    '.faber/notes/b.md': '`src/engine/old.ts` and [gone](../../docs/gone.md).\n\n| [a](../../docs/a.md) | A |\n\n- R10: Economy wins.\n',
  });
  assert.deepEqual(found, [
    '.faber/notes/b.md: names src/engine/old.ts, which does not exist',
    '.faber/notes/b.md: R10 is not in docs/decisions.md; drop it or name the one that replaced it',
    '.faber/notes/b.md: docs/a.md already has its row in .faber/notes/turns.md; keep one',
    '.faber/notes/b.md: link ../../docs/gone.md: docs/gone.md does not exist',
  ]);
});

test('a note outside the index fails, and so does one that grew into a page', () => {
  const found = mapped({ '.faber/notes/lost.md': 'x'.repeat(NOTE_BYTES.note + 1) });
  assert.match(found[0], /^\.faber\/notes\/lost\.md: \d+ bytes; the limit is 12288/);
  assert.equal(found[1], '.faber/notes/lost.md: not in .faber/notes/index.md; add a row that says when to read it');
  assert.equal(found.length, 2);
});

test('a link or a code pointer to a gone page or anchor fails', () => {
  const found = tree({
    'docs/README.md': index,
    'docs/a.md': '# A\n\n[gone](design.md#x) and [no anchor](design/b.md#nope).\n',
    'docs/design/b.md': '# B\n',
    'testkit/src/base.rs': '//! The red base (docs/design.md#red-base).\n',
    'engine/tests/t.rs': 'let sample = "docs/design.md#red-base";\n',
  });
  assert.deepEqual(found, [
    'docs/a.md: link design.md#x: docs/design.md does not exist',
    'docs/a.md: link design/b.md#nope: docs/design/b.md has no #nope',
    'testkit/src/base.rs: docs/design.md#red-base: docs/design.md does not exist',
  ]);
});

test('anchors follow GitHub, repeats included, and skip code blocks', () => {
  const a = anchors('# Faber design\n## Cache and router, measured on 13/10/2026\n## Notes\n## Notes\n```\n# not a heading\n```\n');
  assert.deepEqual([...a], ['faber-design', 'cache-and-router-measured-on-13102026', 'notes', 'notes-1']);
});

test('anchors come from the rendered text, and a repeat takes the first free suffix', () => {
  assert.deepEqual([...anchors('## _Helpful_ Section\n## `cargo t` and [map](m.md)\n## snake_case\n')], [
    'helpful-section',
    'cargo-t-and-map',
    'snake_case',
  ]);
  assert.deepEqual([...anchors('## A-1\n## A\n## A\n')], ['a-1', 'a', 'a-2']);
});

test('titled, angled, reference and root links are checked too', () => {
  assert.deepEqual(links('[a](gone.md "Title") [b](<c.md>) [e](/scripts/x.mjs)\n[ref]: other.md#part\n'), [
    'gone.md',
    'c.md',
    '/scripts/x.mjs',
    'other.md#part',
  ]);
  const found = tree({
    'docs/README.md': '| [a.md](a.md "A") | A |\n| [design/b.md](design/b.md) | B |\n',
    'docs/a.md': '# A\n\n[gone](gone.md "Title") and [root](/scripts/x.mjs).\n',
    'docs/design/b.md': '# B\n',
    'scripts/x.mjs': '',
  });
  assert.deepEqual(found, ['docs/a.md: link gone.md: docs/gone.md does not exist']);
});

test('links skip addresses, code and code blocks; mentions skip string literals', () => {
  assert.deepEqual(links('[a](b.md) [w](https://x.y) `[c](d.md)`\n```\n[e](f.md)\n```\n[g](#h)\n'), ['b.md', '#h']);
  assert.deepEqual(mentions('// see docs/dev/testing.md#screen-tests and "docs/x.md" or \'docs/y.md\''), ['docs/dev/testing.md#screen-tests']);
});

test('a task of the queue needs no row of its own in docs/README.md', () => {
  assert.deepEqual(
    tree({
      'docs/README.md': index,
      'docs/a.md': '# A\n',
      'docs/design/b.md': '# B\n',
      'docs/tasks/010-next.md': '# Next\n',
    }),
    [],
  );
});

test('an idea page is listed in docs/ideas/README.md instead of docs/README.md', () => {
  const withIdeas = `${index}| [ideas/README.md](ideas/README.md) | Ideas |\n`;
  assert.deepEqual(
    tree({
      'docs/README.md': withIdeas,
      'docs/a.md': '# A\n',
      'docs/design/b.md': '# B\n',
      'docs/ideas/README.md': '# Ideas\n\n| [one.md](one.md) | One |\n',
      'docs/ideas/one.md': '# One\n',
    }),
    [],
  );
  assert.deepEqual(
    tree({
      'docs/README.md': withIdeas,
      'docs/a.md': '# A\n',
      'docs/design/b.md': '# B\n',
      'docs/ideas/README.md': '# Ideas\n',
      'docs/ideas/unlisted.md': '# Unlisted\n',
    }),
    ['docs/ideas/unlisted.md: not in docs/ideas/README.md; add a row that says when to read it'],
  );
});

test('the guide every session loads and a task brief have their own, lower limit', () => {
  const base = { 'docs/README.md': index, 'docs/a.md': '# A\n', 'docs/design/b.md': '# B\n' };
  const big = (n) => 'x'.repeat(n);
  assert.deepEqual(tree({ ...base, 'AGENTS.md': big(READ_FIRST['AGENTS.md']), 'docs/tasks/010-a.md': big(READ_FIRST.task) }), []);
  const found = tree({ ...base, 'AGENTS.md': big(READ_FIRST['AGENTS.md'] + 1), 'docs/tasks/010-a.md': big(READ_FIRST.task + 1) });
  assert.equal(found.length, 2);
  assert.match(found[0], /^AGENTS\.md: 14001 bytes/);
  assert.match(found[1], /^docs\/tasks\/010-a\.md: 6001 bytes/);
});

test('the README says how to install and never that there is nothing to install', () => {
  const base = { 'docs/README.md': index, 'docs/a.md': '# A\n', 'docs/design/b.md': '# B\n' };
  const install = '# Faber\n\n## Install\n\nDownload it from https://github.com/startRED/faber/releases/latest.\n';
  assert.deepEqual(tree({ ...base, 'README.md': install }), []);
  assert.deepEqual(tree({ ...base, 'README.md': '# Faber\n\n> Status: early development. Nothing to install yet.\n' }), [
    'README.md: says "Nothing to install", but releases exist; keep its Install section',
    'README.md: no link to /releases/latest; its Install section points newcomers there',
  ]);
});


test('a catalog total written in a public or living page matches tools.json, dated measurements aside', () => {
  const catalog = JSON.stringify({ skills: [...Array(118).fill({}), { tier: 'retired' }], servers: Array(4).fill({}) });
  const found = tree({
    'src/projects/tools/tools.json': catalog,
    'README.md': '[Install](https://example.com/releases/latest) with 114 skills.\n',
    'docs/README.md': `${index}| [product-map.md](product-map.md) | M |\n`,
    'docs/a.md': '# A\n\nIt manages 114 pinned skills, one tool server and plugins.\n\nA session loads at most 6 skills.\n',
    'docs/design/b.md': '# B\n\n118 skills, four servers.\n\n118 skills, 4 tool servers and a plugin.\n',
    'docs/product-map.md': '# M\n\nWith all 114 pinned skills enabled, nine warm-cache checks had a median.\n',
  });
  assert.deepEqual(found, [
    'README.md: says 114 skills; src/projects/tools/tools.json has 118',
    'docs/a.md: says 114 skills; src/projects/tools/tools.json has 118',
    'docs/a.md: says one tool servers; src/projects/tools/tools.json has 4',
  ]);
});

// Nothing scans, quarantines or smoke-tests a catalog or own item, and nothing writes recipes: plans only.
test('the architecture page names an unbuilt protection or feature only as not built', () => {
  const page = readFileSync(new URL('../docs/product/architecture.md', import.meta.url), 'utf8');
  const unbuilt = /security\s+scan|smoke\s+test|quarantine|scout|not\s+vetted|other\s+catalogs|marketplace|re-runnable\s+recipe|capability\s+manifest/i;
  const promised = page.split(/\n(?=\s*- )|\n\s*\n/).filter((block) => unbuilt.test(block) && !/not\s+built/i.test(block));
  assert.deepEqual(promised, []);
});

// `copy::make` makes no copy outside a Git repository: the conversation then edits the person's own files.
test('a public page that promises a copy per conversation says it takes a Git repository', () => {
  const promise = /\bcopy\b[^.]*\bper\s+(?:project\s+)?conversation|\bproject\s+conversation\s+works\b/i;
  for (const page of ['README.md', 'docs/product/architecture.md', 'docs/product/why-faber.md']) {
    const blocks = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8').split(/\n(?=\s*- )|\n\s*\n/);
    const promised = blocks.filter((block) => promise.test(block));
    assert.notEqual(promised.length, 0, `${page}: the promise moved; update this test`);
    assert.deepEqual(promised.filter((block) => !/\bGit\s+repository\b/.test(block)), [], page);
  }
});

// The screen checks cannot read these pages: every change to a page would build the test screen again.
test('the pages agents search call the step up by the button on screen', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const button = `"${/'answer\.nudge': '([^']+)'/.exec(read('ui/locales/en.ts'))[1]}"`;
  const row = read('docs/product-map.md').split('\n').find((line) => line.startsWith('| Step up |'));
  assert.ok(row?.includes(button), `the product map's Step up row says ${button}`);
  assert.ok(read('docs/design/answer-line.md').includes(button), `the answer line's design page says ${button}`);
});
