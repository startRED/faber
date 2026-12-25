import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as c from '../../../src/core/content.ts';

test('server strings are cut and words are not stored twice', () => {
  const long = 'x'.repeat(10_000);
  const seen = c.parts(
    [{ type: 'text', text: 'the answer' }, { type: 'image', mimeType: long, data: 'AAAA' }, { type: 'resource_link', uri: `file:///${long}`, mimeType: long }],
    [{ type: 'ui', uri: `ui://${long}`, mime: long }],
  );
  assert.equal(seen.length, 3);
  for (const p of seen) {
    assert.ok(p.type === 'image' || p.type === 'resource' || p.type === 'ui');
    assert.ok((p.type === 'image' ? 0 : p.uri.length) <= c.MAX_PART_URI && (p.mime?.length ?? 0) <= c.MAX_PART_MIME);
  }
});

test('words alone make no parts and the rest is typed', () => {
  assert.deepEqual(c.parts([{ type: 'text', text: 'done' }]), []);
  assert.deepEqual(c.parts('done'), []);
  const seen = c.parts(
    [
      { type: 'text', text: 'see' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      { type: 'image', mimeType: 'image/jpeg', data: 'BBBB' }, { type: 'resource', resource: { uri: 'file:///a', mimeType: 'text/plain', text: 'x' } },
      { type: 'resource_link', uri: 'ui://w/1', mimeType: 'text/html' },
    ],
    [c.jsonPart({ rows: 1 })],
  );
  assert.equal(seen.length, 5);
  assert.deepEqual(seen[0], { type: 'image', mime: 'image/png', data: 'AAAA' });
  assert.deepEqual(seen[3], { type: 'ui', uri: 'ui://w/1', mime: 'text/html' });
  const big = c.parts([{ type: 'image', mimeType: 'image/png', data: 'A'.repeat(c.MAX_PART_IMAGE + 1) }]);
  assert.deepEqual(big, [{ type: 'image', mime: 'image/png' }]);
  assert.equal(c.jsonPart(null), null);
  assert.equal(c.jsonPart({ a: 'é'.repeat(8000) }), null, 'the size is in bytes');
  assert.deepEqual(c.fromBlock({ type: 'odd', n: 1 }), { type: 'json', value: { type: 'odd', n: 1 } });
  assert.equal(c.pictureKey('call', 2), 'part:2:call');
});
