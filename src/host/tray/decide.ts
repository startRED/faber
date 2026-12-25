// What the tray says and when it notifies: plain functions of the running list, the window's focus and the words the screen
// sent. Nothing here touches a window system.

/** contract-request: `RunningItem` of `src/shared/model.ts`, only what the tray reads. */
export type TrayItem = {
  conversationId: string;
  turnId: string;
  title: string;
  state: string;
  permissions: { requestId: string }[];
  stuck?: string[];
  stall?: { kind: string } | null;
  held?: [number, string] | null;
  parked?: { toolUseId: string }[];
  parkedMore?: number;
};
/** The same item as it crosses to the process that draws the tray: ids only, never what a tool was asked to do. */
export type Brief = {
  conversationId: string;
  turnId: string;
  title: string;
  state: string;
  permissions: string[];
  stuck: string[];
  stall: string | null;
  held: [number, string] | null;
  parked: string[];
  parkedMore: number;
};

export function brief(item: TrayItem): Brief {
  return {
    conversationId: item.conversationId,
    turnId: item.turnId,
    title: item.title,
    state: item.state,
    permissions: item.permissions.map((p) => p.requestId),
    stuck: item.stuck ?? [],
    stall: item.stall?.kind ?? null,
    held: item.held ?? null,
    parked: (item.parked ?? []).map((p) => p.toolUseId),
    parkedMore: item.parkedMore ?? 0,
  };
}

/** A text in two forms: `one` for a count of 1 and `other` for any other count, as `Intl.PluralRules` picks in all five
 * languages for counts of 1 and more. */
type Plural = { one: string; other: string };

/** The words the shell shows by itself, which the screen sends whenever the language changes. */
export type ShellTexts = {
  open: string;
  quit: string;
  /** The tooltip while something runs, with `{n}` for the count: "Faber: {n} running". */
  running: Plural;
  /** Added to it while something needs the person, with `{n}`: ", {n} needs you". */
  needsYou: Plural;
  /** The notification, with `{title}` for the conversation. */
  notify: string;
  /** The notification for several requests held back in one turn, with `{title}` and `{n}`. */
  notifyMany: string;
  /** The notification when "keep going" stops by itself, by reason (the last part of `reason.keepGoing.*`). */
  stopped: Record<string, string>;
  quitAsk: string;
  quitKeep: string;
  closedNote: string;
};

const STOPPED: Readonly<Record<string, string>> = {
  asked: '{title}: stopped keeping going to ask you something',
  billed: '{title}: stopped keeping going, {ai} may be billed per use',
  cap: '{title}: stopped keeping going after a long run on its own',
  decision: '{title}: needs a decision from you',
  done: '{title}: kept going until nothing was left',
  failed: '{title}: stopped keeping going after two turns failed',
  goal: '{title}: Faber could not fix this goal by itself',
  pace: '{title}: stopped keeping going so {ai} stays on pace',
  quota: '{title}: stopped keeping going until {ai} has quota again',
  silent: '{title}: stopped keeping going after two turns with nothing new and no conclusion',
  stage: '{title}: done, come and look',
};

/** English, until the screen has said which language it uses. */
export const ENGLISH: ShellTexts = {
  open: 'Open Faber',
  quit: 'Quit Faber',
  running: { one: 'Faber: {n} running', other: 'Faber: {n} running' },
  needsYou: { one: ', {n} needs you', other: ', {n} need you' },
  notify: '{title} needs you',
  notifyMany: '{title}: {n} requests need you',
  stopped: { ...STOPPED },
  quitAsk: 'Work is still running, and it stops if you quit. Quit anyway?',
  quitKeep: 'Keep working',
  closedNote: 'Faber keeps working in the tray',
};

const isText = (value: unknown): value is string => typeof value === 'string';
const isPlural = (value: unknown): value is Plural => isText((value as Plural | null)?.one) && isText((value as Plural | null)?.other);

/** The words as they were sent or kept, in the order they are written; null when they are not that. The first four must be
 * there; the later ones (added by newer versions) fall back to English. */
