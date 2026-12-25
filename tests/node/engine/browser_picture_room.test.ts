// The room the browser's pictures have in a conversation: shared with the answers' own pictures, and enough names for the
// longest call.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, openSync, ftruncateSync, closeSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { ANSWER_PICTURES_DIR, MAX_PICTURES_BYTES } from '../../../src/core/browser.ts';
import { browserPictures } from '../../../src/engine/browser/pictures.ts';
import { newId } from '../../../src/lib/ids.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('picture-room');
const pictures = (name: string) => {
  const dataDir = join(root, name);
  mkdirSync(join(dataDir, 'attachments', 'c'), { recursive: true });
  const services = { dataDir, newId, tell: () => {}, store: { conversations: { exists: () => true } }, conversations: { get: () => ({ id: 'c', messages: [] }), edit: () => {} }, plans: { shown: () => null } };
  return { dir: join(dataDir, 'attachments', 'c'), port: browserPictures(services as unknown as Services) };
};
const bytes = (size: number) => new Uint8Array(size).fill(1);

test('a browser picture gets only the room the answers’ pictures left, and theirs stay', async () => {
  const at = pictures('shared');
  const answers = join(at.dir, ANSWER_PICTURES_DIR);
  mkdirSync(answers);
  const answer = join(answers, 'before-answer-1.jpg');
  // All the room but 160 bytes, without writing it.
  const file = openSync(answer, 'w');
  ftruncateSync(file, MAX_PICTURES_BYTES - 160);
  closeSync(file);
  assert.equal(await at.port.publish('c', 'large', null, [{ id: 'large', bytes: bytes(161) }]), false);
  assert.equal(await at.port.publish('c', 'fits', null, [{ id: 'fits', bytes: bytes(160) }]), true);
  assert.equal(readdirSync(at.dir).filter((name) => name.startsWith('site-')).length, 1);
  assert.ok(existsSync(answer));
});

test('a call with the longest id keeps its picture of each size beside its own', async () => {
  const at = pictures('long');
  const call = 'x'.repeat(120);
  assert.equal(await at.port.publish('c', call, null, [{ id: `${call}-s1`, bytes: bytes(1) }, { id: call, bytes: bytes(1) }]), true);
  assert.equal(readdirSync(at.dir).length, 2);
});
