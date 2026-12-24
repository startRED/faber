import type { AppState, ChatGroup, Conversation, Message, Summary } from './api.ts';

/** A change to the lists the sidebar draws, shown before the engine has answered. */
export type Patch = (s: AppState) => AppState;

/** Shows each change at once and puts the lists back when the engine refuses. The patches still waiting are laid over every
 * state read in the meantime (`reapply`), so a refresh that started before the change committed cannot bring a deleted row
 * back or show the old title; a patch is dropped when a read that began after its answer has been applied. */
export function optimistic(get: () => AppState, set: (next: (s: AppState) => AppState) => void, refresh: () => Promise<unknown>) {
  const waiting = new Set<Patch>();
  const reapply: Patch = (s) => [...waiting].reduce((next, patch) => patch(next), s);
  /** `until: 'answer'` for a change the engine's answer replaces whole (a new row with its real id): its patch ends with the call. */
  const run = async <T>(patch: Patch, call: () => Promise<T>, until: 'read' | 'answer' = 'read'): Promise<T> => {
    const { conversations, projects, groups } = get();
    waiting.add(patch);
    set(patch);
    try {
      const result = await call();
      if (until === 'answer') waiting.delete(patch);
      await refresh().catch(() => {});
      return result;
    } catch (err) {
      waiting.delete(patch);
      set((s) => reapply({ ...s, conversations, projects, groups }));
      void refresh().catch(() => {});
      throw err;
    } finally {
      waiting.delete(patch);
    }
  };
  return { run, reapply };
}

const edit = (id: string, fields: Partial<Summary>): Patch => (s) => ({ ...s, conversations: s.conversations.map((c) => c.id === id ? { ...c, ...fields } : c) });
export const pinned = (id: string, on: boolean) => edit(id, { pinnedAt: on ? Date.now() : undefined });
export const archived = (id: string, on: boolean) => edit(id, { archived: on });
export const keptGoing = (id: string, on: boolean) => edit(id, { keepGoing: on });
export const renamed = (id: string, title: string) => edit(id, { title: title.trim() });
export const movedToProject = (id: string, projectId: string) => edit(id, { area: 'project', projectId });
export const withoutConversation = (id: string): Patch => (s) => ({ ...s, conversations: s.conversations.filter((c) => c.id !== id) });
export const withoutProject = (id: string): Patch => (s) => ({
  ...s, projects: s.projects.filter((p) => p.id !== id), conversations: s.conversations.filter((c) => c.projectId !== id),
});
export const projectPaused = (id: string, on: boolean): Patch => (s) => ({ ...s, projects: s.projects.map((p) => p.id === id ? { ...p, paused: on } : p) });
const groups = (change: (list: ChatGroup[]) => ChatGroup[]): Patch => (s) => ({ ...s, groups: change(s.groups ?? []) });
export const movedToGroup = (id: string, groupId?: string) => groups((list) => list.map((g) => {
  const rest = g.conversationIds.filter((c) => c !== id);
  return { ...g, conversationIds: g.id === groupId ? [...rest, id] : rest };
}));
export const withoutGroup = (id: string) => groups((list) => list.filter((g) => g.id !== id));
export const groupNamed = (id: string, name: string) => groups((list) => list.map((g) => g.id === id ? { ...g, name: name.trim() } : g));
export const withGroup = (group: ChatGroup) => groups((list) => [...list, group]);

// A sent message, shown before the engine has it (board 8-27): the person's words and an empty reply at work stand in the
// thread in the frame of the send, so the bubble, the Stop button and the working line do not wait for the first event.
// The engine's own two messages then take their places.
const ECHO = 'echo:';
let echoes = 0;
// The row an engine message took over keeps the echo's key, so the thread updates that row instead of drawing a new one
// (which would play its entrance twice). Two short strings per send, for the life of the page.
const rows = new Map<string, string>();
/** The key of a message's row in the thread: its id, or the echo it replaced. */
export const rowKey = (id: string) => rows.get(id) ?? id;
export const isEcho = (m: Pick<Message, 'id'>) => m.id.startsWith(ECHO);
export const withoutEcho = (c: Conversation): Conversation => (c.messages.some(isEcho) ? { ...c, messages: c.messages.filter((m) => !isEcho(m)) } : c);

/** The conversation with the sent words and a reply at work after its last message. */
export function echoed(c: Conversation, text: string, images: Message['images'], at = Date.now()): Conversation {
  const n = ++echoes;
  const mine: Message = { id: `${ECHO}${n}:user`, role: 'user', text, at, status: 'done', ...(images?.length ? { images } : {}) };
  const reply: Message = { id: `${ECHO}${n}:assistant`, role: 'assistant', text: '', at, status: 'streaming' };
  return { ...c, messages: [...withoutEcho(c).messages, mine, reply] };
}

/** An engine message the screen does not hold yet takes the place of the echo of its role; anything else is left as it is. */
export function overEcho(c: Conversation, m: Message): Conversation {
  const at = c.messages.findIndex((x) => isEcho(x) && x.role === m.role);
  if (at < 0 || c.messages.some((x) => x.id === m.id)) return c;
  rows.set(m.id, c.messages[at]!.id);
  return { ...c, messages: c.messages.map((x, i) => (i === at ? m : x)) };
}

/** The send has been answered: what the engine's snapshot holds after the messages on screen takes the echoes' places, and
 * an echo nothing answered (the engine queued the message, or refused it) leaves: the conversation is then `was`, the
 * very object it was before the echo. */
export function settled(c: Conversation, snapshot?: Conversation, was?: Conversation): Conversation {
  if (!c.messages.some(isEcho)) return c;
  const held = new Set(c.messages.map((m) => m.id));
  const all = snapshot?.messages ?? [];
  let next = c;
  for (const m of all.slice(all.findLastIndex((x) => held.has(x.id)) + 1)) {
    const placed = overEcho(next, m);
    next = placed === next ? { ...next, messages: [...next.messages, m] } : placed;
  }
  const done = withoutEcho(next);
  return was && done.messages.length === was.messages.length && done.messages.every((m, i) => m === was.messages[i]) ? was : done;
}
