import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Permissions } from '../../../src/contract/driver.ts';
import { MAX_WORDS, MAX_WORDS_CHARS, type Commands, type Scope } from '../../../src/core/commands.ts';
import { codexTool, mcpTool, request } from '../../../src/drivers/faber_tool.ts';
import { bounded, noteRanUnasked } from '../../../src/engine/faber_tool.ts';
import { buildTools } from '../../../src/engine/tools.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

test('one small definition stands for the whole table', () => {
  const { length } = JSON.stringify(mcpTool());
  assert.ok(length <= 1000, `it costs every turn, and grew to ${length} bytes`);
  assert.deepEqual(codexTool().inputSchema, mcpTool().inputSchema);
  for (const never of ['signing in', 'money', 'permissions, trust and hooks']) assert.ok(mcpTool().description.includes(never), never);
});

test('a call is read, or refused with why', () => {
  assert.deepEqual(request({ action: 'find', words: ' rename ' }), { find: 'rename' });
  assert.equal((request({ action: 'find', words: 'word '.repeat(500) }) as { find: string }).find.split(' ').length, MAX_WORDS);
  assert.equal((request({ action: 'find', words: 'x'.repeat(5000) }) as { find: string }).find.length, MAX_WORDS_CHARS);
  assert.deepEqual(request({ action: 'run', command: 'projects', args: null }), { run: 'projects', args: {} });
  for (const wrong of [{ action: 'find' }, { action: 'run', command: 'rename', args: ['c1'] }, { action: 'run' }, { action: 'delete' }, null]) assert.equal(typeof request(wrong), 'string');
});

test('counting a large answer yields and counts a split emoji once', async () => {
  let yielded = false;
  setImmediate(() => (yielded = true));
  const prefix = 'a'.repeat(20_000 + 128 * 1024 - 1);
  const result = JSON.parse(await bounded(prefix + '😀')) as { characters: number };
  assert.deepEqual([yielded, result.characters], [true, prefix.length + 1]);
});

test('a long answer comes back as valid JSON and never splits a data address', async () => {
  assert.equal(await bounded('short'), 'short');
  const long = JSON.stringify({ text: '\u{1f600}'.repeat(20_005) });
  const said = JSON.parse(await bounded(long)) as { truncated: boolean; characters: number; text: string };
  assert.deepEqual([said.truncated, said.characters, [...said.text].length], [true, [...long].length, 20_000]);
  const { text } = JSON.parse(await bounded(JSON.stringify({ before: 'a', picture: `data:image/png;base64,${'A'.repeat(20_000)}` }))) as { text: string };
  assert.ok(text.endsWith('"picture":"'), text);
});

/** An agent at work whose engine has a table of two commands. */
const agent = async (mode: Permissions, area: 'chat' | 'project', withTable = true) => {
  const finds: [string, Scope][] = [];
  const runs: unknown[][] = [];
  const forever = Promise.withResolvers<unknown>();
  const table: Commands = {
    find: (words, scope) => (finds.push([words, scope]), words.includes('rename') ? [{ name: 'rename' }] : []),
    async run(...asked) {
      runs.push(asked);
      if (asked[1] === 'slow') return forever.promise;
      if (asked[1] === 'setup_sign_in') throw new Fail('error.reach.person');
      if (asked[1] === 'pin') throw new Fail('error.reach.ask', undefined, { request: 'ab12' });
      return true;
    },
  };
  const desk = await openDesk({ folder: temporaryFolder('faber'), replaced: { tools: (s) => buildTools(s, withTable ? { commands: table } : {}) } });
  desk.mode.now = mode;
  const { id, turn } = await desk.working(area);
  const call = async (input: unknown): Promise<readonly [boolean, string]> => {
    const answers: (readonly [boolean, string])[] = [];
    void desk.s.answer(turn, { type: 'faberCall', id: 'f', input }, (ok, text) => void answers.push([ok, text]));
    await settled();
    if (runs.at(-1)?.[1] === 'slow') desk.clock.tick(120_000);
    await until(() => answers.length > 0);
    return answers[0]!;
  };
  return { ...desk, id, call, finds, runs };
};

test('the agent finds and runs a command as its own conversation, and hears each refusal by its key', async () => {
  const a = await agent('ask', 'chat');
  const scope = { readOnly: false, project: false };
  assert.deepEqual(await a.call({ action: 'find', words: 'rename it' }), [true, '[{"name":"rename"}]']);
  assert.match((await a.call({ action: 'find', words: 'nothing' }))[1], /^No Faber command/);
  assert.deepEqual(await a.call({ action: 'run', command: 'rename', args: { id: a.id, title: 'New' } }), [true, 'true']);
  assert.deepEqual(await a.call({ action: 'run', command: 'setup_sign_in' }), [false, '"error.reach.person"']);
  assert.deepEqual(await a.call({ action: 'run', command: 'pin' }), [false, '{"key":"error.reach.ask","data":{"request":"ab12"}}']);
  assert.equal((await a.call({ action: 'run', command: 'rename', args: 'c1' }))[0], false);
  assert.deepEqual(a.runs[0], [a.id, 'rename', { id: a.id, title: 'New' }, scope]);
  assert.equal(a.runs.length, 3, 'a call that cannot be read never reaches the table');
  assert.deepEqual(a.finds[0], ['rename it', scope]);
});

test('Plan and Isolated reach only what reads', async () => {
  for (const mode of ['plan', 'isolated'] as const) {
    const a = await agent(mode, 'project');
    await a.call({ action: 'run', command: 'rename' });
    assert.deepEqual(a.runs[0]?.[3], { readOnly: true, project: true });
  }
});

test('a command that takes too long stops the wait, not the command; without a table there is no tool', async () => {
  const a = await agent('ask', 'project');
  assert.deepEqual(await a.call({ action: 'run', command: 'slow' }), [false, 'The command took longer than 120 seconds; it may still finish.']);
  const none = await agent('ask', 'project', false);
  assert.match((await none.call({ action: 'find', words: 'rename' }))[1], /not available/);
});

test('a command that ran unasked leaves its line on the reply', async () => {
  const a = await agent('dontAsk', 'project');
  await noteRanUnasked(a.s, a.id, 'organize', false);
  assert.equal(a.lastOf(a.id).acts?.at(-1)?.what, 'act.reach.failed.organize');
});
