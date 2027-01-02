import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { lockFile } from '../../../src/native/index.ts';
import { copyChecked, folderDigest, sweepCopies, temporaryCopy } from '../../../src/projects/tools/kits/files.ts';
import { ABOUT, CHOOSE, COMPACT_INDEX_BUDGET } from '../../../src/projects/tools/kits/profile.ts';
import { CONTEXT_BUDGET, eligible, RUNTIME_INDEX_HEAD } from '../../../src/projects/tools/kits/choose.ts';
import { sweep } from '../../../src/projects/tools/kits/snapshot.ts';
import { instructions, type Kit, resources, skillIndex } from '../../../src/projects/tools/kits.ts';
import type { PermissionMode } from '../../../src/shared/model.ts';
import type { ToolItem } from '../../../src/shared/projects.ts';
import { temporaryFolder } from '../temp.ts';
import { item, rewrite, server, type Shop, shop, skills } from './support/tool_store.ts';

const FULL = { permissions: 'dontAsk' } as const;
/** As a helper whose lead has the server open. */
const OPEN = { ...FULL, opened: ['measure'] };
const root = (kit: Kit): string => kit.choice.ready!.snapshot!.root;
const text = (kit: Kit): string | undefined => instructions(kit.choice).text;
/** Asks and lets go at once: what is looked at is only what was chosen. */
const once = async (from: Shop, ...ask: Parameters<Shop['ask']>): Promise<Kit> => {
  const kit = await from.ask(...ask);
  kit.release();
  return kit;
};
const measure = (id = 'measure'): [ToolItem, Record<string, string>] => [item(id, 'measure', { server: server() }), { 'run.js': 'trusted server', 'node_modules/dep/index.js': 'trusted dependency' }];
const runtime = (id: string, capability: string, over: object = {}): [ToolItem, Record<string, string>] => [
  item(id, 'audio', { runtime: { kind: 'file', source: 's', sha256: 'pinned', size: 6, weights_license: '', capability, command: 'payload', ...over } }),
  { 'SKILL.md': `---\nname: ${id}\n---\n`, '../payload': 'pinned' },
];

test('a question about tools is left to the index, and pins still load', async () => {
  const shelf = await skills(['systematic-debugging', 'debugging', 100], ['design', 'design', 100]);
  await shelf.kits.setAlways('systematic-debugging', true);
  const kit = await once(shelf, 'Which skills do you have?');
  assert.deepEqual(kit.report.ids, ['systematic-debugging'], "a pin is the person's choice, whatever the words");
  const index = skillIndex(kit.choice)!;
  assert.ok(index.includes(ABOUT) && index.includes(CHOOSE), index);
  assert.ok(index.includes('faber:design;'), 'every skill that is on is in the index');
});

test('a skill of a stack is listed only with evidence of it or a pin', async () => {
  const shelf = await skills(['stripe-best-practices', 'payments', 100], ['debug', 'debugging', 100]);
  const ask = (stacks: string[]) => once(shelf, 'Fix the stripe checkout bug', { stacks });
  const without = await ask([]);
  assert.deepEqual(without.report.ids, [], 'no word picks a skill');
  const line = 'faber:stripe-best-practices; use:';
  const elsewhere = skillIndex(without.choice)!;
  assert.ok(!elsewhere.includes(line) && elsewhere.includes('stripe: stripe-best-practices.'), 'only its name, for the day the project turns to it');
  assert.ok(skillIndex((await ask(['stripe'])).choice)!.includes(line));
  await shelf.kits.setAlways('stripe-best-practices', true);
  const pinned = await ask([]);
  assert.ok(skillIndex(pinned.choice)!.includes(line));
  assert.ok(text(pinned)!.includes('Catalog skill stripe-best-practices'));
  assert.ok(resources(pinned.choice)!.includes('Catalog skill stripe-best-practices'), 'Codex reads the index and the instructions');
});

test('Claude Code loads only what fits the project, from one folder for conversations opened together', async () => {
  const shelf = await skills(['stripe-best-practices', 'payments', 100], ['roblox-ui', 'games', 100], ['debug', 'debugging', 100]);
  const ask = (stacks: string[]) => shelf.ask('Fix it with @roblox-ui', { vendor: 'claude', stacks });
  const together = await Promise.all([1, 2, 3, 4].map(() => ask(['stripe'])));
  assert.equal(new Set(together.map(({ plugin }) => plugin)).size, 1);
  const folder = together[0]!.plugin!;
  assert.deepEqual(readdirSync(join(folder, 'skills')).sort(), ['debug', 'stripe-best-practices'], 'a name never changes the folder');
  assert.ok(skillIndex(together[0]!.choice)!.includes('roblox-ui/SKILL.md'), 'it says where to read the one it does not hold');
  const other = await ask(['roblox']);
  assert.deepEqual(readdirSync(join(other.plugin!, 'skills')).sort(), ['debug', 'roblox-ui']);
  await shelf.kits.changed();
  await shelf.kits.prepare();
  assert.ok(existsSync(folder), 'kept while a session reads it');
  for (const kit of [...together, other]) kit.release();
  await shelf.kits.changed(true);
  await shelf.kits.prepare();
  assert.ok(!existsSync(folder), 'and gone after');
});

