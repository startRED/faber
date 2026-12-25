import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import * as s from '../../../src/core/screens.ts';

test('each kind of screen has its common sizes, named by size or kind', () => {
  assert.deepEqual(s.sizesOf(['phone']).map(s.viewportName), ['390x844', '360x800']);
  assert.equal(s.sizesOf(s.ALL).length, s.SIZES.length);
  const laptop = s.named(' 1536×864 ');
  assert.deepEqual([laptop?.scale, laptop && s.mobile(laptop)], [1.25, false]);
  assert.equal(s.viewportName(s.named('phone') as s.Viewport), '390x844');
  assert.equal(s.viewportName(s.named('MAC') as s.Viewport), '1440x900');
  assert.equal(s.named('800x600'), null);
  assert.equal(s.viewportWords(s.SIZES[7] as s.Viewport), 'a phone, 390x844 at 3x');
  assert.equal(s.viewportWords(s.SIZES[1] as s.Viewport), 'a PC, 1536x864 at 1.25x');
  assert.equal(s.viewportWords({ screen: 'pc', width: 1, height: 1, scale: 1.5 }), 'a PC, 1x1 at 1.5x');
  assert.deepEqual([s.screensOf('desktop'), s.screensOf('mobile')], [['pc', 'mac'], ['tablet', 'phone']]);
});

const base = join(import.meta.dirname, '../../../node_modules/.cache/faber-tests');
const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

test('where a project runs is told from its files', async () => {
  const kind = (files: [string, string][]) => {
    mkdirSync(base, { recursive: true });
    const dir = mkdtempSync(join(base, 'screens-'));
    made.push(dir);
    for (const [path, text] of files) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    return s.kindOf(dir);
  };
  const deps = (key: string, name: string) => JSON.stringify({ [key]: { [name]: '1' } });
  for (const [files, expected] of [
    [[], 'web'],
    [[['package.json', deps('dependencies', 'react')]], 'web'],
    [[['package.json', deps('devDependencies', 'electron')]], 'desktop'],
    [[['src-tauri/tauri.conf.json', '{}']], 'desktop'],
    [[['app/package.json', deps('dependencies', 'expo')]], 'mobile'],
    [[['package.json', deps('dependencies', '@ionic/react')]], 'mobile'],
    [[['android/x', ''], ['ios/x', '']], 'mobile'],
    [[['android/x', '']], 'web'],
    [[['src-tauri/tauri.conf.json', '{}'], ['src-tauri/gen/android/x', '']], 'everywhere'],
    [[['pubspec.yaml', 'name: x']], 'everywhere'],
    [[['package.json', 'not json'], ['electron-builder.yml', '']], 'desktop'],
    [[['package.json', deps('dependencies', 'electron-is-dev')]], 'web'],
  ] as [[string, string][], s.Kind][]) {
    assert.equal(await kind(files), expected, JSON.stringify(files));
  }
});
