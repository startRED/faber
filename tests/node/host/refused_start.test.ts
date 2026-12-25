import assert from 'node:assert/strict';
import { test } from 'node:test';
import { message, words } from '../../../src/desktop/refusal.ts';
import { refusedStart } from '../../../src/host/electron.ts';
import { NativeError } from '../../../src/native/index.ts';
import { Fail } from '../../../src/shared/failure.ts';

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
