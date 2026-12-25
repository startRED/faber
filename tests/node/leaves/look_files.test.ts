// The theme file and the tokens behind it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import themes from '../../../assets/themes.json' with { type: 'json' };
import { appearanceMap, importTheme, lookOf, parseThemeFile, replaceTarget, themeFileText, validated } from '../../../src/host/look.ts';
import { temporaryFolder } from '../temp.ts';

type Obj = Record<string, any>;
const file = (over: object): Buffer => Buffer.from(JSON.stringify({ format: 'faber-theme', version: 1, name: 'Mine', base: 'oficina', ...over }));

test('a resolved look names every choice of its base', () => {
  const { appearance } = lookOf({ base: 'bancada' });
  assert.deepEqual(appearance, {
    base: 'bancada', ground: 'bancada', accent: '#8fdcb8', textFont: 'plex', headingFont: 'poster',
    textSize: 14.5, density: 1, corners: 1, motion: 'full', effects: { ambient: true, texture: true, glow: true },
  });
});

test('the defaults and the locked colours of the themes file agree with its controls and its hue block', () => {
  const tokens = themes as unknown as Obj;
  const controls = tokens['user-controls'];
  for (const id of [...controls.themes, ...controls.presets]) {
    const own = tokens['defaults'][id];
    assert.ok(own.textFont in controls['text-fonts'], id);
    assert.ok(own.headingFont === undefined || own.headingFont in controls['heading-fonts'], id);
    assert.ok(own.motion in controls.motion, id);
  }
  for (const name of ['amber', 'claude', 'codex']) assert.equal(tokens['locked'][name].hue, tokens['validator']['accent-hue-block'].near[name], name);
});

test('a theme file drops the colours that carry meaning, and one refused accent refuses the whole file', () => {
  const parsed = parseThemeFile(file({ colors: { amber: '#ffffff', 'claude-ink': 'nonsense', codex: 1, s2: '#202020' } }));
  assert.deepEqual(Object.keys(parsed.colors ?? {}), ['s2']);
  assert.throws(() => parseThemeFile(file({ accent: '#f2b13c' })), { key: 'error.look.nearAmber' });
});

test('the example of a theme file that the themes file documents is a valid one', () => {
  const example = (themes as unknown as Obj)['theme-file'].shape as Obj;
  const { format: _format, version: _version, name: _name, ...appearance } = parseThemeFile(Buffer.from(JSON.stringify(example))) as unknown as Obj;
  const { format: _f, version: _v, name: _n, ...given } = example;
  assert.ok(validated(given));
  assert.ok(Object.keys(appearance).length > 3);
  assert.throws(() => parseThemeFile(Buffer.from(JSON.stringify({ ...example, extra: true }))), { key: 'error.look.fileInvalid' });
});

test('an export that fails halfway leaves the old file and nothing beside it', async (t) => {
  const folder = temporaryFolder('theme-export');
  const target = join(folder, 'my-theme.json');
  writeFileSync(target, 'old theme');
  const real = fs.open;
  t.mock.method(fs, 'open', (async (path: string, flags: string) => {
    const handle = await real(path, flags);
    // A disk that fills up after some of the bytes.
    handle.writeFile = (async () => {
      await handle.write('half of the new');
      throw new Error('disk full');
    }) as typeof handle.writeFile;
    return handle;
  }) as never);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await assert.rejects(replaceTarget(target, 'new theme'));
  assert.equal(readFileSync(target, 'utf8'), 'old theme');
  assert.deepEqual(readdirSync(folder), ['my-theme.json']);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  await replaceTarget(target, 'new theme');
  assert.equal(readFileSync(target, 'utf8'), 'new theme');
});

test('a theme file that cannot be read says so with a key, and a written one reads back', async () => {
  const folder = temporaryFolder('theme-import');
  await assert.rejects(importTheme(join(folder, 'missing.json')), { key: 'error.theme.read' });
  mkdirSync(join(folder, 'folder.json'));
  await assert.rejects(importTheme(join(folder, 'folder.json')), { key: 'error.theme.read' });
  writeFileSync(join(folder, 'ok.json'), themeFileText(appearanceMap(lookOf({ base: 'sala' }).appearance), 'Mine'));
  assert.equal((await importTheme(join(folder, 'ok.json'))).name, 'Mine');
});