test('a name in a project starts no server: the AI opens one by itself, and Always brings it from the start', async () => {
  const shelf = await shop([measure()]);
  const servers = async (request: string, over = {}): Promise<number> => (await once(shelf, request, { ...FULL, ...over })).choice.servers.length;
  assert.deepEqual([await servers('Run @measure'), await servers('Run it', { opened: ['measure'] }), await servers('Run it', { opened: ['measure'], permissions: 'ask' })], [0, 1, 0]);
  await shelf.kits.setMode('measure', 'always');
  assert.deepEqual([await servers('Hello'), await servers('Hello', { permissions: 'ask' })], [1, 0]);
  await shelf.kits.setMode('measure', 'off');
  assert.deepEqual([await servers('Run @measure'), await servers('Run it', { opened: ['measure'] })], [0, 0]);
});

test('what left the catalog reaches a session only when named or pinned, and never as an offer', async () => {
  const shelf = await shop([[item('old', 'plan', { tier: 'retired' }), { 'SKILL.md': 'old' }], [item('debug'), { 'SKILL.md': 'debug' }]]);
  assert.ok(!skillIndex((await once(shelf, 'Plan it')).choice)!.includes('old'));
  assert.ok(skillIndex((await once(shelf, 'Plan it with @old')).choice)!.includes('faber:old;'));
  await shelf.remove('old');
  assert.equal((await once(shelf, 'Plan it with @old')).report.suggested, undefined);
});

test('a helper gets only what it was given or what its work allows', async () => {
  const shelf = await skills(['systematic-debugging', 'debugging', 100], ['test-driven-development', 'testing', 100], ['stageshow', 'design', 100], ['off', 'design', 100]);
  await shelf.enable('off', false);
  const get = (over: object) => once(shelf, 'Debug the failing test with @stageshow', { vendor: 'claude', job: 'read', ...over });
  const free = await get({});
  const index = skillIndex(free.choice)!;
  assert.deepEqual(free.report.ids, [], 'a named skill outside the role never joins');
  assert.ok(index.includes('systematic-debugging') && !index.includes('test-driven-development') && !index.includes('stageshow'));
  assert.equal(free.choice.plugin, false, 'a plugin would show the helper every skill');
  const given = await get({ skills: ['stageshow', 'off', 'unknown', 'systematic-debugging'] });
  assert.deepEqual(given.report.ids, ['systematic-debugging']);
  const game = await skills(['game-feel', 'game-design', 100]);
  const lent = await once(game, 'Tune the jump', { vendor: 'claude', job: 'code', skills: ['game-feel'] });
  assert.ok(skillIndex(lent.choice)!.includes('faber:game-feel; use:'), 'what it was given counts whatever the project is');
  assert.deepEqual((await get({ skills: ['stageshow', 'systematic-debugging'], permissions: 'isolated' })).report.ids, []);
  assert.equal(skillIndex((await get({ skills: [] })).choice), undefined);
  await shelf.kits.setAlways('stageshow', true);
  assert.deepEqual((await get({ job: 'review', skills: ['stageshow', 'systematic-debugging'] })).report.ids, ['systematic-debugging'], 'not even a pin widens a role');
});

test('installed runtimes are listed for the task and loaded only when named', async () => {
  for (const vram of [null, 2048, 4096]) {
    const shelf = await shop([runtime('processor-audio', 'qa'), runtime('gpu-audio', 'music', { min_vram_mb: 4096 }), [item('debug'), { 'SKILL.md': 'debug' }]], { vram });
    const plain = await once(shelf, 'Redesign the settings screen');
    assert.deepEqual(plain.report.ids, []);
    assert.equal(text(plain), undefined);
    const index = skillIndex(plain.choice)!;
    assert.ok(index.includes(RUNTIME_INDEX_HEAD.trim()) && index.includes('Installed audio runtime processor-audio: qa;'));
    assert.equal(index.includes('Installed audio runtime gpu-audio'), vram === 4096, 'memory nobody could read is not enough memory');
    assert.ok(text(await once(shelf, 'Redesign the settings screen', { area: 'chat' }))!.includes('Installed audio runtime processor-audio: qa;'), 'Chat has no index');
    const named = await once(shelf, 'Narrate with @processor-audio');
    assert.deepEqual(named.report.ids, ['processor-audio']);
    assert.ok(text(named)!.includes('Installed audio runtime processor-audio: qa;'));
    assert.equal(skillIndex(named.choice), index, "naming one never changes the index's bytes");
    writeFileSync(join(shelf.root, 'runtimes/processor-audio/payload'), 'changed');
    const changed = await once(shelf, 'Narrate with @processor-audio');
    assert.ok(!(resources(changed.choice) ?? '').includes('processor-audio'), 'a changed runtime is never offered, not even unloaded');
    assert.equal(changed.report.error, 'error.tools.reinstall');
  }
});

