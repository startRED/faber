// What the screen hears of the turns: a reply's present form with the stream's beat, and the running list whenever it differs.
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import type { RunningItem } from '../../shared/model.ts';
import { shownMessage } from '../conversations/view.ts';
import { conclusionLine, endKind, inOrder, runningItem } from './running.ts';

/** A streaming reply reaches the screen this often at most. */
const BEAT = 33;

export interface TurnScreen {
  show(conversation: string, message: string, now?: boolean): void;
  showQueue(conversation: string): void;
  /** Reads the running list again, and tells it when it differs from the last one. */
  refresh(): void;
  running(): readonly RunningItem[];
  revision(): number;
}

/** `resumesPlan`: the approved plan of a reply that is done goes on in its own turn. */
export const turnScreen = (s: Services, resumesPlan: (conversation: string) => boolean, soft: <T>(what: string, ask: () => T, otherwise: T) => T): TurnScreen => {
  const waiting = new Map<string, { readonly messages: Set<string>; readonly cancel: () => void }>();
  let items: readonly RunningItem[] = [];
  let revision = 0;

  const itemsNow = (): RunningItem[] => {
    const found: RunningItem[] = [];
    for (const c of s.conversations.loaded()) {
      // Most of what is in memory rests: nothing is asked of the other modules for it.
      if (c.messages.at(-1)?.role !== 'assistant') continue;
      const command = c.waitingOn || c.messages.at(-1)?.status === 'streaming' ? null : soft('waitingCommand', () => s.waits.waitingCommand(c.id), null);
      const background = command?.running || c.keepGoing?.waiting?.why === 'command' ? soft('background', () => s.sessions.background(c.id), null) : null;
      const item = runningItem(c, { resumesPlan: resumesPlan(c.id), command: command ? { why: 'command', until: 0, timerId: 0 } : null, background });
      if (item) found.push(item);
    }
    return found.length < 2 ? found : inOrder(found, s.store.projects.now().map((p) => p.id));
  };
  /** One that left the list ended its run; one back at work starts a new run and loses its old mark. */
  const markEnded = (before: readonly RunningItem[], after: readonly RunningItem[]): void => {
    const listed = new Set(after.map((i) => i.conversationId));
    for (const old of before) {
      const { conversationId: id } = old;
      const c = listed.has(id) ? undefined : s.conversations.get(id);
      // The person's own Stop: they were there.
      const kind = c && !c.stopped ? endKind(c) : null;
      if (!c || kind === null) continue;
      const at = s.clock.now();
      const line = conclusionLine(c);
      const since = old.keepProgress?.since || old.since;
      s.conversations.edit(id, 'turns', (r) => void (r.ended = { at, kind, workMs: Math.max(0, at - since), ...(line === null ? {} : { line }) }));
      s.news.say('listed', { conversation: id });
    }
    for (const { conversationId: id, settled } of after) {
      if (settled || !s.conversations.get(id)?.ended) continue;
      s.conversations.edit(id, 'turns', (r) => delete r.ended);
      s.news.say('listed', { conversation: id });
    }
  };
  const refresh = (): void => {
    const now = itemsNow();
    if (isDeepStrictEqual(now, items)) return;
    const before = items;
    items = now;
    revision++;
    s.tell({ type: 'running', revision, items: now });
    const moved = [...new Set([...before, ...now].map((i) => i.conversationId))];
    markEnded(before, now);
    s.news.say('running', { items: now, moved });
  };

  const tell = (conversation: string, id: string): void => {
    const c = s.conversations.get(conversation);
    const message = c?.messages.findLast((m) => m.id === id);
    if (!c || !message) return;
    const shown = shownMessage(message);
    if (message.role === 'assistant' && c.messages.at(-1) === message && items.some((i) => i.conversationId === conversation && i.state === 'needsYou')) shown.needsYou = true;
    s.tell({ type: 'message', conversationId: conversation, message: shown });
  };
  const flush = (conversation: string): void => {
    const due = waiting.get(conversation);
    if (!due) return;
    waiting.delete(conversation);
    due.cancel();
    refresh();
    for (const id of due.messages) tell(conversation, id);
  };
  return {
    show(conversation, message, now = false) {
      const due = waiting.get(conversation) ?? { messages: new Set<string>(), cancel: s.clock.after(BEAT, () => flush(conversation)) };
      waiting.set(conversation, due);
      due.messages.add(message);
      if (now) flush(conversation);
    },
    showQueue(conversation) {
      refresh();
      const c = s.conversations.get(conversation);
      if (c) s.tell({ type: 'queue', conversationId: conversation, queued: structuredClone(c.queued ?? []) });
    },
    refresh,
    running: () => items,
    revision: () => revision,
  };
};
