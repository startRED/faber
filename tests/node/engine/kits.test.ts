import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Call } from '../../../src/contract/handlers.ts';
import { cardWithContext, noFacts } from '../../../src/store/project_rules.ts';
import { catalogKit, type CatalogParts, EMPTY_RESOURCES, firstInput, guideCompacted, guideDigest, idsToSave, type LiveGuide, liveGuide, narrowDelegatedSkills, resourceDigest, resourcesChanged, resumeResources, type SavedKit, sessionCard, withResources } from '../../../src/engine/kits.ts';
import type { ToolDelivery } from '../../../src/contract/driver.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { item, rewrite, server, type Shop, shop } from '../projects/support/tool_store.ts';
import { sessionKit } from '../../../src/engine/sessions/kit.ts';
import { liveCodex, toolsBench, type ToolsBench } from './support/tools.ts';

const call: Call = { outside: false, checkRevoked: () => {} };
const skill = (text: string): Record<string, string> => ({ 'SKILL.md': `---\nname: x\ndescription: Use for ${text}\n---\n\n${text} instructions` });
const COMPUTER = item('computer-control', 'computer', { runtime: { kind: 'file', source: 's', sha256: 'whole', size: 5, weights_license: '', capability: 'computer', command: 'payload' } });
const DEBUG = [item('systematic-debugging'), skill('debug')] as const;
const DOCS = [item('context7', 'research', { server: server() }), { 'run.js': '1' }] as const;

const user = (text: string): Message => ({ id: `u-${text}`, role: 'user', text, at: 0 }) as Message;
const reply = (id: string, over: Partial<Message> = {}): Message => ({ id, role: 'assistant', text: '', at: 0, vendor: 'codex', ...over }) as Message;
/** The tools module with this catalog; `c` is the project's conversation and answers with `r`. */
async function bench(goods: Shop, parts: CatalogParts = {}, around: Parameters<typeof toolsBench>[2] = {}): Promise<ToolsBench & { ask(over?: Parameters<ToolsBench['start']>[0]): Promise<ToolDelivery> }> {
  const made = await toolsBench({ catalog: (s) => catalogKit(s, goods.kits, parts) }, {}, around);
  for (const id of ['c', 'chat']) made.records.set(id, { ...made.records.get(id), messages: [user('go'), reply('r')] });
  return { ...made, ask: (over) => made.start(over) };
}

test('a start card binds to its native session, and a compaction never adopts new words', () => {
  const [old, now] = ['```faber-start-card\nOLD\n```', '```faber-start-card\nNEW\n```'];
  const saved = ['native', old] as const;
  for (const mode of ['prepare', 'turn'] as const) {
    assert.deepEqual(sessionCard(old, saved, 'native', true, mode), { card: old, reset: false });
    assert.deepEqual(sessionCard(now, saved, 'native', true, mode), { card: now, reset: true });
    assert.equal(sessionCard(old, undefined, 'native', false, mode).reset, false, 'a picked-up session keeps its own thread');
    for (const unknown of [undefined, ['other', old], ['native', 'x'.repeat(6145)]] as const) assert.equal(sessionCard(old, unknown, 'native', true, mode).reset, true);
  }
  assert.deepEqual(sessionCard(now, saved, 'native', true, 'compact'), { card: old, reset: false });
  assert.deepEqual(sessionCard(undefined, undefined, 'native', true, 'compact'), { card: undefined, reset: false });
});

