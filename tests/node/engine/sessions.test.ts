import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { eventBus } from '../../../src/lib/bus.ts';

test('forgetting a session drops its saved and its unproven id, and leaves the other vendors theirs', () => {
  const record = { sessions: { claude: 'a', codex: 'b' }, tentative: { claude: 'c', codex: 'd' } };
  const owners: string[] = [];
  const conversations = (() => ({ port: { edit: (_id: string, owner: string, change: (c: typeof record) => void) => (owners.push(owner), change(record)) } })) as unknown as ModuleFactory<'conversations'>;
  const { services } = buildModules({ news: eventBus<EngineNews>(() => {}) }, { conversations, sessions });
  services.sessions.forget('x', 'claude');
  assert.deepEqual(record, { sessions: { codex: 'b' }, tentative: { codex: 'd' } });
  assert.deepEqual(owners, ['sessions']);
});
