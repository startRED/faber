// Requests an agent's conversation made that need the person's yes: each allows one identical retry, for ten minutes.
import { isDeepStrictEqual } from 'node:util';
import type { AgentAsk } from '../shared/host.ts';

/** The requests kept of one conversation, so that one AI never pushes out what the person allowed another, and of all. */
const LIMIT = 20;
const LIMIT_OF_ALL = 200;
const LIFE_MS = 600_000;

/** What the card says the request is about. */
export const askLabel = (command: string): AgentAsk['label'] => {
  if (command === 'wake_wait') return 'wake';
  if (command === 'show_panel') return 'panel';
  if (command.startsWith('tools_') || command.startsWith('setup_')) return 'tools';
  if (command.includes('project')) return 'projects';
  if (command.includes('environment')) return 'environments';
  if (command.startsWith('rewind_')) return 'rewind';
  if (command.includes('settings') || command === 'update_restart') return 'settings';
  return 'organize';
};

interface Entry {
  view: AgentAsk;
  command: string;
  /** Forgotten once the request is over: it may hold private text. */
  args: unknown;
  until: number;
}

export interface AskBook {
  /** Keeps a request and answers its id. */
  record(conversation: string, command: string, args: unknown): string;
  /** The person's answer; false when the request is no longer pending. */
  answer(id: string, allow: boolean): boolean;
  /** Uses up the yes for exactly this command with exactly these arguments. */
  spend(conversation: string, command: string, args: unknown): boolean;
  pending(): AgentAsk[];
  /** For the person alone: with the command and its arguments. */
  pendingDetails(): (AgentAsk & { command: string; args: unknown })[];
  forConversation(conversation: string): AgentAsk[];
}

/** `now` is a clock that never goes back, in milliseconds; `newId` gives eight characters. */
export const askBook = (now: () => number, newId: () => string): AskBook => {
  const entries: Entry[] = [];
  const expire = (): void => {
    const at = now();
    for (const e of entries) {
      if ((e.view.state !== 'pending' && e.view.state !== 'allowed') || at < e.until) continue;
      e.view = { ...e.view, state: 'expired' };
      e.args = null;
    }
  };
  const alive = (): Entry[] => {
    expire();
    return entries;
  };
  return {
    record(conversation, command, args) {
      expire();
      const drop = (at: number): void => void (at >= 0 && entries.splice(at, 1));
      if (entries.filter((e) => e.view.conversation === conversation).length >= LIMIT) drop(entries.findIndex((e) => e.view.conversation === conversation));
      // The oldest that is over, before one that still waits.
      if (entries.length >= LIMIT_OF_ALL) drop(Math.max(0, entries.findIndex(({ view: { state } }) => state !== 'pending' && state !== 'allowed')));
      let id = newId();
      while (entries.some((e) => e.view.id === id)) id = newId();
      entries.push({ view: { id, conversation, label: askLabel(command), state: 'pending' }, command, args: structuredClone(args), until: now() + LIFE_MS });
      return id;
    },
    answer(id, allow) {
      const entry = alive().find((e) => e.view.id === id && e.view.state === 'pending');
      if (!entry) return false;
      entry.view = { ...entry.view, state: allow ? 'allowed' : 'denied' };
      entry.until = now() + LIFE_MS;
      if (!allow) entry.args = null;
      return true;
    },
    spend(conversation, command, args) {
      const entry = alive().find((e) => e.view.state === 'allowed' && e.view.conversation === conversation && e.command === command && isDeepStrictEqual(e.args, args));
      if (!entry) return false;
      entry.view = { ...entry.view, state: 'spent' };
      entry.args = null;
      return true;
    },
    pending: () => alive().flatMap((e) => (e.view.state === 'pending' ? [e.view] : [])),
    pendingDetails: () => alive().flatMap((e) => (e.view.state === 'pending' ? [{ ...e.view, command: e.command, args: e.args }] : [])),
    forConversation: (conversation) => alive().flatMap((e) => (e.view.conversation === conversation && e.view.state !== 'spent' ? [e.view] : [])),
  };
};
