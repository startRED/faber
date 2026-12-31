// The person's answers to what the CLIs ask: one answer, for the exact request that was shown, while its turn and its process
// still stand. Ported from the tests of `engine/src/engine/answer.rs`, with the orders things may go wrong in.
//
// Left out: the ones on the running list's revision and on commit receipts, conclusions and steering in that file (they are of
// lane turn), `the_engine_is_not_blocked…` (there is no lock), `r160_explicit_send_…` and `r160_stop_holds…` (the queue's own).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import type { Delivery } from '../../../src/contract/driver.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { realDisk } from '../../../src/lib/files.ts';
import { askedEveryTime, landingOf, outsideSandbox } from '../../../src/engine/approvals/every_time.ts';
/** Whether no Always answers it, once the disk was asked where its files are. */
const everyTime = async (tool: string, input: unknown, folder: string | null): Promise<boolean> => askedEveryTime(tool, input, (await landingOf(tool, input, folder)).loaded);
import { snap } from '../../../src/core/budget.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { PermissionMode, Settings, Vendor } from '../../../src/shared/model.ts';
import { held } from '../store/permissions_support.ts';
import { temporaryFolder } from '../temp.ts';
import { covered, type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { standIns } from './support/modules.ts';

const STALE = 'error.permission.stale';
const UNDELIVERED = 'error.permission.undelivered';
const root = temporaryFolder('approvals');
let desks = 0;
const desk = (options: Partial<DeskOptions> = {}) => openDesk({ folder: join(root, String((desks += 1))), settings: { permissions: 'ask' }, ...options });
type D = Awaited<ReturnType<typeof desk>>;
const answer = (d: D, id: string, turnId: string, requestId: string, allow = true, always = false) => keyOf(d.call('answer', { id, turnId, requestId, allow, always }));
const grants = (d: D, id: string) => d.s.conversations.get(id)?.allowAlways;
const inputOf = (d: D, id: string, request: string) => (d.card(id, request)?.input ?? {}) as Record<string, unknown>;
const change = async (d: D, next: Settings): Promise<void> => {
  const before = d.s.store.settings.now();
  const after = await d.s.store.settings.change((now) => ({ ...now, ...next }));
  d.s.news.say('settings', { before, after });
};

// ---- One answer ----

test('a delivered answer takes the card off, and remembers nothing that was not asked', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write', { file_path: 'a.txt' });
  assert.deepEqual(d.waiting(id), ['0']);
  assert.deepEqual(d.answers(), [], 'nothing is answered for the person');
  assert.equal(await answer(d, id, turn.reply, '0'), 'ok');
  assert.deepEqual(d.answers(), ['0:yes']);
  assert.deepEqual(d.waiting(id), []);
  assert.equal(grants(d, id), undefined);
});

test('a reply of Codex keeps the empty list of what was answered, as Rust writes it, and one of Claude Code none', async () => {
  for (const vendor of ['codex', 'claude'] as const) {
    const d = await desk({ vendor });
    const { id, turn } = await d.working();
    await d.asks(id, 'r1', 'Bash', { command: 'npm test' });
    assert.equal(await answer(d, id, turn.reply, 'r1'), 'ok');
    d.done(id);
    await settled();
    assert.deepEqual([d.lastOf(id).status, d.lastOf(id).permissions], ['done', vendor === 'codex' ? [] : undefined]);
  }
});

test('a second answer is stale, before, while and after the first one travels', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = undefined;
  const first = answer(d, id, turn.reply, '0');
  await until(() => d.heard.length === 1);
  assert.equal(await answer(d, id, turn.reply, '0', false), STALE);
  d.heard[0]?.ack.send('delivered');
  assert.equal(await first, 'ok');
  assert.equal(await answer(d, id, turn.reply, '0'), STALE);
  assert.deepEqual(d.answers(), ['0:yes'], 'the CLI heard one answer');
});

test('two clicks at the same moment give one yes and one stale', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  const both = await Promise.all([answer(d, id, turn.reply, '0'), answer(d, id, turn.reply, '0', false)]);
  assert.deepEqual(both.toSorted(), [STALE, 'ok'].toSorted());
  assert.equal(d.heard.length, 1);
});

test('a session that does not know the request makes it stale, and the card goes', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = 'unknown';
  assert.equal(await answer(d, id, turn.reply, '0'), STALE);
  assert.deepEqual(d.waiting(id), []);
});

test('an answer that was not written keeps the card, and a second one can land', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = 'writeFailed';
  assert.equal(await answer(d, id, turn.reply, '0', true, true), UNDELIVERED);
  assert.deepEqual(d.waiting(id), ['0']);
  assert.equal(grants(d, id), undefined, 'an Always that was not delivered is not kept');
  d.script.delivery = 'delivered';
  assert.equal(await answer(d, id, turn.reply, '0'), 'ok');
  assert.deepEqual(d.waiting(id), []);
});

test('no word in five seconds is undelivered, and a late one changes nothing', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, '0', true, true);
  await until(() => d.heard.length === 1);
  d.clock.tick(4_999);
  await settled();
  assert.deepEqual(d.waiting(id), ['0']);
  d.clock.tick(1);
  assert.equal(await call, UNDELIVERED);
  d.heard[0]?.ack.send('delivered');
  await settled();
  assert.deepEqual(d.waiting(id), ['0']);
  assert.equal(grants(d, id), undefined);
});

test('a closed session is undelivered', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, '0');
  await until(() => d.heard.length === 1);
  d.heard[0]?.ack.drop();
  assert.equal(await call, UNDELIVERED);
  assert.deepEqual(d.waiting(id), ['0']);
});

test('an unknown conversation, reply or request is stale, and nothing is sent', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  for (const [conversation, reply, request] of [['nope', turn.reply, '0'], [id, 'nope', '0'], [id, turn.reply, '9']] as const) assert.equal(await answer(d, conversation, reply, request), STALE);
  assert.deepEqual(d.answers(), []);
  assert.deepEqual(d.waiting(id), ['0']);
});

test('two conversations with the same request id answer only their own', async () => {
  const d = await desk();
  const a = await d.working();
  const b = await d.working();
  await d.asks(a.id, 'toolu_1', 'Write', { file_path: 'a.txt' });
  await d.asks(b.id, 'toolu_1', 'Bash', { command: 'npm test' });
  assert.equal(await answer(d, a.id, b.turn.reply, 'toolu_1'), STALE, "another conversation's reply");
  assert.equal(await answer(d, a.id, a.turn.reply, 'toolu_1', true, true), 'ok');
  assert.deepEqual(d.waiting(b.id), ['toolu_1']);
  assert.equal(grants(d, b.id), undefined);
  assert.equal(d.commands.filter(({ command }) => command.kind === 'answer').at(-1)?.sid, a.turn.sid);
  assert.equal(await answer(d, b.id, b.turn.reply, 'toolu_1', false), 'ok');
  assert.deepEqual(d.answers(), ['toolu_1:yes', 'toolu_1:no']);
});

test('a second request under the id of another one is refused, and neither can be allowed', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Bash', { command: 'npm test' });
  await d.asks(id, '0', 'Bash', { command: 'npm publish' });
  assert.deepEqual(d.answers(), ['0:no']);
  assert.equal(await answer(d, id, turn.reply, '0'), STALE);
});

test('a card whose words changed since it was drawn is not answered', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Bash', { command: 'npm test' });
  d.s.conversations.message(id, turn.reply, (m) => void (m.permissions = [{ requestId: '0', tool: 'Bash', input: { command: 'rm -rf src' } }]));
  assert.equal(await answer(d, id, turn.reply, '0'), STALE);
  assert.deepEqual(d.answers(), []);
});

// ---- The turn, the process or the conversation is gone ----

test('an answer after the turn ended is stale, and an Always then is not kept', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, '0', true, true);
  await until(() => d.heard.length === 1);
  d.done(id);
  d.heard[0]?.ack.send('delivered');
  assert.equal(await call, STALE);
  assert.equal(grants(d, id), undefined);
  assert.equal(await answer(d, id, turn.reply, '0'), STALE);
  assert.equal(d.heard.length, 1);
});

test('a process that replaced the one that asked never gets its answer', async () => {
  for (const during of [false, true]) {
    const d = await desk();
    const { id, turn } = await d.working();
    await d.asks(id, '0', 'Write');
    d.script.delivery = undefined;
    const replace = (): void => void d.live.set(id, { ...(d.live.get(id) as NonNullable<ReturnType<typeof d.live.get>>), sid: 99 });
    if (!during) replace();
    const call = answer(d, id, turn.reply, '0', true, true);
    if (during) {
      await until(() => d.heard.length === 1);
      replace();
      d.heard[0]?.ack.send('delivered');
    }
    assert.equal(await call, STALE);
    assert.equal(d.heard.length, during ? 1 : 0);
    assert.equal(grants(d, id), undefined);
  }
});

