import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Permissions } from '../../../src/contract/driver.ts';
import type { TurnRef } from '../../../src/contract/state.ts';
import { buildTools } from '../../../src/engine/tools.ts';
import * as box from '../../../src/projects/toolbox.ts';
import type { Outside } from '../../../src/projects/outside_tools.ts';
import { ownSkills } from '../../../src/projects/tools/own.ts';
import { InstallRefused, launchName } from '../../../src/projects/tools/kits.ts';
import type { Conversation, Settings } from '../../../src/shared/model.ts';
import { item, NODE, server, shop } from '../projects/support/tool_store.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';
import { fakeInstaller } from './support/installer.ts';

// Nobody's own folders are read.
process.env['USERPROFILE'] = process.env['HOME'] = temporaryFolder('home');

const RUNTIME = { kind: 'file', source: 'https://github.com/x/y', sha256: 'aa', size: 3, weights_license: '', capability: 'computer', command: 'control.exe' } as const;
const stock = () =>
  shop([
    [item('careful'), { 'SKILL.md': '---\nname: careful\ndescription: Be careful.\n---\nBe careful.' }],
    [item('pages', 'browser', { server: server() }), { 'run.js': '' }],
    [item('computer-control', 'computer', { runtime: RUNTIME }), { 'SKILL.md': 'x' }],
  ]);

/** A project's agent at work in this mode, with the catalog in its toolbox. */
const agent = async (permissions: Permissions = 'ask', { settings, area = 'project', more = {}, outside }: { settings?: Settings; area?: 'project' | 'chat'; more?: Partial<Conversation>; outside?: () => Promise<Outside[]> } = {}) => {
  const store = await stock();
  const bench = fakeInstaller(store);
  const own = ownSkills(store.store, store.clock);
  const revoked: string[] = [];
  const computer = { withheld: async () => true, why: async () => undefined, launch: () => undefined, revoke: () => void revoked.push('revoke'), endAll: () => {} };
  const desk = await openDesk({
    folder: temporaryFolder('toolbox'),
    settings: { webSearch: 'off', ...settings },
    replaced: { tools: (s) => buildTools(s, { shop: () => ({ kits: store.kits, own, installer: bench.installer, node: () => NODE, vram: async () => null }), computer, ...(outside ? { outside } : {}) }) },
  });
  desk.mode.now = permissions;
  const { id, turn } = await desk.working(area, more);
  const answers = new Map<string, readonly [boolean, string]>();
  let calls = 0;
  const heard = async (call: string): Promise<readonly [boolean, string]> => {
    await until(() => answers.has(call));
    return answers.get(call)!;
  };
  const say = (input: unknown, tool = 'Catalog', by: TurnRef = turn): string => {
    const call = `call-${(calls += 1)}`;
    void desk.s.answer(by, { type: 'toolboxCall', id: call, tool, input }, (ok, text) => void answers.set(call, [ok, text]));
    return call;
  };
  const log = join(desk.dataDir, 'self-changes.jsonl');
  return {
    ...desk, ...bench, store, own, id, turn, heardOf: answers, revoked, heard, say, logFile: log,
    /** Calls and waits for the answer. */
    ask: (input: unknown, tool?: string) => heard(say(input, tool)),
    /** Calls and waits for the card. */
    async carded(input: unknown, tool?: string): Promise<string> {
      const call = say(input, tool);
      await until(() => answers.has(call) || desk.card(id, call));
      assert.ok(desk.card(id, call), answers.get(call)?.[1] ?? 'no card');
      return call;
    },
    click: (request: string, allow: boolean, always = false) => desk.call('answer', { id, turnId: turn.reply, requestId: request, allow, always }),
    lines: (): Record<string, unknown>[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>) : []),
    steps(): string[] {
      return this.lines().map(({ kind, id: of, how, result }) => `${String(kind)} ${String(of)} ${String(how)} ${String(result)}`);
    },
  };
};
type Agent = Awaited<ReturnType<typeof agent>>;

