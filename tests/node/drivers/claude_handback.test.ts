import assert from 'node:assert/strict';
import test from 'node:test';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import { Handbacks } from '../../../src/drivers/claude/handback.ts';
import { parseClaudeMessage } from '../../../src/drivers/claude/reader.ts';

const call = (id: string, name: string, input: unknown, parent: string | null) =>
  ({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, text: string) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] } });
// As Claude Code 2.1.357 sent it.
const NOTE = '  This agent\'s report was delivered to you as a message from "a5be4dc4" (its SubagentHandback call). Read it there; it is not repeated here.\n  ';
// It comes for an agent the main one waits for too, before the result of its call.
const ENDED = { type: 'system', subtype: 'task_notification', tool_use_id: 'agent', status: 'completed', summary: 'Agent completed' };
const read = (...lines: unknown[]): EngineEvent[] => {
  const handbacks = new Handbacks();
  return lines.flatMap((line) => parseClaudeMessage(line)).flatMap((event) => handbacks.read(event) ?? []);
};
const said = (events: EngineEvent[]) => events.map((event) => [event.type, 'id' in event ? event.id : '', 'text' in event ? event.text : '']);

test('a report handed in through a call of its own is the result of the agent call, and that call is no step', () => {
  const events = read(
    call('agent', 'Agent', { description: 'Read' }, null), call('hand', 'SubagentHandback', { message: 'Three colours.' }, 'agent'),
    result('hand', '{"success":true}'), ENDED, result('agent', NOTE),
  );
  assert.deepEqual(said(events), [['tool', 'agent', ''], ['helperDone', 'agent', 'Three colours.'], ['toolResult', 'agent', 'Three colours.']]);
});

test('an agent in the background keeps the answer to its start, and its end brings the report', () => {
  const events = read(
    result('agent', 'Async agent launched.'), call('hand', 'SubagentHandback', { message: 'Done.' }, 'agent'), result('hand', '{"success":true}'),
    ENDED,
  );
  assert.deepEqual(said(events), [['toolResult', 'agent', 'Async agent launched.'], ['helperDone', 'agent', 'Done.']]);
});

test('an agent that ended before its start was answered keeps its report', () => {
  assert.deepEqual(said(read(ENDED, result('agent', 'Async agent launched successfully. (internal)'))), [['helperDone', 'agent', 'Agent completed'], ['toolResult', 'agent', 'Agent completed']]);
  // The whole report of an agent the main one waited for is never replaced by the short line about its end.
  assert.deepEqual(said(read(ENDED, result('agent', 'The whole report.')))[1], ['toolResult', 'agent', 'The whole report.']);
});

test('without a handed-in report nothing changes', () => {
  assert.deepEqual(said(read(result('agent', NOTE), result('other', 'plain'))), [['toolResult', 'agent', NOTE], ['toolResult', 'other', 'plain']]);
});