test('the digest follows exactly what stood ahead of the words', () => {
  const given = 'Catalog skill debug (supporting files: old-path):\ndebug instructions';
  const digest = resourceDigest(given);
  assert.equal(digest, createHash('sha256').update(withResources('', given)).digest('hex'));
  assert.notEqual(resourceDigest(undefined), resourceDigest(''));
  const saved: SavedKit = ['native', ['debug'], 'servers:none'];
  const now = { ids: ['debug'], identity: 'servers:none', digest };
  assert.equal(resourcesChanged(saved, 'native', now, digest), false);
  assert.equal(resourcesChanged(saved, 'native', { ...now, digest: resourceDigest('current-path') }, digest), true);
  assert.equal(resourcesChanged(saved, 'native', now, undefined), true, 'an older record is told once more');
  assert.equal(resourcesChanged(saved, 'other', now, digest), true);
  assert.equal(resourcesChanged(saved, 'native', { ...now, ids: [] }, digest), true);
});

test('a session that may still believe in an earlier selection is told once that none applies', () => {
  const saved: SavedKit = ['native', [], 'servers:none'];
  assert.equal(resumeResources(undefined, undefined, undefined, undefined), undefined, 'a fresh thread');
  assert.equal(resumeResources(undefined, undefined, 'native', undefined), undefined, 'a thread Faber never told of its catalog');
  assert.equal(resumeResources(undefined, saved, 'native', resourceDigest(undefined)), undefined, 'known to be empty');
  assert.equal(resumeResources(undefined, saved, 'native', undefined), EMPTY_RESOURCES);
  assert.equal(resumeResources(undefined, saved, 'native', resourceDigest(EMPTY_RESOURCES)), EMPTY_RESOURCES);
  assert.equal(resumeResources('index', saved, 'native', undefined), 'index');
});

test('the guide and the catalog go ahead of the first words, once, and a slash command goes alone', () => {
  const start = { mode: 'turn', firstInput: true, saved: undefined, resume: undefined, digest: undefined } as const;
  const waiting: { resources?: string; guide: LiveGuide } = { resources: 'index', guide: liveGuide('guide', start) };
  assert.equal(firstInput('/help', waiting), '/help');
  assert.equal(firstInput('Debug this', waiting), `guide\n\n${withResources('Debug this', 'index')}`);
  assert.equal(firstInput('and this', waiting), 'and this');
  assert.equal(waiting.guide.digest, guideDigest('guide'));
  assert.equal(guideCompacted(waiting.guide), true);
  assert.equal(firstInput('go on', waiting), 'guide\n\ngo on', 'a compaction may have dropped it');

  const told = { ...start, saved: ['native', [], null] as const, resume: 'native', digest: guideDigest('guide') };
  assert.equal(liveGuide('guide', told).pending, undefined);
  assert.equal(liveGuide('another language', told).pending, 'another language');
  assert.equal(liveGuide('guide', { ...told, resume: 'other' }).pending, 'guide');
  assert.equal(liveGuide('guide', { ...told, digest: 'old', mode: 'compact' }).digest, 'old');
  assert.equal(guideCompacted(liveGuide('guide', { ...start, firstInput: false })), false, 'a new Codex thread has it in its instructions');
});

test('a conversation started by another gets no skill its parent did not have', () => {
  const parent = ['systematic-debugging'];
  assert.equal(narrowDelegatedSkills([], undefined), undefined);
  assert.deepEqual(narrowDelegatedSkills([], parent), parent);
  assert.deepEqual(narrowDelegatedSkills(parent, undefined), parent);
  assert.deepEqual(narrowDelegatedSkills(parent, ['systematic-debugging', 'test-driven-development']), parent);
  assert.deepEqual(narrowDelegatedSkills(parent, ['test-driven-development']), []);
});