test('an install waits on a card of Faber’s own words; yes writes the decision first, installs, and says so', async () => {
  const a = await agent();
  const call = await a.carded({ install: 'careful' });
  const card = a.card(a.id, call)!;
  assert.equal(card.tool, 'faber.tools.install');
  assert.deepEqual(card.input, { kind: 'skill', id: 'careful', repo: 'test/fixture', license: 'MIT', version: 'pin', server: false, code: false });
  assert.deepEqual([a.did, a.lines(), a.heardOf.size], [[], [], 0]);
  await a.click(call, true);
  const [ok, text] = await a.heard(call);
  assert.ok(ok && text.startsWith('Installed careful (skill, licence MIT)'), text);
  assert.deepEqual(a.did, ['install careful agent']);
  assert.deepEqual(a.steps(), ['tools.install careful once allowed', 'tools.install careful once installed']);
  assert.equal(a.lines()[0]?.['conv'], a.id);
  assert.equal(a.s.conversations.get(a.id)?.allowAlways, undefined, 'one yes remembers nothing');
});

test('a no installs nothing, is written down, and tells the agent not to insist', async () => {
  const a = await agent('acceptEdits');
  const call = await a.carded({ install: 'careful' });
  await a.click(call, false);
  assert.deepEqual(await a.heard(call), [false, box.NOT_ALLOWED]);
  assert.deepEqual([a.did, a.steps()], [[], ['tools.install careful once declined']]);
});

test('"Always" is for that kind of change alone', async () => {
  const a = await agent();
  await a.click(await a.carded({ install: 'careful' }), true, true);
  await until(() => a.did.length === 1);
  assert.equal((await a.ask({ install: 'careful' }))[0], true);
  assert.deepEqual(a.steps().map((line) => line.split(' ')[2]), ['always', 'always', 'always', 'always']);
  for (const input of [{ remove: 'careful' }, { set_enabled: { id: 'careful', enabled: false } }, { repair: 'careful' }]) {
    const call = await a.carded(input);
    await a.click(call, false);
    await a.heard(call);
  }
  assert.equal(a.did.length, 2);
});

test('Full access installs without a card only what Faber came with, and still asks for every other change', async () => {
  const a = await agent('dontAsk');
  assert.equal((await a.ask({ install: 'careful' }))[0], true);
  assert.equal(a.steps()[0], 'tools.install careful full_access allowed');
  for (const input of [{ remove: 'careful' }, { set_enabled: { id: 'careful', enabled: false } }, { update: 'careful' }]) await a.click(await a.carded(input), false);
  a.state.shipped = false;
  await a.carded({ install: 'careful' });
  assert.deepEqual(a.did, ['install careful agent']);
});

test('full trust in the settings needs no card, and Plan, Isolated and Chat refuse even then', async () => {
  const settings = { faberTrust: true };
  const trusted = await agent('ask', { settings });
  assert.equal((await trusted.ask({ remove: 'careful' }))[0], true);
  assert.deepEqual(trusted.steps(), ['tools.remove careful trust allowed', 'tools.remove careful trust removed']);
  for (const [mode, area, why] of [['plan', 'project', box.PLAN], ['isolated', 'project', box.PLAN], ['ask', 'chat', box.NOT_HERE]] as const) {
    const a = await agent(mode, { settings, area });
    for (const input of [{ install: 'careful' }, { remove: 'careful' }, { set_enabled: { id: 'careful', enabled: true } }, { repair: 'careful' }]) assert.deepEqual(await a.ask(input), [false, why]);
    assert.deepEqual([a.did, a.lines(), a.waiting(a.id)], [[], [], []]);
  }
});