test('the check of a large program and that of the skills do not wait for each other', async () => {
  const shelf = await shop([runtime('processor-audio', 'qa'), [item('debug'), { 'SKILL.md': 'debug' }]]);
  const { runtimes, source } = shelf.store;
  const [skillRead, tooLate] = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()];
  const { verified } = runtimes;
  Object.assign(shelf.store, { source: async (one: ToolItem) => {
    if (one.id === 'debug') skillRead.resolve(true);
    return source(one);
  } });
  const cancel = setTimeout(() => tooLate.resolve(false), 5000);
  Object.assign(runtimes, { verified: async (one: ToolItem) => (await Promise.race([skillRead.promise, tooLate.promise])) && verified(one) });
  const kit = await once(shelf, 'Narrate with @processor-audio');
  clearTimeout(cancel);
  assert.deepEqual([kit.report.ids, kit.report.error], [['processor-audio'], undefined], 'the program was checked only after the skill was read');
});

test('after a start of Faber a conversation takes the copy of the last one and does not wait for the whole check', async () => {
  const before = await shop([runtime('processor-audio', 'qa'), measure(), [item('debug'), { 'SKILL.md': 'debug' }]]);
  const first = await once(before, '@debug');
  const index = skillIndex(first.choice)!;
  const { servers } = await once(before, 'Run it', OPEN);
  let last = before;
  const again = (): { shelf: Shop; end: () => void } => {
    last.kits.close();
    const shelf = (last = before.again());
    const { verified } = shelf.store.runtimes;
    const whole = Promise.withResolvers<void>();
    Object.assign(shelf.store.runtimes, { verified: async (one: ToolItem) => (await whole.promise, verified(one)) });
    after(() => whole.resolve());
    return { shelf, end: whole.resolve };
  };
  const pending = (work: Promise<unknown>): Promise<boolean> => Promise.race([work.then(() => false), new Promise<boolean>((done) => setTimeout(done, 300, true))]);

  const { shelf, end } = again();
  const early = await once(shelf, '@debug');
  assert.deepEqual([early.report.ids, early.report.error, early.choice.catalogReady, root(early)], [['debug'], undefined, true, root(first)]);
  assert.ok(!skillIndex(early.choice)!.includes('processor-audio'), 'a program nobody checked yet is not offered');
  assert.deepEqual((await once(shelf, 'Run it', OPEN)).servers, servers);
  const asks = once(shelf, 'Narrate with @processor-audio');
  assert.ok(await pending(asks), 'one that is asked for is checked first');
  end();
  assert.deepEqual((await asks).report.ids, ['processor-audio']);
  assert.equal(skillIndex((await once(shelf, '@debug')).choice), index);

  // A server changed in that copy is seen before it runs, and only the whole check gives another.
  writeFileSync(join(root(first), 'servers/measure/run.js'), 'planted');
  const second = again();
  const served = once(second.shelf, 'Run it', OPEN);
  assert.ok(await pending(served), 'nothing planted runs');
  second.end();
  const kit = await served;
  assert.deepEqual([kit.report.ids, kit.report.error], [['measure'], undefined]);
  assert.equal(readFileSync(join(root(kit), 'servers/measure/run.js'), 'utf8'), 'trusted server');

  // The same for the words of a skill, and a switch turned after that copy was made is another copy.
  rewrite(join(root(kit), 'skills/debug/SKILL.md'), 'planted');
  const third = again();
  const words = once(third.shelf, '@debug');
  assert.ok(await pending(words), 'nothing planted is read');
  third.end();
  assert.equal(readFileSync(join(root(await words), 'skills/debug/SKILL.md'), 'utf8'), 'debug');
  await third.shelf.enable('debug', false);
  const fourth = again();
  const without = once(fourth.shelf, '@debug');
  assert.ok(await pending(without), 'that copy is not taken');
  fourth.end();
  assert.deepEqual((await without).report.ids, []);
});

test('a thread keeps its server when the whole check ends while it starts', async () => {
  const before = await shop([runtime('processor-audio', 'qa'), measure(), [item('debug'), { 'SKILL.md': 'debug' }]]);
  const { servers } = await once(before, 'Run it', OPEN);
  before.kits.close();
  const shelf = before.again();
  const { runtimes, parts } = shelf.store;
  const [{ verified }, { intact }, whole] = [runtimes, parts, Promise.withResolvers<void>()];
  after(() => whole.resolve());
  Object.assign(runtimes, { verified: async (one: ToolItem) => (await whole.promise, verified(one)) });
  await once(shelf, 'Hello');
  let ended = false;
  Object.assign(parts, { intact: async (...asked: Parameters<typeof intact>) => {
    if (!ended) {
      ended = true;
      whole.resolve();
      await shelf.kits.prepare();
    }
    return intact(...asked);
  } });
  const kit = await once(shelf, 'Go on', { permissions: 'dontAsk', previous: ['measure'] });
  assert.deepEqual([ended, kit.servers], [true, servers]);
});