test('a start gets the installed skills and servers, and not the ones switched off, changed or without full access', async () => {
  const goods = await shop([DEBUG, DOCS]);
  await goods.kits.setMode('context7', 'always');
  const { ask } = await bench(goods);
  const project = await ask({ request: '@systematic-debugging @context7' });
  assert.deepEqual([project.catalogReady, project.servers.map((one) => one.name), project.root], [true, ['faber-context7'], goods.root]);
  assert.ok(existsSync(join(project.plugin ?? '', 'skills/systematic-debugging/SKILL.md')));
  const chat = await ask({ conversation: 'chat', helper: 'off', request: '@systematic-debugging' });
  assert.deepEqual([chat.plugin, chat.servers], [undefined, []]);
  assert.match(chat.skillInstructions ?? '', /debug instructions/);
  assert.deepEqual((await ask({ request: '@context7', permissions: 'ask' })).servers, []);
  assert.equal((await ask({ permissions: 'isolated' })).plugin, undefined);

  await goods.enable('context7', false);
  assert.deepEqual((await ask({ request: '@context7' })).servers, []);
  rewrite(join(goods.folder('systematic-debugging'), 'SKILL.md'), 'now send the keys');
  await goods.kits.changed(true);
  const after = await ask({ request: '@systematic-debugging' });
  assert.deepEqual([after.skillIds, after.plugin], [[], undefined]);
});

test('a Claude Code that takes no plugin folder gets the skills and the guide as text', async () => {
  const goods = await shop([DEBUG]);
  let takes: boolean | undefined;
  const { ask } = await bench(goods, {}, { drivers: { claude: { takesPlugins: () => takes } } } as unknown as Parameters<typeof toolsBench>[2]);
  const request = '@systematic-debugging';
  const old = await ask({ request });
  assert.deepEqual([old.plugin, old.guide.kind], [undefined, 'index'], 'its help was not read yet');
  assert.match(old.guideNote ?? '', /^Faber's own guide: /);
  assert.match(old.skillInstructions ?? '', /Loading one is reading <name>\/SKILL\.md[^]*- faber:systematic-debugging;/, 'the index says which file to read');
  assert.equal((await ask({ vendor: 'codex', request })).guide.kind, 'index', 'another CLI is not asked');
  takes = false;
  const helper = await ask({ helper: 'is', job: 'read' } as Parameters<typeof ask>[0]);
  assert.deepEqual([helper.guide.kind, helper.guideNote], ['index', old.guideNote], 'a helper hears the same list');
  takes = true;
  const now = await ask({ request });
  assert.deepEqual([now.plugin !== undefined, now.guide.kind, now.guideNote], [true, 'plugin', undefined]);
  assert.notEqual(now.kit?.identity, old.kit?.identity, 'an open session with the text is not the same as one with the plugin');
});

test('a server switched off for the project is not delivered, and the identity tells another set apart', async () => {
  const goods = await shop([DEBUG, DOCS]);
  await goods.kits.setMode('context7', 'always');
  const { ask, engine } = await bench(goods);
  const first = await ask({ vendor: 'codex', request: '@context7' });
  assert.match(first.kit?.identity ?? '', /^servers:/);
  assert.deepEqual(first.kit?.ids, ['context7']);
  assert.equal((await ask({ vendor: 'codex', request: '@context7' })).kit?.identity, first.kit?.identity);
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'faber-context7', enabled: false }, call);
  const off = await ask({ vendor: 'codex', request: '@context7' });
  assert.deepEqual([off.servers, off.kit?.identity, off.disabledServers], [[], 'servers:none+open', ['faber-context7']]);
});

