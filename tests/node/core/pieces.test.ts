import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as p from '../../../src/core/pieces.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';

const answer = (text: string): Message => ({ id: 'm', role: 'assistant', text, at: 0 });
const notice = '{"type":"notice","title":"Title","text":"Body"}';
const valid = `\`\`\`faber-piece\n${notice}\n\`\`\``;

test('the piece schema rejects unknown keys, wrong types, oversized values and unsafe calculations', () => {
  assert.ok(p.parsePiece(notice));
  for (const source of [
    '{"type":"notice","title":"Title","text":"Body","onclick":"bad"}', '{"type":"unknown","title":"Title"}', '{"type":"notice","text":"Body"}',
    JSON.stringify({ type: 'notice', title: 'Title', text: 'x'.repeat(501) }), JSON.stringify({ type: 'notice', title: 'x'.repeat(121), text: 'Body' }),
    JSON.stringify({ type: 'notice', title: 'Title', text: '\u0000' }), '{"type":"notice","title":"Title","text":"\\ud800"}',
    JSON.stringify({ type: 'checklist', title: 'Title', items: Array(13).fill('x') }), JSON.stringify({ type: 'checklist', title: 'Title', items: [] }),
    JSON.stringify({ type: 'table', title: 'Title', columns: ['x'], rows: [['a', 'b']] }),
    JSON.stringify({ type: 'table', title: 'Title', columns: Array(7).fill('x'), rows: [['a']] }),
    JSON.stringify({ type: 'chart', title: 'Title', items: [{ label: 'x', value: 1e13 }] }), `${notice}${' '.repeat(8192)}`,
  ]) {
    assert.equal(p.parsePiece(source), null, source);
  }
  assert.ok(p.parsePiece(JSON.stringify({ type: 'notice', title: '😀'.repeat(120), text: 'a\n\tb' })), 'characters, not units');
  const calculation = { type: 'calculation', title: 'Cost', label: 'Hours', min: 0, max: 10, step: 1, value: 2, expression: 'x*15' };
  assert.ok(p.parsePiece(JSON.stringify(calculation)));
  for (const [key, value] of [['min', -1e7], ['max', 0], ['step', 0], ['step', 0.00001], ['value', 2.5], ['value', 11], ['expression', 'eval(x)'], ['expression', '1/0']] as const) {
    assert.equal(p.parsePiece(JSON.stringify({ ...calculation, [key]: value })), null, `${key} ${value}`);
  }
});

