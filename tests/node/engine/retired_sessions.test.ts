// A session that a settings change retired closes once its last work ends, however it ends, and a session cut off in its
// first turn is taken up again. Ported from `engine/tests/settings_change_retire.rs` and `session_resume.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { type EngineEvent, sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import type { Area, BackgroundList, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

const root = temporaryFolder('retired-sessions');
let desks = 0;

const world = async (vendor: Vendor, area: Area, permissions?: 'ask' | 'dontAsk') => {
  const opened: { launch: SessionOpen['launch']; heard: string[]; sink: (event: EngineEvent) => void }[] = [];
  const driver = {
    probe: async () => {}, runs: (mode: string) => mode, close: async () => {}, retireServer: () => {},
    open(start: SessionOpen) {
      const one = { launch: start.launch, heard: [] as string[], sink: start.sink };
      opened.push(one);
      return sessionFrom((command) => void one.heard.push(command.kind));
    },
  };
  const delivery = async () => ({ servers: [], own: { servers: [] }, disabledServers: [], guide: { kind: 'off' }, projectSkills: { uncovered: false }, release: () => {} });
  const d = await openDesk({ folder: join(root, String((desks += 1))), vendor, ...(permissions ? { settings: { permissions } } : {}), replaced: { sessions: (s) => sessions(Object.assign(s, { drivers: { claude: driver, codex: driver } as unknown as Services['drivers'] })), tools: () => ({ port: { busy: () => false, tuning: async () => ({}), own: async () => undefined, standing: async () => ({ all: '' }), delivery, servers: () => {} } as never }) } });
  const { id } = d.s.conversations.create({ area, ...(area === 'project' ? { projectId: 'p' } : {}), choice: { vendor } });
  const say = async (event: EngineEvent): Promise<void> => {
    opened.at(-1)?.sink(event);
    await settled();
  };
  const sends = (): number => opened.reduce((n, one) => n + one.heard.filter((kind) => kind === 'send').length, 0);
  const send = async (): Promise<void> => {
    const before = sends();
    await d.s.turns.send({ conversationId: id, area, ...(area === 'project' ? { projectId: 'p' } : {}), text: 'Do the work.', images: [], files: [], choice: { vendor } } as never);
    await until(() => sends() > before);
    await say({ type: 'started', sessionId: 'thread-1', model: 'm' });
  };
  const done = (ok = true): Promise<void> => say({ type: 'done', ok, reason: ok ? '' : 'interrupted', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
  const retire = async (): Promise<void> => {
    d.s.news.say('settings', { before: { permissions: 'ask' }, after: { permissions: 'dontAsk' } } as never);
    await settled();
  };
  const closed = (): boolean => opened[0]?.heard.includes('close') ?? false;
  return { d, id, opened, say, send, done, retire, closed };
};

const ENDS: Record<string, (w: Awaited<ReturnType<typeof world>>) => Promise<unknown>> = {
  'its reply ends': (w) => w.done(),
  'it is stopped': async (w) => {
    await w.d.call('interrupt', { id: w.id });
    await w.done(false);
  },
  'its plan runs out': (w) => w.say({ type: 'error', message: 'usage limit reached', fatal: true }),
  'it is removed': async (w) => {
    await w.d.call('remove', { id: w.id });
    await settled();
  },
};

test('a session retired by a settings change stays for the work at hand and closes once it ends: by its reply, a Stop, its plan running out or its removal', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    for (const area of ['chat', 'project'] as const) {
      for (const [name, end] of Object.entries(ENDS)) {
        const w = await world(vendor, area, 'ask');
        await w.send();
        await w.retire();
        w.d.s.news.say('work', { conversation: w.id });
        assert.equal(w.closed(), false, `${vendor} ${area}: cut while at work, before ${name}`);
        await end(w);
        assert.equal(w.closed(), true, `${vendor} ${area}: still open after ${name}`);
      }
    }
  }
});

