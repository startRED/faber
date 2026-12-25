// The engine side of src/core/follow.ts (R200): a project conversation whose agent opened, queued or pushed a pull request
// follows it. One timer for each followed pull request reads it with gh (a short-lived hidden process), first after 90 s,
// then up to 10 minutes apart while nothing changes; nothing runs for a conversation that follows none. A failure or a
// conflict continues the conversation once for each commit, when nothing runs there and the quota allows it, and otherwise
// needs the person.
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { familyOf, vendorWide } from '../core/budget.ts';
import { FIRST, type Found, type Look, MAX_FAILS, delay, found, kind, start as startFollow, step, urls } from '../core/follow.ts';
import { queueWaits } from '../core/model.ts';
import { command } from '../core/nudge.ts';
import { pickModel } from '../core/router.ts';
import { cloned } from '../shared/codec/codec.ts';
import { Fail } from '../shared/failure.ts';
import type { Follow, FollowState, Message, ToolUse, Vendor, WaitPr, WaitingOn, Wake } from '../shared/model.ts';
import type { GoalsPlus } from './goals.ts';

/** Reads one pull request: `owner/name` and its number. Throws `reason.*` keys. */
export type PrReader = (repo: string, number: number) => Promise<Look>;

/** A window this full leaves the rest of it to the person. */
const NEAR = 0.9;
const WEEK = 7 * 24 * 3_600_000;

interface Watch {
  readonly ticker: number;
  readonly delay: number;
  fails: number;
  /** A push was seen and no reading has shown a new commit since. */
  pushed: boolean;
  cancel(): void;
  /** Its conversation stays in memory while it is followed. */
  release(): void;
}
type Followed = Readonly<Message> & { readonly follow: Follow };

const isOpen = (state: FollowState): boolean => state === 'pending' || state === 'failing' || state === 'conflict';
/** Whether a timer still reads it: an open one, and a green one until it is merged or closed, since a queue run may still turn
 * it red. */
export const watched = (state: FollowState): boolean => isOpen(state) || state === 'passing';
const over = (state: FollowState): boolean => state === 'merged' || state === 'closed';
/** As the first engine wrote it in the keys kept on disk and in what it tells the agent. */
const named = (state: string): string => state.charAt(0).toUpperCase() + state.slice(1);
/** The reply holding the conversation's latest follow, open or not. */
export const followedIn = (c: Read | undefined): Followed | undefined => c?.messages.findLast((m): m is Followed => m.follow !== undefined);

/** Whether a reading answers a declared wait: an end always does, a green result only when newer than the wait's baseline. A
 * wait on conversations returns on their reports instead. */
function answers(wait: WaitingOn, number: number, look: Look): boolean {
  if (wait.ids?.length) return false;
  if (look.state !== 'open') return true;
  if (look.ci.state !== 'passing' || look.conflict) return false;
  const { pr } = wait;
  return pr?.number !== number || pr.head !== look.head || (!pr.pushed && pr.state !== 'passing');
}
/** The errors after which looking again cannot help. */
const HOPELESS = ['reason.remote.ghMissing', 'reason.remote.ghLoggedOut', 'reason.remote.target'];

/** Why Faber may not start a turn of its own there, or null: the subscription the conversation runs on is usable without the
 * person's say, and none of its windows is nearly used up. A "no" goes to the person instead (R92). */
export function spendBlocker(s: Services, conversation: string): string | null {
  const c = s.conversations.get(conversation);
  if (!c) return 'error.conversationGone';
  if (c.projectId !== undefined && s.projects.paused(c.projectId)) return 'reason.project.paused';
  const pick = nextPick(s, c);
  if (!pick) return 'error.noSubscription';
  if (pick.vendor === 'local') return null;
  const why = s.routing.whyNot(pick.vendor, pick.model, false, 'turn');
  if (why === 'error.noSubscription') return why;
  const now = s.clock.now() / 1000;
  const family = pick.model === undefined ? null : familyOf(pick.model);
  // Over 90% in a window of the vendor or of the model's family: the person decides how to spend the rest.
  const tight = s.routing.snap(pick.vendor).windows.some(([name, w]) => w.used > NEAR && w.resetsAt > now && (vendorWide(name) || (family !== null && familyOf(name) === family)));
  return why === null && !tight ? null : 'reason.budget.other';
}
/** The vendor the next turn will use: the one picked by hand, or in Auto the one the conversation runs on. */
function nextPick(s: Services, c: Read): { vendor: Vendor; model?: string | undefined } | null {
  const choice = c.choice ?? { vendor: 'auto' as const };
  const vendors = s.routing.vendors();
  // Auto never stays on a model of this PC (R622): the account that answered before it goes on.
  const last = choice.vendor === 'auto' ? c.messages.findLast((m) => m.role === 'assistant' && m.vendor !== undefined && m.vendor !== 'local') : undefined;
  if (last?.vendor !== undefined && vendors.includes(last.vendor)) {
    const live = s.sessions.live(c.id);
    return { vendor: last.vendor, model: live?.vendor === last.vendor ? live.model : last.model };
  }
  const pick = pickModel(choice, vendors, s.routing.codexModels().find((m) => m.isDefault)?.id ?? null);
  return pick && { vendor: pick.vendor, model: pick.model ?? undefined };
}