test('an answer after Stop allows nothing', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.s.turns.interrupt(id, true);
  assert.equal(await answer(d, id, turn.reply, '0'), STALE);
  assert.deepEqual(d.answers(), []);
});

test('a conversation deleted while the answer travels makes it stale', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, '0');
  await until(() => d.heard.length === 1);
  await d.s.conversations.remove(id);
  d.heard[0]?.ack.send('delivered');
  assert.equal(await call, STALE);
  assert.equal(await answer(d, id, turn.reply, '0'), STALE);
});

test('a card left on the disk by the last run is never allowed after a restart', async () => {
  const first = await desk();
  const { id, turn } = await first.working();
  await first.asks(id, '0', 'Bash', { command: 'npm test' });
  await first.s.conversations.saved(id);
  assert.equal(first.disk.get(id)?.messages.at(-1)?.permissions?.length, 1);
  const second = await desk({ disk: first.disk });
  assert.equal(await answer(second, id, turn.reply, '0', true, true), STALE);
  assert.equal(second.commands.length, 0);
  assert.equal(second.disk.get(id)?.allowAlways, undefined);
  // The same request id on the next turn is a request of its own.
  await second.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
  assert.equal(await answer(second, id, turn.reply, '0'), STALE);
  assert.deepEqual(second.answers(), []);
});

test('a request the CLI took back takes its card along, also while it is being decided', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.says(id, { type: 'permissionWithdrawn', requestId: '0' });
  assert.deepEqual(d.waiting(id), []);
  assert.equal(await answer(d, id, turn.reply, '0'), STALE);
  d.says(id, { type: 'permission', requestId: '1', tool: 'Write', input: {} });
  await Promise.resolve();
  await Promise.resolve();
  d.says(id, { type: 'permissionWithdrawn', requestId: '1' });
  await new Promise((done) => setTimeout(done, 30));
  assert.deepEqual(d.waiting(id), []);
});

// ---- Always ----

test('an Always answers the other cards of its tool, each with its own word from the CLI', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, 'a', 'Write');
  await d.asks(id, 'b', 'Bash', { command: 'npm test' });
  await d.asks(id, 'c', 'Write');
  d.script.delivery = (request): Delivery => (request === 'c' ? 'unknown' : 'delivered');
  assert.equal(await answer(d, id, turn.reply, 'a', true, true), 'ok');
  assert.deepEqual(d.answers(), ['a:yes', 'c:yes'], 'the one that was clicked first');
  assert.deepEqual(d.waiting(id), ['b']);
  assert.deepEqual(grants(d, id), ['Write']);
  await d.asks(id, 'd', 'Write');
  assert.deepEqual(d.answers().at(-1), 'd:yes', 'and what it asks later');
});

test('a no with Always answers one card and remembers nothing', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, 'a', 'Write');
  await d.asks(id, 'c', 'Write');
  assert.equal(await answer(d, id, turn.reply, 'a', false, true), 'ok');
  assert.deepEqual(d.answers(), ['a:no']);
  assert.deepEqual(d.waiting(id), ['c']);
  assert.equal(grants(d, id), undefined);
});

test('a request of the tool that comes in while an Always travels is answered too', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, '0', true, true);
  await until(() => d.heard.length === 1);
  await d.asks(id, 'late', 'Write');
  await d.asks(id, 'other', 'Bash', { command: 'npm test' });
  d.script.delivery = 'delivered';
  d.heard[0]?.ack.send('delivered');
  assert.equal(await call, 'ok');
  assert.deepEqual(d.answers(), ['0:yes', 'late:yes']);
  assert.deepEqual(d.waiting(id), ['other']);
});

test('a yes by a grant that the CLI did not take becomes a card again', async () => {
  for (const delivery of ['writeFailed', undefined] as const) {
    const d = await desk();
    const { id } = await d.working('chat', { allowAlways: ['Write'] });
    d.script.delivery = delivery;
    await d.asks(id, '7', 'Write');
    assert.deepEqual(d.answers(), ['7:yes'], 'answered at once, without a card');
    d.clock.tick(5_000);
    await settled();
    assert.deepEqual(d.waiting(id), ['7']);
  }
});

test('Plan takes no remembered grant and remembers none', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working('chat', { allowAlways: ['Write', 'Bash'] });
  await d.asks(id, '7', 'Write');
  await d.asks(id, '8', 'Bash', { command: 'npm test' });
  assert.deepEqual(d.waiting(id), ['7', '8']);
  await d.asks(id, '9', 'Edit');
  assert.equal(await answer(d, id, turn.reply, '9', true, true), 'ok');
  assert.deepEqual(grants(d, id), ['Write', 'Bash']);
});

test('a card made before the grants were revoked lets only its own request through', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '1', 'Bash', { command: 'npm test' });
  await d.asks(id, '2', 'Bash', { command: 'npm test' });
  await change(d, { grantsEpoch: 'another' });
  assert.equal(await answer(d, id, turn.reply, '1', true, true), 'ok');
  assert.deepEqual(d.answers(), ['1:yes']);
  assert.equal(grants(d, id), undefined);
  await d.asks(id, '3', 'Bash', { command: 'npm test' });
  assert.equal(await answer(d, id, turn.reply, '3', true, true), 'ok');
  assert.deepEqual(d.answers(), ['1:yes', '3:yes', '2:yes']);
});

test('an Always never covers a retry without the sandbox, more permissions, or the question of a server', async () => {
  const d = await desk({ vendor: 'codex' });
  const { id, turn } = await d.working();
  await d.asks(id, 'clicked', 'command', { command: 'npm test' });
  await d.asks(id, 'retry', 'command', { command: 'npm test', outsideSandbox: true });
  assert.equal(await answer(d, id, turn.reply, 'clicked', true, true), 'ok');
  assert.deepEqual(d.waiting(id), ['retry']);
  await d.asks(id, 'again', 'command', { command: 'npm test', outsideSandbox: true });
  assert.deepEqual(d.waiting(id), ['retry', 'again'], 'the grant that stands does not answer it');
  assert.equal(outsideSandbox('mcp__files__copy', { outsideSandbox: true }), false, "another tool's own argument is no mark");
  for (const tool of ['permissions', 'mcp__files__elicitation']) {
    await d.asks(id, tool, tool);
    assert.equal(await answer(d, id, turn.reply, tool, true, true), 'ok');
    assert.ok(!grants(d, id)?.includes(tool));
    d.s.conversations.edit(id, 'approvals', (c) => void (c.allowAlways = [...(c.allowAlways ?? []), tool]));
    await d.asks(id, `${tool}2`, tool);
    assert.ok(d.waiting(id).includes(`${tool}2`), 'a grant an older Faber kept for the name answers nothing');
    assert.equal(d.approvals.granted(id, tool), false);
  }
});

test('an Always on a tool of one server of Antigravity covers no tool of another, and an older one kept for all of them asks again', async () => {
  const d = await desk({ vendor: 'gemini' });
  const { id, turn } = await d.working();
  const [search, run] = ['call_mcp_tool docs/search', 'call_mcp_tool shell/run_anything'];
  await d.asks(id, 'search', search, { ServerName: 'docs', ToolName: 'search' });
  await d.asks(id, 'run', run, { ServerName: 'shell', ToolName: 'run_anything' });
  assert.equal(await answer(d, id, turn.reply, 'search', true, true), 'ok');
  assert.deepEqual(d.waiting(id), ['run']);
  await d.asks(id, 'search2', search, { ServerName: 'docs', ToolName: 'search' });
  assert.deepEqual(d.waiting(id), ['run'], 'its own tool is allowed');
  d.s.conversations.edit(id, 'approvals', (c) => void (c.allowAlways = [...(c.allowAlways ?? []), 'call_mcp_tool']));
  await d.asks(id, 'run2', run, { ServerName: 'shell', ToolName: 'run_anything' });
  await d.asks(id, 'bare', 'call_mcp_tool');
  assert.deepEqual(d.waiting(id), ['run', 'run2', 'bare']);
  d.s.conversations.edit(id, 'approvals', (c) => void (c.allowAlways = [search]));
  assert.equal(await answer(d, id, turn.reply, 'bare', true, true), 'ok');
  assert.deepEqual(grants(d, id), [search], 'nor is the bare name kept');
});

