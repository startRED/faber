// What a rule in a style sheet costs every click, far from what it draws.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const ui = new URL('../../ui/', import.meta.url);
const sheets = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'));

/** `* + *` in any form: what follows the sign names no class, tag, id or attribute. */
const anyAfter = (selector: string): boolean =>
  /[+~]\s*(\*|:not\([^()]*(\([^()]*\))?[^()]*\)|::?[a-z-]+)+(?=[\s,>+~]|$)/.test(selector.replace(/:nth-[\w-]+\([^()]*\)/g, ':first-child'));

test('no rule draws "anything after anything": a new element anywhere would restyle every element after it and all inside them', () => {
  assert.ok(['.a > * + *', '.a > * + *:not(.b)', '.a > * + *::before', '.a ~ :not(.b) .c'].every(anyAfter));
  assert.ok(!['.a > * + .b', '.a + p', '.a + [hidden]', '.a > :where(:not(:first-child))', '.a ~ .b:not(.c)'].some(anyAfter));
  assert.ok(sheets.length > 5);
  const found = sheets.flatMap((file) => {
    const text = readFileSync(new URL(file.replaceAll('\\', '/'), ui), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (words) => words.replace(/[^\n]/g, ' '));
    return [...text.matchAll(/([^{};]+)\{/g)].filter(([, selector]) => !/^\s*@/.test(selector!) && anyAfter(selector!.trim())).map(({ index, 1: selector }) => `ui/${file}:${text.slice(0, index).split('\n').length} ${selector!.trim()}`);
  });
  assert.deepEqual(found, [], 'write `.list > :where(:not(:first-child))`, which means the same and weighs the same');
});
