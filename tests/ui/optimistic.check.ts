import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type AppEvent, type AppState, type Conversation, type Message } from '../../ui/api.ts';
import { echoed, isEcho, overEcho, rowKey, settled, withoutEcho } from '../../ui/optimistic.ts';
import { t } from '../../ui/i18n.ts';
import { App } from '../../ui/App.tsx';
import { Segmented } from '../../ui/controls.tsx';
import { check, equal, ok } from './check.ts';

const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const now = Date.now();

// Mounts the whole screen over a fake engine whose `remove` answers when the check says so, and whose state still lists
// the row until then: the stale read a refresh makes while the call is in flight.
async function withApp(run: (screen: { root: HTMLElement; hear: (e: AppEvent) => void; server: AppState; ask: HTMLButtonElement }) => Promise<void>, remove: () => Promise<void>) {
  const root = document.createElement('div'); root.dataset.motion = 'none'; document.body.append(root);
  const original = { state: api.state, remove: api.remove, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts };
  const storage = localStorage.getItem('faber.place');
  const server = {
    conversations: [{ id: 'doomed', title: 'Doomed chat', area: 'chat', updatedAt: now }, { id: 'kept', title: 'Kept chat', area: 'chat', updatedAt: now - 1 }],
    groups: [], projects: [], vendors: ['claude'],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    models: [], running: { revision: 0, items: [] }, quotas: [], version: 'test',
    look: { vars: {}, scheme: 'dark', motion: 'none', checks: [], notices: [], effects: { ambient: false, texture: false, glow: false },
      appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } } },
  } as unknown as AppState;
  let hear: ((event: AppEvent) => void) | undefined;
  api.state = async () => structuredClone(server);
  api.remove = remove;
  api.warm = async () => {}; api.routeDraft = async () => {}; api.setClock = async () => {}; api.setShellTexts = async () => {};
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat' }));
  const dispose = render(() => createComponent(App, { initial: server, inbox: { take: (listener) => { hear = listener; } } }), root);
  try {
    await settle();
    const row = root.querySelector('[data-conversation-id="doomed"]');
    ok(row, 'the conversation is listed before it is deleted');
    await run({ root, hear: (e) => hear?.(e), server, ask: row.querySelector<HTMLButtonElement>('.x')! });
  } finally {
    dispose(); root.remove(); Object.assign(api, original);
    if (storage === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', storage);
  }
}

check('optimistic: deleting a conversation removes its row before the engine answers and a stale refresh cannot bring it back', async () => {
  let answer!: () => void;
  const calls: string[] = [];
  await withApp(async ({ root, hear, server, ask }) => {
    ask.click(); await settle(560);
    ask.click(); await settle();
    deepEqualCalls(calls, ['doomed']);
    equal(root.querySelector('[data-conversation-id="doomed"]'), null, 'the row is gone while the call is still pending');
    ok(root.querySelector('[data-conversation-id="kept"]'), 'the other row stays');
    hear({ type: 'list' }); await settle();
    equal(root.querySelector('[data-conversation-id="doomed"]'), null, 'a refresh that still lists the row does not resurrect it');
    server.conversations = server.conversations.filter((c) => c.id !== 'doomed');
    answer(); await settle();
    equal(root.querySelector('[data-conversation-id="doomed"]'), null);
  }, (id?: string) => { calls.push(String(id)); return new Promise<void>((done) => { answer = done; }); });
});

check('optimistic: a refused delete brings the row back where it was and says why', async () => {
  let refuse!: (reason: unknown) => void;
  await withApp(async ({ root, ask }) => {
    ask.click(); await settle(560);
    ask.click(); await settle();
    equal(root.querySelector('[data-conversation-id="doomed"]'), null, 'gone at once');
    refuse('error.chat.saveFailed'); await settle();
    const rows = [...root.querySelectorAll('[data-conversation-id]')].map((el) => el.getAttribute('data-conversation-id'));
    equal(rows.join(), 'doomed,kept', 'the row is back in its place');
    ok(document.querySelector('[role=alert]'), 'the failure is shown');
  }, () => new Promise<void>((_, no) => { refuse = no; }));
});

check('optimistic: a segmented choice shows the pick at once and goes back when the save fails', async () => {
  const root = document.createElement('div'); document.body.append(root);
  let fail!: () => void;
  const [value] = createSignal('a');
  const dispose = render(() => createComponent(Segmented, { id: 's', label: 'Pick', value: value(), options: [['a', 'A'], ['b', 'B']] as [string, string][], onPick: () => new Promise<void>((_, no) => { fail = no; }) }), root);
  try {
    const [a, b] = [...root.querySelectorAll('button')];
    b!.click();
    equal(b!.getAttribute('aria-pressed'), 'true', 'the pick shows before the save answers');
    fail(); await settle();
    equal(a!.getAttribute('aria-pressed'), 'true', 'the old choice is back after a refusal');
    equal(b!.getAttribute('aria-pressed'), 'false');
  } finally { dispose(); root.remove(); }
});

