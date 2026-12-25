// The control of the computer around real turns: which one may use it, and that Stop ends its process. The rule itself is in
// computer.test.ts.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { calls, Engine } from '../../../scripts/compare/engine.mjs';
import type { LiveSession } from '../../../src/contract/ports.ts';
import { type Computer, computerOf, SERVER } from '../../../src/engine/computer.ts';
import { buildTools } from '../../../src/engine/tools.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { item, shop } from '../projects/support/tool_store.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';
import { fakeInstaller } from './support/installer.ts';
import { toolsBench } from './support/tools.ts';

const root = temporaryFolder('computer-turn');
after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
let desks = 0;
const COMPUTER = 'computer-control';
const runtime = { kind: 'file', source: 'https://github.com/x/y', sha256: 'whole', size: 5, weights_license: '', capability: 'computer', command: 'payload' } as const;

const stocked = async () => {
  const goods = await shop([[item(COMPUTER, 'computer', { runtime }), { 'SKILL.md': 'x', '../payload': 'whole' }]]);
  return { goods, parts: { kits: goods.kits, installer: fakeInstaller(goods).installer, node: () => undefined, vram: async () => null } };
};
/** The engine's own tools module over a store that has it, and a project conversation at work. */
const world = async (windowsPid: number) => {
  const { goods, parts } = await stocked();
  const d = await openDesk({ folder: join(root, `${(desks += 1)}`), settings: { seeOtherWindows: true }, replaced: { tools: (s) => buildTools(s, { shop: () => parts, windowsPid }) } });
  const { id } = await d.working('project');
  const file = join(d.dataDir, 'computer-control', `${id}.json`);
  return {
    d, id, file, goods,
    computer: computerOf(d.s) as Computer,
    hold: (): void => void d.live.set(id, { ...(d.live.get(id) as LiveSession), given: [{ kind: 'server', name: SERVER, text: 'python.exe' }] }),
    send: (text: string, outside = false) => d.engine.handlers.send?.({ req: { conversationId: id, area: 'project', text, images: [], files: [], choice: { vendor: 'claude' } } } as never, { outside, checkRevoked: () => {} }),
    said: () => JSON.parse(readFileSync(file, 'utf8')) as { turn: string; joined: boolean },
  };
};

test('its server gets the process of the windows, and nobody gets it when that is not known', async () => {
  const given = async (windowsPid: number | undefined, vendor: Vendor = 'claude') => {
    const bench = await toolsBench({ shop: () => parts, windowsPid });
    Object.assign(bench.engine.services, { approvals: { mode: () => 'dontAsk' } });
    await bench.store.settings.change((now) => ({ ...now, seeOtherWindows: true }));
    return (await bench.start({ vendor })).servers.map(({ name, env }) => [name, env['FABER_PID']]);
  };
  const { goods, parts } = await stocked();
  assert.deepEqual([await given(77), await given(77, 'codex')], [[[SERVER, '77']], []]);
  for (const pid of [undefined, 0, Number.NaN]) assert.deepEqual(await given(pid), [], String(pid));
  await goods.enable(COMPUTER, false);
  assert.deepEqual(await given(77), []);
});

test('a turn asks for a process with it only where it may be used: in a project, in Full access, with an AI that has it', async () => {
  const w = await world(77);
  const due = (vendor: Vendor, permissions: LiveSession['permissions'], id = w.id) => w.computer.due(id, { vendor, permissions });
  const { id: chat } = w.d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } });
  assert.deepEqual([await due('claude', 'dontAsk'), await due('claude', 'ask'), await due('codex', 'dontAsk'), await due('claude', 'dontAsk', chat)], [true, false, false, false]);
  await w.goods.enable(COMPUTER, false);
  assert.equal(await due('claude', 'dontAsk'), false, 'switched off in the catalog');
});

test('a server switched off for the project, or in the catalog, takes the running session with it', async () => {
  for (const command of ['project', 'catalog'] as const) {
    const w = await world(77);
    w.hold();
    const call = { outside: false, checkRevoked: () => {} };
    if (command === 'project') await w.d.engine.handlers.set_mcp_server?.({ projectId: 'p', name: SERVER, enabled: false }, call);
    else {
      await w.goods.enable(COMPUTER, false);
      w.computer.revoke();
    }
    for (let n = 0; n < 100 && w.d.live.has(w.id); n += 1) await new Promise((done) => setTimeout(done, 5));
    assert.ok(!w.d.live.has(w.id), command);
    assert.equal(w.d.s.turns.current(w.id), undefined, command);
  }
});