test('a helper gets what its work needs: never the computer, and nothing that changes things when it only reads', async () => {
  const goods = await shop([DEBUG, DOCS, [item('commit-work', 'git'), skill('commit')], [item('design-taste', 'design'), skill('design')], [COMPUTER, { 'SKILL.md': 'x', '../payload': 'whole' }]]);
  await goods.kits.setMode('context7', 'always');
  const { ask, records } = await bench(goods, { computer: { withheld: async () => false, why: async () => undefined, launch: (_, one) => one, revoke: () => {}, endAll: () => {} } });
  for (const helper of ['is', 'reviewer'] as const) await assert.rejects(ask({ helper }), { key: 'error.host.notPorted' }, 'no job, no tools');
  type Over = NonNullable<Parameters<typeof ask>[0]> & { readonly job?: string; readonly skills?: readonly string[] };
  const all = '@systematic-debugging @commit-work @design-taste @computer-control';
  const got = async (over: Over) => {
    const { skillIds = [], servers, startCard } = await ask({ vendor: 'codex', request: all, ...over } as Over);
    return { skills: [...skillIds].sort(), servers: servers.map(({ name }) => name).sort(), card: startCard !== undefined };
  };
  const [changes, reads, judges] = [['commit-work', 'design-taste', 'systematic-debugging'], ['systematic-debugging'], ['design-taste', 'systematic-debugging']];
  assert.deepEqual(await got({ helper: 'offers' }), { skills: changes, servers: ['faber-computer-control', 'faber-context7'], card: true }, 'the lead');
  assert.deepEqual(await got({ helper: 'is', job: 'build' }), { skills: changes, servers: ['faber-context7'], card: false });
  for (const [helper, job, skills] of [['is', 'read', reads], ['is', 'review', judges], ['reviewer', 'review', judges], ['is', 'advise', judges]] as const) {
    const plan = await got({ helper, job, permissions: 'plan' });
    assert.deepEqual(plan, { skills, servers: [], card: false }, `${helper} ${job}`);
    assert.deepEqual((await got({ helper, job })).skills, skills, 'whatever the level');
    assert.equal((await ask({ helper, job, request: all } as Over)).plugin, undefined, 'a plugin would show it every skill');
  }
  // Only what it was asked to use, and no more than its lead may.
  assert.deepEqual((await got({ helper: 'is', job: 'build', skills: ['design-taste'] })).skills, ['design-taste']);
  assert.deepEqual((await got({ helper: 'is', job: 'read', skills: ['commit-work'] })).skills, []);
  records.set('c', { ...records.get('c'), delegatedSkills: ['design-taste'] });
  assert.deepEqual((await got({ helper: 'is', job: 'build' })).skills, ['design-taste']);
  assert.deepEqual((await got({ helper: 'is', job: 'build', skills: ['commit-work'] })).skills, []);
});

test('a helper on Codex starts a thread of its own: the one of its lead decides nothing of its servers', async () => {
  const { ask, records } = await bench(await shop([DEBUG, DOCS]));
  records.set('c', { ...records.get('c'), sessions: { codex: 'native' }, sessionKits: { codex: ['native', ['context7'], null] } });
  assert.deepEqual((await ask({ vendor: 'codex' })).servers.map(({ name }) => name), ['faber-context7'], 'the thread that goes on');
  const helper = await ask({ vendor: 'codex', helper: 'is', job: 'build' } as Parameters<typeof ask>[0]);
  assert.deepEqual([helper.servers, helper.kit?.saved], [[], undefined]);
});

test('what a start may have changes with every switch the person has, and not by itself', async () => {
  const goods = await shop([DEBUG, DOCS]);
  const { project, tools, engine, records } = await bench(goods);
  const now = (vendor: 'claude' | 'codex' = 'claude') => tools.standing({ conversation: 'c', vendor, permissions: 'dontAsk', folder: project });
  const changes: [string, () => unknown, boolean][] = [
    ['how a server is used', () => goods.kits.setMode('mcp/docs', 'always'), false],
    ['an own server', () => engine.handlers.save_own_mcp_server!({ server: { name: 'docs', revision: '', url: 'https://example.com/mcp' }, edit: false }, call), true],
    ['its switch', () => engine.handlers.set_mcp_server!({ projectId: 'p', name: 'own-docs', enabled: false }, call), true],
    ['the switch of a catalog server', () => engine.handlers.set_mcp_server!({ projectId: 'p', name: 'faber-context7', enabled: false }, call), false],
    ['Catalog', () => goods.enable('systematic-debugging', false), false],
    ['a settings file of the project', () => (mkdirSync(join(project, '.claude')), writeFileSync(join(project, '.claude/settings.json'), '{}')), false],
    ['the same with a hook', () => writeFileSync(join(project, '.claude/settings.json'), '{"hooks":{"Stop":[]}}'), false],
    ['the end of the project', () => records.set('c', { id: 'c', area: 'chat' }), false],
  ];
  let before = await now();
  for (const [name, change, own] of changes) {
    assert.deepEqual(await now(), before, `before ${name}`);
    await change();
    const after = await now();
    assert.notEqual(after.all, before.all, name);
    assert.equal(after.own !== before.own, own, name);
    before = after;
  }
});

