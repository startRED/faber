import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LABEL, lines, problem, same } from './bugs.mjs';

const bug = (number, title) => ({ number, title, url: `https://example.test/${number}` });

test('a bug two sessions find is saved once', () => {
  const open = [bug(7, 'The quota line  is old')];
  assert.equal(same(open, ' the quota line is OLD ')?.number, 7);
  assert.equal(same(open, 'The quota line is wrong'), undefined);
});

test('the oldest bug comes first, with its address', () => {
  assert.deepEqual(lines([bug(9, 'b'), bug(3, 'a')]), ['#3 a\n    https://example.test/3', '#9 b\n    https://example.test/9']);
});

test('a public issue says what is wrong and names nobody', () => {
  assert.equal(problem('Old quota', 'Open the app; the share is a day old.'), null);
  for (const [title, body] of [['', 'x'], ['x', ' \n'], ['x', 'mail me@example.com'], ['x', String.raw`C:\Users\someone\file`], ['x', 'c:/users/someone/file'], ['x', '/c/Users/someone/file'], ['x', '/home/someone/file']]) assert.ok(problem(title, body), `${title}|${body}`);
});

test('both ways to a release ask for the open bugs before they tag', () => {
  for (const name of ['preview', 'promote-stable']) {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const gate = workflow.indexOf('node scripts/bugs.mjs gate');
    assert.ok(gate > 0 && gate < workflow.search(/git tag "\$|git push origin "\$SHA:refs\/tags/), `${name} tags only after the gate`);
    assert.match(workflow, /\n      issues: read\n/, `${name} may read the issues`);
  }
  assert.equal(LABEL, 'fix before release', 'the label on GitHub has this name');
});