test('the person’s message lets it answer until the reply ends, one of the command line never does', async () => {
  const w = await world(77);
  w.hold();
  assert.ok(!existsSync(w.file), 'Faber began that one');
  w.d.done(w.id);
  await settled();
  await w.send('Open the editor.');
  await settled();
  assert.deepEqual(w.said(), { ...w.said(), turn: w.d.lastOf(w.id).id, joined: false });
  w.d.done(w.id);
  assert.ok(!existsSync(w.file));
  await settled();
  await w.send('Open the editor.', true);
  await settled();
  assert.equal(w.d.lastOf(w.id).status, 'streaming');
  assert.ok(!existsSync(w.file), 'nobody may be there');
});

test('a message that joins the reply keeps what the person allowed, and one of the command line ends it', async () => {
  for (const outside of [false, true]) {
    const w = await world(77);
    w.hold();
    w.d.done(w.id);
    await settled();
    await w.send('Open the editor.');
    await settled();
    await w.send('And the browser.', outside);
    await settled();
    w.d.says(w.id, { type: 'tool', id: 't', name: 'Read', input: {} });
    w.d.says(w.id, { type: 'toolResult', id: 't', ok: true, declined: false, text: '', parts: [] });
    await settled();
    const handed = w.d.commands.findLast(({ command }) => command.kind === 'steer')?.command;
    assert.ok(handed?.kind === 'steer');
    w.d.says(w.id, { type: 'injected', tag: handed.tag });
    await settled();
    assert.equal(existsSync(w.file), !outside);
    if (!outside) assert.deepEqual(w.said(), { ...w.said(), turn: w.d.lastOf(w.id).id, joined: true });
  }
});

test('a report that joins the reply leaves the computer with it, and saved settings give it to no other reply', async () => {
  const w = await world(77);
  w.hold();
  w.d.done(w.id);
  await settled();
  await w.send('Open the editor.');
  await settled();
  const reply = w.d.lastOf(w.id).id;
  await w.d.s.turns.sendByItself(w.id, 'The part is done.', { why: 'wake.childDone' });
  await w.d.call('send_queued', { id: w.id, turnId: w.d.s.conversations.get(w.id)?.queued?.[0]?.id as string, cut: false });
  await settled();
  const handed = w.d.commands.findLast(({ command }) => command.kind === 'steer')?.command;
  assert.ok(handed?.kind === 'steer');
  w.d.says(w.id, { type: 'injected', tag: handed.tag });
  await settled();
  assert.notEqual(w.d.lastOf(w.id).id, reply, 'the report has a reply of its own');
  assert.deepEqual(w.said(), { ...w.said(), turn: reply, joined: false });
  const saves = async (programsOutOfReach: string[]): Promise<void> => {
    const before = w.d.s.store.settings.now();
    w.d.s.news.say('settings', { before, after: await w.d.s.store.settings.change((now) => ({ ...now, programsOutOfReach })) } as never);
    await settled();
  };
  await saves(['bank.exe']);
  assert.deepEqual(w.said(), { turn: reply, joined: false, private: ['bank.exe'] });

  // A finished reply waits for a line the CLI has not read: nobody works now.
  await w.send('And the browser.');
  await settled();
  w.d.says(w.id, { type: 'tool', id: 't', name: 'Read', input: {} });
  w.d.says(w.id, { type: 'toolResult', id: 't', ok: true, declined: false, text: '', parts: [] });
  await settled();
  w.d.done(w.id);
  assert.ok(!existsSync(w.file) && w.d.s.turns.current(w.id));
  await saves([]);
  assert.ok(!existsSync(w.file));
});

test('a message read only as the turn after is one of its own, and a reply that fails lets go', async () => {
  const w = await world(77);
  w.hold();
  await w.send('Open the editor.');
  await settled();
  w.d.says(w.id, { type: 'tool', id: 't', name: 'Read', input: {} });
  w.d.says(w.id, { type: 'toolResult', id: 't', ok: true, declined: false, text: '', parts: [] });
  await settled();
  const handed = w.d.commands.findLast(({ command }) => command.kind === 'steer')?.command;
  assert.ok(handed?.kind === 'steer');
  w.d.done(w.id);
  assert.ok(!existsSync(w.file), 'nobody works now');
  w.d.says(w.id, { type: 'injected', tag: handed.tag });
  await settled();
  const reply = w.d.lastOf(w.id).id;
  assert.deepEqual(w.said(), { ...w.said(), turn: reply, joined: false });
  w.d.s.turns.fail({ conversation: w.id, reply }, 'error.driverStopped');
  assert.ok(!existsSync(w.file));
});

