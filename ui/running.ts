import { createSignal } from 'solid-js';
import { type Area, errorText, type Message, type Profile, type RunningItem, type RunningList, type RunStateName, type Summary } from './api.ts';
import { lang, t } from './i18n.ts';
import { ageNow } from './foot.ts';
import { en, type Key } from './locales/en.ts';

function knownWaitDeadline(until: number | undefined): until is number {
  return !!until && Number.isFinite(new Date(until).getTime());
}

export function waitNeedsAttention(wait: Summary['waitingOn']): boolean {
  if (!wait) return false;
  if (wait.problem) return wait.problem !== 'reason.wait.stopped' && wait.problem !== 'reason.wait.archived';
  return !knownWaitDeadline(wait.until) || wait.until <= Math.max(Date.now(), ageNow());
}

/** The saved return contract, shared by the sidebar, open thread and child rows. */
export function waitWords(wait: Summary['waitingOn']): string | undefined {
  if (!wait) return undefined;
  const savedNote = wait.note?.trim();
  if (wait.problem) {
    const why = Object.hasOwn(en, wait.problem) ? t(wait.problem as Key) : t('wait.unknownProblem');
    const problem = wait.problem === 'reason.budget.other' ? why : t('wait.blocked', { why });
    return savedNote ? `${savedNote} · ${problem}` : problem;
  }
  const note = savedNote || (wait.ids?.length ? t('run.waitingOn', { n: wait.ids.length }) : t('child.waiting'));
  if (!knownWaitDeadline(wait.until)) {
    return `${note} · ${t('wait.noDeadline')}`;
  }
  const when = new Intl.DateTimeFormat(lang(), { dateStyle: 'short', timeStyle: 'medium' }).format(wait.until);
  return `${note} · ${t(waitNeedsAttention(wait) ? 'wait.overdue' : 'wait.until', { when })}`;
}

// The running list on the screen (docs/design/layout.md, "Running column"). The engine builds and orders the list; the screen
// keeps the newest one it has seen, groups it into blocks and decides when the column opens by itself.

/** The words of a state that needs a second look: the AI never concluded, Faber closed mid-turn, the run is stuck, it failed.
 * Working, waiting, concluded and stopped have their own places (the running list, the done card, the person's own Stop). */
export function stateWords(state: RunStateName | undefined): string | undefined {
  if (state === 'unconcluded') return t('run.unconcluded');
  if (state === 'interrupted') return t('run.interrupted');
  if (state === 'stuck') return t('run.stuckNoResult');
  if (state === 'failed') return t('run.doneFailed');
  return undefined;
}

/** The newer of two lists. The same revision keeps the one already held. */
export function newest(held: RunningList, offered: RunningList): RunningList {
  return offered.revision > held.revision ? offered : held;
}

/** The list the screen shows. The snapshot from `state()` and every `Running` event are offered to it, in whatever order
 * they arrive; an old list never replaces a newer one. */
export function createRunningStore() {
  const [list, setList] = createSignal<RunningList>({ revision: -1, items: [] });
  return { list, offer: (next: RunningList) => setList((held) => newest(held, next)), reset: () => setList({ revision: -1, items: [] }) };
}

export const store = createRunningStore();

export interface Block {
  /** The project id, or `chat` for the conversations of the Chat area. */
  key: string;
  items: RunningItem[];
  /** Its conversations whose run ended while nobody looked: a done card each, after what runs. */
  done: Summary[];
  /** How many of its items wait for the user. */
  needs: number;
}

/** The engine's order, cut into one block per project plus one for Chat. A block keeps the place of its first item; done
 * cards join their project's block, or start one after the rest. */