export function shellTexts(value: unknown): ShellTexts | null {
  if (typeof value !== 'object' || value === null) return null;
  const sent = value as Record<string, unknown>;
  const { open, quit, running, needsYou, notify } = sent;
  if (!isText(open) || !isText(quit) || !isPlural(running) || !isPlural(needsYou) || !isText(notify)) return null;
  const later = (name: 'notifyMany' | 'quitAsk' | 'quitKeep' | 'closedNote') => (sent[name] === undefined ? ENGLISH[name] : sent[name]);
  const [notifyMany, quitAsk, quitKeep, closedNote] = [later('notifyMany'), later('quitAsk'), later('quitKeep'), later('closedNote')];
  const stopped = sent.stopped === undefined ? { ...STOPPED } : sent.stopped;
  if (!isText(notifyMany) || !isText(quitAsk) || !isText(quitKeep) || !isText(closedNote)) return null;
  if (typeof stopped !== 'object' || stopped === null || !Object.values(stopped).every(isText)) return null;
  const sorted = Object.fromEntries(Object.entries(stopped as Record<string, string>).sort(([a], [b]) => (a < b ? -1 : 1)));
  return {
    open, quit, running: { one: running.one, other: running.other }, needsYou: { one: needsYou.one, other: needsYou.other },
    notify, notifyMany, stopped: sorted, quitAsk, quitKeep, closedNote,
  };
}

const fill = (template: string, name: string, value: string) => template.replaceAll(`{${name}}`, () => value);
const pick = (plural: Plural, n: number) => (n === 1 ? plural.one : plural.other);
const named = (title: string) => title || 'Faber';

/** What the tray reports: every item of the running list, and those that wait for the person. */
export type Counts = { running: number; needsYou: number };

export function counts(items: readonly Brief[]): Counts {
  return { running: items.length, needsYou: items.filter((item) => item.state === 'needsYou').length };
}

/** "Faber" when nothing runs. Otherwise the count, and the words "needs you" when something does: amber never stands for a
 * number alone [tokens]. */
export function tooltip(texts: ShellTexts, c: Counts): string {
  if (c.running === 0 && c.needsYou === 0) return 'Faber';
  const waiting = c.needsYou > 0 ? fill(pick(texts.needsYou, c.needsYou), 'n', String(c.needsYou)) : '';
  return fill(pick(texts.running, c.running), 'n', String(c.running)) + waiting;
}

export type Attention = 'normal' | 'soundOnly' | 'silent';
export type Delivery = { toast: boolean; sound: boolean };
export type Rect = { left: number; top: number; right: number; bottom: number };
/** The window in front: Faber's own or not, and whether it covers its whole monitor. */
export type Foreground = { own: boolean; covers: boolean };

/** Windows' states as shellapi.h numbers them; an unknown one never permits a toast. */
export function windowsAttention(state: number | null, fullScreen: boolean): Attention {
  // Not present, and quiet time (the first hour after an upgrade, not "do not disturb").
  if (state === 1 || state === 6) return 'silent';
  return state === 5 && !fullScreen ? 'normal' : 'soundOnly';
}

/** Whether `window` covers the whole of `monitor`, borders and all. */
export function coversMonitor(window: Rect, monitor: Rect): boolean {
  return (
    monitor.left < monitor.right && monitor.top < monitor.bottom &&
    window.left <= monitor.left && window.top <= monitor.top && window.right >= monitor.right && window.bottom >= monitor.bottom
  );
}

/** Whether a game or another full-screen app is in front, so the screen goes quiet (R191). Windows names a full-screen,
 * Direct3D, presentation or store app (2, 3, 4, 7); a borderless game shows only as another process's window that covers its
 * monitor. Faber's own window is never one, and neither is a locked screen or an unknown state. */
export function gameInFront(state: number | null, foreground: Foreground | null): boolean {
  if (foreground?.own) return false;
  if (foreground?.covers && state === 5) return true;
  return state === 2 || state === 3 || state === 4 || state === 7;
}

export function delivery(focused: boolean, attention: Attention, settings: { notifications?: boolean; notificationSound?: boolean }): Delivery {
  const active = !focused && attention !== 'silent';
  return {
    toast: active && attention === 'normal' && settings.notifications !== false,
    sound: active && settings.notificationSound !== false,
  };
}

/** A conversation that needs the person, for one notification. The title is empty until it has one. */
export type Notice = { conversationId: string; title: string };
/** A turn that had requests held back for want of an answer: how many. */
export type ParkedNotice = Notice & { n: number };
export type Update = { counts: Counts; notices: Notice[]; parkedNotices: ParkedNotice[] };

/** A notice about held-back requests waits this long after the last one (seconds). */
const PARKED_COOLDOWN = 60;

export interface Watch {
  /** Null for a list that is not newer than the last one taken in. A question the person could already see (the window was
   * focused when it came) is never notified later, and a question never notifies twice. */
  take(revision: number, items: readonly Brief[], focused: boolean, now?: number): Update | null;
  /** How many turns the held-back counts are kept for. */
  remembered(): number;
}

