// node --test scripts: one rule in ui/styles/base.css gives every control the hand, so no control sets the arrow or the hand itself.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// What is not a control, or is the empty ground behind one.
const ARROW = /^(html|\.scrim|\.viewer-img|\.xterm.*)$/;

test('only the shared rule says which pointer a control shows', () => {
  const ui = new URL('../../ui/', import.meta.url);
  const own = [];
  let shared = 0;
  for (const file of readdirSync(ui, { recursive: true }).filter((name) => name.endsWith('.css'))) {
    const css = readFileSync(new URL(file, ui), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/cursor:\s*(default|pointer)/.test(body)) continue;
      const selector = selectors.trim();
      if (selector.startsWith(':is(button, summary')) shared++;
      else if (!ARROW.test(selector)) own.push(`${file}: ${selector}`);
    }
  }
  assert.equal(shared, 1, 'the shared rule is there');
  assert.deepEqual(own, [], 'these set a pointer of their own (docs/design/README.md)');
});