function deepEqualCalls(a: string[], b: string[]) { equal(a.join(), b.join()); }

check('optimistic: a sent message stands in the thread with a reply at work, and the engine\'s own messages take those rows', () => {
  const said = (id: string, role: 'user' | 'assistant', text: string, status: Message['status'] = 'done'): Message => ({ id, role, text, at: 1, status });
  const before: Conversation = { id: 'c', title: 'Chat', area: 'chat', messages: [said('m1', 'user', 'hi'), said('m2', 'assistant', 'hello')] } as Conversation;
  const shown = echoed(before, 'and now?', undefined, 5);
  equal(shown.messages.length, 4, 'the words and a reply at work are added');
  const [mine, reply] = shown.messages.slice(2) as [Message, Message];
  ok(isEcho(mine) && mine.role === 'user' && mine.text === 'and now?', 'the person\'s own words, at once');
  ok(isEcho(reply) && reply.role === 'assistant' && reply.status === 'streaming', 'a reply at work: the composer offers Stop and the thread its working line');
  equal(before.messages.length, 2, 'the conversation the engine gave is not touched');
  // The engine's messages arrive: each takes the echo of its role, in its place, and keeps that row's key.
  const real = overEcho(shown, said('m3', 'user', 'and now?'));
  equal(real.messages.map((m) => m.id).join(), `m1,m2,m3,${reply.id}`);
  equal(rowKey('m3'), mine.id, 'the row is updated, not drawn again');
  equal(rowKey('m1'), 'm1');
  const both = overEcho(real, said('m4', 'assistant', '', 'streaming'));
  equal(both.messages.map((m) => m.id).join(), 'm1,m2,m3,m4');
  equal(overEcho(both, said('m4', 'assistant', 'more', 'streaming')), both, 'a message already held, or with no echo left, changes nothing here');
  // The send is answered before any event came: the snapshot's new messages take the echoes' places, older ones are not added again.
  const snapshot = { ...before, messages: [said('m0', 'user', 'older page'), ...before.messages, said('m3', 'user', 'and now?'), said('m4', 'assistant', '', 'streaming')] } as Conversation;
  equal(settled(echoed(before, 'and now?', undefined), snapshot).messages.map((m) => m.id).join(), 'm1,m2,m3,m4');
  // The engine queued or refused it: nothing answered the echo, so it leaves.
  equal(settled(echoed(before, 'and now?', undefined), before).messages.length, 2);
  equal(settled(echoed(before, 'and now?', undefined), before, before), before, 'and the conversation is the object it was');
  equal(withoutEcho(echoed(before, 'x', undefined)).messages.length, 2);
  equal(withoutEcho(before), before, 'a conversation without an echo stays the same object');
});

check('optimistic: Send shows the draft before admission and restores it on refusal', async () => {
  const original = api.send;
  try {
    await withApp(async ({ root }) => {
      let refuse!: (error: unknown) => void;
      api.send = () => new Promise((_, reject) => { refuse = reject; });
      const field = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
      field.value = 'An immediate message';
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      root.querySelector<HTMLButtonElement>('.composer button.send:not(.stop)')!.click();
      const shown = root.querySelector('[data-send-preview]');
      ok(shown?.textContent?.includes('An immediate message'));
      equal(shown?.querySelector('[role=status]')?.textContent, t('feedback.sending'));
      refuse('error.chat.saveFailed');
      await settle();
      equal(root.querySelector('[data-send-preview]'), null);
      equal(field.value, 'An immediate message');
      ok(root.querySelector('[role=alert]')?.textContent?.trim());
    }, async () => {});
  } finally { api.send = original; }
});

check('optimistic: opening a conversation shows a frame before its snapshot', async () => {
  const original = { open: api.open, send: api.send };
  try {
    await withApp(async ({ root, hear }) => {
      let answer!: (conversation: Awaited<ReturnType<typeof api.open>>) => void;
      api.open = () => new Promise((resolve) => { answer = resolve; });
      root.querySelector<HTMLButtonElement>('[data-conversation-id="kept"] .item')!.click();
      ok(root.querySelector('.thread [role=status]')?.textContent?.includes(t('feedback.openingConversation')));
      const snapshot = { id: 'kept', title: 'Kept chat', area: 'chat', sessions: {}, createdAt: now, updatedAt: now,
        messages: [{ id: 'first', role: 'user', text: 'Saved message', at: now },
          { id: 'reply', role: 'assistant', text: '', status: 'streaming', vendor: 'claude', at: now }] } as const;
      const conversation = { ...snapshot, messages: [...snapshot.messages] };
      answer(conversation);
      await settle();
      ok(root.querySelector('.thread .sent-text')?.textContent?.includes('Saved message'));
      ok(!root.querySelector('.thread')?.textContent?.includes(t('feedback.openingConversation')));
      api.open = async () => conversation;
      let accept!: (id: string) => void;
      api.send = () => new Promise((resolve) => { accept = resolve; });
      const field = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
      field.value = 'Next message';
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      root.querySelector<HTMLButtonElement>('.composer button.send:not(.stop)')!.click();
      ok(root.querySelector('[data-send-preview]')?.textContent?.includes('Next message'));
      hear({ type: 'queue', conversationId: 'kept', queued: [{ id: 'next', text: 'Next message', at: now, choice: { vendor: 'auto' } }] });
      equal(root.querySelector('[data-send-preview]'), null);
      equal([...root.querySelectorAll('.thread [role=status]')].filter((node) => node.textContent === t('queue.asap')).length, 1, 'the row says it, once');
      ok(!root.querySelector('.thread .note[role=status]'), 'no second notice above the queue');
      accept('kept');
      await settle();
      equal(root.querySelectorAll('.you.queued').length, 1);
    }, async () => {});
  } finally { Object.assign(api, original); }
});

