import assert from 'node:assert/strict';
import test from 'node:test';
import { viewTitles, withoutOldViews } from '../../ui/view-places.ts';

const call = (input, extra = {}) => ({ id: JSON.stringify(input), name: 'ShowView', ok: true, input, ...extra });

test('a reply that is only a drawing is copied by the names of the views it left standing', () => {
  const message = { id: 'a', tools: [call({ id: 'x', title: 'Flow' }), call({ id: 'y', title: 'Old' }), call({ id: 'x', title: 'Flow two' }),
    call({ id: 'y', remove: true }), call({ id: 'z', title: 'Refused' }, { ok: false })] };
  assert.deepEqual(viewTitles(message), ['Flow two']);
});

test('old living-view programs stay out of a copy and other code stays', () => {
  assert.equal(withoutOldViews('Before\n```faber-view map\nroot = Map([])\n```\nAfter'), 'Before\n\nAfter');
  assert.equal(withoutOldViews('Before\n~~~~faber-view\nstill writing'), 'Before\n');
  const code = '```js\nconst a = 1;\n```';
  assert.equal(withoutOldViews(code), code);
});