export function blocksOf(items: RunningItem[], done: Summary[] = []): Block[] {
  const blocks = new Map<string, Block>();
  const of = (area: Area, projectId?: string) => {
    const key = area === 'project' && projectId ? projectId : 'chat';
    const block = blocks.get(key) ?? { key, items: [], done: [], needs: 0 };
    blocks.set(key, block);
    return block;
  };
  for (const item of items) {
    const block = of(item.area, item.projectId);
    block.items.push(item);
    if (item.state === 'needsYou') block.needs++;
  }
  for (const c of done) of(c.area, c.projectId).done.push(c);
  return [...blocks.values()];
}

/** The done cards (task 016): conversations whose last run ended while nobody looked, newest end first. Not one at work again,
 * not one put away, and not the one on screen while the window shows it (the screen tells the engine it was seen). One that
 * still waits for the person (`waiting`, from `needsYouSet`) stays, seen or on screen: the count of "Needs you" opens this list. */
export function doneCards(all: Summary[], items: RunningItem[], onScreen?: string, waiting?: ReadonlySet<string>): Summary[] {
  const busy = new Set(items.filter((i) => !i.settled).map((i) => i.conversationId));
  const waits = (c: Summary) => !!waiting?.has(c.id);
  return all.filter((c) => !c.archived && !busy.has(c.id) && ((c.ended && c.id !== onScreen) || waits(c) || c.followUps?.some((t) => t.ready && !t.sent)))
    .map((c) => c.ended ? c : { ...c, ended: { at: c.updatedAt, kind: waits(c) ? 'needsYou' as const : 'done' as const, workMs: 0 } })
    .sort((a, b) => b.ended!.at - a.ended!.at);
}

/** A row at work that waits between turns (a quota reset, a rest of Keep going, the conversations its agent started): no AI is
 * answering in it right now, yet the work is not over. */
export const isWaiting = (i: RunningItem): boolean => i.state === 'working' && !!(i.waitUntil || i.keepWait || i.waitingOn || i.background);

/** What a reply that ended to wait for its own background work waits for, in plain words: "a command (npm test) and 2 helper agents". */
export function backgroundWords(b: NonNullable<RunningItem['background']>): string {
  const parts = [
    b.commands === 1 ? t('wait.bg.oneCommand', { label: b.label.split('\n')[0]! }) : b.commands ? t('wait.bg.command', { n: b.commands }) : '',
    b.agents ? t('wait.bg.agent', { n: b.agents }) : '',
  ].filter(Boolean);
  return parts.length === 2 ? t('wait.bg.and', { a: parts[0]!, b: parts[1]! }) : (parts[0] ?? '');
}

/** The one line of a wait for background work: "Waiting: a command (npm test), for 12 min". */
export function backgroundLine(b: NonNullable<RunningItem['background']>, at: number): string {
  const e = elapsed(b.since, at);
  return `${t('foot.waits', { what: backgroundWords(b) })}, ${t('foot.since', { time: t(e.key, { n: e.n }) })}`;
}

// A wait word, then only filler: anything else ("failed", a number, "your review") is news and never folds.
const WAIT_WORDS = new Set(['waiting', 'aguardando', 'esperando', 'warte', 'wartend', 'attente', "j'attends", 'attends']);
const FILLER = new Set([
  'still', 'standing', 'by', 'for', 'the', 'a', 'it', 'to', 'finish', 'end', 'command', 'commands', 'tests', 'test', 'build', 'render', 'job', 'run', 'process', 'background',
  'ainda', 'o', 'os', 'as', 'comando', 'comandos', 'testes', 'teste', 'terminar', 'finalizar', 'fim', 'para',
  'aún', 'todavía', 'el', 'los', 'la', 'las', 'pruebas', 'prueba', 'terminar',
  'noch', 'auf', 'den', 'die', 'das', 'befehl', 'befehle', 'ende',
  'toujours', 'encore', 'en', 'de', 'le', 'les', 'commande', 'commandes', 'fin',
]);

/** A reply to a wake that is only a wait word and filler ("Waiting.", "Still waiting for the tests"): no steps, no closing box,
 * no digits, nothing else. It says nothing the waiting line does not, so the thread folds it into that line; any reply with
 * another word is never hidden. */