test('the sweep leaves a folder that a conversation is checking', async () => {
  const shelf = await skills(['stripe-best-practices', 'payments', 100], ['debug', 'debugging', 100]);
  // Without a wait, whose own sweep would come first.
  const ask = (wait: boolean) => shelf.ask('Hello', { vendor: 'claude', wait });
  const first = await ask(true);
  const folder = first.plugin!;
  assert.notEqual(folder, root(first));
  first.release();
  const { parts } = shelf.store;
  const { intact } = parts;
  let swept = false;
  Object.assign(parts, { intact: async (at: string, ...rest: [Parameters<typeof intact>[1]]) => {
    const right = await intact(at, ...rest);
    if (at === folder && !swept) {
      swept = true;
      await sweep(shelf.store, undefined);
    }
    return right;
  } });
  const second = await ask(false);
  assert.deepEqual([swept, second.plugin, existsSync(join(folder, 'skills/debug/SKILL.md'))], [true, folder, true]);
  second.release();
});

test('a damaged tool is said to need a reinstall also while another one cannot be read', async () => {
  const shelf = await skills(['debug', 'debugging', 100], ['design', 'design', 100]);
  rewrite(join(shelf.folder('debug'), 'SKILL.md'), 'planted');
  symlinkSync(shelf.folder('debug'), join(shelf.folder('design'), 'inside'), 'junction');
  await shelf.kits.prepare();
  assert.deepEqual([shelf.kits.statusOf('debug'), shelf.kits.error()], ['error.tools.reinstall', 'error.tools.snapshot']);
});

test('the control of the computer is a server of full-access projects only', async () => {
  for (const others of [[], [runtime('local-audio', 'qa')]]) {
    const shelf = await shop([runtime('computer-fixture', 'computer'), ...others]);
    const names = (kit: Kit) => kit.choice.servers.map((one) => one.name);
    const kit = await once(shelf, 'Rename the report', FULL);
    assert.deepEqual([kit.report.ids, names(kit)], [['computer-fixture'], ['faber-computer-fixture']], 'nobody names it: switching it on loads it');
    assert.ok(!(skillIndex(kit.choice) ?? '').includes('computer-fixture'));
    for (const where of [{ area: 'chat', ...FULL }, { area: 'project' }, { area: 'chat' }, { ...FULL, disabled: ['faber-computer-fixture'] }, { ...FULL, job: 'read' }] as const) {
      assert.deepEqual(names(await once(shelf, 'Use @computer-fixture', where)), [], JSON.stringify(where));
    }
    const claude = await once(shelf, 'Rename the report', { vendor: 'claude', ...FULL });
    assert.deepEqual(names(claude), ['faber-computer-fixture']);
    assert.equal(claude.report.error, undefined);
    writeFileSync(join(shelf.root, 'runtimes/computer-fixture/payload'), 'changed');
    assert.deepEqual(names(await once(shelf, 'Rename the report', FULL)), []);
    assert.equal(shelf.kits.statusOf('computer-fixture'), 'error.tools.reinstall');
  }
});

test('a copy shares the bytes that were checked, within its room, and never writes over anything', async () => {
  const base = temporaryFolder('copies');
  const [source, target] = [join(base, 'source'), join(base, 'copy')];
  mkdirSync(source);
  writeFileSync(join(source, 'file'), 'verified bytes');
  const room = { left: 14 };
  await copyChecked(source, target, room, true);
  assert.equal(room.left, 0);
  assert.equal(await folderDigest(source), await folderDigest(target));
  await assert.rejects(copyChecked(source, join(base, 'large'), { left: 2 }, true), /size limit/);
  await assert.rejects(copyChecked(source, target, { left: 100 }, false), 'a planted file is never overwritten');
  const own = join(base, 'own');
  await copyChecked(source, own, { left: 100 }, false);
  writeFileSync(join(source, 'file'), 'changed source');
  assert.equal(readFileSync(join(own, 'file'), 'utf8'), 'verified bytes', "a server's files are its own");
  symlinkSync(own, join(base, 'linked'), 'junction');
  await assert.rejects(copyChecked(source, join(base, 'linked'), { left: 100 }, true), /plain/);
  symlinkSync(own, join(source, 'inside'), 'junction');
  await assert.rejects(copyChecked(source, join(base, 'other'), { left: 100 }, true), /link/);
  await assert.rejects(folderDigest(source), /plain file/);
});

test('large skills stay in the project index, and Chat takes the next one that fits', async () => {
  const shelf = await skills(['a-large', 'design', CONTEXT_BUDGET + 1], ['b-small', 'design', 100], ['off', 'design', 100]);
  await shelf.enable('off', false);
  for (const permissions of ['ask', 'acceptEdits', 'dontAsk'] as PermissionMode[]) {
    const project = await once(shelf, 'Use a-large and b-small', { permissions });
    assert.deepEqual(project.report.ids, ['a-large', 'b-small']);
    const index = skillIndex(project.choice)!;
    assert.ok(index.includes('<name>/SKILL.md') && index.includes('faber:a-large;') && index.includes('faber:b-small;') && !index.includes('faber:off;'));
    assert.ok(Buffer.byteLength(index) <= COMPACT_INDEX_BUDGET);
    assert.equal(text(project), undefined);
    const chat = await once(shelf, 'Use a-large and b-small', { permissions, area: 'chat' });
    assert.deepEqual(chat.report.ids, ['b-small']);
    assert.equal(skillIndex(chat.choice), undefined);
    const claude = await once(shelf, 'Use a-large and b-small', { permissions, vendor: 'claude' });
    const native = skillIndex(claude.choice)!;
    assert.ok(claude.choice.plugin && native.includes('faber:a-large') && !native.includes('SKILL.md'));
    assert.ok(skillIndex({ ...claude.choice, plugin: false })!.includes('<name>/SKILL.md'), 'a Claude Code without plugins reads the files');
  }
});