export function createWatch(): Watch {
  let last: number | null = null;
  let lastParked: number | null = null;
  // One small key per question, never pruned: a reused request id is told apart by its turn.
  const seen = new Set<string>();
  // How many requests beyond the kept ones were already counted for a turn.
  let moreSeen = new Map<string, number>();
  const fresh = (...key: string[]) => {
    const id = JSON.stringify(key);
    return !seen.has(id) && !!seen.add(id);
  };
  return {
    take(revision, items, focused, now = Date.now() / 1000) {
      if (last !== null && revision <= last) return null;
      last = revision;
      const notices: Notice[] = [];
      const parkedNotices: ParkedNotice[] = [];
      for (const item of items) {
        const { conversationId, turnId, title } = item;
        const told = [
          ...item.permissions.map((id) => fresh(conversationId, turnId, id)),
          // A subagent, or the agent itself, that seems stuck: once per turn, even if it gets going and stops again.
          ...item.stuck.map((call) => fresh(conversationId, turnId, `stuck:${call}`)),
          item.stall !== null && fresh(conversationId, turnId, `stall:${item.stall}`),
          // A followed pull request whose checks failed while the quota was tight (R200): once per commit.
          item.held !== null && fresh(conversationId, `pr:${item.held[0]}`, item.held[1]),
        ].filter(Boolean).length;
        if (!focused) for (let i = 0; i < told; i++) notices.push({ conversationId, title });
        // Requests the CLI denied for want of anyone to answer them (R92): a turn is one notice however many it had, and a
        // notice waits out the cooldown. The tray number still counts them all.
        const turn = JSON.stringify([conversationId, turnId]);
        const kept = item.parked.filter((id) => fresh(conversationId, turnId, id)).length;
        // The highest count told so far: "Got it" hides the count, and a later denial must not tell the earlier ones again.
        const counted = moreSeen.get(turn) ?? 0;
        moreSeen.set(turn, Math.max(counted, item.parkedMore));
        const n = kept + Math.max(0, item.parkedMore - counted);
        if (n > 0 && !focused && (lastParked === null || now - lastParked >= PARKED_COOLDOWN)) {
          lastParked = now;
          parkedNotices.push({ conversationId, title, n });
        }
      }
      const live = new Set(items.map((item) => JSON.stringify([item.conversationId, item.turnId])));
      moreSeen = new Map([...moreSeen].filter(([turn]) => live.has(turn)));
      return { counts: counts(items), notices, parkedNotices };
    },
    remembered: () => moreSeen.size,
  };
}

export function noticeText(texts: ShellTexts, title: string): string {
  return fill(texts.notify, 'title', named(title));
}

export function parkedNoticeText(texts: ShellTexts, title: string, n: number): string {
  return n <= 1 ? noticeText(texts, title) : fill(fill(texts.notifyMany, 'title', named(title)), 'n', String(n));
}

const AI_NAMES: Readonly<Record<string, string>> = { claude: 'Claude', codex: 'Codex', gemini: 'Antigravity' };

/** The notification when "keep going" stopped by itself (R199), in the words the screen sent, English when it sent none. */
export function stoppedText(texts: ShellTexts, title: string, why: string, ai: string | null): string {
  // A standing goal that needs the person tells through the same notice.
  const reason = why.startsWith('reason.keepGoing.') ? why.slice('reason.keepGoing.'.length) : why === 'reason.goal.needsYou' ? 'goal' : why;
  const word = (words: Readonly<Record<string, string>>) => (Object.hasOwn(words, reason) ? words[reason] : undefined);
  const template = word(texts.stopped) ?? word(STOPPED) ?? texts.notify;
  // The model on this PC has no plan to stop at.
  return fill(fill(template, 'title', named(title)), 'ai', (ai !== null && AI_NAMES[ai]) || 'AI');
}

/** One notification, worded, and the conversation a click on it opens. */
export type Spoken = { text: string; conversationId: string | null };

export function spoken(texts: ShellTexts, update: Update): Spoken[] {
  return [
    ...update.notices.map(({ conversationId, title }) => ({ text: noticeText(texts, title), conversationId })),
    ...update.parkedNotices.map(({ conversationId, title, n }) => ({ text: parkedNoticeText(texts, title, n), conversationId })),
  ];
}

/** "Keep going" that stopped by itself in a conversation (R199); the id is empty when it belongs to none. */
export type Halted = { conversationId: string; title: string; why: string; ai: string | null };

export function haltedNotice(texts: ShellTexts, { conversationId, title, why, ai }: Halted): Spoken {
  return { text: stoppedText(texts, title, why, ai), conversationId: conversationId || null };
}