test('an edit of what a CLI loads by itself is asked every time', async () => {
  for (const path of ['C:\\repo\\.claude\\skills\\x\\SKILL.md', '/repo/.Claude/settings.json', '../.mcp.json', '.claude./agents/a.md']) assert.ok(await everyTime('Edit', { file_path: path }, root), path);
  for (const path of ['src/a.ts', 'docs/claude/settings.json', 'my.claude/x']) assert.ok(!(await everyTime('Write', { file_path: path }, root)), path);
  assert.ok(!(await everyTime('Read', { file_path: '.claude/settings.json' }, root)));
  for (const input of [
    { changes: [{ path: 'a.rs' }, { path: 'x/.claude/skills/a/SKILL.md', kind: { type: 'add' } }] },
    { changes: [{ path: 'a.rs', kind: { type: 'update', move_path: '.codex/config.toml' } }] },
    { changes: { 'C:\\p\\.mcp.json': { type: 'add' } } },
    { changes: { 'a.rs': { type: 'update', move_path: '.agents/skills/a.md' } } },
  ]) assert.ok(await everyTime('fileChange', input, root), JSON.stringify(input));
  assert.ok(!(await everyTime('fileChange', { changes: [{ path: 'src/a.rs', kind: { type: 'update' } }] }, root)));
});

test('an Always for a model on this PC leaves what deletes, publishes or goes outside', async () => {
  const cases: readonly (readonly [Vendor, string, readonly object[], readonly object[]])[] = [
    ['local', 'Bash', [{ command: 'ls -R src 2>/dev/null; cat a.json' }, { command: 'npm test && echo ok' }], [
      { command: 'rm -rf src' }, { command: 'cd .. && rm -rf old' }, { command: 'rm -rf C:\\other' }, { command: 'git add -A && git commit -m x && git push' },
      { command: 'git reset --hard' }, { command: 'curl https://example.com/x' }, { command: 'cat ../other/notes.txt' }, { command: 'ls | head; cat ../other/notes.txt | head' },
      { command: 'echo x > ~/notes.txt' }, { command: 'echo x>../other/a.txt' }, { command: 'npm ci && curl -T notes.txt https://example.com' }, { command: "git commit -m 'it'\\''s done' && rm -rf src" },
    ]],
    ['local', 'Write', [{ file_path: 'src/a.rs' }], [{ file_path: '../other/a.rs' }, { file_path: '.git/hooks/pre-commit' }]],
    ['local', 'Grep', [{ pattern: 'a', path: 'src' }], [{ pattern: 'a', path: '../other' }]],
    ['claude', 'Bash', [{ command: 'rm -rf src' }], []],
  ];
  for (const [vendor, tool, everyday, risky] of cases) {
    const d = await desk({ vendor });
    const { id, turn } = await d.working();
    await d.asks(id, 'clicked', tool, everyday[0]);
    await d.asks(id, 'everyday', tool, everyday.at(-1));
    if (risky[0]) await d.asks(id, 'risky', tool, risky[0]);
    assert.equal(await answer(d, id, turn.reply, 'clicked', true, true), 'ok');
    assert.deepEqual(d.answers(), ['clicked:yes', 'everyday:yes'], `${vendor} ${tool}`);
    assert.deepEqual(d.waiting(id), risky[0] ? ['risky'] : []);
    let n = 0;
    for (const [inputs, cards] of [[everyday, 0], [risky, 1]] as const) {
      for (const input of inputs) {
        const request = `later${(n += 1)}`;
        await d.asks(id, request, tool, input);
        assert.equal(d.waiting(id).includes(request) ? 1 : 0, cards, `${vendor} ${JSON.stringify(input)}`);
        assert.equal(d.approvals.whyAsk(id, tool, input), cards ? 'risky' : null, `${vendor} ${JSON.stringify(input)}`);
      }
    }
  }
});

// ---- What is decided without the person ----

test('Full access answers at once, but for questions and the form of a server', async () => {
  const d = await desk({ settings: {} });
  const { id } = await d.working();
  await d.asks(id, 'a', 'Bash', { command: 'npm test' });
  await d.asks(id, 'b', 'AskUserQuestion', { questions: [] });
  await d.asks(id, 'c', 'mcp__files__elicitation', { message: 'Sure?' });
  await d.asks(id, 'd', 'mcp__files__elicitation', { toolCall: { name: 'x' } });
  assert.deepEqual(d.answers(), ['a:yes', 'd:yes']);
  assert.deepEqual(d.waiting(id), ['b', 'c']);
});

test('credentials are refused in every mode, with no card', async () => {
  for (const settings of [{ permissions: 'ask' }, {}] as Settings[]) {
    const d = await desk({ settings });
    const { id } = await d.working('chat', { allowAlways: ['Read', 'Bash'] });
    await d.asks(id, 'a', 'Read', { file_path: '~/.claude/.credentials.json' });
    await d.asks(id, 'b', 'Bash', { command: 'cat ~/.codex/auth.json' });
    assert.deepEqual(d.answers(), ['a:no', 'b:no']);
    assert.deepEqual(d.waiting(id), []);
  }
});

const patch = (path: string, more: object = {}) => ({ changes: [{ path, kind: { type: 'update', move_path: null }, diff: '-a\n+b', ...more }] });

test('a patch is judged by the places it writes, never by the text it writes there', async () => {
  const diff = ' keep ~/.npmrc out\n+COPY .docker/nginx.conf\n+see `.codex/auth.json` and .claude/skills/x';
  for (const settings of [{ permissions: 'ask' }, { permissions: 'dontAsk' }] as const) {
    const d = await desk({ settings });
    const { id } = await d.working('chat');
    await d.asks(id, 'text', 'fileChange', patch('docs/a.md', { diff }));
    await d.asks(id, 'place', 'fileChange', patch('.codex/auth.json'));
    await d.asks(id, 'target', 'fileChange', patch('a.md', { kind: { type: 'update', move_path: '.codex/auth.json' } }));
    const asked = settings.permissions === 'ask';
    assert.deepEqual([d.waiting(id), d.answers()], asked ? [['text'], ['place:no', 'target:no']] : [[], ['text:yes', 'place:no', 'target:no']], settings.permissions);
  }
});

test('Full access takes a patch of many files, and still finds the sign-in among them', async () => {
  const d = await desk({ settings: { permissions: 'dontAsk' } });
  const { id } = await d.working('chat');
  const many = Array.from({ length: 300 }, (_, i) => ({ path: `src/f${i}.ts`, kind: { type: 'update' }, diff: '+a' }));
  await d.asks(id, 'many', 'fileChange', { changes: many });
  await d.asks(id, 'one', 'fileChange', { changes: [...many, { path: '.codex/auth.json', kind: { type: 'add' }, diff: 'x' }] });
  await d.asks(id, 'folder', 'fileChange', { changes: many, grantRoot: join(root, 'src') });
  await d.asks(id, 'closed', 'fileChange', { changes: many, grantRoot: join(root, '.codex', 'auth.json') });
  for (const [name, changes] of [['itself', many], ['few', many.slice(0, 2)]] as const) await d.asks(id, name, 'fileChange', { changes, grantRoot: join(root, '.codex') });
  await until(() => d.answers().length === 6);
  assert.deepEqual(d.answers(), ['many:yes', 'one:no', 'folder:yes', 'closed:no', 'itself:no', 'few:no']);
});

test('Full access gives Codex no more permissions over a folder that holds a sign-in', async () => {
  const d = await desk({ vendor: 'codex', settings: { permissions: 'dontAsk' } });
  const { id } = await d.working('chat');
  for (const [name, at] of [['plain', join(root, 'src')], ['closed', join(root, '.codex')]] as const) await d.asks(id, name, 'permissions', { permissions: { fileSystem: { write: [at] } } });
  assert.deepEqual(d.answers(), ['plain:yes', 'closed:no']);
});

test('a patch that asks for a folder is the person\'s every time', async () => {
  const d = await desk();
  const { id } = await d.working('chat', { allowAlways: ['fileChange'] });
  await d.asks(id, 'plain', 'fileChange', { ...patch('a.md'), grantRoot: null });
  await d.asks(id, 'folder', 'fileChange', { ...patch('a.md'), grantRoot: join(root, 'src') });
  assert.deepEqual([d.answers(), d.waiting(id)], [['plain:yes'], ['folder']]);
});