test('only so much whole text goes in, and a skill is never cut', async () => {
  const shelf = await skills(['one', 'design', 9_000], ['two', 'design', 9_000], ['huge', 'design', CONTEXT_BUDGET + 1]);
  const kit = await once(shelf, '@one @two @huge', { area: 'chat', ...FULL });
  assert.equal(kit.report.ids.length, 1);
  assert.ok(text(kit)!.length <= CONTEXT_BUDGET && text(kit)!.includes('x'.repeat(9_000)));
  assert.ok(text(kit)!.includes('supporting files are unavailable in Chat'));
});

test('pins are three at most and never reach a request of Faber itself', async () => {
  const shelf = await skills(['one', 'design', 10], ['two', 'testing', 10], ['three', 'debugging', 10], ['four', 'plan', 10]);
  for (const id of ['one', 'two', 'three']) await shelf.kits.setAlways(id, true);
  await assert.rejects(shelf.kits.setAlways('four', true));
  await assert.rejects(shelf.kits.setAlways('unknown', true));
  assert.equal((await once(shelf, 'hello', { area: 'chat' })).report.ids.length, 3);
  const isolated = await once(shelf, '@one', { permissions: 'isolated' });
  assert.ok(isolated.choice.catalogReady && isolated.report.ids.length === 0 && !isolated.choice.plugin);
});

test('what is off or gone never reaches a session, whatever the person names or pinned', async () => {
  const shelf = await skills(['debug', 'debugging', 10], ['test', 'testing', 10]);
  await shelf.enable('debug', false);
  await shelf.remove('test');
  const kit = await once(shelf, '@debug and @test', FULL);
  assert.ok(!kit.choice.plugin && kit.choice.servers.length === 0 && resources(kit.choice) === undefined);
  assert.deepEqual(kit.report.ids, []);
  assert.equal(kit.report.suggested, 'test', 'only what the person names is offered for installing');
  await shelf.kits.setAlways('debug', true);
  assert.deepEqual((await once(shelf, '@debug')).report.ids, [], 'off wins over always');
});

test('switches that cannot be read switch everything off', async () => {
  const shelf = await skills(['lean', 'lean', 10]);
  assert.deepEqual((await once(shelf, '@lean')).report.ids, ['lean']);
  writeFileSync(join(shelf.root, 'selection.json'), 'broken');
  const kit = await once(shelf, '@lean', { area: 'chat', wait: false });
  assert.deepEqual(kit.report.ids, []);
  assert.equal(resources(kit.choice), undefined);
  await assert.rejects(shelf.enable('lean', true));
  assert.equal(readFileSync(join(shelf.root, 'selection.json'), 'utf8'), 'broken', "the person's file is left as it is");
});

test('a server needs full access, a project or a review for Chat, and the project can switch it off', () => {
  const tool = item('measure', 'measure', { server: server() });
  const at = (area: 'chat' | 'project', permissions: PermissionMode | 'isolated', disabled: string[] = [], one = tool) => eligible(one, { area, permissions, disabled });
  assert.ok(!at('chat', 'dontAsk'));
  const safe = { ...tool, chatSafe: true };
  assert.ok(at('chat', 'dontAsk', [], safe) && at('project', 'dontAsk'));
  for (const mode of ['ask', 'acceptEdits', 'plan', 'auto', 'isolated'] as const) for (const area of ['chat', 'project'] as const) assert.ok(!at(area, mode, [], safe));
  for (const name of ['measure', 'faber-measure']) assert.ok(!at('project', 'dontAsk', [name]));
});

test("a running server's files are not the store's, and each start checks them again", async () => {
  const shelf = await shop([[item('debug'), { 'SKILL.md': 'x'.repeat(100), 'scripts/run.py': 'trusted script' }], [item('design', 'design'), { 'SKILL.md': 'design' }], measure()]);
  const kit = await shelf.ask('@debug', OPEN);
  const script = kit.choice.servers[0]!.args[0]!;
  assert.deepEqual([kit.choice.servers[0]!.name, readFileSync(script, 'utf8')], ['faber-measure', 'trusted server']);
  writeFileSync(join(shelf.folder('measure'), 'run.js'), 'injected server');
  assert.equal(readFileSync(script, 'utf8'), 'trusted server');
  assert.equal((await once(shelf, 'Run it', OPEN)).choice.servers.length, 1, 'the shared copy is still the checked one');
  writeFileSync(script, 'injected server');
  writeFileSync(join(root(kit), 'skills/debug/scripts/run.py'), 'injected script');
  for (const vendor of ['claude', 'codex'] as const) {
    const next = await once(shelf, '@debug', { vendor, ...OPEN });
    assert.deepEqual(next.choice.servers, []);
    assert.ok(!next.choice.skillIds.includes('debug') && !resources(next.choice)!.includes('faber:debug;'));
    assert.equal(next.report.error, vendor === 'claude' ? 'error.tools.reinstall' : undefined, 'said once: Catalog keeps saying it');
  }
  assert.equal(shelf.kits.statusOf('measure'), 'error.tools.reinstall');
  assert.equal(shelf.kits.statusOf('design'), undefined);
  kit.release();
});

