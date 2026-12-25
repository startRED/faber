import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FILE, REQUESTS, counts, isRequest, note } from '../../../src/store/look_log.ts';
import { temporaryFolder } from '../temp.ts';

test('a line holds only the event, the sign, the area and the time', async () => {
  const dir = temporaryFolder('look');
  await note(dir, 7, 'offered', 'look.fixed', 'project');
  assert.equal(readFileSync(join(dir, FILE), 'utf8'), '{"area":"project","at":7,"event":"offered","sign":"look.fixed"}\n');
});

test('counts come per sign and area and skip what does not parse', async () => {
  const dir = temporaryFolder('look');
  assert.deepEqual(await counts(dir), []);
  await note(dir, 1, 'offered', 'look.fixed', 'chat');
  await note(dir, 1, 'offered', 'look.fixed', 'chat');
  await note(dir, 1, 'used', 'look.fixed', 'chat');
  await note(dir, 1, 'offered', 'look.sameText', 'project');
  appendFileSync(join(dir, FILE), 'not json\n[1]\n');
  assert.deepEqual(await counts(dir), [
    { sign: 'look.fixed', area: 'chat', offered: 2, used: 1 },
    { sign: 'look.sameText', area: 'project', offered: 1, used: 0 },
  ]);
});

test('the log stops growing at its limit', async () => {
  const dir = temporaryFolder('look');
  writeFileSync(join(dir, FILE), 'x'.repeat(200_000));
  await note(dir, 1, 'offered', 'look.fixed', 'chat');
  assert.equal(statSync(join(dir, FILE)).size, 200_000);
});

test('only the request the button writes is recognised, in every language', () => {
  assert.ok(isRequest('Look for the same kind of mistake you just fixed in the other places it could be.'));
  assert.ok(isRequest('  Procure o mesmo tipo de erro que você acabou de corrigir.\n\nAlso the tests'));
  assert.ok(!isRequest('Please look for the same kind of mistake'));
  assert.ok(!isRequest(''));
  for (const [i, language] of ['en', 'pt-BR', 'es', 'fr', 'de'].entries()) {
    assert.ok(readFileSync(join(import.meta.dirname, `../../../ui/locales/${language}.ts`), 'utf8').includes(REQUESTS[i]!), language);
  }
});
