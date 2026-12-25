import assert from 'node:assert/strict';
import test from 'node:test';
import themes from '../../../src-tauri/src/themes.json' with { type: 'json' };
import { appearanceMap, hueBlock, lookOf, parseAppearance, parseThemeFile, preview, storedLook, themeFileText, usableAppearance, validated } from '../../../src/host/look.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Look } from '../../../src/shared/host.ts';

const bases = [...themes['user-controls'].themes, ...themes['user-controls'].presets];
const failingPairs = (look: Look): string[] => look.checks.filter((c) => !c.pass).map((c) => `${c.a} / ${c.b}`);
const refused = (work: () => unknown): [string, string | undefined] => {
  try {
    work();
  } catch (e) {
    assert.ok(e instanceof Fail);
    return [e.key, e.detail];
  }
  assert.fail('it was accepted');
};

test('the hue block passes its boundaries, refuses inside the bands and names the nearest meaning', () => {
  for (const h of [64, 221, 269, 350, 349, 100]) assert.equal(hueBlock(h), undefined, `${h}`);
  for (const h of [63.9, 221.1, 268.9, 350.1, 355, 5, 0]) assert.ok(hueBlock(h), `${h}`);
  assert.deepEqual([39, 20, 30, 27, 240].map((h) => hueBlock(h)?.key.slice('error.look.near'.length)), ['Amber', 'Claude', 'Amber', 'Amber', 'Codex']);
});

test('every factory look passes all pairs, matches the table of the file and reads on its own frame', () => {
  for (const id of bases) {
    const look = lookOf({ base: id });
    assert.equal(look.checks.length, 26, id);
    assert.deepEqual(failingPairs(look), [], id);
    const table = (themes as unknown as { contrast: Record<string, Record<string, number>> }).contrast[id]!;
    for (const c of look.checks) assert.ok(Math.abs(table[`${c.a} / ${c.b}`]! - c.ratio) <= 0.01, `${id} ${c.a} / ${c.b}`);
    assert.ok(validated({ base: id }), id);
  }
});

test('the saved shape reads back and every refusal names its field', () => {
  const saved = { base: 'oficina', accent: '#ABCDEF', textSize: 15.5, density: 0.8, effects: { glow: false } };
  const a = parseAppearance(saved, false);
  assert.deepEqual(a, { base: 'oficina', accent: '#abcdef', textSize: 15.5, density: 0.8, effects: { ambient: true, texture: true, glow: false } });
  assert.deepEqual(parseAppearance(appearanceMap(a), false), a);
  for (const [bad, field] of [[{}, 'base'], [{ base: 'sala', mode: 'dark' }, 'mode'], [{ base: 'sala', corners: 2 }, 'corners']] as const) {
    assert.deepEqual(refused(() => parseAppearance(bad, false)), ['error.look.fileInvalid', field]);
  }
  const header = { base: 'sala', format: 'faber-theme', version: 1, name: 'x' };
  assert.equal(refused(() => parseAppearance(header, false))[1], 'format');
  assert.ok(parseAppearance(header, true));
});

test('a failing pair or an unreadable frame blocks the save, and the preview still shows it', () => {
  for (const [colors, pair] of [[{ bg: '#6b6b6b' }, 'amber-ink / bg'], [{ s3: '#f3f2ee' }, 'ink / s3'], [{ s1: '#bab9b3' }, 'ink-2 / s1']] as const) {
    const [key, detail] = refused(() => validated({ base: 'sala', colors }));
    assert.equal(key, 'error.look.pairFailed');
    assert.ok(detail!.includes(pair), pair);
    assert.ok(failingPairs(preview({ base: 'sala', colors })).includes(pair));
  }
  assert.deepEqual(refused(() => validated({ base: 'sala', colors: { frame: '#ffffff' } })), ['error.look.pairFailed', 'ink / frame, ink-2 / frame, ink-3 / frame']);
});

test('the accent is fixed to 3 and 4.5 to 1, and a fix that lands on a meaning colour is refused', () => {
  const fixed = lookOf({ base: 'sala', accent: '#0b5d3b' });
  assert.deepEqual(fixed.notices, ['look.accentAdjusted']);
  assert.deepEqual(lookOf({ base: 'sala', accent: '#8fdcb8' }).notices, []);
  assert.equal(refused(() => lookOf({ base: 'sala', accent: '#001b54' }))[0], 'error.look.nearCodex');
  assert.equal(lookOf({ base: 'sala', accent: '#f3f0e8' }).vars['accent-ink'], '#000000');
  assert.equal(lookOf({ base: 'manha', accent: '#28604f' }).vars['accent-ink'], '#ffffff');
});

test('grounds, a new bg and the choices become tokens', () => {
  const light = lookOf({ base: 'sala', ground: 'manha' });
  assert.deepEqual([light.vars.bg, light.scheme, failingPairs(light)], ['#f3f5f0', 'light', []]);
  assert.deepEqual(lookOf({ base: 'sala', ground: 'sala' }), lookOf({ base: 'sala' }));
  assert.equal(lookOf({ base: 'oficina', colors: { bg: '#101826' } }).vars.amber, lookOf({ base: 'sala' }).vars.amber);
  assert.equal(lookOf({ base: 'oficina', colors: { s2: '#202020' } }).vars.amber, lookOf({ base: 'oficina' }).vars.amber);
  const v = lookOf({ base: 'sala', textFont: 'plex', headingFont: 'book', textSize: 15, density: 0.8, corners: 1.6, effects: { ambient: false, texture: false, glow: false } }).vars;
  assert.deepEqual([v['fs-ui'], v['fs-read'], v.dens, v['r-md'], v['r-xs'], v.grain, v['focus-light'], v['amb-hole']], ['15px', '16.5px', '0.8', '16px', '10px', '0', '0 0 0 0 transparent', 'none']);
  const sizes = lookOf({ base: 'oficina', textSize: 16 }).vars;
  assert.deepEqual(['fs-xs', 'fs-sm', 'fs-ui', 'fs-read', 'fs-lead', 'nav-size'].map((k) => sizes[k]), ['14px', '15px', '16px', '17.5px', '19px', '20px']);
  assert.equal(lookOf({ base: 'alto' }).motion, 'reduced');
  assert.equal(lookOf({ base: 'cobalto' }).appearance.headingFont, undefined);
});

test('an old or failing saved appearance falls back to the default look and is not shown', () => {
  const old = { mode: 'dark', density: 'comfortable' };
  assert.deepEqual(storedLook(old), lookOf({ base: 'sala' }));
  assert.equal(usableAppearance(old), undefined);
  assert.equal(usableAppearance({ base: 'sala', colors: { s3: '#f3f2ee' } }), undefined);
  assert.equal(storedLook({ base: 'oficina' }).appearance.base, 'oficina');
});

test('a theme file is written with floats, reads back and refuses what is not one', () => {
  const text = themeFileText({ base: 'sala', textSize: 16 }, 'Mine');
  assert.ok(text.startsWith('{\n  "format": "faber-theme",\n  "version": 1,\n  "name": "Mine",\n  "base": "sala",\n  "textSize": 16.0\n}'), text);
  assert.deepEqual(parseThemeFile(Buffer.from(text)), { name: 'Mine', base: 'sala', textSize: 16 });
  assert.equal(refused(() => parseThemeFile(Buffer.from('{}')))[1], 'format');
  assert.equal(refused(() => parseThemeFile(new Uint8Array(2_000_000)))[0], 'error.look.fileTooBig');
  assert.equal(refused(() => themeFileText({ base: 'sala' }, ''))[1], 'name');
});