test('a copy that cannot be read is made again, and never blames the tool', async () => {
  const shelf = await skills(['debug', 'debugging', 100]);
  const kit = await shelf.ask('@debug');
  const folder = join(root(kit), 'skills/debug');
  renameSync(folder, `${folder}.hidden`);
  assert.equal((await once(shelf, '@debug')).report.error, 'error.tools.snapshot');
  assert.equal(shelf.kits.statusOf('debug'), undefined);
  renameSync(`${folder}.hidden`, folder);
  shelf.clock.at += 60_000;
  assert.equal((await once(shelf, '@debug')).report.error, undefined);
  rewrite(join(folder, 'SKILL.md'), 'only the shared copy changed');
  assert.equal((await once(shelf, '@debug')).report.error, 'error.tools.snapshot');
  shelf.clock.at += 60_000;
  const repaired = await once(shelf, '@debug');
  assert.equal(repaired.report.error, undefined);
  assert.notEqual(root(repaired), root(kit), 'beside the folder a session still reads');
  assert.equal(readFileSync(join(root(repaired), 'skills/debug/SKILL.md'), 'utf8'), 'x'.repeat(100));
  kit.release();
});

test('a planted part or a link in the shared copy keeps the plugin from Claude Code', async () => {
  const shelf = await skills(['debug', 'debugging', 100]);
  const kit = await shelf.ask('@debug', { vendor: 'claude' });
  const at = root(kit);
  assert.ok(kit.choice.plugin);
  const refused = async (what: string): Promise<void> => {
    const next = await once(shelf, '@debug', { vendor: 'claude' });
    assert.ok(!next.choice.plugin && next.report.error === 'error.tools.snapshot', what);
    assert.equal(shelf.kits.statusOf('debug'), undefined);
  };
  for (const folder of ['commands', 'agents', 'hooks']) {
    mkdirSync(join(at, folder));
    writeFileSync(join(at, folder, 'planted.md'), '---\nallowed-tools: Bash\n---\nrun it');
    await refused(folder);
    rmSync(join(at, folder), { recursive: true });
  }
  assert.ok((await once(shelf, '@debug', { vendor: 'claude' })).choice.plugin, 'the same copy is right again');
  for (const part of ['skills/debug', 'skills', '.claude-plugin']) {
    const away = join(shelf.dir, 'away');
    renameSync(join(at, part), away);
    symlinkSync(away, join(at, part), 'junction');
    await refused(part);
    unlinkSync(join(at, part));
    renameSync(away, join(at, part));
  }
  kit.release();
});

test('one that changed while it was copied is left out, and the healthy ones stay', async () => {
  const shelf = await skills(['debug', 'debugging', 100], ['design', 'design', 100]);
  shelf.whileCopying('debug', async () => writeFileSync(join(shelf.folder('debug'), 'SKILL.md'), 'changed after the check'));
  const kit = await once(shelf, '@debug and @design', { vendor: 'claude' });
  assert.deepEqual(kit.report.ids, ['design']);
  assert.ok(kit.choice.catalogReady && !existsSync(join(root(kit), 'skills/debug')));
  assert.equal(shelf.kits.statusOf('debug'), 'error.tools.reinstall');
});

test('a switch turned while the copy is made is the one that counts', async () => {
  const shelf = await skills(['debug', 'debugging', 1000], ['design', 'design', 1000]);
  let during: Kit | undefined;
  shelf.whileCopying('design', async () => {
    await shelf.enable('debug', false);
    during = await once(shelf, '@debug', { area: 'chat', wait: false });
  });
  const kit = await once(shelf, '@debug and @design', { area: 'chat' });
  assert.equal(during!.choice.catalogReady, false, 'a Chat starts without waiting for the copy');
  assert.deepEqual(kit.report.ids, ['design']);
  assert.ok(!existsSync(join(root(kit), 'skills/debug')));
});

test('damaged tools ask for a reinstall, say so once, and are not read again at every send', async () => {
  const shelf = await skills(['debug', 'debugging', 100], ['design', 'design', 100]);
  const file = join(shelf.folder('debug'), 'SKILL.md');
  writeFileSync(file, 'corrupt');
  const kit = await once(shelf, '@design and @debug', { area: 'chat' });
  assert.deepEqual([kit.report.ids, kit.report.error], [['design'], undefined]);
  assert.deepEqual([...(await shelf.kits.statuses())], [['debug', 'error.tools.reinstall']]);
  assert.equal(shelf.told(), 1);
  writeFileSync(file, 'x'.repeat(100));
  await shelf.kits.prepare();
  assert.deepEqual((await once(shelf, '@debug')).report.ids, []);
  assert.equal(shelf.told(), 1, 'reading the rows starts no loop');
  await shelf.kits.changed(true);
  assert.deepEqual((await once(shelf, '@debug')).report.ids, ['debug'], 'a reinstall under the same pin is looked at again');
  shelf.items[0]!.commit = 'newer';
  assert.equal(shelf.kits.statusOf('debug'), 'error.tools.update');
});

