// The person's PATH in the registry, always in a key of this run's own: the real one is never read or written here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { lockFile, readUserPath, writeUserPath } from '../../../src/native/index.ts';
import { registerPath, type UserPath } from '../../../src/store/install/user_path.ts';
import { temporaryFolder } from '../temp.ts';
import { windows } from './helpers.ts';

const only = { skip: !windows };
const KEY = `Software\\faber-test-path-${process.pid}`;
const FULL = `HKEY_CURRENT_USER\\${KEY}`;
const REG = path.join(process.env.SystemRoot ?? '', 'System32', 'reg.exe');
const reg = (...args: string[]): Buffer => execFileSync(REG, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
const folder = windows ? temporaryFolder('path') : '';
after(() => { if (windows) try { reg('delete', FULL, '/f'); } catch { /* No test made it. */ } });

/** Puts these very bytes in the value, whatever they are. */
const put = (type: number, bytes: Uint8Array): void => {
  const file = path.join(folder, 'in.reg');
  writeFileSync(file, `\ufeffWindows Registry Editor Version 5.00\r\n\r\n[${FULL}]\r\n"Path"=hex(${type.toString(16)}):${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join(',')}\r\n`, 'utf16le');
  reg('import', file);
};
/** The value as another program sees it: its kind and its bytes. */
const kept = (): string => {
  const file = path.join(folder, 'out.reg');
  reg('export', FULL, file, '/y');
  return readFileSync(file, 'utf16le').replaceAll('\\\r\n  ', '').split('\r\n').find((line) => line.startsWith('"Path"')) ?? '';
};
const text = (value: string): Buffer => Buffer.from(value, 'utf16le');
const [PLAIN, BINARY, EXPAND, NUMBER, MANY] = [1, 3, 2, 4, 7];

test('a PATH is read and written whole, in its own kind', only, async () => {
  assert.equal(await readUserPath(KEY), null, 'no key');
  reg('add', FULL, '/v', 'Other', '/d', 'x', '/f');
  assert.equal(await readUserPath(KEY), null, 'no value');
  const long = Array.from({ length: 900 }, (_, i) => `C:\\Ferramentas ação 你好 😀\\${i}`).join(';');
  for (const kind of ['expand', 'plain'] as const) {
    for (const one of ['%USERPROFILE%\\bin;C:\\a;;C:\\a\\;', '', long]) {
      await writeUserPath(KEY, { text: one, kind });
      assert.deepEqual(await readUserPath(KEY), { text: one, kind });
    }
  }
  await writeUserPath(KEY, { text: 'C:\\b', kind: 'expand' });
  assert.equal(kept(), `"Path"=hex(2):${[...text('C:\\b\0')].map((byte) => byte.toString(16).padStart(2, '0')).join(',')}`);
  await writeUserPath(KEY, { text: 'C:\\b', kind: 'plain' });
  assert.equal(kept(), '"Path"="C:\\\\b"');
  // With no zero at its end, or several.
  put(EXPAND, text('C:\\a'));
  assert.deepEqual(await readUserPath(KEY), { text: 'C:\\a', kind: 'expand' });
  put(PLAIN, text('C:\\a\0\0'));
  assert.deepEqual(await readUserPath(KEY), { text: 'C:\\a', kind: 'plain' });
});

/** As the running app does it, over this run's own key and lock. */
const own: UserPath = { read: () => readUserPath(KEY), write: (value) => writeUserPath(KEY, value), lock: () => lockFile(path.join(folder, 'path.lock')) };

test('folders added at once are all kept, with the entry another program writes in between', only, async () => {
  const names = Array.from({ length: 8 }, (_, i) => `C:\\new ${i}`);
  for (let round = 0; round < 25; round++) {
    await writeUserPath(KEY, { text: 'C:\\a', kind: 'expand' });
    await Promise.all(names.map((name) => registerPath(name, own)));
    const { text: now, kind } = (await readUserPath(KEY))!;
    assert.deepEqual([now.split(';').sort(), kind], [['C:\\a', ...names], 'expand']);
  }
  await writeUserPath(KEY, { text: 'C:\\a', kind: 'expand' });
  let looks = 0;
  const read: UserPath['read'] = async () => {
    // Between the first look and the write.
    if (++looks === 2) reg('add', FULL, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', 'C:\\a;C:\\other', '/f');
    return readUserPath(KEY);
  };
  await registerPath('C:\\new', { ...own, read });
  assert.deepEqual(await readUserPath(KEY), { text: 'C:\\a;C:\\other;C:\\new', kind: 'expand' });
});

test('one that cannot be understood is an error, and adding a folder leaves it as it was', only, async () => {
  const good = text('C:\\a;C:\\b\0');
  for (const [type, bytes] of [[NUMBER, Buffer.from([1, 0, 0, 0])], [BINARY, good], [MANY, good], [EXPAND, Buffer.concat([text('C:\\a;'), Buffer.from([0, 0xd8]), text(';C:\\b\0')])], [PLAIN, good.subarray(0, 5)]] as const) {
    put(type, bytes);
    const before = kept();
    assert.notEqual(before, '');
    await assert.rejects(readUserPath(KEY), { code: 'InvalidData' }, before);
    await assert.rejects(registerPath('C:\\new', own));
    assert.equal(kept(), before);
  }
  put(EXPAND, text('%USERPROFILE%\\bin;C:\\a\0'));
  await registerPath('C:\\new', own);
  assert.deepEqual(await readUserPath(KEY), { text: '%USERPROFILE%\\bin;C:\\a;C:\\new', kind: 'expand' });
  const before = kept();
  await assert.rejects(writeUserPath(KEY, { text: 'C:\\\ud800', kind: 'expand' }), { code: 'InvalidInput' });
  assert.equal(kept(), before);
});

test('no name stands for the whole registry of the person', only, async () => {
  for (const key of ['', '\\', 'a\0b']) {
    await assert.rejects(readUserPath(key), { code: 'InvalidInput' });
    await assert.rejects(writeUserPath(key, { text: 'x', kind: 'plain' }), { code: 'InvalidInput' });
  }
});