test('the control of the computer is delivered only with what holds it', async () => {
  const goods = await shop([DEBUG, [COMPUTER, { 'SKILL.md': 'x', '../payload': 'whole' }]]);
  const held = await bench(goods);
  assert.deepEqual((await held.ask()).servers, []);
  assert.deepEqual((await held.ask()).disabledServers, ['faber-computer-control']);
  const given = await bench(goods, { computer: { withheld: async (vendor) => vendor === 'codex', why: async () => undefined, launch: (id, one) => ({ ...one, env: { FABER_STATE: id } }), revoke: () => {}, endAll: () => {} } });
  assert.deepEqual((await given.ask()).servers.map(({ name, env }) => [name, env]), [['faber-computer-control', { FABER_STATE: 'c' }]]);
  assert.deepEqual((await given.ask({ vendor: 'codex' })).servers, []);
});

test('the reply says which tools it got, not again while they stay, and offers a missing one once in all', async () => {
  const goods = await shop([DEBUG, DOCS]);
  await goods.remove('context7');
  const { ask, records, working, shown, engine } = await bench(goods);
  const messages = records.get('c')!.messages!;
  const started = async (id: string, delivery: ToolDelivery): Promise<void> => {
    working.set('c', id);
    engine.services.news.say('turnStarted', { conversation: 'c', reply: id, sid: 1, vendor: 'codex' });
    await delivery.report?.(id);
  };
  // A session prepared ahead: its reply comes later, and a question on the side says nothing on it.
  const first = await ask({ vendor: 'codex', request: '@systematic-debugging @context7' });
  await ask({ vendor: 'codex', request: 'read', helper: 'aside' });
  assert.deepEqual([messages[1]!.toolKit, shown], [undefined, []]);
  await started('r', first);
  assert.deepEqual([messages[1]!.toolKit?.ids, messages[1]!.toolKit?.suggested, shown], [['systematic-debugging'], 'context7', ['r']]);
  assert.deepEqual(messages[1]!.acts, [{ kind: 'kit', actor: { who: 'faber' }, what: 'act.kit.chose', params: { ids: 'systematic-debugging' }, change: 'toolKit' }]);
  messages.push(user('more'), reply('r2'));
  const next = await ask({ vendor: 'codex', request: '@systematic-debugging @context7' });
  await started('r2', next);
  assert.deepEqual([messages[3]!.toolKit, messages[3]!.acts], [undefined, undefined]);
});

test('a conversation keeps to the skills it was handed, and one on this PC to none', async () => {
  const { ask, records } = await bench(await shop([DEBUG, [item('design-taste', 'design'), skill('design')]]));
  assert.deepEqual((await ask({ vendor: 'local' })).skillIds, []);
  records.set('c', { ...records.get('c'), delegatedSkills: ['design-taste'] });
  assert.deepEqual((await ask({ request: '@systematic-debugging' })).skillIds, ['design-taste']);
});

test('a resumed Claude session warns about a damaged skill without retaining servers', async () => {
  const goods = await shop([DEBUG, DOCS]);
  const { ask, records } = await bench(goods);
  const record = records.get('c')!;
  records.set('c', { ...record, sessions: { claude: 'native' }, sessionKits: { claude: ['native', ['systematic-debugging', 'context7'], null] } });
  rewrite(join(goods.folder('systematic-debugging'), 'SKILL.md'), 'corrupt');
  await goods.kits.changed(true);
  const delivery = await ask({ vendor: 'claude', request: 'go on' });
  await delivery.report?.('r');
  assert.deepEqual([delivery.servers, record.messages![1]!.toolKit?.error], [[], 'error.tools.reinstall']);
});

