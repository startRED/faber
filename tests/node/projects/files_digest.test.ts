import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { digest, digestAt, digestPaced, type Files, filesWithin } from '../../../src/projects/project_skills/files.ts';
import { temporaryFolder } from '../temp.ts';

const LIMITS = { files: 400, bytes: 4 * 1024 * 1024 };

test('the paced hash is the plain one, whatever the ends of lines and wherever a piece ends', async () => {
  const line = `${'x'.repeat(37)}\r\n`;
  const long = line.repeat(20_000);
  const texts = ['', 'a', '\r\n', 'a\r\nb\r\n', 'a\r\nb\n', '\n', 'a\r\0\r\n', '\r\r\n', long, `${long}\n`, `${long}\0`, `${'y'.repeat(256 * 1024 - 1)}\r\nend\r\n`, `${'y'.repeat(256 * 1024 - 1)}\rz\r\n`, long.replaceAll('\r', '')];
  const all: Files = texts.map((text, at) => [`f${at}`, Buffer.from(text)]);
  for (const one of all) assert.equal(await digestPaced([one]), digest([one]), one[0]);
  assert.equal(await digestPaced(all), digest(all));
});

test('files are read again only when one changed, even under the same size and time', async () => {
  const folder = temporaryFolder('digest');
  const [first, inner] = [join(folder, 'a.md'), join(folder, 'in', 'b.md')];
  mkdirSync(join(folder, 'in'));
  writeFileSync(first, 'one');
  writeFileSync(inner, 'two');
  const old = new Date(Date.now() - 60_000);
  const opened = mock.method(fsp, 'open');
  syncBuiltinESMExports();
  try {
    const at = async (path = folder): Promise<string | undefined> => {
      const said = await digestAt(path, lstatSync(path), LIMITS);
      const right = lstatSync(path).isDirectory() ? digest(await filesWithin(path, LIMITS)) : undefined;
      if (right !== undefined) assert.equal(said, right);
      return said;
    };
    const reads = async (path?: string): Promise<number> => {
      const before = opened.mock.callCount();
      await digestAt(path ?? folder, lstatSync(path ?? folder), LIMITS);
      return opened.mock.callCount() - before;
    };
    await at();
    assert.equal(await reads(), 2, 'just written: it may be written again under the same time');
    await new Promise((next) => setTimeout(next, 2_100));
    const settled = await at();
    assert.equal(await reads(), 0);
    writeFileSync(inner, 'TWO');
    utimesSync(inner, old, old);
    assert.notEqual(await at(), settled);
    const { mtimeMs, size } = statSync(inner);
    writeFileSync(inner, 'two');
    utimesSync(inner, old, old);
    assert.deepEqual([statSync(inner).mtimeMs, statSync(inner).size], [mtimeMs, size]);
    assert.equal(await at(), settled, 'the time the system keeps for itself tells them apart');
    writeFileSync(join(folder, 'c.md'), '');
    assert.notEqual(await at(), settled);
    rmSync(join(folder, 'c.md'));
    assert.equal(await at(), settled);
    assert.equal(await digestAt(first, lstatSync(first), LIMITS), digest([['', Buffer.from('one')]]));
    await assert.rejects(digestAt(folder, lstatSync(folder), { files: 1, bytes: 10 }));
    await assert.rejects(digestAt(folder, lstatSync(folder), { files: 9, bytes: 5 }), /too large/);
  } finally {
    opened.mock.restore();
    syncBuiltinESMExports();
  }
});
