// A later message of a conversation from an earlier run: the session that knows it goes on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type SessionCommand, sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { snap } from '../../../src/core/budget.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { NOTHING } from '../drivers/open_support.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';
import { standIns } from './support/modules.ts';

test('a message after a restart resumes the same session and arrives as written with its file, without a history of its own', async () => {
  const opened: SessionOpen[] = [];
  const sent: string[] = [];
  const driver = {
    vendor: 'claude', probe: async () => {}, runs: (mode: unknown) => mode, canFork: () => false, close: async () => {},
    open: (start: SessionOpen) => (opened.push(start), sessionFrom((command: SessionCommand) => void (command.kind === 'send' && sent.push(command.turn.text)))),
  };
  const pick = { vendor: 'claude' as const, model: 'claude-opus-5-6', effort: 'high' as const, reason: 'reason.chosen', pace: null };
  const earlier: Conversation = {
    id: 'c', area: 'project', projectId: 'p', title: 'Booking', createdAt: 1, updatedAt: 2, choice: { vendor: 'claude' }, sessions: { claude: 's' },
    messages: [
      { id: 'u', role: 'user', text: 'fix the bug in the booking page', at: 1 },
      { id: 'a', role: 'assistant', text: 'Done.', at: 2, status: 'done', vendor: 'claude', model: 'claude-opus-5-6', effort: 'high' },
    ],
  };
  const disk = new Map([[earlier.id, earlier]]);
  const d = await openDesk({
    folder: temporaryFolder('resumed-message'), disk,
    world: { drivers: { claude: driver }, launcher: { cli: () => ({ command: 'c', prefix: [] }), refresh: async () => {} } } as unknown as Partial<Services>,
    replaced: {
      sessions,
      local: () => ({ port: { serve: async () => null, untilLoaded: (session: unknown) => session, whyMissing: () => null } as never }),
      tools: () => ({ port: { busy: () => false, servers: () => {}, tuning: async () => ({}), standing: async () => ({ all: '' }), own: async () => undefined, delivery: async () => ({ ...NOTHING, release: () => {} }) } as never }),
      routing: (s) => ({ port: { ...standIns.routing!(s).port, vendors: () => ['claude'], fallback: () => pick, whyNot: () => null, snap: () => snap({ billing: 'subscription' }) } as never }),
    },
  });
  await d.s.turns.send({ area: 'project', projectId: 'p', conversationId: 'c', text: 'now make the promo video', images: [], files: [{ name: 'brief.pdf', base64: 'JVBERg==' }], choice: { vendor: 'claude' } } as SendRequest);
  for (let i = 0; i < 400 && sent.length === 0; i += 1) await new Promise((done) => setTimeout(done, 5));
  await settled();
  assert.equal(opened.length, 1);
  assert.equal((opened[0]!.launch as { resume?: string }).resume, 's', 'the session that knows the conversation goes on');
  assert.equal(sent.length, 1);
  assert.ok(sent[0]!.includes('now make the promo video') && sent[0]!.includes('brief.pdf'), sent[0]!);
  assert.ok(!sent[0]!.includes('Fresh session') && !sent[0]!.includes('fix the bug in the booking page') && !sent[0]!.includes('[Faber action plan]'), sent[0]!);
  assert.equal((await d.s.conversations.open('c')).freshAfter, undefined, 'earlier messages still count');
  await d.engine.stop();
});