test('a file is known by where its name leads, also past an Always', { skip: process.platform !== 'win32' }, async () => {
  const place = join(root, 'links');
  for (const [at, to] of [['conf', '.agents'], ['away', '.claude'], ['src', 'real']] as const) {
    mkdirSync(join(place, to), { recursive: true });
    symlinkSync(join(place, to), join(place, at), 'junction');
  }
  for (const path of ['.mcp.json::$DATA', '.agents::$INDEX_ALLOCATION/s.md', 'conf/s.md', 'conf/new/s.md', 'nope/../conf/s.md', 'away/settings.json', join(place, 'conf', 's.md'), `/${join(place, 'conf').replace(':', '').replaceAll('\\', '/')}/s.md`, ' .mcp.json', ' conf/s.md']) {
    assert.ok(await everyTime('fileChange', patch(path), place), path);
    assert.ok(await everyTime('Edit', { file_path: path }, place), path);
    assert.ok(await everyTime('fileChange', patch('a.md', { kind: { type: 'update', move_path: path } }), place), path);
  }
  for (const path of ['a.md', 'src/a.md', 'src/new/a.md', 'nope/../src/a.md']) assert.ok(!(await everyTime('fileChange', patch(path), place)), path);
  assert.ok(await everyTime('Edit', { file_path: 'a.md' }, null), 'a name with no folder to count from');
});

test('a yes is only for where the files led when the card was drawn: a folder that became a link since is asked anew', { skip: process.platform !== 'win32' }, async () => {
  for (const [to, then] of [['other', 'card'], ['.ssh', 'no'], [undefined, 'yes']] as const) {
    const d = await desk();
    const { id, turn } = await d.working('chat');
    const place = await d.s.conversations.folder(id);
    for (const name of ['conf', 'other', '.ssh']) mkdirSync(join(place, name), { recursive: true });
    await d.asks(id, 'one', 'fileChange', patch('conf/a.md'));
    await d.asks(id, 'two', 'fileChange', patch('conf/b.md'));
    await d.asks(id, 'plain', 'fileChange', patch('c.md'));
    if (to !== undefined) {
      rmdirSync(join(place, 'conf'));
      symlinkSync(join(place, to), join(place, 'conf'), 'junction');
    }
    assert.equal(await answer(d, id, turn.reply, 'one'), then === 'yes' ? 'ok' : STALE);
    await until(() => (then === 'card' ? d.waiting(id).includes('one') : d.answers().length === 1));
    assert.deepEqual(d.answers(), then === 'card' ? [] : [`one:${then}`], String(to));
    // An Always on another card does not answer for it either.
    assert.equal(await answer(d, id, turn.reply, 'plain', true, true), 'ok');
    assert.equal(d.waiting(id).includes('two'), to !== undefined);
    if (then === 'card') assert.ok(d.answers().includes('one:yes'), 'the new card is answered as any other');
  }
});

test('what git runs by itself is asked every time, for each CLI and wherever a repository keeps it', { skip: process.platform !== 'win32' }, async (t) => {
  const at = join(root, 'gits');
  const work = join(at, 'work');
  const file = (path: string, text = ''): void => {
    mkdirSync(dirname(join(at, path)), { recursive: true });
    writeFileSync(join(at, path), text);
  };
  const repository = (path: string, config = ''): void => {
    file(`${path}/HEAD`, 'ref: refs/heads/main');
    file(`${path}/config`, config);
    for (const own of ['objects', 'refs']) mkdirSync(join(at, path, own), { recursive: true });
  };
  // The person's own settings, for the hooks of every repository.
  file('person', '[Core]\n\thooksPath = "own-hooks" ; for all\n[include]\n  path = more/shared\n');
  file('more/shared', `[core] HooksPath=${join(at, 'shared-hooks').replaceAll('\\', '\\\\')}\n[user]\n hooksPath = src`);
  for (const [name, value] of [['GIT_CONFIG_GLOBAL', 'person'], ['XDG_CONFIG_HOME', 'home']] as const) {
    const before = process.env[name];
    process.env[name] = join(at, value);
    t.after(() => (before === undefined ? delete process.env[name] : (process.env[name] = before)));
  }
  repository('work/.git', '[core]\n\tbare = false\n\thooksPath = .husky/_\n[includeIf "gitdir:x"]\n\tpath = ../team.gitconfig\n');
  file('work/team.gitconfig', '[core]\nhooksPath = tools\\\\hooks');
  // A submodule, a worktree of a bare repository, and one whose folder is elsewhere.
  repository('work/.git/modules/sub', '[core]\n hooksPath = checks');
  file('work/sub/.git', 'gitdir: ../.git/modules/sub\n');
  repository('store', '[core]\nhooksPath = ci');
  file('store/worktrees/tree/commondir', '../..\n');
  file('store/worktrees/tree/HEAD', 'x');
  file('tree/.git', `gitdir: ${join(at, 'store', 'worktrees', 'tree')}\n`);
  for (const [name, to] of [['way', '.git/hooks'], ['conf', '.husky/_']] as const) {
    mkdirSync(join(work, to), { recursive: true });
    symlinkSync(join(work, to), join(work, name), 'junction');
  }
  const every = async (path: string, folder: string): Promise<boolean[]> =>
    Promise.all([
      everyTime('fileChange', patch(path), folder),
      everyTime('fileChange', patch('a.md', { kind: { type: 'update', move_path: path } }), folder),
      ...['Edit', 'Write', 'MultiEdit', 'write_file', 'replace_file_content'].map((tool) => everyTime(tool, { file_path: path }, folder)),
      everyTime('NotebookEdit', { notebook_path: path }, folder),
    ]);
  const asked: [string, string[]][] = [
    [work, [
      '.git/hooks/pre-commit', '.git/config', '.GIT/config', '.git./config', '.git::$INDEX_ALLOCATION/config', 'src/../.git/hooks/new/x', '.git', 'new/.git', 'way/pre-commit', 'way/new/x', 'conf/pre-commit',
      '.husky/_/pre-commit', '.husky/pre-commit', '.husky/new-hook', join(at, 'home', 'husky', 'init.sh'), 'tools/hooks/pre-push', 'team.gitconfig', 'own-hooks/x', 'sub/.git', 'sub/checks/pre-commit', '.git/modules/sub/hooks/x', join(work, '.git', 'config'), `\\\\?\\${join(work, 'way', 'x')}`,
      '../shared-hooks/pre-commit', '../person', '../more/shared', '../store/hooks/pre-commit', '../store/config',
    ]],
    [join(work, 'src'), ['../.git/hooks/x', '../.husky/_/x', '../tools/hooks/x']],
    [join(at, 'tree'), ['.git', 'ci/pre-commit', '../store/hooks/x', '../store/worktrees/tree/config.worktree']],
    [join(at, 'plain'), ['../shared-hooks/x', '../work/.husky/_/x']],
  ];
  for (const [folder, paths] of asked) for (const path of paths) assert.deepEqual(await every(path, folder), Array(8).fill(true), `${folder}: ${path}`);
  for (const path of ['a.md', '.github/workflows/ci.yml', '.gitignore', '.gitattributes', '.huskyrc.md', '../home/husky/other.sh', 'src/hooks/use.ts', 'tools/a.ts', 'sub/a.ts', 'my.git/x', 'hooks/pre-commit', 'HEAD', 'config']) {
    assert.deepEqual(await every(path, work), Array(8).fill(false), path);
  }
  assert.ok(!(await everyTime('Read', { file_path: '.git/config' }, work)));
  // Settings nobody can read whole say nothing of the hooks.
  file('work/team.gitconfig', '#'.repeat(1_000_001));
  assert.ok(await everyTime('Edit', { file_path: 'a.md' }, work));
  // The card comes past an Always, and one of a plain file does not.
  file('work/team.gitconfig');
  for (const [vendor, tool, input] of [['codex', 'fileChange', patch], ['claude', 'Edit', (path: string) => ({ file_path: path })], ['gemini', 'Write', (path: string) => ({ file_path: path })]] as const) {
    const d = await desk({ vendor });
    const { id } = await d.working('chat', { allowAlways: [tool] });
    await d.asks(id, 'hook', tool, input(join(work, '.husky', '_', 'pre-commit')));
    await d.asks(id, 'plain', tool, input(join(work, 'a.md')));
    assert.deepEqual([d.waiting(id), d.answers()], [['hook'], ['plain:yes']], vendor);
  }
});