test('no agent installs, switches on, updates or repairs the control of the computer; it may only take it away', async () => {
  const a = await agent('dontAsk', { settings: { faberTrust: true } });
  const id = 'computer-control';
  for (const input of [{ install: id }, { set_enabled: { id, enabled: true } }, { update: id }, { repair: id }]) assert.deepEqual(await a.ask(input), [false, box.PERSON_ONLY]);
  assert.deepEqual([a.did, a.lines()], [[], []]);
  assert.equal((await a.ask({ set_enabled: { id, enabled: false } }))[0], true);
  assert.deepEqual([a.did, a.revoked], [['disable computer-control agent'], ['revoke']], 'and whoever has it lets go');
});

test('what needs no answer from the person gets none', async () => {
  const a = await agent();
  assert.deepEqual(await a.ask({ install: 'no-such' }), [false, box.UNKNOWN]);
  assert.deepEqual(await a.ask({ install: 7 }), [false, box.UNKNOWN]);
  a.state.noNode = true;
  assert.deepEqual(await a.ask({ install: 'pages' }), [false, box.NO_NODE]);
  a.state.noNode = false;
  a.state.held = { ok: true, text: box.ALREADY };
  assert.deepEqual(await a.ask({ install: 'careful' }), [true, box.ALREADY]);
  a.state.unwilling = box.REINSTALL;
  assert.deepEqual(await a.ask({ set_enabled: { id: 'careful', enabled: true } }), [false, box.REINSTALL]);
  assert.deepEqual([a.waiting(a.id), a.lines()], [[], []]);
});

test('one action in a call, and exactly its own fields', async () => {
  const a = await agent('dontAsk', { settings: { faberTrust: true } });
  for (const input of [{ install: 'careful', query: 'x' }, { remove: 'careful', install: 'careful' }, { repair: 'careful', update: 'careful' }]) {
    const [ok, text] = await a.ask(input);
    assert.ok(!ok && text.startsWith('Use exactly one catalog action'), text);
  }
  for (const asked of ['careful', { id: 'careful' }, { id: 'careful', enabled: 'no' }, { id: 'careful', enabled: true, force: true }]) {
    const [ok, text] = await a.ask({ set_enabled: asked });
    assert.ok(!ok && text.startsWith('set_enabled requires only'), text);
  }
  assert.deepEqual([a.did, a.lines()], [[], []]);
});

test('one card at a time, and a search still answers while it waits', async () => {
  const a = await agent();
  await a.carded({ install: 'careful' });
  assert.deepEqual(await a.ask({ remove: 'careful' }), [false, box.WAITING]);
  const [ok, text] = await a.ask({ query: 'careful' });
  assert.ok(ok && text.includes('careful'), text);
});

test('a yes after the turn ended, or on a card that is not there, changes nothing', async () => {
  const a = await agent();
  const call = await a.carded({ install: 'careful' });
  await assert.rejects(a.click('call-99', true));
  a.done(a.id);
  await settled();
  await assert.rejects(a.click(call, true));
  assert.deepEqual([a.did, a.lines()], [[], []]);
  assert.deepEqual(await a.ask({ install: 'careful' }), [false, 'The turn has ended.']);
});

test('a change that cannot be written down is not made', async () => {
  const a = await agent('dontAsk', { settings: { faberTrust: true } });
  mkdirSync(a.logFile);
  assert.deepEqual(await a.ask({ install: 'careful' }), [false, box.NO_RECORD]);
  assert.match((await a.ask({ remove: 'careful' }))[1], /record of the removal/);
  assert.deepEqual(await a.ask({ repair: 'careful' }), [false, box.NO_RECORD]);
  assert.deepEqual(a.did, []);
});

test('the store is looked at again after the yes', async () => {
  const a = await agent();
  const call = await a.carded({ install: 'careful' });
  a.state.held = { ok: false, text: box.REMOVED };
  await a.click(call, true);
  assert.deepEqual(await a.heard(call), [false, box.REMOVED]);
  assert.deepEqual([a.did, a.lines()], [[], []]);
});