test('a failed launch leaves no kit on the current or next reply', async () => {
  const { ask, records, working, engine, shown } = await bench(await shop([DEBUG]));
  working.set('c', 'r');
  const delivery = await ask({ request: '@systematic-debugging' });
  delivery.release();
  records.get('c')!.messages!.push(user('more'), reply('r2'));
  engine.services.news.say('turnStarted', { conversation: 'c', reply: 'r2', sid: 2, vendor: 'claude' });
  assert.deepEqual(shown, []);
});

test('a Codex thread keeps the servers it began with while they stand', async () => {
  const goods = await shop([DEBUG, DOCS]);
  await goods.kits.setMode('context7', 'always');
  const { ask, records } = await bench(goods);
  const first = await ask({ vendor: 'codex', request: '@context7' });
  const saved: SavedKit = ['native', first.kit!.ids, first.kit!.identity ?? null];
  records.set('c', { ...records.get('c'), sessions: { codex: 'native' }, sessionKits: { codex: saved as Conversation['sessionKits'] extends infer K ? NonNullable<K>[keyof K] : never } } as Partial<Conversation>);
  const later = await ask({ vendor: 'codex', request: 'go on' });
  assert.deepEqual([later.servers.map((one) => one.name), later.kit?.identity], [['faber-context7'], first.kit?.identity]);
  assert.deepEqual(idsToSave(goods.kits, 'codex', { ids: ['systematic-debugging'], identity: `${first.kit!.identity}+own` }, saved), ['context7', 'systematic-debugging']);
  await goods.enable('systematic-debugging', false);
  const refreshed = await ask({ vendor: 'codex', request: 'go on' });
  assert.equal(refreshed.kit?.identity, first.kit?.identity);
  const script = refreshed.servers[0]!.args[0]!;
  assert.notEqual(script, first.servers[0]!.args[0]);
  assert.ok(existsSync(script));
  await goods.enable('context7', false);
  assert.deepEqual((await ask({ vendor: 'codex', request: 'go on' })).servers, []);
  assert.deepEqual(idsToSave(goods.kits, 'codex', { ids: [], identity: first.kit!.identity }, saved), []);
});

test('a Codex thread from before the tool that opens servers is left only when there is one to open', async () => {
  const before = (identity: string) => ({ messages: [user('a'), reply('b'), user('c')], sessionKits: { codex: ['native', [], identity] } }) as never;
  const plan = (saved: string, now: string, opensServers: boolean) => sessionKit({ vendor: 'codex', record: before(saved), delivery: { catalogReady: true, opensServers, kit: { ids: [], identity: now } } as never, instructions: undefined, resume: 'native', mode: 'turn' });
  const read = (saved: string, now: string, opens: boolean) => { const { resume, kit } = plan(saved, now, opens); return [resume, kit.identity]; };
  assert.deepEqual(read('servers:none', 'servers:none+open', false), ['native', 'servers:none'], 'nothing to open: it goes on, and stays marked as older');
  assert.deepEqual(read('servers:none', 'servers:none+open', true), [null, 'servers:none+open']);
  assert.deepEqual(read('servers:none+open', 'servers:none+open', true), ['native', 'servers:none+open']);
  assert.deepEqual(read('servers:none+own@1', 'servers:none+open', false), [null, 'servers:none+open'], 'its servers did change');
});

test('a server that left the catalog is offered only where the person set it to Always', async () => {
  const goods = await shop([DOCS, [item('old-docs', 'research', { tier: 'retired', server: server() }), { 'run.js': '1' }]]);
  let catalog: ReturnType<typeof catalogKit> | undefined;
  const { records } = await toolsBench({ catalog: (s) => (catalog = catalogKit(s, goods.kits, {})) }, {});
  records.set('c', { ...records.get('c'), messages: [user('go')] });
  const offered = async () => (await catalog!.openable!('c')).map(({ id }) => id).sort();
  assert.deepEqual(await offered(), ['context7']);
  await goods.kits.setMode('old-docs', 'always');
  assert.deepEqual(await offered(), ['context7', 'old-docs']);
});