export function waitOnly(m: Message): boolean {
  if (m.role !== 'assistant' || m.status === 'streaming' || m.tools?.length || m.wrapUp || m.error || m.checks || m.follow || m.halt) return false;
  if (m.permissions?.length || m.parked?.length || m.files?.length) return false;
  const words = m.text.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  return words.length <= 8 && words.some((w) => WAIT_WORDS.has(w)) && words.every((w) => WAIT_WORDS.has(w) || FILLER.has(w));
}

/** The saved wait words in the running column. */
export function waitingOnWords(w: NonNullable<RunningItem['waitingOn']>): string {
  return waitWords(w)!;
}

/** What the screen shows as running: a reply whose agent finished, with only the CLI's turn still closing, is done for the person. The
 * engine keeps its row (an update and the awake lock still wait for the process), so the whole list is for those. */
export const shownRunning = (items: RunningItem[]): RunningItem[] => items.filter((i) => !i.settled);

/** Whether the composer offers Stop: the engine is at work in the conversation and its agent has not finished. Once it has, the
 * composer reads Send, and a message written then waits in the queue like any written while the engine is busy. */
export const stopOffered = (engineBusy: boolean, items: RunningItem[], conversationId?: string): boolean =>
  engineBusy && !items.some((i) => i.conversationId === conversationId && i.settled);

/** The conversations the new-conversation screen offers to pick up: those that wait for the user first, then the latest, at
 * most `limit`. `recent` is every conversation, newest first: it is ordered whole, so a waiting one is found however old it is. */
export function pickUp<T extends { id: string; archived?: boolean }>(all: T[], items: RunningItem[], limit = 4, waiting?: ReadonlySet<string>): T[] {
  // An archived conversation is put away: it is picked up only from search.
  const recent = all.filter((c) => !c.archived);
  const needs = (c: T) => waiting?.has(c.id) ?? items.some((i) => i.conversationId === c.id && i.state === 'needsYou');
  return [...recent.filter(needs), ...recent.filter((c) => !needs(c))].slice(0, limit);
}

const STALE_QUESTION_MS = 7 * 86_400_000;

/** The one rule for "needs you": the conversations that wait for the person. A reply at work is not waiting for them, whatever
 * its saved state says; one with no reply at work is waiting when its run stopped on a question (`state: 'waiting'`), and a
 * question from a helper agent counts for the conversation it was asked in. The sidebar rows and tray, the pills, the home
 * lists and the palette all read this set, so no two of them can say a different number. A saved question nobody touched for
 * more than a week is no longer waiting on anyone: the question stays in its conversation. */
export function needsYouSet(conversations: Summary[], items: RunningItem[], asked: readonly string[] = [], now = Date.now()): Set<string> {
  const ids = new Set(asked);
  for (const item of items) if (item.state === 'needsYou') ids.add(item.conversationId);
  const live = new Set(items.map((i) => i.conversationId));
  for (const c of conversations) if (!c.archived && !live.has(c.id) && c.state === 'waiting' && now - c.updatedAt <= STALE_QUESTION_MS) ids.add(c.id);
  return ids;
}

/** A question is named by its conversation, its turn and its request together: a request id alone repeats (Codex counts
 * from 0 in every server). */
export const askKey = (item: Pick<RunningItem, 'conversationId' | 'turnId'>, requestId: string) => `${item.conversationId}:${item.turnId}:${requestId}`;

export const waitingKeys = (items: RunningItem[]) => items.flatMap((item) => item.permissions.map((p) => askKey(item, p.requestId)));

export const QUIET_MS = 1500;