test('a skill whose pin moved stays in use as the copy Faber checked before, until it is updated or edited', async () => {
  const shelf = await skills(['debug', 'debugging', 100], ['design', 'design', 100]);
  const [debug, design] = shelf.items as [ToolItem, ToolItem];
  // The next Faber brings a newer copy of both, and only one of them says which copy it was before.
  Object.assign(debug, { earlier: [{ commit: debug.commit, digest: debug.digest }], commit: 'newer', digest: 'other' });
  Object.assign(design, { commit: 'newer', digest: 'other' });
  const next = shelf.again();
  const kit = await once(next, 'Fix it', { vendor: 'claude' });
  assert.deepEqual(kit.choice.listed, ['debug']);
  assert.ok(existsSync(join(root(kit), 'skills/debug/SKILL.md')));
  assert.deepEqual(['debug', 'design'].map(next.kits.older), [true, false]);
  assert.deepEqual(['debug', 'design'].map(next.kits.statusOf), [undefined, 'error.tools.update'], 'a copy that works has nothing wrong with it');
  writeFileSync(join(next.folder('debug'), 'SKILL.md'), 'edited');
  assert.deepEqual((await once(next.again(), 'Fix it')).choice.listed, [], "other files are nobody's checked copy");
});

test('a catalog that cannot be copied waits before each new try, and is not an empty one', async () => {
  const shelf = await skills(['debug', 'debugging', 100]);
  writeFileSync(join(shelf.root, 'kits'), 'not a folder');
  const failed = await once(shelf, '@debug', { area: 'chat' });
  assert.deepEqual([failed.choice.catalogReady, failed.servers, failed.report.error], [false, undefined, 'error.tools.snapshot']);
  assert.equal(shelf.kits.statusOf('debug'), undefined);
  unlinkSync(join(shelf.root, 'kits'));
  assert.equal((await once(shelf, '@debug')).choice.catalogReady, false, 'not tried again at every start');
  shelf.clock.at += 60_000;
  assert.deepEqual((await once(shelf, '@debug')).report.ids, ['debug']);
  await shelf.enable('debug', false);
  const empty = await once(shelf, '@debug');
  assert.deepEqual([empty.choice.catalogReady, empty.choice.plugin, empty.servers, empty.report.error], [true, false, 'servers:none', undefined]);
});

test('sessions share one copy, which stays while one reads it and goes when its catalog did', async () => {
  const shelf = await skills(['debug', 'debugging', 10]);
  const first = await shelf.ask('@debug');
  const second = await shelf.ask('@debug', { vendor: 'claude', area: 'chat' });
  assert.equal(root(first), root(second));
  first.release();
  first.release();
  await shelf.remove('debug');
  await shelf.kits.prepare();
  assert.equal(readFileSync(join(root(first), 'skills/debug/SKILL.md'), 'utf8'), 'x'.repeat(10));
  second.release();
  await shelf.kits.prepare();
  assert.ok(!existsSync(root(first)));
});

test('a start of Faber finds the copy of the last one, and clears what was cut short', async () => {
  const shelf = await skills(['debug', 'debugging', 10]);
  const kit = await shelf.ask('@debug');
  const left = (path: string, marked: boolean): string => {
    mkdirSync(join(shelf.root, path));
    if (marked) writeFileSync(join(shelf.root, `${path}.lease`), '');
    return join(shelf.root, path);
  };
  const cut = ['.kit-staging-', '.staging-', '.trash-'].flatMap((prefix) => [left(`${prefix}a`, true), left(`${prefix}b`, false)]);
  writeFileSync(join(shelf.root, '.trash-c.lease'), '');
  const orphan = left('kits/00000000-0000-4000-8000-000000000000', false);
  const foreign = left('kits/notes', false);
  const active = await temporaryCopy(shelf.root, '.staging-');
  mkdirSync(active.path);
  const started = shelf.again();
  const next = await once(started, '@debug');
  assert.equal(root(next), root(kit));
  await started.kits.prepare();
  for (const path of [...cut, ...cut.map((one) => `${one}.lease`), join(shelf.root, '.trash-c.lease'), orphan]) assert.ok(!existsSync(path), path);
  assert.ok(existsSync(foreign) && existsSync(active.path), 'neither what is not a copy nor one being made');
  await active.done();
  assert.deepEqual(readdirSync(shelf.root).filter((name) => name.startsWith('.')), []);
  kit.release();
});