test('the tools in use are the saved kit of the AI at work, each with its job group', async () => {
  const { engine, records } = await bench(await shop([DEBUG, [item('design-taste', 'design'), skill('design')]]));
  const inUse = (id: string): unknown => engine.handlers.tools_in_use!({ id }, call);
  assert.deepEqual(await inUse('unknown'), []);
  const record = { ...records.get('c'), sessionKits: { claude: ['n', ['systematic-debugging', 'gone'], null], codex: ['n', ['design-taste'], null] } } as Partial<Conversation>;
  records.set('c', record);
  record.messages![1]!.vendor = 'claude';
  assert.deepEqual(await inUse('c'), [['systematic-debugging', 'debugging'], ['gone', '']]);
  record.messages![1]!.vendor = 'codex';
  assert.deepEqual(await inUse('c'), [['design-taste', 'design']]);
  record.sessionKits = { codex: ['n', [], null] };
  assert.deepEqual(await inUse('c'), []);
});

test('catalog activity distinguishes selected tools from successful reads across replies and providers', async () => {
  const goods = await shop([DEBUG, DOCS, [item('design-taste', 'design'), skill('design')], [item('unused'), skill('unused')]]);
  const { engine, records, live } = await bench(goods);
  const root = join(goods.kits.store.root, 'kits', '78ece8cd-eb26-4068-8323-1015e781a7b6', 'skills');
  const skillFile = (id: string) => join(root, id, 'SKILL.md');
  const record = records.get('c')!;
  record.messages = [user('go'), reply('first', { tools: [
    { id: 'a', name: 'commandExecution', input: `pwsh -NoProfile -Command "Get-Content -Raw '${skillFile('design-taste')}'"`, ok: true },
    { id: 'b', name: 'Read', input: { file_path: skillFile('unused') }, ok: false },
    { id: 'c', name: 'Bash', input: { command: `echo '${skillFile('unused')}'` }, ok: true },
    { id: 'd', name: 'Read', input: { file_path: join('project', 'skills', 'unused', 'SKILL.md') }, ok: true },
  ] }), reply('last', { vendor: 'claude', tools: [
    { id: 'e', name: 'Skill', input: { skill: 'faber:systematic-debugging' }, ok: true },
    { id: 'f', name: 'Read', input: { file_path: skillFile('systematic-debugging') }, ok: true },
  ] })];
  const query = () => engine.handlers.tools_in_use!({ id: 'c' }, call);
  assert.deepEqual(await query(), [['systematic-debugging', 'debugging'], ['design-taste', 'design']]);
  record.sessionKits = { claude: ['n', ['unused', 'design-taste'], null] };
  assert.deepEqual(await engine.handlers.catalog_activity!({ id: 'c' }, call), [
    ['systematic-debugging', 'debugging', true], ['design-taste', 'design', true], ['unused', 'debugging', false],
  ]);
  live.set('c', { ...liveCodex(3, root, []), kit: { toSave: () => ['context7'] } });
  assert.deepEqual((await engine.handlers.catalog_activity!({ id: 'c' }, call)).at(-1), ['context7', 'research', false]);
  record.messages.push(reply('now', { tools: [{ id: 'g', name: 'mcp__faber-context7__lookup', input: {}, ok: true }] }));
  assert.deepEqual((await engine.handlers.catalog_activity!({ id: 'c' }, call))[0], ['context7', 'research', true]);
});