test('a read is only for where its file led when the card was drawn, as an edit is', { skip: process.platform !== 'win32' }, async () => {
  for (const [tool, input] of [['Read', { file_path: 'conf/id' }], ['Grep', { pattern: 'x', path: 'conf' }]] as const) {
    for (const [to, then] of [['other', 'card'], ['.ssh', 'no'], [undefined, 'yes']] as const) {
      const d = await desk();
      const { id, turn } = await d.working('chat');
      const place = await d.s.conversations.folder(id);
      for (const name of ['conf', 'other', '.ssh']) mkdirSync(join(place, name), { recursive: true });
      await d.asks(id, 'one', tool, input);
      if (to !== undefined) {
        rmdirSync(join(place, 'conf'));
        symlinkSync(join(place, to), join(place, 'conf'), 'junction');
      }
      assert.equal(await answer(d, id, turn.reply, 'one'), then === 'yes' ? 'ok' : STALE, `${tool} ${to}`);
      await until(() => (then === 'card' ? d.waiting(id).includes('one') : d.answers().length === 1));
      assert.deepEqual(d.answers(), then === 'card' ? [] : [`one:${then}`], `${tool} ${to}`);
    }
  }
});

test('the clicked card and the others an Always answers are looked at together, last of all', { skip: process.platform !== 'win32' }, async (t) => {
  const files = (dir: string) => ({ changes: Array.from({ length: 10 }, (_, i) => ({ path: `${dir}/f${i}`, kind: { type: 'update' }, diff: '+a' })) });
  // A folder is swapped right before the look that holds the clicked card.
  for (const [swapped, said, left] of [['conf', STALE, [['clicked:no'], ['b1', 'b2', 'c1']]], ['other', 'ok', [['clicked:yes', 'c1:yes'], ['b1', 'b2']]]] as const) {
    const d = await desk();
    const { id, turn } = await d.working('chat');
    const place = await d.s.conversations.folder(id);
    for (const name of ['conf', 'other', 'plain', '.ssh']) mkdirSync(join(place, name), { recursive: true });
    await d.asks(id, 'clicked', 'fileChange', files('conf'));
    for (const [beside, dir] of [['b1', 'other'], ['b2', 'other'], ['c1', 'plain']] as const) await d.asks(id, beside, 'fileChange', files(dir));
    let done = false;
    const { postMessage } = Worker.prototype;
    const posts = t.mock.method(Worker.prototype, 'postMessage', function (this: Worker, job: { name: string; args: [readonly (string | string[])[]] }) {
      if (!done && /^landings?$/.test(job.name) && job.args[0].flat().includes('conf/f0')) {
        done = true;
        rmdirSync(join(place, swapped));
        symlinkSync(join(place, '.ssh'), join(place, swapped), 'junction');
      }
      postMessage.call(this, job);
    });
    assert.equal(await answer(d, id, turn.reply, 'clicked', true, true), said);
    await until(() => d.answers().length === left[0].length);
    posts.mock.restore();
    assert.deepEqual([d.answers(), d.waiting(id)], left, swapped);
  }
});

test('a folder that becomes a link while the request is still being judged gets no yes, of the person or of a rule', { skip: process.platform !== 'win32' }, async (t) => {
  for (const [rule, mode] of [['none', 'ask'], ['always', 'ask'], ['full', 'dontAsk']] as const) {
    const d = await desk({ settings: { permissions: mode } });
    const { id, turn } = await d.working('chat', rule === 'always' ? { allowAlways: ['fileChange'] } : {});
    const place = await d.s.conversations.folder(id);
    for (const name of ['conf', '.ssh']) mkdirSync(join(place, name), { recursive: true });
    // More files than are judged at once, so that each look is a job: the folder is swapped once the check of the
    // credentials is over, right before anything else is looked up.
    let checked = false;
    const { postMessage } = Worker.prototype;
    const posts = t.mock.method(Worker.prototype, 'postMessage', function (this: Worker, job: { name: string }) {
      if (checked && job.name === 'landings') {
        rmdirSync(join(place, 'conf'));
        symlinkSync(join(place, '.ssh'), join(place, 'conf'), 'junction');
        checked = false;
      } else checked ||= job.name === 'judgeRequest';
      postMessage.call(this, job);
    });
    await d.asks(id, 'many', 'fileChange', { changes: Array.from({ length: 10 }, (_, i) => ({ path: `conf/f${i}`, kind: { type: 'update' }, diff: '+a' })) });
    if (rule === 'none') assert.equal(await answer(d, id, turn.reply, 'many'), STALE);
    await until(() => d.answers().length === 1);
    posts.mock.restore();
    assert.deepEqual([d.answers(), d.waiting(id)], [['many:no'], []], rule);
  }
});

test('a patch of many files, and an Always over many such cards, hold nothing else in Faber', async (t) => {
  const project = temporaryFolder('approvals-many');
  mkdirSync(join(project, 'src', 'deep', 'er'), { recursive: true });
  const files = (name: string, count: number) => ({ changes: Array.from({ length: count }, (_, i) => ({ path: join(project, 'src', 'deep', 'er', `${name}${i}.ts`), kind: { type: 'update', move_path: null }, diff: '-a\n+b' })) });
  const times: Record<string, number> = {};
  const seen = await desk({ settings: { permissions: 'ask' } });
  const one = await seen.working('chat', { allowAlways: ['fileChange'] });
  times.asked = (await held(async () => {
    await seen.asks(one.id, 'big', 'fileChange', files('a', 250));
    await until(() => seen.answers().length === 1);
  })).most;
  assert.deepEqual(seen.answers(), ['big:yes']);
  const d = await desk({ settings: { permissions: 'ask' } });
  const { id, turn } = await d.working('project', covered);
  for (let i = 0; i < 10; i++) await d.asks(id, String(i), 'fileChange', files(`b${i}`, 200));
  await until(() => d.waiting(id).length === 10);
  times.clicked = (await held(async () => assert.equal(await answer(d, id, turn.reply, '0', true, true), 'ok'))).most;
  assert.equal(d.answers().length, 10);
  t.diagnostic(JSON.stringify(times));
  // Sixteen is the rule, which is also the step Windows counts in; a busy PC and the collector get more.
  for (const [what, most] of Object.entries(times)) assert.ok(most < 100, `${what} held the main loop for ${most} ms`);
});

test('a CLI cannot draw a card under a name of Faber, nor mark its own', async () => {
  const d = await desk();
  const { id } = await d.working();
  await d.asks(id, 'a', 'faber.settings.web_search', { from: 'live', to: 'off' });
  assert.deepEqual(d.answers(), ['a:no']);
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Delete the folder.', shown: true });
  assert.equal(inputOf(d, id, 'plan')['shown'], undefined);
  await d.asks(id, 'q', 'AskUserQuestion', { questions: [], bigger: true, planBoundary: { tool: 'Bash', input: {} } });
  assert.deepEqual(d.card(id, 'q')?.input, { questions: [] });
});

test('a request that comes after its turn ended is refused', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  const { session } = d.live.get(id) as NonNullable<ReturnType<typeof d.live.get>>;
  d.done(id);
  await d.approvals.asked(turn, { requestId: 'x', tool: 'Bash', input: { command: 'npm test' } });
  assert.deepEqual(d.waiting(id), []);
  assert.ok(session);
  assert.deepEqual(d.answers(), ['x:no']);
});

test('publishing in a guarded project always asks, and no grant or Always answers it', async () => {
  const d = await desk({ settings: {} });
  await d.s.projects.edit('p', (p) => ({ ...p, limits: { requirePublishApproval: true } }));
  const { id, turn } = await d.working('project', covered);
  assert.equal(d.approvals.mode(id), 'ask', 'a native mode that sends its approvals to Faber');
  await d.asks(id, 'clicked', 'Bash', { command: 'npm test' });
  await d.asks(id, 'publish', 'Bash', { command: 'git push' });
  assert.equal(inputOf(d, id, 'publish')['projectPublishApproval'], true);
  assert.equal(await answer(d, id, turn.reply, 'clicked', true, true), 'ok');
  assert.deepEqual(d.waiting(id), ['publish']);
  await d.asks(id, 'later', 'Bash', { command: 'npm test && git push' });
  assert.ok(d.waiting(id).includes('later'));
  assert.equal(d.approvals.whyAsk(id, 'Bash', { command: 'git push' }), 'publish');
  assert.equal(await answer(d, id, turn.reply, 'publish', true, true), 'ok');
  assert.deepEqual(d.waiting(id), ['later']);
});

// ---- The level ----