test('a stop or a stricter mode while the store is looked at again after the yes changes nothing', async () => {
  for (const [take, said] of [[(a: Agent) => a.s.conversations.edit(a.id, 'turns', (c) => void (c.stopped = true)), /stopped/], [(a: Agent) => void a.live.set(a.id, { ...a.live.get(a.id)!, permissions: 'plan' }), /Plan/]] as const) {
    const a = await agent();
    const call = await a.carded({ install: 'careful' });
    const look = a.installer.held;
    a.installer.held = async (item) => {
      const answer = await look(item);
      take(a);
      return answer;
    };
    await a.click(call, true);
    const [ok, text] = await a.heard(call);
    assert.ok(!ok && said.test(text), text);
    assert.deepEqual([a.did, a.lines()], [[], []]);
  }
});

test('a failed install says that nothing changed, and one already under way is refused', async () => {
  const a = await agent('dontAsk');
  a.state.refusal = new InstallRefused('failed', 'https://secret.example/token');
  assert.deepEqual(await a.ask({ install: 'careful' }), [false, box.FAILED]);
  a.state.refusal = new InstallRefused('held', box.BUSY);
  assert.deepEqual(await a.ask({ install: 'careful' }), [false, box.BUSY]);
  assert.deepEqual(a.steps().map((line) => line.split(' ')[3]), ['allowed', 'failed', 'allowed', 'refused']);
  assert.ok(!a.logged.join().includes('secret'));
});

test('an update of Faber waits for a change under way, and once it is about to restart none begins', async () => {
  const a = await agent('dontAsk', { settings: { faberTrust: true } });
  const gate = Promise.withResolvers<void>();
  a.state.gate = gate.promise;
  const call = a.say({ install: 'careful' });
  await until(() => a.did.length === 1);
  assert.equal(a.s.tools.busy(), true);
  gate.resolve();
  await a.heard(call);
  assert.equal(a.s.tools.busy(), false);
  a.s.news.say('held', { on: true });
  assert.deepEqual(await a.ask({ install: 'careful' }), [false, box.UPDATING]);
  assert.match((await a.ask({ remove: 'careful' }))[1], /nothing was removed/);
  assert.deepEqual(await a.ask({ repair: 'careful' }), [false, box.UPDATING]);
  assert.equal(a.did.length, 1);
});

test('a skill the person customised is switched and removed by them alone, whatever trust an agent has', async () => {
  const a = await agent('ask', { settings: { faberTrust: true } });
  await a.own.save({ id: 'careful', name: 'Careful', use: 'always', body: 'Mine.' });
  for (const input of [{ set_enabled: { id: 'careful', enabled: true } }, { remove: 'careful' }]) assert.deepEqual(await a.ask(input), [false, box.PERSONS_SKILL]);
  assert.deepEqual([a.did, a.lines()], [[], []]);
  await a.own.remove('careful');
  assert.equal((await a.ask({ set_enabled: { id: 'careful', enabled: false } }))[0], true, 'the original again: like any extra');
});

test('a switch says so on its card and reaches the store', async () => {
  const a = await agent();
  const call = await a.carded({ set_enabled: { id: 'careful', enabled: false } });
  assert.equal((a.card(a.id, call)!.input as { enabled?: boolean }).enabled, false);
  await a.click(call, true);
  assert.match((await a.heard(call))[1], /^Disabled careful\./);
  assert.deepEqual((await a.store.kits.selection()).disabled, ['careful']);
});

