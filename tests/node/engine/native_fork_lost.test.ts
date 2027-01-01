// A branch that goes on from the CLI's own session: when that session cannot be forked, or the conversation changes the
// folder it works in, nothing of the source session is gone on with.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type EngineEvent, sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { conversations } from '../../../src/engine/conversations.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { newId } from '../../../src/lib/ids.ts';
import * as native from '../../../src/native/index.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { openStore } from '../../../src/store/store.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk } from './support/desk.ts';
import { quietChanges, quietSessions } from './support/quiet.ts';

const root = temporaryFolder('native-fork');
const point = { session: '13114353-380b-4dcb-8ee7-4df689be7c1d', cursor: { entry: '8d292943-1c7f-49e2-9812-64063b277598', turn: null } };
const port = (made: object) => (() => ({ port: made })) as unknown as ModuleFactory<never>;

/** One branch's start with a fork: what the process says, and what reaches the turn. */
const forked = async () => {
  const starts: SessionOpen[] = [];
  const heard: EngineEvent[] = [];
  let again = 0;
  const driver = { probe: async () => {}, runs: (mode: string) => mode, canFork: () => true, open: (start: SessionOpen) => (starts.push(start), sessionFrom(() => {})), retireServer: () => {}, close: async () => {} };
  const record = { id: 'x', area: 'project', projectId: 'p', title: '', messages: [], sessions: {}, nativeFork: { vendor: 'claude', point } } as unknown as Conversation;
  const { services } = buildModules(
    { news: eventBus<EngineNews>(() => {}), clock: { now: () => 0, steady: () => 0, after: () => () => {} }, log: () => {}, tell: () => {}, launcher: { cli: () => ({ command: 'c', prefix: [] }) }, drivers: { claude: driver }, store: { settings: { now: () => ({ userHooks: false }) }, groups: { now: () => [] }, modelInstructions: { now: () => [] } } } as never,
    {
      sessions,
      routing: port({ codexModels: () => [], vendors: () => [], whyNot: () => 'error.notConnected' }),
      plans: port({ economy: () => false }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: (_: string, __: string, change: (c: Conversation) => void) => change(record) }),
      approvals: port({ mode: () => 'ask' }),
      projects: port({ paused: () => false, asksToPublish: () => false }),
      tools: port({ tuning: async () => ({}), own: async () => undefined, standing: async () => ({ own: undefined, all: '' }), delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], guide: { kind: 'off' }, projectSkills: { uncovered: false }, release: () => {} }), computer: { due: async () => false } }),
      turns: port({ shrink: () => {}, busy: () => true, current: () => undefined, heard: (_: string, __: number, event: EngineEvent) => void heard.push(event), compacting: { betweenSteps: () => false }, startAgain: () => ((again += 1), true) }),
      changes: port({ ...quietChanges, writers: () => {}, blocked: () => false }),
      copies: port({ guarded: () => null }),
    },
  );
  await services.sessions.start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'turn');
  const say = (event: object): void => starts.at(-1)?.sink(event as EngineEvent);
  return { starts, heard, record, say, again: () => again };
};

test('a fork that opens as its own source, or ends in an error before it starts, is dropped and the reply goes again from the saved messages', async () => {
  for (const event of [{ type: 'started', sessionId: point.session, model: 'SOURCE' }, { type: 'error', message: 'unsupported native fork', fatal: true }]) {
    const at = await forked();
    at.say(event);
    assert.equal(at.again(), 1, event.type);
    assert.deepEqual([at.record.nativeFork, at.record.tentative?.claude, at.record.sessions, at.record.rewindNotice], [undefined, undefined, {}, 'note.rewind.savedMessages'], event.type);
    assert.deepEqual(at.heard, [], 'nothing it said reaches the reply');
  }
});

test('a branch moved to a project never forks the old folder’s session, and the move survives a reload', async (t) => {
  const dataDir = join(root, 'moved');
  const folder = join(root, 'project');
  mkdirSync(folder, { recursive: true });
  const store = await openStore(dataDir, { parts: { sanitizeLedger } });
  const engine = buildModules(
    { dataDir, chatDir: `${dataDir}-chat`, installedDataDir: null, test: true, version: '1', clock: testClock(1_000_000), newId, native, store, news: eventBus<EngineNews>(() => {}), tell: () => {}, log: () => {} },
    { conversations, turns: port({ shrink: () => {}, busy: () => false, running: () => ({ items: [], revision: 0 }), needsYou: () => false, current: () => undefined, moving: () => () => {} }), sessions: port({ ...quietSessions, retire: () => {}, live: () => undefined }), helpers: port({ leave: () => {}, asking: () => false }), changes: port({ ...quietChanges, mayRemove: async () => {}, blocked: () => false, writing: () => false }) },
  );
  t.after(async () => {
    await engine.stop().catch(() => {});
    await store.close();
  });
  await store.projects.change(() => [{ id: 'p', name: 'Project', path: folder }]);
  const chats = engine.services.conversations;
  const { id } = chats.create({ area: 'chat' });
  chats.append(id, [{ id: 'answer', role: 'assistant', text: 'Earlier context', at: 1, vendor: 'codex', status: 'done' }]);
  chats.edit(id, 'conversations', (c) => void (c.nativeFork = { vendor: 'codex', point: { session: 'source', cursor: { entry: null, turn: 'kept' } } }));
  await chats.saved(id);
  await engine.handlers.move_to_project?.({ id, projectId: 'p' }, { outside: false, checkRevoked: () => {} });
  for (const read of [chats.get(id), await store.conversations.head(id)]) {
    assert.deepEqual([read?.area, read?.nativeFork, read?.rewindNotice], ['project', undefined, 'note.rewind.savedMessages']);
  }
});

test('a request that goes again lets go of the session that refused it first', async () => {
  const d = await openDesk({ folder: join(root, 'again') });
  const { id } = await d.working();
  assert.equal(d.s.turns.startAgain(id), true);
  assert.deepEqual(d.retired, [id]);
});