test('fences need a closer, keep stable ordinals and bound the number of pieces', () => {
  const found = p.detect(answer(`\`\`\`text\nnormal\n\`\`\`\n\n\`\`\`faber-piece\nbroken\n\`\`\`\n\n${valid}`), []);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.block, 1);
  assert.equal('source' in (found[0] as object), false);
  for (const text of [valid.replace(/`+$/, ''), valid.replace('```faber', '````faber'), valid.replace('```faber-piece', '```faber-piece extra')]) {
    assert.deepEqual(p.detect(answer(text), []), [], text);
  }
  assert.equal(p.detect(answer(Array(30).fill(valid).join('\n\n')), []).length, 12);
  assert.deepEqual(p.detect(answer(`\`\`\`faber-piece\n${' '.repeat(8193)}${notice}\n\`\`\``), []), []);
  assert.deepEqual(p.detect({ ...answer(valid), role: 'user' }, []), []);
});

test('pieces in lists and quotes stay code but still count, and offsets are UTF-16 of the whole text', () => {
  const root = valid.replace('Title', 'Root');
  for (const nested of [
    `- Before\n\n  \`\`\`faber-piece\n  ${notice}\n  \`\`\`\n\n  After\n- Next`,
    `> Before 😀\n>\n> \`\`\`faber-piece\n> ${notice}\n> \`\`\`\n>\n> After`,
  ]) {
    const text = `${nested}\n\n${root}\n\nafter`;
    const found = p.detect(answer(text), []);
    assert.equal(found.length, 1, nested);
    assert.equal(found[0]?.block, 1);
    assert.equal(text.slice(found[0]?.start, found[0]?.end), root);
  }
  const crlf = `á\r\n\r\n${valid.replaceAll('\n', '\r\n')}\r\n\r\nend`;
  const found = p.detect(answer(crlf), [])[0];
  assert.equal(crlf.slice(found?.start, found?.end), valid.replaceAll('\n', '\r\n'));
});

test('a saved choice binds to the digest of the source with its last newline', () => {
  const list = '{"type":"checklist","title":"T","items":["a","b"]}';
  const c: Conversation = {
    id: 'c', title: '', area: 'chat', createdAt: 0, updatedAt: 0, sessions: {},
    messages: [answer(`  \`\`\`faber-piece\n  ${list}\n  \`\`\``)],
    pieceValues: [{ messageId: 'gone', block: 0, source: 'x', value: 0 }],
  };
  assert.equal(p.saveValue(c, 'm', 0, [true]), 'error.messageGone');
  assert.equal(p.saveValue(c, 'missing', 0, 0), 'error.messageGone');
  assert.equal(p.saveValue(c, 'm', 9, 0), 'error.messageGone');
  assert.equal(p.saveValue(c, 'm', 0, [true, false]), null);
  const source = createHash('sha256').update(`${list}\n`).digest('hex');
  assert.deepEqual(c.pieceValues, [{ messageId: 'm', block: 0, source, value: [true, false] }]);
  const message = c.messages[0] as Message;
  assert.deepEqual(p.detect(message, c.pieceValues ?? [])[0]?.value, [true, false]);
  assert.deepEqual(p.detect({ ...message, text: message.text.replace('"b"', '"c"') }, c.pieceValues ?? [])[0]?.value, [false, false]);
});

test('arithmetic has precedence, decimals, unary signs and resource limits', () => {
  for (const [expression, x, result] of [['x*15+5', 2, 35], ['-(x + 2) / .5', 3, -10], ['2+3*4', 0, 14], ['(2+3)*4', 0, 20], ['+x--2', 2, 4], ['5.', 0, 5]] as const) {
    assert.equal(p.evaluate(expression, x), result, expression);
  }
  for (const expression of ['', '1/0', 'x.constructor', 'Math.sin(x)', 'x=2', '1e3', '1..2', '.', 'x;1', '2x', '1e12*100', '999999999999*100', '1 +', '(x', 'x)', 'NaN', '1\v+1']) {
    assert.equal(p.evaluate(expression, 2), null, expression);
  }
  assert.equal(p.evaluate(`${'('.repeat(17)}x${')'.repeat(17)}`, 1), null);
  assert.equal(p.evaluate('1+'.repeat(64), 0), null);
  assert.equal(p.evaluate('x', 1e7), null);
  assert.equal(p.evaluate('x', Number.NaN), null);
  assert.equal(p.evaluate(' '.repeat(129), 0), null);
});

test('a long answer with no end of marks is read at once', () => {
  // Each of these held the engine for seconds: a crontab, one line of marks, links in one paragraph.
  for (const text of ['*/5 * * * * /usr/bin/run\n'.repeat(5000), `${'* '.repeat(60_000)}x`, '[a](b) '.repeat(16_000)]) {
    const since = performance.now();
    assert.equal(p.detect(answer(`${text}\n\n${valid}`), []).length, 1, text.slice(0, 20));
    assert.ok(performance.now() - since < 1000, text.slice(0, 20));
  }
});

test('a line of marks further in than three spaces ends no piece, and a link with an emoji moves nothing', () => {
  assert.deepEqual(p.detect(answer(`\`\`\`faber-piece\n${notice}\n    \`\`\``), []), []);
  const text = `[a](b😀) \`c\`\n\n${valid}`;
  const [found] = p.detect(answer(text), []);
  assert.equal(text.slice(found?.start, found?.end), valid);
});