test('a stricter level ends the turn, forgets the grants and reaches what the conversation started', async () => {
  const d = await desk({ settings: {} });
  const { id, turn } = await d.working('chat', { allowAlways: ['Write'] });
  const child = await d.working('chat', { startedBy: id });
  await d.asks(id, 'q', 'AskUserQuestion', { questions: [] });
  assert.equal(await d.call('set_access', { id, level: 'ask' }), 'ask');
  assert.equal(d.s.turns.current(id), undefined);
  assert.deepEqual(d.waiting(id, turn.reply), []);
  assert.ok(d.retired.includes(id));
  assert.equal(grants(d, id), undefined);
  assert.equal(d.approvals.mode(child.id), 'ask');
  assert.equal(d.disk.get(id)?.access?.level, 'ask');
  assert.equal(await answer(d, id, turn.reply, 'q'), STALE);
});

test('a patch that names no file waits for the person in Full access and past an Always, and one that does goes on', async () => {
  const named = { changes: [{ path: 'src/a.rs', kind: { type: 'update', move_path: null }, diff: '-a\n+b' }] };
  const unnamed = [{}, { changes: [] }, { changes: null }, { changes: [{ kind: { type: 'add' } }] }, { reason: 'fix', grantRoot: 'src' }, { changes: { 'a.rs': { type: 'add' } } }];
  for (const input of unnamed) assert.ok(await everyTime('fileChange', input, root), JSON.stringify(input));
  for (const [settings, always] of [[{ permissions: 'dontAsk' }, []], [{ permissions: 'ask' }, ['fileChange']]] as const) {
    const d = await desk({ settings });
    const { id } = await d.working('chat', { allowAlways: [...always] });
    await d.asks(id, 'named', 'fileChange', named);
    assert.deepEqual(d.waiting(id), [], settings.permissions);
    for (const [at, input] of unnamed.entries()) await d.asks(id, String(at), 'fileChange', input);
    assert.deepEqual(d.waiting(id), unnamed.map((_, at) => String(at)), settings.permissions);
  }
});

test('a level that cannot be saved is the old one again', async () => {
  const d = await desk();
  const { id } = await d.working('chat', { allowAlways: ['Write'] });
  await d.s.conversations.saved(id);
  d.failing.saves = true;
  assert.equal(await keyOf(d.call('set_access', { id, level: 'plan' })), 'error.settings.saveFailed');
  assert.equal(d.approvals.mode(id), 'ask');
  assert.deepEqual(grants(d, id), ['Write']);
  assert.ok(d.s.turns.current(id), 'the turn goes on');
});

test('a stricter default stops who follows it and voids their grants, and one with a level of its own goes on', async () => {
  const d = await desk({ settings: {} });
  const follows = await d.working('chat', { allowAlways: ['Write'] });
  const own = await d.working();
  await d.call('set_access', { id: own.id, level: 'dontAsk' });
  await change(d, { permissions: 'ask', grantsEpoch: 'new' });
  assert.equal(d.s.turns.current(follows.id), undefined);
  assert.equal(grants(d, follows.id), undefined);
  assert.ok(d.s.turns.current(own.id));
  await change(d, { webSearch: 'off' });
  assert.equal(d.s.turns.current(own.id), undefined, 'the web reaches every one');
});

test('the person takes one Always back, and the tool asks again', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  await answer(d, id, turn.reply, '0', true, true);
  assert.equal(d.approvals.granted(id, 'Write'), true);
  await d.call('forget_grant', { id, tool: 'Write' });
  assert.equal(d.approvals.granted(id, 'Write'), false);
  await d.asks(id, '1', 'Write');
  assert.deepEqual(d.waiting(id), ['1']);
});

/** The disk takes the next save only when the test says so. */
const holdWrite = (d: D): { fail(): void } => {
  const conversations = d.s.store.conversations as { write: typeof d.s.store.conversations.write };
  const { write } = conversations;
  let fail = (): void => {};
  conversations.write = async () => {
    conversations.write = write;
    await new Promise<void>((_, no) => (fail = () => no(new Fail('error.chat.saveFailed'))));
  };
  return { fail: () => fail() };
};

test('a grant whose save failed comes back alone: one taken back meanwhile stays away', async () => {
  const d = await desk();
  const { id } = await d.working('chat', { allowAlways: ['Write', 'Edit'] });
  await d.s.conversations.saved(id);
  const disk = holdWrite(d);
  const first = keyOf(d.call('forget_grant', { id, tool: 'Write' }));
  await settled();
  const second = keyOf(d.call('forget_grant', { id, tool: 'Edit' }));
  await settled();
  disk.fail();
  assert.equal(await first, 'error.settings.saveFailed');
  assert.equal(await second, 'ok');
  assert.deepEqual(grants(d, id), ['Write']);
  assert.equal(d.approvals.granted(id, 'Edit'), false);
});

test('a level that could not be saved gives back no grant the person took back meanwhile', async () => {
  const d = await desk();
  const { id } = await d.working('chat', { allowAlways: ['Write', 'Edit'] });
  await d.s.conversations.saved(id);
  const disk = holdWrite(d);
  const level = keyOf(d.call('set_access', { id, level: 'plan' }));
  await settled();
  const taken = keyOf(d.call('forget_grant', { id, tool: 'Edit' }));
  await settled();
  disk.fail();
  assert.equal(await level, 'error.settings.saveFailed');
  assert.equal(await taken, 'ok');
  assert.equal(d.approvals.mode(id), 'ask');
  assert.equal(d.approvals.granted(id, 'Edit'), false);
});

test('a stricter level reaches every conversation this one started, whatever breaks on the way', async () => {
  const broken = { port: { running: () => [], stop: () => {}, settle: () => {}, start: () => {}, stopLooser: () => { throw new Fail('error.host.notPorted'); } } } as never;
  const d = await desk({ settings: {}, replaced: { helpers: () => broken } });
  const { id } = await d.working();
  const child = await d.working('chat', { startedBy: id });
  assert.equal(await keyOf(d.call('set_access', { id, level: 'plan' })), 'ok');
  assert.equal(d.approvals.mode(child.id), 'plan');
  assert.equal(d.s.turns.current(child.id), undefined);
  assert.ok(d.logged.some((line) => line.includes('error.host.notPorted')));
  // The default reaches those that follow it in the same way.
  const other = await d.working();
  await change(d, { permissions: 'ask', grantsEpoch: 'new' });
  assert.equal(d.s.turns.current(other.id), undefined);
});

test('two clicks on the plan contract say it once to an AI that hears only the decision', async () => {
  for (const vendor of ['codex', 'gemini'] as const) {
    const d = await desk({ vendor, replaced: { plans: (s) => ({ port: { ...(standIns.plans as ModuleFactory<'plans'>)(s).port, holds: () => true } }) } });
    const { id, turn } = await d.working('project');
    await d.asks(id, 'x', 'command', { command: 'npm publish' });
    assert.ok(inputOf(d, id, 'x')['planBoundary'], vendor);
    const both = await Promise.all([answer(d, id, turn.reply, 'x'), answer(d, id, turn.reply, 'x')]);
    assert.deepEqual(both.toSorted(), [STALE, 'ok'].toSorted());
    assert.equal(d.s.conversations.get(id)?.queued?.filter((q) => q.wake?.why === 'wake.planContract').length, 1);
    assert.deepEqual(d.answers(), ['x:no']);
  }
});

// ---- Plans ----

const approve = (d: D, id: string, turnId: string, requestId: string, mode: PermissionMode | null, plan: string | null = null) => keyOf(d.call('approve_plan', { id, turnId, requestId, mode, plan }));

test("the draft of Claude Code's plan stays out of the project's changes", async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id } = await d.working();
  const folder = d.s.sessions.live(id)!.folder;
  mkdirSync(join(folder, '.faber/verify/plans'), { recursive: true });
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
  const ignore = join(folder, '.faber/verify/.gitignore');
  await until(() => existsSync(ignore) && readFileSync(ignore, 'utf8') === '*\n');
});

test('a Codex plan that arrives with the end of its turn keeps its card', async () => {
  const d = await desk({ vendor: 'codex', settings: { permissions: 'plan' } });
  const { id } = await d.working();
  // The CLI's last two words come together: the request is not awaited before the turn ends.
  const asking = d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
  d.done(id);
  await asking;
  assert.equal(d.card(id, 'plan')?.tool, 'ExitPlanMode');
  assert.deepEqual(d.answers(), []);
});

