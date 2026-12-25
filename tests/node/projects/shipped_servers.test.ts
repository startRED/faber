// Which shipped tool servers may run in a Chat, and at which level any of them runs. Ported from `engine/tests/kits.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { find } from '../../../src/projects/tools/catalog.ts';
import { eligible } from '../../../src/projects/tools/kits/choose.ts';
import type { Permissions } from '../../../src/contract/driver.ts';

const LEVELS: readonly Permissions[] = ['dontAsk', 'ask', 'acceptEdits', 'plan', 'auto', 'isolated'];

test('each shipped server runs only with Full access, the reviewed ones in a Chat too, and a switch of the project wins', () => {
  for (const [id, chatSafe] of [['chrome-devtools', false], ['playwright-mcp', false], ['sequential-thinking', true], ['context7', true]] as const) {
    const item = find(id);
    assert.ok(item?.server, id);
    assert.equal(item.chatSafe, chatSafe, `${id}: the review decides what a Chat may use`);
    for (const area of ['chat', 'project'] as const) {
      for (const permissions of LEVELS) {
        assert.equal(eligible(item, { area, permissions, disabled: [] }), permissions === 'dontAsk' && (area === 'project' || chatSafe), `${id} ${area} ${permissions}`);
      }
    }
    assert.equal(eligible(item, { area: 'project', permissions: 'dontAsk', disabled: [id] }), false, `${id}: switched off for the project`);
  }
});
