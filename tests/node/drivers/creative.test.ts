import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRequest, parseScore, prompt, reveal } from '../../../src/drivers/creative.ts';

const input = { request: 'Write a headline', rubric: 'Clarity and accuracy', first: 'First draft', second: 'Second draft' };

test('only a complete comparison within its sizes is judged', () => {
  assert.deepEqual(parseRequest(input), input);
  for (const [key, limit] of Object.entries({ request: 8192, rubric: 4096, first: 65_536, second: 65_536 })) {
    // Sizes are in bytes: an accented letter takes two.
    assert.ok(parseRequest({ ...input, [key]: 'é'.repeat(limit / 2) }), `${key} at its limit`);
    for (const wrong of [' \n ', 'é'.repeat(limit / 2 + 1), 4, undefined]) assert.equal(parseRequest({ ...input, [key]: wrong }), null, key);
  }
  assert.equal(parseRequest({ ...input, author: 'Hidden vendor identity' }), null);
  assert.equal(parseRequest([input]), null);
});

test('the judge reads A and B, in either order, and nothing of which is which', () => {
  const request = parseRequest(input);
  assert.ok(request);
  assert.equal(prompt(request, false), '{"A":"First draft","B":"Second draft","request":"Write a headline","rubric":"Clarity and accuracy"}');
  assert.equal(prompt(request, true), '{"A":"Second draft","B":"First draft","request":"Write a headline","rubric":"Clarity and accuracy"}');
});

test('scores reject repeated fields and non-integer notation', () => {
  assert.ok(parseScore('{"a":8,"b":9,"reason":"Example: \\"8.0\\""}'));
  for (const fields of ['"a":1,"a":8', '"a":8.0', '"a":8e0']) {
    assert.equal(parseScore('{' + fields + ',"b":9,"reason":"OK"}'), null);
  }
});

test('a score is strict and its numbers go back to the drafts they were given for', () => {
  const score = parseScore('{"a":3,"b":9,"reason":"B is clearer."}');
  assert.ok(score);
  assert.equal(JSON.stringify(reveal(score, true)), '{"first":9,"second":3,"a_is":"second","reason":"B is clearer."}');
  assert.equal(JSON.stringify(reveal(score, false)), '{"first":3,"second":9,"a_is":"first","reason":"B is clearer."}');
  assert.ok(parseScore('{"a":10,"b":1,"reason":"Clear."}'));
  for (const text of [
    '{"a":0,"b":9,"reason":"Invalid."}',
    '{"a":11,"b":9,"reason":"Invalid."}',
    '{"a":3.5,"b":9,"reason":"Invalid."}',
    '{"a":"3","b":9,"reason":"Invalid."}',
    '{"a":3,"b":9,"reason":" "}',
    '{"a":3,"b":9}',
    '{"a":3,"b":9,"reason":"Ok.","winner":"B"}',
    'Some text {"a":3,"b":9,"reason":"Ok."}',
    '{"a":3,"b":9,"reason":"Ok."} trailing',
    JSON.stringify({ a: 3, b: 9, reason: 'x'.repeat(2001) }),
  ]) {
    assert.equal(parseScore(text), null, text.slice(0, 60));
  }
});
