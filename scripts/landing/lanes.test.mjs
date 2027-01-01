// Ported from testkit/src/lanes.rs.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { changedPaths, check, HOOK, mapAreas, parse, problems, shouldWrite, worktrees } from './lanes.mjs';

test('a claim has areas and paths and refuses anything vague', () => {
  const claim = parse('# lane x\narea: Settings screen\nown: ui/Settings.tsx\nshare: ui\\locales/\n');
  assert.deepEqual(claim, { areas: ['Settings screen'], paths: [['ui/Settings.tsx', false], ['ui/locales', true]] });
  for (const bad of ['own: ui/x.tsx', 'area: none\nown: .', 'area: none\nown: /', 'area: none\nshare: ../x', 'area: none\nown: C:/x', 'area:', 'area: none\nmine: x']) {
    assert.throws(() => parse(bad), bad);
  }
});

test('every changed file needs a claim and a folder claims what is under it', () => {
  const claim = parse('area: none\nown: testkit/src\nshare: docs/decisions.md');
  assert.deepEqual(problems(claim, ['testkit/src/lanes.rs', 'docs/decisions.md'], [], []), []);
  const found = problems(claim, ['testkit/srcx.rs', 'AGENTS.md'], [], []);
  assert.equal(found.length, 1);
  assert.match(found[0], /testkit\/srcx\.rs, AGENTS\.md/);
  assert.deepEqual(problems(parse('area: none\nown: ui/settings.tsx'), ['UI/Settings.tsx'], [], []), []);
});

test('an area must be in the product map', () => {
  const areas = mapAreas('# Product map\n## Settings screen\n| Surface | Shows |\n| :--- | :--- |\n| `Sidebar` | x |\n');
  assert.deepEqual(areas, ['product map', 'settings screen', 'surface', 'sidebar']);
  const found = problems(parse('area: sidebar\narea: None\narea: Toolbox\nown: ui/Sidebar.tsx'), [], areas, []);
  assert.equal(found.length, 1);
  assert.match(found[0], /`Toolbox`/);
});

test('two lanes may share a file but never own the same one', () => {
  const mine = parse('area: none\nown: engine/src/usage.rs\nshare: ui/locales');
  const place = (text) => [['E:/p/faber-wt-other', parse(text)]];
  assert.deepEqual(problems(mine, [], [], place('area: none\nshare: ui/locales/en.ts\nown: engine/src/route.rs')), []);
  for (const theirs of ['area: none\nown: engine/src', 'area: none\nshare: engine/src/usage.rs', 'area: none\nown: ui/locales/en.ts', 'area: none\nown: Engine/Src/Usage.rs']) {
    assert.equal(problems(mine, [], [], place(theirs)).length, 1, theirs);
  }
});

test('only a lane on a branch needs a claim, and a claim a day old counts no more', () => {
  const list = 'worktree /main\nHEAD 1\nbranch refs/heads/dev\n\nworktree /a\nHEAD 2\nbranch refs/heads/a\n\nworktree /b\nHEAD 3\nbranch refs/heads/b\n\nworktree /t\nHEAD 4\ndetached\n';
  assert.deepEqual(worktrees(list).map((w) => w.branch), [true, true, true, false]);
  const files = new Map([[join('/a', '.faber-lane'), 'area: none\nown: x'], [join('/b', '.faber-lane'), 'area: none\nown: x']]);
  const read = (p) => {
    if (!files.has(p)) throw new Error('no file');
    return files.get(p);
  };
  const at = (age) => ({ real: (p) => p, read, saved: () => 0, now: age });
  assert.equal(check('/a', list, ['x'], at(1)).length, 1, 'the other lane owns it too');
  assert.deepEqual(check('/a', list, ['x'], at(2 * 86_400_000)), []);
  assert.deepEqual(check('/main', list, ['y'], at(1)), []);
  assert.deepEqual(check('/t', list, ['y'], at(1)), []);
  files.delete(join('/a', '.faber-lane'));
  assert.match(check('/a', list, ['y'], at(1))[0], /claims none/);
  assert.deepEqual(check('/a', list, [], at(1)), []);
  assert.deepEqual(changedPaths(' M a.ts\nR  b.ts -> "c d.ts"\n?? e\\f\n'), ['a.ts', 'b.ts', 'c d.ts', 'e/f']);
});

test('the hook never stops a push it cannot judge, and replaces only its own', () => {
  assert.ok(HOOK.includes('command -v node >/dev/null 2>&1 || exit 0'));
  assert.ok(HOOK.includes('for guard in scripts/landing/base.mjs scripts/base.mjs; do [ -f "$guard" ] && exec'), 'an older branch keeps its guard');
  assert.ok(shouldWrite(null));
  assert.ok(!shouldWrite(HOOK));
  assert.ok(shouldWrite(HOOK.replace('Written by', 'Made by')));
  assert.ok(!shouldWrite('#!/bin/sh\nmy own hook\n'));
});
