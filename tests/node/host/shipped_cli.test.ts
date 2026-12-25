import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { shippedCli } from '../../../src/host/serve.ts';
import { temporaryFolder } from '../temp.ts';

test('the shipped command line is the one beside the installed program, and only a file', () => {
  const folder = temporaryFolder('shipped-cli');
  const program = join(folder, 'faber.exe');
  assert.equal(shippedCli(program), undefined, 'a run from the sources has none');
  mkdirSync(join(folder, 'bin', 'faber.exe'), { recursive: true });
  assert.equal(shippedCli(program), undefined);
  const other = join(folder, 'other');
  mkdirSync(join(other, 'bin'), { recursive: true });
  writeFileSync(join(other, 'bin', 'faber.exe'), '');
  assert.equal(shippedCli(join(other, 'faber.exe')), join(other, 'bin', 'faber.exe'));
});
