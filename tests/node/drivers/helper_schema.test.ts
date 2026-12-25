// The arguments the helper tool declares to either AI.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexTool, mcpTool } from '../../../src/drivers/helper.ts';

test('the helper tool takes an optional list of at most eight skills and no argument it does not declare', () => {
  for (const tool of [codexTool(), mcpTool()]) {
    const schema = tool.inputSchema as { additionalProperties: unknown; required?: string[]; properties: Record<string, { type?: string; maxItems?: number }> };
    assert.equal(schema.properties['skills']?.type, 'array');
    assert.equal(schema.properties['skills']?.maxItems, 8);
    assert.equal(schema.additionalProperties, false);
    assert.ok(!schema.required?.includes('skills'));
  }
});
