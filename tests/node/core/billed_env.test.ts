// Which sign-ins and environments are billed per use. Ported from `engine/tests/signals.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeEnvBilled, claudePlan } from '../../../src/core/signals.ts';

test('a key, a token, another provider or another address is billed per use, and what a Claude Code session leaves behind is not', () => {
  for (const field of [{ apiKeySource: 'env' }, { apiProvider: 'bedrock' }]) {
    assert.equal(claudePlan(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', ...field })).billing, 'usageBilled', JSON.stringify(field));
  }
  for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX']) assert.ok(claudeEnvBilled([[name, 'x']]), name);
  assert.ok(!claudeEnvBilled([['PATH', 'x'], ['FABER_DATA_DIR', 'x']]));
  const session: [string, string][] = [['CLAUDECODE', '1'], ['CLAUDE_CODE_ENTRYPOINT', 'claude-desktop']];
  for (const url of ['https://api.anthropic.com', 'https://api.anthropic.com/', ' HTTPS://API.ANTHROPIC.COM ']) assert.ok(!claudeEnvBilled([...session, ['ANTHROPIC_BASE_URL', url]]), url);
  for (const url of ['http://127.0.0.1:8080', 'https://gateway.example.com', 'https://api.anthropic.com.example.com']) assert.ok(claudeEnvBilled([['ANTHROPIC_BASE_URL', url]]), url);
});