/** When the column opens by itself: once for each question, and not while the user is typing. */
export function createAutoOpen(quiet = QUIET_MS) {
  const shown = new Set<string>();
  let typed = Number.NEGATIVE_INFINITY;
  return {
    /** The user typed in a text field at `now` (milliseconds). */
    typed(now: number) {
      typed = now;
    },
    /** How long until the typing counts as stopped, 0 when it has. */
    quietIn(now: number) {
      return Math.max(0, typed + quiet - now);
    },
    /** These questions were shown to the user (the column was open, or the user closed it): none of them opens it again. */
    seen(keys: string[]) {
      for (const key of keys) shown.add(key);
    },
    /** `open`: show the column now; every question waiting then counts as shown, so none of them opens it again, even if
     * the user closes the column. Otherwise `retryIn` is how long until it may open (it is waiting for the typing to
     * stop), or undefined when no new question waits. */
    check(keys: string[], now: number): { open: boolean; retryIn?: number } {
      const fresh = keys.filter((key) => !shown.has(key));
      if (fresh.length === 0) return { open: false };
      const wait = typed + quiet - now;
      if (wait > 0) return { open: false, retryIn: wait };
      for (const key of fresh) shown.add(key);
      return { open: true };
    },
  };
}

/** Whether the first run's profile (board F01) may open a pane by itself: `site` is Faber's browser on an app the agent
 * started, `terminal` a project's Terminal tab. Never in Chat only (or no profile, as before F01), never over the Catalog or
 * focus mode, never after the person closed the column in this conversation, never where the column would cover the stage
 * (not docked), and never over a view already shown, except the browser over the Terminal. `wait` is how long the person is
 * still typing or holding the pointer: a number says to ask again then. */
export function paneMayOpen(s: {
  profile?: Profile;
  want: 'site' | 'terminal';
  catalog: boolean;
  focus: boolean;
  closedHere: boolean;
  docked: boolean;
  shown: false | 'terminal' | 'other';
  wait: number;
}): 'now' | 'never' | number {
  if (!s.profile || s.profile === 'chat' || (s.want === 'terminal' && s.profile !== 'tools')) return 'never';
  if (s.catalog || s.focus || s.closedHere || !s.docked) return 'never';
  if (s.shown === 'other' || (s.shown === 'terminal' && s.want === 'terminal')) return 'never';
  return s.wait > 0 ? s.wait : 'now';
}

/** Where the user is: the area, the project of a project conversation, and the conversation. */
export type Place = { area: Area; projectId?: string; groupId?: string; id?: string };

/** The place of a conversation the user opens, from the place they are in. A project conversation sets the project; a chat
 * leaves the last project as it was, so the Projects area comes back to it. Area, project and id go in together. */
export function openPlace(from: Place, c: { id: string; area: Area; projectId?: string }): Place {
  return { area: c.area, projectId: c.area === 'project' ? c.projectId : from.projectId, id: c.id };
}

export const placeOfRunning = (from: Place, item: RunningItem): Place => openPlace(from, { id: item.conversationId, area: item.area, projectId: item.projectId });

/** What an answer that was refused means for its card: a stale question is dropped quietly; anything else is shown by its
 * error key (an undelivered answer keeps the card so the user can try again). */
export function answerOutcome(err: unknown): 'stale' | { problem: string } {
  const key = errorText(err);
  return key === 'error.permission.stale' ? 'stale' : { problem: key };
}

/** How long a turn has been running, as a translation key and a count. */
export function elapsed(since: number, now: number): { key: 'time.seconds' | 'time.minutes' | 'time.hours'; n: number } {
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds < 60) return { key: 'time.seconds', n: seconds };
  return seconds < 3600 ? { key: 'time.minutes', n: Math.floor(seconds / 60) } : { key: 'time.hours', n: Math.floor(seconds / 3600) };
}

/** How long the prompt cache of a reply stays warm: the milliseconds left, or undefined when it is unknown or already cold. */
export function warmLeft(until: number | undefined, now: number): number | undefined {
  return until !== undefined && until > now ? until - now : undefined;
}
