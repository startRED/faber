import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { message, RUNNING, words } from '../../../src/desktop/refusal.ts';
import { refusedStart } from '../../../src/host/electron.ts';
import { NativeError } from '../../../src/native/index.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { claimFolder } from '../../../src/store/budget.ts';

test('a folder that stops the start is named to the person, with its own reason', () => {
  const refused = refusedStart(new NativeError('Refused', 'a folder was left behind', { refusal: { why: 'leftover', path: 'D:/data-chat-work' } }));
  assert.deepEqual(refused, { why: 'leftover', path: 'D:/data-chat-work', detail: 'a folder was left behind' });
  const said = words('en');
  assert.notEqual(message(said, refused, 'D:/data'), message(said, { ...refused, why: null }, 'D:/data'), 'its own text, not the general one');
});

test('any other failure is told in its own words, without the stack', () => {
  assert.deepEqual(refusedStart(new Error('the disk is full')), { why: null, path: null, detail: 'the disk is full' });
  assert.deepEqual(refusedStart(new Fail('error.store.locked', 'x')), { why: 'error.store.locked', path: null, detail: 'error.store.locked x' });
  assert.equal(refusedStart(undefined).detail, 'unknown');
});

test('a data folder another Faber has open says so, and to close that one', { skip: process.platform !== 'win32' }, async (t) => {
  const data = mkdtempSync(path.join(tmpdir(), 'faber-refused-'));
  const first = await claimFolder(data);
  t.after(async () => {
    await first.close();
    rmSync(data, { recursive: true, force: true });
  });
  const refused = refusedStart(await claimFolder(data).then(() => assert.fail('two Fabers wrote one folder'), (e: unknown) => e));
  assert.equal(refused.why, RUNNING);
  const texts = ['en', 'pt-BR', 'es', 'fr', 'de'].map((language) => message(words(language), refused, data));
  assert.equal(new Set(texts).size, 5);
  for (const text of texts) assert.ok(!/[{}]/.test(text) && !text.includes('error.'), text);
  assert.match(texts[0]!, /close the other Faber/);
});