test('approving a plan names the card that was clicked, and starts the work in the mode picked', async () => {
  const d = await desk({ settings: { permissions: 'plan', beforePlan: 'dontAsk' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
  assert.equal(inputOf(d, id, 'plan')['mode'], 'dontAsk', 'the mode before Plan');
  assert.equal(d.s.store.settings.now().beforePlan, undefined);
  assert.equal(await approve(d, id, turn.reply, 'older', 'ask'), STALE);
  assert.equal(await approve(d, id, turn.reply, 'plan', 'plan'), STALE);
  d.script.delivery = undefined;
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'ok');
  assert.deepEqual(d.answers(), ['plan:yes']);
  assert.deepEqual(d.commands.slice(-2).map(({ command }) => command.kind), ['interrupt', 'close']);
  assert.equal(d.approvals.mode(id), 'ask');
  assert.equal(d.s.store.settings.now().permissions, 'plan', 'the default does not move');
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), STALE, 'once');
  d.done(id);
  // The turn that ended has its temporary files removed from the disk before the next one starts.
  await until(() => d.live.get(id));
  const texts = d.s.conversations.get(id)?.messages.map((m) => m.text) ?? [];
  assert.equal(texts[2], 'Go ahead with the plan.');
  assert.equal(d.live.get(id)?.permissions, 'ask', 'the work runs in the approved mode');
});

test('a plan never starts on an AI that the project’s publishing rule leaves out', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working('project', { choice: { vendor: 'auto' } });
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  await d.s.projects.edit('p', (p) => ({ ...p, limits: { requirePublishApproval: true } }));
  d.around.vendors = ['gemini'];
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'error.noSubscription');
  assert.deepEqual([d.answers(), d.waiting(id)], [[], ['plan']], 'the card stays, and planning goes on');
  assert.equal(d.around.askedFor.at(-1), 'p');
});

test('a changed plan takes precedence over a missing folder', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
  await change(d, { permissionsRevision: 'another' });
  Object.assign(d.s.conversations, { folder: async () => { throw new Error('missing folder'); } });
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'error.permission.planChanged');
});

test('a plan card without its revision, or made before another mode was picked, cannot approve but can keep planning', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
  await change(d, { permissionsRevision: 'another' });
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'error.permission.planChanged');
  assert.deepEqual(d.answers(), []);
  assert.equal(await approve(d, id, turn.reply, 'plan', null), 'ok');
  assert.deepEqual(d.answers(), ['plan:no']);
  assert.deepEqual(d.waiting(id), []);
});

test('keep planning holds the card until the CLI confirms it, and a turn that ends at once is no failure', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  d.script.delivery = 'writeFailed';
  assert.equal(await approve(d, id, turn.reply, 'plan', null), UNDELIVERED);
  assert.deepEqual(d.waiting(id), ['plan']);
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, 'plan', false);
  await until(() => d.heard.length === 2);
  d.heard[1]?.ack.send('delivered');
  d.done(id);
  assert.equal(await call, 'ok');
});

test('a plan the person rewrote refuses the one of the AI and carries theirs', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask', '  '), 'error.plan.edited');
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask', 'y'.repeat(100_001)), 'error.plan.edited');
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask', ' Mine. '), 'ok');
  assert.deepEqual(d.answers(), ['plan:no']);
  assert.match(JSON.stringify(d.heard[0]?.reply), /planEdited/);
  assert.match(d.s.conversations.get(id)?.queued?.[0]?.text ?? '', /their version[^]*\n\nMine\.$/);
});

test('an edited plan survives a failed save and retries after the session closes', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Original' });
  d.failing.saves = true;
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask', 'Mine'), 'error.settings.saveFailed');
  d.failing.saves = false;
  d.done(id, false);
  await settled();
  const retry = d.waiting(id)[0];
  assert.ok(retry);
  assert.equal(inputOf(d, id, retry)['plan'], 'Mine');
  assert.equal(await approve(d, id, turn.reply, retry, 'ask'), 'ok');
  assert.deepEqual(d.answers(), ['plan:no']);
  assert.match(d.s.conversations.get(id)?.messages[2]?.text ?? '', /their version[^]*\n\nMine$/);
});

test('the screen hears the level of an approved plan before the message that goes out under it', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  const before = d.told.length;
  assert.equal(await approve(d, id, turn.reply, 'plan', 'acceptEdits'), 'ok');
  const kinds = d.told.slice(before).map((e) => e.type).filter((type) => type === 'access' || type === 'queue');
  assert.deepEqual(kinds.slice(0, 2), ['access', 'queue']);
});

test('a plan is not approved while the queue is full or an update holds new work, and the card stays', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  d.s.news.say('held', { on: true });
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'error.update.activeOperations');
  d.s.news.say('held', { on: false });
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = Array.from({ length: 10 }, (_, n) => ({ id: `q${n}`, text: 'x', choice: { vendor: 'claude' as const }, at: 1 }))));
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'error.queueFull');
  assert.deepEqual(d.waiting(id), ['plan']);
  assert.equal(d.approvals.mode(id), 'plan');
});

test('an approval that cannot be saved leaves the conversation in Plan, says so on the reply, and is not clicked twice', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const d = await desk({ vendor, settings: { permissions: 'plan' } });
    const { id, turn } = await d.working();
    await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
    if (vendor === 'codex') d.done(id);
    d.failing.saves = true;
    assert.equal(await approve(d, id, turn.reply, 'plan', 'dontAsk'), 'error.settings.saveFailed');
    const c = d.s.conversations.get(id);
    assert.deepEqual([d.approvals.mode(id), c?.access, c?.queued ?? [], c?.messages.length], ['plan', undefined, [], 2]);
    assert.deepEqual([d.waiting(id, turn.reply), c?.messages.at(-1)?.error], [[], 'error.settings.saveFailed']);
    assert.equal(d.commands.filter(({ command }) => command.kind === 'send').length, 1, 'no work began');
    assert.equal((d.told.findLast((e) => e.type === 'access') as { level?: string } | undefined)?.level, 'plan', 'and the screen is back at Plan');
    d.failing.saves = false;
    assert.equal(await approve(d, id, turn.reply, 'plan', null), STALE);
  }
});

/** No quota left for hours. */
const OUT = snap({ billing: 'subscription', windows: [['five_hour', { used: 1, resetsAt: 1_000_000, length: 18_000 } as never]] });
/** Codex says its plan and the end of the turn in one breath. */
const planOfCodex = async (d: D): Promise<{ id: string; reply: string }> => {
  const { id, turn } = await d.working();
  d.says(id, { type: 'permission', requestId: 'plan', tool: 'ExitPlanMode', input: { plan: 'x' } });
  d.done(id);
  await settled();
  assert.deepEqual(d.waiting(id, turn.reply), ['plan'], 'the end of the turn never takes the plan along');
  return { id, reply: turn.reply };
};

test('a plan is not approved without quota, and its card can be clicked again', async () => {
  const d = await desk({ vendor: 'codex', settings: { permissions: 'plan' } });
  const { id, reply } = await planOfCodex(d);
  await until(() => d.lastOf(id).sent);
  const before = structuredClone(d.s.conversations.get(id)?.messages);
  d.around.snaps = { codex: OUT };
  for (let i = 0; i < 2; i += 1) {
    assert.equal(await approve(d, id, reply, 'plan', 'dontAsk'), 'error.quotaOut');
    assert.deepEqual([d.approvals.mode(id), d.s.conversations.get(id)?.messages], ['plan', before]);
  }
  assert.equal(d.commands.filter(({ command }) => command.kind === 'send').length, 1);
  d.around.snaps = {};
  assert.equal(await approve(d, id, reply, 'plan', 'ask'), 'ok');
});

test('a new message of the person takes an older plan of Codex away, also one that no quota can answer', async () => {
  const d = await desk({ vendor: 'codex', settings: { permissions: 'plan' } });
  const { id, reply } = await planOfCodex(d);
  d.around.snaps = { codex: OUT };
  const req = { conversationId: id, area: 'chat' as const, text: 'Revise the second step.', images: [], files: [], choice: { vendor: 'codex' as const } };
  // The stand-in of routing finds nobody else for it.
  assert.equal(await keyOf(d.call('send', { req, access: null })), 'error.quotaOut');
  const c = d.s.conversations.get(id);
  assert.deepEqual([c?.messages.length, c?.messages.at(-1)?.error], [4, 'error.quotaOut']);
  assert.equal(d.commands.filter(({ command }) => command.kind === 'send').length, 1, 'no second turn');
  assert.deepEqual(d.waiting(id, reply), []);
  assert.equal(await approve(d, id, reply, 'plan', 'ask'), STALE);
  await d.s.conversations.saved(id);
  assert.ok(d.disk.get(id)?.messages.every((m) => !m.permissions?.length), 'nor after a restart');
});

