// What sessions are given of the catalog: the words of the shipped skills, their room, and which copy of them is trusted.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { catalog } from '../../../src/projects/tools/catalog.ts';
import { checkForLaunch } from '../../../src/projects/tools/kits/check.ts';
import { CONTEXT_BUDGET } from '../../../src/projects/tools/kits/choose.ts';
import { folderDigest } from '../../../src/projects/tools/kits/files.ts';
import { COMPACT_INDEX_BUDGET } from '../../../src/projects/tools/kits/profile.ts';
import { checkedDescription, instructions, type Kit, kits, skillIndex } from '../../../src/projects/tools/kits.ts';
import { heldClock, item, NODE, rewrite, shop, skills, type Files } from './support/tool_store.ts';

test('a skill’s description is read in the forms shipped ones take, and stays short on a character boundary', () => {
  for (const [header, expected] of [
    ['description: Explain code\n  before editing it.\nmetadata:\n  description: Wrong field', 'Explain code before editing it.'],
    ['description: >-\n  Explain code\n  before editing it.\nname: sample', 'Explain code before editing it.'],
    ['description: |\n  Explain code\n  before editing it.\nname: sample', 'Explain code before editing it.'],
    ['description: "Explain \\"quoted\\" code."', 'Explain "quoted" code.'],
    ["description: 'Explain someone''s code.'", "Explain someone's code."],
    ['name: sample', 'fallback'],
    ['description: "', '"'],
  ] as const) assert.equal(checkedDescription(`---\r\n${header}\r\n---\r\nBody description: not metadata`, 'fallback'), expected, header);
  const cut = checkedDescription(`---\ndescription: ${'Éclairage sûr. '.repeat(100)}\n---\n`, 'fallback');
  assert.ok(Buffer.byteLength(cut) <= 160 && cut.endsWith('...') && !cut.includes('\n') && !cut.includes('\u{FFFD}'), cut);
});

test('all shipped skills leave the context room for a pinned skill and the servers a thread keeps', async () => {
  const shipped = catalog().filter((one) => one.runtime === undefined);
  const shelf = await shop(shipped.map((one) => {
    const files: Files = one.server
      ? { [one.server.entry]: 'checked server fixture' }
      : { 'SKILL.md': `---\nname: ${one.cliName ?? one.id}\ndescription: >\n  Checked capability for ${one.id}. ${'Useful original description. '.repeat(20)}\n---\n${'x'.repeat(one.id === 'systematic-debugging' ? 11_000 : 100)}` };
    return [one, files] as const;
  }));
  const ask = async (request: string, previous: string[] = []): Promise<Kit> => {
    const kit = await shelf.ask(request, { permissions: 'dontAsk', previous });
    kit.release();
    return kit;
  };
  const check = (kit: Kit): string | undefined => {
    const index = skillIndex(kit.choice)!;
    assert.ok(Buffer.byteLength(index) <= COMPACT_INDEX_BUDGET, `${Buffer.byteLength(index)} bytes`);
    assert.ok(index.includes('faber:systematic-debugging; use: Diagnose a software failure'), index);
    assert.ok(kit.choice.servers.some((server) => server.name === 'faber-chrome-devtools'));
    return instructions(kit.choice).text;
  };
  const selected = await ask('Measure my page with @chrome-devtools and debug its crash');
  assert.ok(selected.report.ids.includes('chrome-devtools'));
  assert.equal(check(selected), undefined);
  assert.equal(check(await ask('Debug the crash', ['chrome-devtools'])), undefined);
  await shelf.kits.setAlways('systematic-debugging', true);
  await shelf.kits.setAlways('chrome-devtools', true);
  const pinned = check(await ask('Debug the crash'))!;
  assert.ok(Buffer.byteLength(pinned) + 4096 + 256 <= CONTEXT_BUDGET);
  assert.ok(pinned.includes('x'.repeat(11_000)));
});

test('a copy that differs is never explained by reading a catalog source through a link: it counts as unread, not damaged', { skip: process.platform !== 'win32' }, async () => {
  const shelf = await skills(['debug', 'debugging', 100]);
  const kit = await shelf.ask('@debug');
  kit.release();
  const copy = join(kit.choice.ready!.snapshot!.root, 'skills/debug/SKILL.md');
  rmSync(copy);
  writeFileSync(copy, 'only the copy changed');
  const source = shelf.folder('debug');
  const outside = join(shelf.dir, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'SKILL.md'), 'different external bytes');
  rmSync(source, { recursive: true });
  symlinkSync(outside, source, 'junction');
  const checked = await checkForLaunch(shelf.store, kit.choice);
  assert.deepEqual([checked.damaged, checked.unread, checked.choice.skillIds], [[], true, []]);
});