export interface Watcher {
  /** A timer reads its pull request. */
  following(conversation: string): boolean;
  /** Reads it now. */
  look(conversation: string): Promise<void>;
  lookLater(conversation: string, ms: number): void;
  /** The followed pull request as last read, for a wait starting now. */
  waitPr(conversation: string): WaitPr | undefined;
  /** A wait was declared: what is being read now started before it, so it is read again. */
  waitStarted(conversation: string): void;
  /** The same for a wait found on the disk at the start. */
  waitRestored(conversation: string): void;
  /** A command of the agent ended well: a pull request it opened or queued is followed from now on, and a push to one already
   * followed brings it back to pending. */
  seen(conversation: string, call: string, output: string): void;
  unfollow(conversation: string): void;
  /** The conversation left: its timer goes too. */
  forget(conversation: string): void;
  /** At start: the project conversations of the past week that still follow an open pull request go on following it. */
  resume(): Promise<void>;
  close(): void;
}

export function watcher(s: Services, reader: PrReader, archiveFinished: (conversation: string) => Promise<void>): Watcher {
  const follows = new Map<string, Watch>();
  let tickers = 0;
  let closing = false;
  const get = (id: string): Read | undefined => s.conversations.get(id);

  const forget = (id: string): void => {
    const watch = follows.get(id);
    follows.delete(id);
    watch?.cancel();
    watch?.release();
  };
  /** Looks again after `ms`; a newer timer replaces this one. */
  const lookLater = (id: string, ms: number): void => {
    if (closing || !get(id)) return;
    const [ticker, before] = [++tickers, follows.get(id)];
    before?.cancel();
    follows.set(id, {
      ticker, delay: ms, fails: before?.fails ?? 0, pushed: before?.pushed ?? false, release: before?.release ?? s.conversations.hold(id),
      cancel: s.clock.after(ms, () => void lookAt(id, ticker)),
    });
  };

  // ---- Where the line is ----

  /** The reply a new line goes under: the running turn's, or the latest one. */
  const latestReply = (id: string): string | undefined => s.turns.current(id)?.reply ?? get(id)?.messages.findLast((m) => m.role === 'assistant')?.id;
  /** Puts the follow under a reply, off the one it was on, and tells the screen about both. */
  const place = (id: string, from: string | undefined, to: string, follow: Follow): void => {
    if (!s.conversations.message(id, to, (m) => void (m.follow = follow))) return;
    if (from !== undefined && from !== to) {
      s.conversations.message(id, from, (m) => void delete m.follow);
      s.turns.show(id, from, true);
    }
    s.turns.show(id, to, true);
  };
  /** Changes it where it is. */
  const amend = (id: string, at: Followed, change: (f: Follow) => void): void => {
    const follow = { ...at.follow };
    change(follow);
    place(id, undefined, at.id, follow);
  };
  const stopAt = (id: string, at: Followed, problem?: string): void =>
    amend(id, at, (f) => {
      f.state = 'stopped';
      delete f.held;
      if (problem !== undefined) f.problem = problem;
    });

  const follow = (id: string, what: Found): void => {
    const reply = latestReply(id);
    if (reply === undefined) return;
    const at = followedIn(get(id));
    if (at && at.follow.repo === what.repo && at.follow.number === what.number) {
      const { problem: _p, held: _h, kept: _k, ...rest } = at.follow;
      place(id, at.id, reply, { ...rest, state: 'pending', since: s.clock.now() });
    } else {
      // Another pull request: the one before stops being followed, and its line says so where it was.
      if (at && isOpen(at.follow.state)) stopAt(id, at);
      place(id, undefined, reply, startFollow(what, s.clock.now()));
    }
    lookLater(id, FIRST);
  };
  const pushed = (id: string): void => {
    const at = followedIn(get(id));
    const reply = latestReply(id);
    if (!at || !watched(at.follow.state) || reply === undefined) return;
    const { kept: _, ...rest } = at.follow;
    place(id, at.id, reply, { ...rest, state: 'pending', since: s.clock.now() });
    lookLater(id, FIRST);
    const watch = follows.get(id);
    if (watch) watch.pushed = true;
  };
  const seen = (id: string, call: string, output: string): void => {
    const c = get(id);
    if (c?.area !== 'project') return;
    const tool = c.messages.flatMap((m) => m.tools ?? []).findLast((t) => t.id === call);
    const line = tool?.ok === true ? command(tool) : null;
    if (line === null) return;
    const what = found(line, output, (number) => shownBefore(c, number));
    if (what?.[1]) follow(id, what[1]);
    else if (what?.[0] === 'pushes') pushed(id);
  };

  // ---- Waits that a pull request answers ----

  const goBack = (id: string, cause: string): void => void s.waits.goBack(id, cause).catch((e: unknown) => s.log(`a wait on a pull request did not go on: ${e instanceof Fail ? e.key : 'unknown'}`));
  /** No reading comes after a merge or close, so a wait declared later returns on it at once, once for each end. */
  const waitOnEnded = (id: string): void => {
    const c = get(id);
    const at = followedIn(c);
    if (!at || !c?.waitingOn || c.waitingOn.ids?.length || !over(at.follow.state)) return;
    const { state, head, number, repo } = at.follow;
    const key = `wait-end-${named(state)}-${head ?? ''}`;
    if (at.follow.woke === key) return;
    s.conversations.message(id, at.id, (m) => void (m.follow = { ...at.follow, woke: key, kept: true }));
    goBack(id, `Pull request #${number} (${repo}) is already ${named(state)}. Read the actual result and continue your saved work.`);
  };
  const waitPr = (id: string): WaitPr | undefined => {
    const f = followedIn(get(id))?.follow;
    return f && { number: f.number, ...(f.head !== undefined && { head: f.head }), state: f.state, ...(follows.get(id)?.pushed && { pushed: true }) };
  };
  /** Marks a reading that answers the wait the conversation declared, and lets it go on. Only the actual reading counts: a
   * following that ended for quiet or for lack of checks is no result. */
  const answerWait = (id: string, f: Follow, look: Look): void => {
    const wait = get(id)?.waitingOn;
    if (!wait || !answers(wait, f.number, look)) return;
    // An end is one event whatever wait sees it; a green result is news only against the wait's own baseline.
    const key = look.state === 'open' ? `wait-${wait.since ?? 0}-${wait.until ?? 0}-Open-${look.head}` : `wait-end-${named(f.state)}-${look.head}`;
    if (f.woke === key) return;
    f.woke = key;
    f.kept = true;
    goBack(id, `Pull request #${f.number} (${f.repo}) is now ${named(look.state)}, checks ${named(look.ci.state)}. Read the actual result and continue your saved work.`);
  };

  // ---- Reading ----

  /** What to read, when it still follows an open pull request (and, for a timer, it is still the current one). */
  const toRead = (id: string, ticker?: number): Follow | null => {
    const watch = follows.get(id);
    if (!watch || closing || (ticker !== undefined && ticker !== watch.ticker)) return null;
    const f = followedIn(get(id))?.follow;
    return f && watched(f.state) ? f : null;
  };
  const failedToRead = (id: string, watch: Watch, key: string): void => {
    watch.fails++;
    if (!HOPELESS.includes(key) && watch.fails < MAX_FAILS) return lookLater(id, delay(watch.delay, false));
    forget(id);
    const at = followedIn(get(id));
    if (at) stopAt(id, at, 'follow.gh');
  };
  const idle = (id: string): boolean => {
    const c = get(id);
    return c !== undefined && !s.turns.current(id) && !queueWaits(c.queued) && c.messages.at(-1)?.status !== 'streaming';
  };
  const read = async (id: string, look: Look): Promise<void> => {
    const [watch, at] = [follows.get(id), followedIn(get(id))];
    if (!watch || !at) return;
    watch.fails = 0;
    const f = cloned(at.follow);
    const [next, changed] = step(f, look, s.clock.now());
    if (f.head !== at.follow.head) watch.pushed = false;
    answerWait(id, f, look);
    // While open, the line sits under the latest reply; a reply since the person was told means they have seen it.
    const to = latestReply(id) ?? at.id;
    if (to !== at.id) delete f.held;
    if (next.kind === 'end') {
      // A reply since the line was placed means someone wrote while gh ran: that conversation goes on (`archiveFinished`).
      if (to !== at.id) f.kept = true;
      forget(id);
      return place(id, at.id, to, f);
    }
    const wakes = next.kind === 'wake' && idle(id);
    const blocked = wakes && spendBlocker(s, id) !== null;
    if (wakes) f.woke = next.key;
    if (blocked) f.held = true;
    place(id, at.id, to, f);
    // One that waits for the agent's own work to end is looked at again soon, and wakes it then if it is still needed.
    lookLater(id, next.kind === 'wake' ? FIRST : delay(watch.delay, changed));
    if (wakes && !blocked) await wake(id, next.text, { why: next.why, pr: f.number, ...(f.failed?.length && { checks: f.failed }) }, next.key);
  };
  /** Continues the conversation, and puts the line under the reply that gives: also a failed one, so the person sees it. */
  const wake = async (id: string, text: string, why: Wake, key: string): Promise<void> => {
    const refusal = await s.turns.sendByItself(id, text, why).then(() => null, keyOf);
    // The day's money for a fix is gone: the reply says so, never only the held line.
    if (refusal === 'reason.goal.cap') (s.goals as GoalsPlus).capped(id);
    // Another pull request may have taken its place meanwhile, or the person stopped following.
    const at = followedIn(get(id));
    if (!at || at.follow.number !== why.pr || at.follow.woke !== key || !watched(at.follow.state)) return;
    place(id, at.id, latestReply(id) ?? at.id, refusal === null ? at.follow : { ...at.follow, held: true });
  };
  const lookAt = async (id: string, ticker?: number): Promise<void> => {
    const [asked, observed] = [toRead(id, ticker), follows.get(id)];
    if (!asked || !observed) return;
    const answer = await reader(asked.repo, asked.number).catch(keyOf);
    // The person may have stopped following, or another pull request taken its place, while gh ran.
    if (toRead(id, observed.ticker)?.number === asked.number) {
      if (typeof answer === 'string') failedToRead(id, observed, answer);
      else await read(id, answer);
    }
    const now = followedIn(get(id))?.follow;
    if (now && over(now.state)) await archiveFinished(id).catch(() => s.log('a conversation whose pull request ended could not be put away'));
  };

  const resumeOne = async (id: string): Promise<void> => {
    const kept = get(id) ?? (await s.store.conversations.read(id))?.conversation;
    const at = followedIn(kept);
    if (!at || !watched(at.follow.state)) return;
    await s.conversations.open(id);
    if (!follows.has(id)) lookLater(id, FIRST);
  };
  return {
    lookLater, forget, waitPr, seen,
    following: (id) => follows.has(id),
    look: (id) => lookAt(id),
    waitStarted(id) {
      const f = followedIn(get(id))?.follow;
      // A new wait makes a reading already under way stale, without needing a push Faber recognized.
      if (f && watched(f.state)) lookLater(id, FIRST);
      waitOnEnded(id);
    },
    waitRestored(id) {
      const [wait, pr] = [get(id)?.waitingOn, waitPr(id)];
      // A wait saved before baselines existed starts from what was read before the restart, never from an old green.
      if (wait && !wait.pr && pr) s.conversations.edit(id, 'waits', (c) => void (c.waitingOn = { ...wait, pr }));
      if (pr && !follows.has(id) && watched(pr.state)) lookLater(id, FIRST);
      waitOnEnded(id);
    },
    unfollow(id) {
      forget(id);
      const at = followedIn(get(id));
      if (at && watched(at.follow.state)) stopAt(id, at);
    },
    async resume() {
      const since = s.clock.now() - WEEK;
      const recent = s.store.conversations.list().filter((row) => row.area === 'project' && row.updatedAt >= since);
      // One that cannot be read says so when the person opens it.
      for (const { id } of recent) if (!closing) await resumeOne(id).catch(() => {});
    },
    close() {
      closing = true;
      for (const id of follows.keys()) forget(id);
    },
  };
}

/** Where a number the agent queued was shown before: `land.mjs` prints only the number, so its address is the one this
 * conversation follows or followed, or one its own `gh pr create` printed. An address any other step showed (a file read, a
 * page) proves nothing. */
function shownBefore(c: Read, number: number): Found | null {
  const opened = (t: ToolUse): boolean => t.ok === true && kind(command(t) ?? '') === 'opens';
  for (const m of c.messages.toReversed()) {
    if (m.follow?.number === number) return { repo: m.follow.repo, number, url: m.follow.url };
    const printed = (m.tools ?? []).filter(opened).flatMap((t) => urls(t.output ?? '')).findLast((f) => f.number === number);
    if (printed) return printed;
  }
  return null;
}
const keyOf = (e: unknown): string => (e instanceof Fail ? e.key : 'reason.remote.unreachable');
