import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dynamicResult } from '../../../src/drivers/codex/words.ts';
import { mcpTools } from '../../../src/drivers/claude/launch.ts';
import { allowedByRole, mcpResult, type Tools } from '../../../src/drivers/claude/faber_server.ts';
import { launch } from './claude_support.ts';
import * as show from '../../../src/drivers/show_view.ts';
import { definitions } from '../../../src/host/tools.ts';

const ALL: Tools = { helper: true, team: true, browse: true, conversation: true, verify: true, map: true, progress: true, faber: true, views: true, pictures: true, servers: true };

test('no tool a session is offered composes its schema at the top, which one of the CLIs refuses whole', () => {
  const offered = [...definitions(ALL, {}), ...definitions(ALL, { local: {} } as never)];
  for (const name of ['team', 'helper', 'review', 'browse', 'conversation', 'verify', 'map', 'plan', 'quota', 'show_view', 'view_guide', 'faber']) {
    assert.ok(offered.some((tool) => tool.name === name), `${name} is offered`);
  }
  for (const tool of offered) for (const word of ['anyOf', 'oneOf', 'allOf']) assert.ok(!(word in (tool.inputSchema as object)), `${tool.name} ${word}`);
});

test('a picture through the other AI is not offered in Plan, asks in Ask and goes alone in the rest', () => {
  for (const [permissions, offered, alone] of [['plan', false, false], ['isolated', false, false], ['ask', true, false], ['acceptEdits', true, true], ['dontAsk', true, true]] as const) {
    const one = launch('project', { permissions });
    assert.equal(mcpTools(one).pictures, offered, permissions);
    if (offered) assert.equal(allowedByRole('mcp__faber__make_picture', { ...one, views: true }), alone, permissions);
  }
});

test('the pictures of the browser reach either AI after the text, as images it sees, and none leaves only the text', () => {
  const claude = (pictures: string[]) => (mcpResult(7, true, 'the page', pictures)['result'] as { content: unknown[] }).content;
  assert.deepEqual(claude(['AAA', 'BBB']), [{ type: 'text', text: 'the page' }, { type: 'image', data: 'AAA', mimeType: 'image/jpeg' }, { type: 'image', data: 'BBB', mimeType: 'image/jpeg' }]);
  assert.deepEqual(claude([]), [{ type: 'text', text: 'the page' }]);
  assert.deepEqual(dynamicResult(true, 'the page', ['AAA']), { success: true, contentItems: [{ type: 'inputText', text: 'the page' }, { type: 'inputImage', imageUrl: 'data:image/jpeg;base64,AAA' }] });
  assert.deepEqual(dynamicResult(true, 'the page'), { success: true, contentItems: [{ type: 'inputText', text: 'the page' }] });
});

test('every refused view says what to fix', () => {
  const views = ['shown'];
  const said = (input: unknown): string => {
    const answer = show.check(input, views);
    assert.equal(typeof answer, 'string', JSON.stringify(input));
    return answer as string;
  };
  const draw = { id: 'a', title: 'T' };
  for (const [input, fix] of [
    ['x', /id, title and one of/],
    [{ ...draw, html: '<p>', extra: 1 }, /Unknown field extra/],
    [{ title: 'T', html: '<p>' }, /id needs 1 to 24/],
    [{ id: 'a b', title: 'T', html: '<p>' }, /id needs/],
    [{ id: 'x'.repeat(25), title: 'T', html: '<p>' }, /id needs/],
    [draw, /exactly one of/],
    [{ ...draw, html: '<p>', source: 'plan' }, /exactly one of/],
    [{ id: 'gone', remove: true }, /shown/],
    [{ id: 'a', html: '<p>' }, /title needs/],
    [{ ...draw, source: 'weather' }, /plan, team, changes, checks, before_after/],
    [{ ...draw, html: '  ' }, /html is empty/],
    [{ ...draw, html: 'é'.repeat(show.MAX_HTML / 2 + 1) }, /limit is 65536/],
  ] as const) assert.match(said(input), fix);
});