test('many asks to prepare make one copy, and a store that trusts another pin never takes it for its own', async () => {
  const shelf = await skills(['debug', 'debugging', 1000]);
  let copies = 0;
  const copy = shelf.store.parts.copy.bind(shelf.store.parts);
  shelf.store.parts.copy = async (...given) => (copies++, copy(...given));
  await Promise.all([shelf.kits.prepare(), shelf.kits.prepare(), shelf.kits.prepare()]);
  assert.equal(copies, 1);
  const changed = shelf.items.map((one) => ({ ...one, digest: 'another trusted pin' }));
  const other = kits({ ...shelf.store, items: changed, resources: changed }, { clock: heldClock(), node: () => NODE, vram: async () => null });
  const kit = await other.kit({ vendor: 'codex', area: 'project', permissions: 'ask', request: '@debug', disabled: [], folder: undefined, stacks: [], wait: true });
  assert.deepEqual(kit.report.ids, []);
  kit.release();
  other.close();
});

test('a skill that the CLI knows by another name is asked for by its catalog name, listed by the other and kept under the catalog’s', async () => {
  const shelf = await shop([[item('catalog-debug', 'debugging', { cliName: 'native-debug' }), { 'SKILL.md': 'x'.repeat(10) }]]);
  const kit = await shelf.ask('Use catalog-debug on my app crash', { vendor: 'claude' });
  assert.deepEqual([kit.report.ids, kit.report.error], [['catalog-debug'], undefined]);
  assert.ok(kit.choice.skillIds.includes('catalog-debug'));
  assert.ok(skillIndex(kit.choice)!.includes('faber:native-debug;'));
  assert.ok(existsSync(join(kit.choice.ready!.snapshot!.root, 'skills/catalog-debug/SKILL.md')));
  kit.release();
});

test('a changed pin gets a copy of its own, and the old one stays while a session reads it', async () => {
  const shelf = await skills(['debug', 'debugging', 10]);
  const old = await shelf.ask('@debug');
  const before = old.choice.ready!.snapshot!.root;
  rewrite(join(shelf.folder('debug'), 'SKILL.md'), 'new pinned instructions');
  shelf.items[0] = { ...shelf.items[0]!, digest: await folderDigest(shelf.folder('debug')) };
  await shelf.kits.changed(true);
  const next = await shelf.ask('@debug');
  const after = next.choice.ready!.snapshot!.root;
  assert.notEqual(after, before);
  assert.equal(readFileSync(join(before, 'skills/debug/SKILL.md'), 'utf8'), 'x'.repeat(10));
  old.release();
  await shelf.kits.changed(true);
  await shelf.kits.prepare();
  assert.ok(!existsSync(before) && existsSync(after));
  next.release();
});

test('the room is judged by the checked copy, not by a source that shrank since, and a changed switch checks the sources again', async () => {
  const shelf = await skills(['one', 'design', 9000], ['two', 'design', 9000]);
  const chat = () => shelf.ask('@one @two', { area: 'chat' });
  const first = await chat();
  assert.equal(first.report.ids.length, 1);
  for (const id of ['one', 'two']) rewrite(join(shelf.folder(id), 'SKILL.md'), 'x');
  first.release();
  const next = await chat();
  assert.equal(next.report.ids.length, 1);
  assert.ok(Buffer.byteLength(instructions(next.choice).text!) <= CONTEXT_BUDGET);
  next.release();
  await shelf.enable('two', false);
  const changed = await chat();
  assert.deepEqual(changed.report.ids, []);
  changed.release();
});

test('graphics memory that could not be read is asked again, and one that was read is kept', async () => {
  const shelf = await shop([[item('gpu-audio', 'music', { runtime: { kind: 'file', source: 's', sha256: 'pinned', size: 6, weights_license: '', capability: 'music', command: 'payload', min_vram_mb: 4096 } }), { 'SKILL.md': 'x', '../payload': 'pinned' }]]);
  let free: number | null = null;
  let asked = 0;
  const own = kits(shelf.store, { clock: heldClock(), node: () => NODE, vram: async () => (asked++, free) });
  const listed = async (): Promise<boolean> => {
    await own.changed(true);
    await own.prepare();
    const kit = await own.kit({ vendor: 'codex', area: 'project', permissions: 'ask', request: '', disabled: [], folder: undefined, stacks: [], wait: true });
    kit.release();
    return kit.choice.runtimes.includes('gpu-audio');
  };
  assert.equal(await listed(), false);
  free = 4096;
  assert.equal(await listed(), true);
  const before = asked;
  assert.equal(await listed(), true);
  assert.equal(asked, before);
  own.close();
});