check('optimistic: an engine echo replaces the preview exactly once, even with changed spacing', async () => {
  const original = { open: api.open, send: api.send };
  try {
    await withApp(async ({ root, hear }) => {
      const conversation: Conversation = { id: 'kept', title: 'Kept chat', area: 'chat', sessions: {}, createdAt: now, updatedAt: now, messages: [] };
      api.open = async () => conversation;
      root.querySelector<HTMLButtonElement>('[data-conversation-id="kept"] .item')!.click();
      await settle();
      let finish!: (id: string) => void;
      api.send = () => new Promise((resolve) => { finish = resolve; });
      for (const [input, echoed] of [['Same text', 'Same text'], ['Trimmed text  ', 'Trimmed text']]) {
        const field = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
        field.value = input!;
        field.dispatchEvent(new InputEvent('input', { bubbles: true }));
        const count = root.querySelectorAll('.you').length;
        root.querySelector<HTMLButtonElement>('.composer button.send:not(.stop)')!.click();
        // An empty thread shows the preview; one with messages shows dev's echo bubble at once: either way the words are there before the engine answers.
        ok(root.querySelector('[data-send-preview]') || root.querySelectorAll('.you').length === count + 1);
        const message = { id: 'echo-' + count, role: 'user' as const, text: echoed!, at: now };
        conversation.messages.push(message);
        hear({ type: 'message', conversationId: 'kept', message });
        equal(root.querySelector('[data-send-preview]'), null);
        equal(root.querySelectorAll('.you').length, count + 1);
        finish('kept');
        await settle();
      }
    }, async () => {});
  } finally { Object.assign(api, original); }
});

check('optimistic: switching conversations leaves Send available and refuses only the originating draft', async () => {
  const original = { open: api.open, send: api.send };
  try {
    await withApp(async ({ root, hear }) => {
      api.open = async (id) => ({ id, title: id, area: 'chat', sessions: {}, createdAt: now, updatedAt: now,
        messages: [{ id: 'old-' + id, role: 'user', text: 'Earlier message', at: now }] });
      const open = async (id: string) => {
        root.querySelector<HTMLButtonElement>(`[data-conversation-id="${id}"] .item`)!.click();
        await settle();
      };
      const sends = new Map<string, { accept: (id: string) => void; refuse: (error: string) => void }>();
      api.send = (req) => new Promise((accept, refuse) => { sends.set(req.conversationId!, { accept, refuse }); });
      const send = (text: string) => {
        const field = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
        field.value = text;
        field.dispatchEvent(new InputEvent('input', { bubbles: true }));
        const button = root.querySelector<HTMLButtonElement>('.composer button.send:not(.stop)')!;
        ok(!button.disabled, 'this conversation can send');
        button.click();
      };
      await open('kept');
      send('First pending message');
      await open('doomed');
      equal(root.querySelector('[data-send-preview]'), null, 'the other conversation has no preview from the first');
      send('Second pending message');
      equal(sends.size, 2);
      sends.get('kept')!.refuse('error.chat.saveFailed');
      await settle();
      // This thread already had a message, so its words stand as the echo bubble (no preview); the refusal of the other one left them.
      ok(root.querySelector('.thread')?.textContent?.includes('Second pending message'));
      equal(root.querySelector('[data-send-preview]'), null);
      equal(root.querySelector<HTMLTextAreaElement>('.composer textarea')?.value, '');
      await open('kept');
      const restored = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
      equal(restored.value, 'First pending message');
      hear({ type: 'message', conversationId: 'kept', message: { id: 'old-reply', role: 'assistant', text: '', at: now, status: 'error', error: 'error.quotaOut' } });
      equal(restored.value, 'First pending message', 'a later failed reply cannot restore the refused send a second time');
      sends.get('doomed')!.accept('doomed');
      await settle();
    }, async () => {});
  } finally { Object.assign(api, original); }
});