test('an agent that switches a server off, removes or replaces it has every session that was given it hear so', async () => {
  const a = await agent('ask', { settings: { faberTrust: true } });
  const told: unknown[][] = [];
  Object.assign(a.s.sessions, { serverGone: (...what: unknown[]) => void told.push(what) });
  const KEEPS = /this conversation keeps its existing tools\.$/;
  assert.match((await a.ask({ set_enabled: { id: 'careful', enabled: false } }))[1], KEEPS);
  assert.deepEqual(told, []);
  for (const [input, says] of [[{ repair: 'pages' }, /with its next turn\.$/], [{ set_enabled: { id: 'pages', enabled: false } }, /lose them when their current turn ends/], [{ set_enabled: { id: 'pages', enabled: true } }, KEEPS], [{ remove: 'pages' }, /lose them when their current turn ends/]] as const) {
    const [ok, text] = await a.ask(input);
    assert.equal(ok, true, JSON.stringify(input));
    assert.match(text, says);
  }
  const name = launchName({ id: 'pages' });
  assert.deepEqual(told, [[name, undefined, 'replaced'], [name], [name]], 'a repair takes nothing back');
  a.state.refusal = new InstallRefused('held', 'no');
  assert.equal((await a.ask({ set_enabled: { id: 'pages', enabled: false } }))[0], false);
  assert.equal(told.length, 3, 'it was not switched off');
});

// ---- Updates and repairs ----

test('an update goes only to the pin Faber came with, a repair may put the same one back', async () => {
  const a = await agent();
  a.state.old = 'pin';
  assert.match((await a.ask({ update: 'careful' }))[1], /already has the current catalog pin/);
  const call = await a.carded({ repair: 'careful' });
  assert.deepEqual([a.card(a.id, call)?.tool, (a.card(a.id, call)!.input as { from: string; repair: boolean }).from], ['faber.tools.repair', 'pin']);
  await a.click(call, true);
  assert.match((await a.heard(call))[1], /^Repaired careful to the catalog pin\. The prior files were retained\./);
  assert.deepEqual(a.did, ['download careful', 'replace careful', 'discard careful']);
  assert.deepEqual(a.steps(), ['tools.repair careful once allowed', 'tools.repair careful once replaced']);
});

test('a copy that changed since the card, or a turn that ended during the download, keeps the files there are', async () => {
  const a = await agent('ask', { settings: { faberTrust: true } });
  a.state.moved = true;
  assert.match((await a.ask({ update: 'careful' }))[1], /stored copy changed/);
  a.state.moved = false;
  const gate = Promise.withResolvers<void>();
  a.state.gate = gate.promise;
  const call = a.say({ update: 'careful' });
  await until(() => a.did.length === 1);
  assert.deepEqual(await a.ask({ repair: 'careful' }), [false, box.BUSY]);
  a.done(a.id);
  gate.resolve();
  assert.match((await a.heard(call))[1], /Nothing was replaced/);
  assert.deepEqual(a.did, ['download careful', 'discard careful']);
});

// ---- The larger version ----

const OFFER = { question: 'How far should this go?', asked: 'Only the button.', bigger: 'The whole page.' };
const offered = async (a: Awaited<ReturnType<typeof agent>>): Promise<string> => a.carded(OFFER, 'OfferBigger');

test('the larger version is offered once on one card, and each answer gives its own result', async () => {
  const a = await agent('plan');
  const call = await offered(a);
  const card = a.card(a.id, call)!;
  assert.equal(card.tool, 'AskUserQuestion');
  const { questions } = card.input as { questions: { question: string; options: { label: string }[] }[] };
  await a.call('answer_question', { id: a.id, turnId: a.turn.reply, requestId: call, answers: { [questions[0]!.question]: questions[0]!.options[1]!.label } });
  assert.deepEqual(await a.heard(call), [true, 'The person wants the larger version: The whole page.. Do that.']);
  assert.deepEqual(await a.ask(OFFER, 'OfferBigger'), [true, box.BIGGER_ONCE]);
  assert.equal(a.s.conversations.get(a.id)?.biggerOffered, true);
});