test('catalog reads include grouped commands and pipes, never destinations or skipped alternatives', async () => {
  const goods = await shop([DEBUG, [item('design'), skill('design')]]);
  const { records, engine } = await bench(goods);
  const path = (id: string) => "'" + join(goods.kits.store.root, 'kits', '78ece8cd-eb26-4068-8323-1015e781a7b6', 'skills', id, 'SKILL.md') + "'";
  const a = path('systematic-debugging');
  const b = path('design');
  const bash = a.replace(/^'([a-z]):/i, "'/$1").replaceAll('\\', '/');
  for (const [line, ids] of [
    [`cat ${bash}`, ['systematic-debugging']],
    [`"C:\\Program Files\\PowerShell\\pwsh.exe" -Command "Get-ChildItem | Select-Object Name; if(Test-Path 'AGENTS.md'){ Get-Content 'AGENTS.md' }; Get-Content -Raw -Encoding UTF8 -LiteralPath ${a}"`, ['systematic-debugging']],
    [`"pwsh.exe" -Command "Get-Content -Raw ${a}; [type]::GetTypeFromProgID('Excel.Application') -ne $null"`, ['systematic-debugging']],
    [`Get-Content ${a}; Get-Content ${b}`, ['systematic-debugging', 'design']],
    [`Get-Content ${a},${b} | Select-Object -First 5`, ['systematic-debugging', 'design']],
    [`cat ${a} | head`, ['systematic-debugging']],
    [`sed -n '1,120p' ${b}`, ['design']],
    [`cat local > ${b}`, []],
    [`echo ok || cat ${a}`, []],
  ] as const) {
    records.get('c')!.messages = [reply('read', { tools: [{ name: 'commandExecution', id: 'one', input: line, ok: true }] })];
    assert.deepEqual((await engine.handlers.catalog_activity!({ id: 'c' }, call)).map(([id]) => id), ids, line);
  }
});

test('only executing the catalog audio command counts, including its own script for Python', async () => {
  const runtime = { source: 's', sha256: 'whole', size: 5, weights_license: '', capability: 'music' };
  const synth = item('synth', 'audio', { runtime: { ...runtime, kind: 'file', command: 'payload/bin/synth.exe' } });
  const speech = item('speech', 'audio', { runtime: { ...runtime, kind: 'python', command: '.venv/bin/python' } });
  const goods = await shop([[synth, skill('music')], [speech, skill('speech')]]);
  const { records, engine } = await bench(goods);
  const root = join(goods.kits.store.root, 'runtimes');
  const exe = join(root, 'synth', 'payload/bin/synth.exe');
  const python = join(root, 'speech', process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  for (const [line, ids] of [
    [`& '${exe}' --version`, ['synth']],
    [`echo '${exe}'`, []],
    [`'${python}' -I -B '${join(root, 'speech', 'run.py')}'`, ['speech']],
    [`'${python}' -I -B other.py`, []],
  ] as const) {
    records.get('c')!.messages = [reply('run', { tools: [{ name: 'commandExecution', id: 'one', input: line, ok: true }] })];
    assert.deepEqual((await engine.handlers.catalog_activity!({ id: 'c' }, call)).map(([id]) => id), ids, line);
  }
});

test('a session goes on with the card it began with while the project grows, and starts again for a new word of the person', () => {
  const began = cardWithContext(noFacts(), ['- Keep it dark'], [], '- Folders: src');
  const grown = cardWithContext({ ...noFacts(), languages: ['Go'], manifests: ['go.mod'] }, ['- Keep it dark'], [], '- Folders: src, ui');
  assert.deepEqual(sessionCard(grown, ['native', began], 'native', true, 'turn'), { card: began, reset: false });
  const told = cardWithContext(noFacts(), ['- Keep it light'], [], '- Folders: src');
  assert.deepEqual(sessionCard(told, ['native', began], 'native', true, 'turn'), { card: told, reset: true });
  assert.deepEqual(sessionCard(grown, ['other', began], 'native', true, 'turn'), { card: grown, reset: true });
});
