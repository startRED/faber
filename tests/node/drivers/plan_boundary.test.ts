// What the recordings say about which tool calls Faber can hold (docs/dev/plan-boundary-qualification.md): one it was asked
// about waits for its answer; one it only hears of has already run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { permissionMode } from '../../../src/drivers/claude/launch.ts';
import { parseClaudeMessage } from '../../../src/drivers/claude/reader.ts';
import { parseCodexNotification } from '../../../src/drivers/codex/notifications.ts';
import { codexThread } from '../../../src/drivers/codex/params.ts';
import { turnState } from '../../../src/drivers/codex/turn-state.ts';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import { CONTRACT } from '../../../src/engine/answer.ts';
import { rules } from './codex-rules.ts';
import { type Entry, fixture, type Loose } from './replay.ts';

const parts = (msg: Loose): Loose[] => (Array.isArray(msg.message?.content) ? msg.message.content : []);
const outputs = (rows: readonly Entry[]): Loose[] => rows.filter((row) => row.dir === 'out').map((row) => row.msg);
const only = <T>(found: T | undefined, what: string): T => {
  assert.ok(found, what);
  return found;
};

/** How each vendor asks, is answered, and says what came of the call. */
const VENDORS = {
  claude: {
    asks: (msg: Loose) => msg.request?.subtype === 'can_use_tool',
    answers: (msg: Loose, asked: Loose) => msg.response?.request_id === asked.request_id,
    ends: (msg: Loose, asked: Loose) => parts(msg).some((part) => part.type === 'tool_result' && part.tool_use_id === asked.request.tool_use_id),
    read: (messages: readonly Loose[]): EngineEvent[] => messages.flatMap((msg) => parseClaudeMessage(msg)),
    ungated: 'queued-midturn',
    starts: (msg: Loose) => msg.type === 'assistant' && parts(msg)[0]?.name === 'Bash',
    idOf: (msg: Loose) => parts(msg)[0].id,
    saying: (msg: Loose, command: string) => void (parts(msg)[0].input.command = command),
  },
  codex: {
    asks: (msg: Loose) => msg.method === 'item/commandExecution/requestApproval',
    answers: (msg: Loose, asked: Loose) => msg.id === asked.id && msg.result !== undefined,
    ends: (msg: Loose, asked: Loose) => msg.method === 'item/completed' && msg.params.item.id === asked.params.itemId,
    read: (messages: readonly Loose[]): EngineEvent[] => {
      const state = turnState(false);
      return messages.flatMap((msg) => parseCodexNotification(msg, state, rules));
    },
    ungated: 'helper-run',
    starts: (msg: Loose) => msg.method === 'item/started' && msg.params.item.type === 'commandExecution',
    idOf: (msg: Loose) => msg.params.item.id,
    saying: (msg: Loose, command: string) => void (msg.params.item.command = command),
  },
};

for (const [vendor, how] of Object.entries(VENDORS)) {
  test(`${vendor}: a recorded approval is answered before the call has a result`, () => {
    const rows = fixture(vendor, 'tools');
    const asked = rows.map((row, at) => ({ ...row, at })).filter(({ dir, msg }) => dir === 'out' && how.asks(msg));
    assert.equal(asked.length, 2, 'one allowed and one refused call');
    for (const { msg, at } of asked) {
      const answer = rows.findIndex((row, i) => i > at && row.dir === 'in' && how.answers(row.msg, msg));
      const end = rows.findIndex((row, i) => i > at && row.dir === 'out' && how.ends(row.msg, msg));
      assert.ok(at < answer && answer < end, `asked at ${at}, answered at ${answer}, ended at ${end}`);
    }
  });

  test(`${vendor}: a call it only tells of ran without being asked about`, () => {
    const messages = outputs(fixture(vendor, how.ungated));
    const started = only(messages.find(how.starts), 'a command');
    if (vendor === 'claude') assert.ok(messages.some((msg) => msg.subtype === 'init' && msg.permissionMode === 'auto'));
    else assert.ok(started.id === undefined && typeof started.params.item.processId === 'string', 'there is no answer to withhold');
    assert.ok(!messages.some(how.asks));
    const events = how.read(messages);
    assert.ok(events.some((e) => e.type === 'toolResult' && e.id === how.idOf(started) && e.ok));
    assert.ok(!events.some((e) => e.type === 'permission'));
  });

  // Other words in a recorded message: they show what the reader makes of it, and none of these commands ever runs.
  test(`${vendor}: no command in such a message turns it into a request`, () => {
    const recorded = only(outputs(fixture(vendor, how.ungated)).find(how.starts), 'a command');
    for (const command of ['cat ../../Faber/settings.json', 'cat ~/.ssh/id_ed25519', 'cat ../outside.txt', 'git push origin HEAD', 'rm -rf ../original', 'echo $(unknown)', 'cat README.md']) {
      const msg = structuredClone(recorded);
      how.saying(msg, command);
      const events = how.read([msg]);
      assert.ok(events.some((e) => e.type === 'tool' && JSON.stringify(e.input).includes(command)), command);
      assert.ok(!events.some((e) => e.type === 'permission'), command);
    }
  });
}

test('full access asks about nothing, so no gate on approvals can hold there', () => {
  const full = codexThread('project', undefined, 'dontAsk', rules.access);
  assert.deepEqual([full['approvalPolicy'], full['sandbox'], full['dynamicTools']], ['never', 'danger-full-access', undefined]);
  assert.equal(permissionMode('dontAsk'), 'bypassPermissions');
});

test('claude: a step held for the plan never ran, so it is not shown as one that failed', () => {
  const held = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'held', is_error: true, content: CONTRACT }] } };
  const [end] = parseClaudeMessage(held);
  assert.ok(end?.type === 'toolResult' && end.declined);
});