test('a refused offer shows no card and stays to be made', async () => {
  const chat = await agent('ask', { area: 'chat' });
  assert.deepEqual(await chat.ask(OFFER, 'OfferBigger'), [false, box.BIGGER_NOT_HERE]);
  const away = await agent('ask', { more: { keepGoing: { on: true } as unknown as NonNullable<Conversation['keepGoing']> } });
  assert.deepEqual(await away.ask(OFFER, 'OfferBigger'), [true, box.BIGGER_AWAY]);
  const a = await agent();
  assert.deepEqual(await a.ask({ question: 'Only this' }, 'OfferBigger'), [false, box.BIGGER_INPUT]);
  const waiting = await a.carded({ install: 'careful' });
  assert.deepEqual(await a.ask(OFFER, 'OfferBigger'), [true, box.BIGGER_WAITING]);
  await a.click(waiting, false);
  assert.equal(a.s.conversations.get(a.id)?.biggerOffered, undefined);
  await offered(a);
});

test('the limits are read in Plan too', async () => {
  const a = await agent('plan');
  assert.equal((await a.ask({}, 'Quota'))[0], true);
});

test('a CLI cannot draw a card under the name of Faber’s own', async () => {
  const a = await agent();
  await a.asks(a.id, 'fake', 'faber.tools.install', { id: 'careful' });
  assert.deepEqual([a.waiting(a.id), a.answers()], [[], ['fake:no']]);
});

test('what the person has outside Faber comes in by their click alone, whatever trust an agent has', async () => {
  const folder = join(temporaryFolder('outside'), 'writer');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), '---\nname: writer\ndescription: letters\n---\nWrite short.');
  const one = (kind: Outside['tool']['kind'], name: string, more: Partial<Outside> = {}, needs: string[] = []): Outside => ({ tool: { id: `${kind}::${name}`, kind, name, vendors: ['claude'], programs: false, needs }, ...more });
  const outside = async (): Promise<Outside[]> => [
    one('skill', 'writer', { path: folder }),
    one('skill', 'careful', { path: folder }),
    one('server', 'My Maps', { server: { name: 'my-maps', revision: '', command: 'node', args: ['maps.js'], env: {} } }),
    one('server', 'keyed', { server: { name: 'keyed', revision: '', command: 'node', args: [], env: { KEY: '' } } }, ['KEY']),
    one('plugin', 'helper'),
  ];
  const a = await agent('dontAsk', { settings: { faberTrust: true } as Settings, outside });
  assert.deepEqual(await a.ask({ bring: 'nothing-like-it' }), [false, box.NOWHERE]);
  assert.deepEqual(await a.ask({ bring: 'helper' }), [false, box.STAYS_OUT]);
  assert.deepEqual(await a.ask({ bring: 'careful' }), [true, box.isHere('careful')]);
  assert.deepEqual(await a.ask({ bring: 'keyed' }), [false, box.needsValues({ name: 'keyed', needs: ['KEY'] })]);
  assert.equal((await a.ask({ bring: '' }))[0], false);
  const no = await a.carded({ bring: 'writer' });
  assert.deepEqual(a.card(a.id, no)!.input, { kind: 'skill', name: 'writer', programs: false });
  await a.click(no, false);
  assert.equal((await a.heard(no))[0], false);
  assert.equal((await a.own.records()).size, 0);
  const old = await a.carded({ bring: 'writer' });
  writeFileSync(join(folder, 'run.sh'), 'something the card never said');
  await a.click(old, true);
  assert.deepEqual(await a.heard(old), [false, box.NOT_BROUGHT], 'a yes is for what the card was shown for');
  const yes = await a.carded({ bring: 'writer' });
  await a.click(yes, true);
  const [ok, text] = await a.heard(yes);
  assert.ok(ok && text.includes('\n\n') && text.includes('Write short.'), text);
  assert.equal((await a.own.records()).size, 1);
  const again = await a.carded({ bring: 'my maps' });
  assert.deepEqual(a.s.store.ownServers.now(), []);
  await a.click(again, true, true);
  assert.ok((await a.heard(again))[0]);
  assert.deepEqual(a.s.store.ownServers.now().map(({ name, command, args }) => [name, command, args]), [['my-maps', 'node', ['maps.js']]]);
  const plan = await agent('plan', { outside });
  assert.deepEqual(await plan.ask({ bring: 'writer' }), [false, box.PLAN]);
});
