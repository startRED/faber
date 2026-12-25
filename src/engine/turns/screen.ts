// What the screen hears of the turns: a reply's present form with the stream's beat, and the running list whenever it differs.
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import type { RunningItem, RunningList } from '../../shared/model.ts';
import { shownMessage } from '../conversations/view.ts';
import { conclusionLine, endKind, inOrder, runningItem } from './running.ts';

/** A streaming reply reaches the screen this often at most. */
const BEAT = 33;

/** contract-request: `Turns.needsYou`. */
export interface WithNeedsYou {
  /** Its last reply waits for the person: something of it asks them now, or it ended saying that it needs them. */
  needsYou(conversation: string): boolean;
}
export interface TurnScreen extends WithNeedsYou {
  show(conversation: string, message: string, now?: boolean): void;
  showQueue(conversation: string): void;
  /** Reads the running list again, and tells it when it differs from the last one. */
  refresh(): void;
  running(): RunningList;
}

/** `resumesPlan`: the approved plan of a reply that is done goes on in its own turn. */
export const turnScreen = (s: Services, resumesPlan: (conversation: string) => boolean, soft: <T>(what: string, ask: () => T, otherwise: T) => T): TurnScreen => {
  const waiting = new Map<string, { readonly messages: Set<string>; readonly cancel: () => void }>();
  let items: RunningItem[] = [];
  let revision = 0;

  const itemOf = (c: Read): RunningItem | null => {
    // Most of what is in memory rests: nothing is asked of the other modules for it.
    if (c.messages.at(-1)?.role !== 'assistant') return null;
    const command = c.waitingOn || c.messages.at(-1)?.status === 'streaming' ? null : soft('waitingCommand', () => s.waits.waitingCommand(c.id), null);
    const background = command?.running || c.keepGoing?.waiting?.why === 'command' ? soft('background', () => s.sessions.background(c.id), null) : null;
    return runningItem(c, { resumesPlan: resumesPlan(c.id), command: command ? { why: 'command', until: command.until } : null, background });
  };
  const itemsNow = (): RunningItem[] => {
    const found = [...s.conversations.loaded()].flatMap((c) => itemOf(c) ?? []);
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

  const needsYou = (conversation: string): boolean => {
    const c = s.conversations.get(conversation);
    const last = c?.messages.at(-1);
    if (!c || !last) return false;
    if (itemOf(c)?.state === 'needsYou') return true;
    const over = last.status !== 'streaming' || last.finishedAt !== undefined;
    return over && endKind(c) === 'needsYou' && soft('waitingCommand', () => s.waits.waitingCommand(conversation), null) === null;
  };
  const tell = (conversation: string, id: string): void => {
    const c = s.conversations.get(conversation);
    const message = c?.messages.findLast((m) => m.id === id);
    if (!c || !message) return;
    const shown = shownMessage(message);
    if (message.role === 'assistant' && c.messages.at(-1) === message && needsYou(conversation)) shown.needsYou = true;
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
    needsYou,
    running: () => ({ revision, items }),
  };
};