test('a session cut off in its first turn is resumed after a crash, never replaced by a blank one', async () => {
  const w = await world('codex', 'chat');
  await w.send();
  await w.say({ type: 'turnStarted' } as EngineEvent);
  const record = () => w.d.s.conversations.get(w.id);
  assert.deepEqual([record()?.sessions, record()?.tentative], [{}, { codex: 'thread-1' }], 'nothing has shown that the CLI saved it');
  await w.say({ type: 'error', message: 'the server stopped', fatal: true });
  assert.deepEqual(record()?.sessions, {});
  await w.send();
  assert.equal(w.opened.at(-1)?.launch.resume, 'thread-1');
});

test('a background command that a retired process announces late is listed and stopped there, not on the new one', async () => {
  const w = await world('claude', 'chat');
  await w.send();
  await w.done();
  w.d.s.sessions.retire(w.id, false);
  await w.send();
  assert.equal(w.opened.length, 2);
  w.opened[0]?.sink({ type: 'background', update: { kind: 'start', id: 'native', command: 'npm run dev', stoppable: true, turnEnded: true } });
  await settled();
  const about = { outside: false, checkRevoked: () => {} };
  const { items } = w.d.engine.handlers.background_commands?.({}, about) as BackgroundList;
  assert.deepEqual(items.map((one) => [one.command, one.state]), [['npm run dev', 'running']]);
  void Promise.resolve(w.d.engine.handlers.stop_background?.({ id: items[0]?.id ?? '' }, about)).catch(() => {});
  await settled();
  assert.deepEqual(w.opened.map((one) => one.heard.includes('stopBackground')), [true, false]);
});

// Ported from `engine/tests/session_resume.rs`.
test('Codex threads past the number of warm processes, and past the idle time, are all kept: they share their server', async () => {
  const w = await world('codex', 'chat');
  const ids = [w.id];
  for (let n = 0; n < 4; n += 1) ids.push(w.d.s.conversations.create({ area: 'chat', choice: { vendor: 'codex' } }).id);
  for (const id of ids) {
    await w.d.s.turns.send({ conversationId: id, area: 'chat', text: 'first', images: [], files: [], choice: { vendor: 'codex' } } as never);
    await until(() => w.d.s.sessions.live(id));
    await settled();
    await w.say({ type: 'started', sessionId: `thread-${id}`, model: 'm' });
    await w.say({ type: 'text', text: 'pong' });
    await w.done();
  }
  w.d.clock.tick(121_000);
  await settled();
  assert.ok(ids.every((id) => w.d.s.sessions.live(id)), 'a thread was let go');
  assert.ok(w.opened.every((one) => !one.heard.includes('close')));
});

// Ported from `engine/tests/toolbox.rs`.
test('a Chat session is started without the plan, the catalog, the browser or other conversations, and a project one with them', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    for (const area of ['chat', 'project'] as const) {
      const w = await world(vendor, area, 'ask');
      await w.send();
      const { launch } = w.opened[0]!;
      const project = area === 'project';
      assert.deepEqual([launch.progress, launch.conversations, launch.leads], [project, project, project], `${vendor} ${area}`);
      if (!project) assert.deepEqual([launch.verify, launch.browse], [false, false], vendor);
      // Tests run without asking only where commands already do; Codex holds the tool everywhere and checks each call.
      else assert.equal(launch.verify, vendor === 'codex', vendor);
    }
  }
});

test('after a stricter web choice ends a turn, the next one resumes its session on a new process and answers no old card', async () => {
  const w = await world('claude', 'project', 'ask');
  await w.send();
  await w.say({ type: 'permission', requestId: 'web', tool: 'Bash', input: { command: 'ls' } } as never);
  assert.deepEqual(w.d.waiting(w.id), ['web']);
  w.d.s.news.say('settings', { before: {}, after: { webSearch: 'off' } } as never);
  await until(() => w.closed());
  await w.done(false);
  await w.send();
  assert.equal(w.opened.length, 2);
  assert.equal(w.opened[1]!.launch.resume, 'thread-1');
  assert.equal(w.opened[1]!.heard.includes('answer'), false);
  assert.deepEqual(w.d.waiting(w.id), []);
});