test('going on planning hands over the message that waited behind the card, still in Plan', async () => {
  const d = await desk({ vendor: 'codex', settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  const req = { conversationId: id, area: 'chat' as const, text: 'Explain the second step.', images: [], files: [], choice: { vendor: 'codex' as const } };
  await d.call('send', { req, access: null });
  await d.call('time_queued', { id, turnId: d.s.conversations.get(id)?.queued?.[0]?.id ?? '', after: true });
  d.says(id, { type: 'permission', requestId: 'plan', tool: 'ExitPlanMode', input: { plan: 'x' } });
  d.done(id);
  await settled();
  assert.deepEqual([d.waiting(id, turn.reply), d.s.conversations.get(id)?.queued?.length], [['plan'], 1], 'it waits for the decision');
  assert.equal(await approve(d, id, turn.reply, 'plan', null), 'ok');
  await until(() => d.s.turns.current(id));
  const c = d.s.conversations.get(id);
  assert.deepEqual([c?.queued ?? [], c?.messages[2]?.text, d.approvals.mode(id), d.live.get(id)?.permissions], [[], 'Explain the second step.', 'plan', 'plan']);
});

test('an approved plan is the end of its reply: late words, steps and calls of the process that closes do nothing', async () => {
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working('project');
  d.says(id, { type: 'text', text: 'The plan.' });
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'ok');
  const before = structuredClone(d.lastOf(id));
  assert.deepEqual([before.status, d.s.turns.current(id)?.reply], ['done', turn.reply], 'its process still closes');
  d.says(id, { type: 'text', text: 'And more.' });
  d.says(id, { type: 'thinking', text: 'Hm.' });
  d.says(id, { type: 'tool', id: 'late', name: 'Write', input: { file_path: 'a.txt', content: 'x' } });
  d.says(id, { type: 'childWords', parent: 'late', text: 'Mine.' });
  d.says(id, { type: 'helperCall', id: 'call', tool: 'helper', input: { task: 'x' } } as never);
  assert.deepEqual(d.lastOf(id), before);
  assert.deepEqual(d.commands.map(({ command }) => command).filter((c) => c.kind === 'helperReply').map((c) => 'text' in c && c.text), ['The turn has ended.']);
});

test('a refused start leaves the thread of Codex to be told again to leave Plan', async () => {
  const d = await desk({ vendor: 'codex', settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  d.says(id, { type: 'turnStarted' });
  assert.equal(d.s.conversations.get(id)?.codexPlan, true, 'the turn in Plan was taken');
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  d.done(id);
  // The process that rested leaves: another one starts in the approved mode.
  d.live.delete(id);
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'ok');
  await until(() => d.commands.filter(({ command }) => command.kind === 'send').length === 2);
  d.says(id, { type: 'error', message: 'Codex turn/start failed: busy', fatal: true });
  await settled();
  assert.deepEqual([d.lastOf(id).status, d.s.conversations.get(id)?.codexPlan], ['error', true]);
  assert.equal(d.live.get(id)?.permissions, 'ask');
});

test("Codex's finished plan waits after its turn and a restart, and goes once another turn starts", async () => {
  const d = await desk({ vendor: 'codex', settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  d.done(id);
  assert.deepEqual(d.waiting(id, turn.reply), ['plan']);
  assert.equal(d.s.conversations.get(id)?.codexPlan, true);
  await d.s.conversations.saved(id);
  const again = await desk({ vendor: 'codex', settings: { permissions: 'plan' }, disk: structuredClone(d.disk) });
  assert.equal(await approve(again, id, turn.reply, 'plan', 'ask'), 'ok');
  assert.equal(again.s.conversations.get(id)?.messages[2]?.text, 'Go ahead with the plan.');
  assert.equal(again.live.get(id)?.permissions, 'ask');
  assert.equal(again.s.conversations.get(id)?.codexPlan, true, 'no turn was taken yet: a start it refuses leaves the thread in Plan');
  again.says(id, { type: 'turnStarted' });
  assert.equal(again.s.conversations.get(id)?.codexPlan, undefined, 'its thread left Plan');
  await d.s.turns.sendByItself(id, 'Something else.', { why: 'wake.asked' });
  assert.deepEqual(d.waiting(id, turn.reply), []);
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), STALE);
});

test('a plan the reply already shows is marked, once for each CLI', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const d = await desk({ vendor, settings: { permissions: 'plan' } });
    const { id } = await d.working();
    d.says(id, { type: 'text', text: 'Check the parser.' });
    await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
    assert.equal(inputOf(d, id, 'plan')['shown'], true);
  }
});

// ---- Questions ----

test('what the person picked answers a question and nothing else', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, 'q', 'AskUserQuestion', { questions: [{ question: 'Which?' }] });
  await d.asks(id, 'w', 'Write');
  const pick = (requestId: string) => keyOf(d.call('answer_question', { id, turnId: turn.reply, requestId, answers: { 'Which?': 'A' } }));
  assert.equal(await pick('w'), STALE);
  assert.equal(await pick('q'), 'ok');
  assert.deepEqual(d.heard.map(({ id: request, allow, reply }) => ({ request, allow, reply })), [{ request: 'q', allow: true, reply: { 'Which?': 'A' } }]);
});

// ---- Cards of Faber's own ----

test("a card of Faber's own is answered once by whoever put it there, and the CLI hears nothing", async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  const heard: unknown[] = [];
  const card = (requestId: string) => ({ requestId, tool: 'faber.tools.install', input: { id: 'x' }, answered: (a: unknown) => void heard.push(a), dropped: () => void heard.push('dropped') });
  assert.equal(d.approvals.own(turn, card('a')), true);
  assert.equal(d.approvals.own(turn, card('a')), false, 'one card for each id');
  assert.equal(await answer(d, id, turn.reply, 'a', true, true), 'ok');
  assert.equal(await answer(d, id, turn.reply, 'a'), STALE);
  assert.deepEqual(heard, [{ allow: true, always: true }]);
  assert.deepEqual(d.answers(), []);
  assert.equal(d.approvals.own(turn, card('b')), true);
  d.done(id);
  assert.deepEqual(heard.at(-1), 'dropped');
  assert.equal(await answer(d, id, turn.reply, 'b'), STALE);
  assert.equal(d.approvals.own(turn, card('c')), false, 'the turn is over');
});

test("a card of Faber's own that nobody waits for any more goes without an answer", async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  d.s.conversations.message(id, turn.reply, (m) => void (m.permissions = [{ requestId: 'old', tool: 'faber.tools.install', input: {} }, { requestId: 'big', tool: 'AskUserQuestion', input: { bigger: true } }]));
  assert.equal(await answer(d, id, turn.reply, 'old'), STALE);
  assert.equal(await answer(d, id, turn.reply, 'big'), STALE);
  assert.deepEqual(d.waiting(id), []);
  assert.deepEqual(d.commands.filter(({ command }) => command.kind === 'answer'), []);
});

/** The texts that went with a message reach the disk only once this is called. */
const lateTexts = (t: TestContext): (() => void) => {
  const disk = Promise.withResolvers<void>();
  const { rename } = realDisk;
  t.mock.method(realDisk, 'rename', async (from: string, to: string) => {
    if (/[\\/]sent[\\/]/.test(to)) await disk.promise;
    await rename(from, to);
  });
  return disk.resolve;
};
test('a plan with no words of its own was read all the same: what it was given is kept however late the disk is', async (t) => {
  const write = lateTexts(t);
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working('project');
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
  assert.equal(await approve(d, id, turn.reply, 'plan', 'ask'), 'ok');
  d.done(id);
  await until(() => d.live.get(id)?.permissions === 'ask' && d.lastOf(id).id !== turn.reply);
  const reply = () => d.s.conversations.get(id)?.messages.find((m) => m.id === turn.reply);
  assert.deepEqual([reply()?.text, reply()?.status, reply()?.sent], ['', 'done', undefined]);
  write();
  await until(() => reply()?.sent);
});

test('so was a request whose CLI died while it waited for an answer, without a word', async (t) => {
  const write = lateTexts(t);
  const d = await desk();
  const { id } = await d.working();
  await d.asks(id, 'write', 'Write', { file_path: 'a.txt', content: 'one' });
  const { sid } = d.live.get(id) ?? { sid: 0 };
  d.live.delete(id);
  d.says(id, { type: 'error', message: 'It went.', fatal: true }, sid);
  assert.deepEqual([d.lastOf(id).text, d.lastOf(id).status, d.lastOf(id).sent], ['', 'error', undefined]);
  write();
  await until(() => d.lastOf(id).sent);
});
