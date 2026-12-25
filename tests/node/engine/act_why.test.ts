// Every reason the engine gives for waking a conversation or for what it did has a text in each language. Ported from
// `engine/tests/locales.rs`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const repo = join(import.meta.dirname, '../../..');
const sources = (folder: string): string[] => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).map((name) => readFileSync(join(folder, name), 'utf8'));

test('every reason the engine writes as act.why has one text in every language', () => {
  const keys = [...new Set(sources(join(repo, 'src')).flatMap((text) => [...text.matchAll(/['"`](act\.why\.\w+)['"`]/g)].map((found) => found[1]!)))];
  assert.ok(keys.includes('act.why.keepGoing') && keys.includes('act.why.routerTimeout'), keys.join());
  for (const language of ['en', 'pt-BR', 'es', 'fr', 'de']) {
    const locale = readFileSync(join(repo, 'ui/locales', `${language}.ts`), 'utf8');
    for (const key of keys) assert.equal(locale.split(`"${key}":`).length + locale.split(`'${key}':`).length - 2, 1, `${language}: ${key}`);
  }
});