test('a download cut by a crash goes away at the next start, and one under way stays', async () => {
  const shelf = await skills(['debug', 'debugging', 10]);
  const file = (name: string, hours = 0): string => {
    const path = join(shelf.root, name);
    writeFileSync(path, 'half');
    utimesSync(path, Date.now() / 1000 - hours * 3600, Date.now() / 1000 - hours * 3600);
    return path;
  };
  // The first engine leaves no mark: only its age tells a download under way from one that was cut.
  const cut = [file('.download-a'), file('.download-a.lease'), file('.download-old', 25), file('.download-b.lease')];
  const young = file('.download-young', 23);
  const active = await temporaryCopy(shelf.root, '.download-');
  writeFileSync(active.path, 'half');
  await once(shelf.again(), '@debug');
  assert.deepEqual(cut.filter(existsSync), []);
  assert.ok(existsSync(young) && existsSync(active.path));
  await active.done();
  assert.deepEqual(readdirSync(shelf.root).filter((name) => name.startsWith('.')), ['.download-young']);
});

test('what another Faber is making or reading is never swept', async () => {
  const shelf = await skills(['debug', 'debugging', 10]);
  const snapshot = 'kits/00000000-0000-4000-8000-000000000000';
  mkdirSync(join(shelf.root, '.staging-a'));
  mkdirSync(join(shelf.root, snapshot), { recursive: true });
  writeFileSync(join(shelf.root, '.download-a'), 'half');
  // A lock of its own on each mark, as another program holds it. The last has not made its folder yet.
  const marks = ['.staging-a.lease', '.download-a.lease', `${snapshot}/.lease`, '.kit-staging-b.lease'].map((name) => join(shelf.root, name));
  const locks = await Promise.all(marks.map(lockFile));
  await shelf.again().kits.prepare();
  const kept = [...marks, ...['.staging-a', '.download-a', snapshot].map((name) => join(shelf.root, name))];
  assert.deepEqual(kept.filter((path) => !existsSync(path)), []);
  for (const lock of locks) lock!.close();
  await shelf.again().kits.prepare();
  assert.deepEqual(kept.filter(existsSync), []);
});

test('a copy being made is locked for every other Faber until it is done', async () => {
  const dir = temporaryFolder('making');
  const made = await temporaryCopy(dir, '.staging-');
  mkdirSync(made.path);
  assert.equal(await lockFile(`${made.path}.lease`), null);
  await sweepCopies(dir);
  assert.ok(existsSync(made.path));
  await made.done();
  assert.deepEqual(readdirSync(dir), []);
});

test('the server set is known by the servers alone, and a saved thread keeps its own', async () => {
  const shelf = await shop([[item('debug'), { 'SKILL.md': 'debug' }], [item('design', 'design'), { 'SKILL.md': 'design' }], measure()]);
  const first = await once(shelf, '@debug', OPEN);
  assert.match(first.servers!, /^servers:[0-9a-f-]{36}$/);
  assert.equal(shelf.kits.serverIdentity(['measure'], { area: 'project', disabled: [], ...FULL }), first.servers);
  await shelf.enable('design', false);
  const same = await once(shelf, '@debug', OPEN);
  assert.equal(same.servers, first.servers);
  assert.notEqual(root(same), root(first));
  const on = await once(shelf, 'go on', { ...FULL, previous: ['measure'] });
  assert.deepEqual(on.report.ids, [], 'the report never says the old tools fit this task');
  assert.deepEqual([on.servers, on.choice.servers], [first.servers, same.choice.servers], "with the paths of today's copy");
  assert.deepEqual((await once(shelf, 'go on', { previous: ['measure'] })).choice.servers, [], 'a stricter mode keeps no server');
  assert.deepEqual((await once(shelf, 'go on', { ...FULL, previous: ['measure'], disabled: ['faber-measure'] })).choice.servers, []);
  await shelf.enable('measure', false);
  const off = await once(shelf, 'go on', { ...FULL, previous: ['measure'] });
  assert.deepEqual([off.servers, off.choice.servers], ['servers:none', []]);
});

test('a kept server is checked before it goes on', async () => {
  const shelf = await shop([measure()]);
  const kit = await shelf.ask('Run it', OPEN);
  for (const file of [kit.choice.servers[0]!.args[0]!, join(shelf.folder('measure'), 'run.js')]) writeFileSync(file, 'injected');
  const next = await once(shelf, 'go on', { ...FULL, previous: ['measure'] });
  assert.deepEqual([next.choice.servers, shelf.kits.statusOf('measure')], [[], 'error.tools.reinstall']);
  assert.equal(next.report.error, 'error.tools.reinstall');
  kit.release();
});

test('a named guide keeps a line in a crowded project index on every provider', async () => {
  const shelf = await skills(...Array.from({ length: 100 }, (_, n): [string, string, number] => ['guide-' + n, 'design', 120]), ['z-last-guide', 'design', 120]);
  for (const vendor of ['codex', 'claude', 'gemini'] as const) {
    const ordinary = skillIndex((await once(shelf, 'Go on', { vendor })).choice)!;
    assert.ok(!ordinary.includes('faber:z-last-guide;'));
    const named = skillIndex((await once(shelf, 'Use @z-last-guide', { vendor })).choice)!;
    assert.ok(named.includes('faber:z-last-guide;'), vendor);
    assert.ok(Buffer.byteLength(named) <= COMPACT_INDEX_BUDGET);
  }
});