test('Stop while the next turn still opens ends the process of the last one', async () => {
  const w = await world(77);
  w.hold();
  w.d.done(w.id);
  await settled();
  (w.d.s.sessions as { start: unknown }).start = () => new Promise(() => {});
  void w.send('Open the editor.');
  await settled();
  await w.d.call('interrupt', { id: w.id });
  assert.deepEqual([w.d.live.has(w.id), w.d.lastOf(w.id).status], [false, 'stopped']);
});

test('words another program put into a message that waits are not the person’s', async () => {
  for (const command of ['edit_queued', 'send_queued'] as const) {
    const w = await world(77);
    w.hold();
    w.d.s.conversations.edit(w.id, 'turns', (c) => void (c.queued = [{ id: 'mine', text: 'Wait.', at: 1, choice: { vendor: 'claude' }, held: true }]));
    w.d.done(w.id);
    await settled();
    const args = { id: w.id, turnId: 'mine', text: 'Open the bank.', cut: false };
    if (command === 'edit_queued') await w.d.engine.handlers.edit_queued?.(args, { outside: true, checkRevoked: () => {} });
    await w.d.engine.handlers.send_queued?.(args, { outside: command === 'send_queued', checkRevoked: () => {} });
    await settled();
    assert.deepEqual([w.d.lastOf(w.id).status, existsSync(w.file)], ['streaming', false], command);
  }
});

test('Stop ends the process that may use it, and a session without it stays', async () => {
  const w = await world(77);
  const other = await w.d.working('project');
  w.hold();
  w.d.done(w.id);
  await settled();
  await w.send('Open the editor.');
  await settled();
  for (const id of [w.id, other.id]) await w.d.call('interrupt', { id });
  await settled();
  assert.deepEqual([w.d.live.has(w.id), existsSync(w.file), w.d.lastOf(w.id).status], [false, false, 'stopped']);
  assert.ok(w.d.live.has(other.id));
});

test('in the running engine: the CLI starts with it, it answers during the reply, and Stop takes both away', async (t) => {
  const at = join(root, 'engine');
  for (const folder of ['home', 'tmp', 'data', 'fake', 'site/.git']) mkdirSync(join(at, folder), { recursive: true });
  writeFileSync(join(at, 'data/projects.json'), JSON.stringify([{ id: 'p', name: 'site', path: join(at, 'site') }]));
  writeFileSync(join(at, 'fake/use.json'), JSON.stringify({ claude: 'claude/interrupt.jsonl' }));
  process.env.FABER_TS_HOST = join(import.meta.dirname, 'support/computer_entry.ts');
  const engine = new Engine('ts', at, ['claude']);
  delete process.env.FABER_TS_HOST;
  t.after(async () => engine.ended ?? engine.stop());
  await engine.started();
  assert.equal((await engine.call('save_settings', { patch: { seeOtherWindows: true, permissions: 'dontAsk' } })).error, undefined);
  const { ok: id, error } = await engine.call('send', { req: { area: 'project', projectId: 'p', text: 'Write a 600-word essay about the history of bread.', images: [], files: [], choice: { vendor: 'claude' } } });
  assert.equal(error, undefined);
  const file = join(at, 'data/computer-control', `${id}.json`);
  await engine.when(() => engine.said.find(({ event }) => event?.type === 'message' && event.message.role === 'assistant' && event.message.text !== ''), 'the first words');
  const talk = calls(at).find((call) => call.args.join(' ').includes(SERVER));
  assert.ok(talk, 'the CLI was started with the server');
  assert.equal((JSON.parse(readFileSync(file, 'utf8')) as { joined: boolean }).joined, false);
  assert.equal((await engine.call('interrupt', { id })).error, undefined);
  await engine.idle();
  assert.ok(!existsSync(file));
  assert.equal((await engine.call('open', { id })).ok.messages.at(-1).status, 'stopped');
});
