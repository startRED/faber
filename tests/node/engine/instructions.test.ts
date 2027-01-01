// The instructions of the person's own models over the store's own file.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { instructions } from '../../../src/engine/instructions.ts';
import type { ModelInstruction } from '../../../src/shared/store.ts';
import { openStore } from '../../../src/store/store.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf } from './support/local_desk.ts';

const call = { outside: false, checkRevoked: () => {} };
const one: ModelInstruction = { id: 'a', name: ' How to work ', text: 'Test first.', rules: 'Be brief.', models: ['local:x', 'local:x'], on: true };

test('an instruction is saved, changed and deleted, and is there after a restart', async () => {
  const dir = temporaryFolder('instructions-');
  const parts = { parts: { sanitizeLedger: (ledger: never) => ledger } };
  const store = await openStore(dir, parts);
  const { handlers } = instructions({ store } as unknown as Services);
  assert.deepEqual(await handlers.save_model_instruction!({ instruction: one }, call), [{ ...one, name: 'How to work', models: ['local:x'] }]);
  await handlers.save_model_instruction!({ instruction: { ...one, id: 'b', name: 'Tone' } }, call);
  await handlers.save_model_instruction!({ instruction: { ...one, on: false } }, call);
  assert.equal(await keyOf(Promise.resolve(handlers.save_model_instruction!({ instruction: { ...one, name: '' } }, call))), 'error.instruction.name');
  await store.close();
  const again = await openStore(dir, parts);
  const later = instructions({ store: again } as unknown as Services).handlers;
  assert.deepEqual((await later.model_instructions!({}, call)).map(({ id, on }) => [id, on]), [['a', false], ['b', true]]);
  assert.deepEqual((await later.remove_model_instruction!({ id: 'a' }, call)).map(({ id }) => id), ['b']);
  for (let n = 0; n < 19; n += 1) await later.save_model_instruction!({ instruction: { ...one, id: `n${n}` } }, call);
  assert.equal(await keyOf(Promise.resolve(later.save_model_instruction!({ instruction: { ...one, id: 'more' } }, call))), 'error.instruction.full');
  await again.close();
});

test('a file the person picks comes as a name and its text; one that is not text, or too big, is refused', async () => {
  const dir = temporaryFolder('instructions-');
  let path: string | null = null;
  const { handlers } = instructions({ store: {}, shell: async () => ({ path }) } as unknown as Services);
  const read = () => Promise.resolve(handlers.read_instruction_file!({}, call));
  const file = (name: string, content: string | Uint8Array): void => writeFileSync((path = join(dir, name)), content);
  assert.equal(await read(), null, 'the person closed the dialog');
  file('how-i-work.md', '\ufeff# Research\r\nAsk for sources.\r\n');
  assert.deepEqual(await read(), { name: 'how-i-work', text: '# Research\nAsk for sources.' });
  file('photo.txt', new Uint8Array([0xff, 0xfe, 0xc3]));
  assert.equal(await keyOf(read()), 'error.instruction.file');
  file('book.txt', 'a'.repeat(200_000));
  assert.equal(await keyOf(read()), 'error.instruction.long');
});
