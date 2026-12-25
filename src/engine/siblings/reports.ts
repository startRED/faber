// How the one that started a conversation hears that it stopped working: its report goes there by itself, so nobody waits or
// polls. A report is owed until it is in the lead's queue or conversation, on the disk: a full queue, a hold or a close of
// Faber only delays it, and its id keeps it from going twice.
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { said } from '../../core/model.ts';
import { recordLine } from '../../core/results.ts';
import { finished, finishedMany } from '../../drivers/sibling.ts';
import { Fail } from '../../shared/failure.ts';
import type { Conversation, Message } from '../../shared/model.ts';
import { RESUME_WAIT } from '../install_gate.ts';
import { editWorkerStep, liveState } from '../plans/members.ts';
import { type Report, reportHolds } from '../report_hold.ts';
import { strongerOf } from '../stronger.ts';
import { MAX_QUEUED, nextQueued } from '../turns/queue.ts';
import { conclusionLine } from '../turns/running.ts';
import { delivered, lastReply, reportIdOf, reportsAgain } from './rules.ts';

// contract-request: `Goals.capped(conversation)`: its latest reply says that the day's money is why nothing goes on.
type Capped = { capped?(conversation: string): void };
// contract-request: `later` on `Turns.sendByItself`: it waits in the queue until `drain`.
type Sends = { sendByItself(...said: [...Required<Parameters<Services['turns']['sendByItself']>>, later: boolean]): Promise<void> };
type Written = Omit<Report, 'lead'>;
/** What passes by itself or with the person: the report stays owed. */
const DISK: readonly string[] = ['error.chat.saveFailed', 'error.chat.saveFull'];
const LATER: readonly string[] = ['error.queueFull', 'reason.project.paused', ...DISK];
/** How long after the disk refused a report it is tried again. */
const DISK_AGAIN = 60_000;
const wordsOf = (e: unknown): string => (e instanceof Fail ? `${e.key} ${e.detail ?? ''}` : e instanceof Error ? (e.stack ?? e.message) : 'unknown');

export const reports = (s: Services) => {
  const stronger = strongerOf(s);
  /** What each lead has still to hear, by the conversations that stopped. */
  const owed = new Map<string, Set<string>>();
  /** The last report of each conversation that its lead has. */
  const told = new Map<string, string>();
  /** Reports on their way: whoever finds one here has nothing to send. */
  const going = new Set<string>();
  /** One end of a conversation is told at a time. */
  const lines = new Map<string, Promise<void>>();
  const flushed = new Map<string, Report[]>();
  /** Leads whose reports wait for the disk. */
  const waitingDisk = new Set<string>();
  let quiet: ReadonlyMap<string, readonly string[]> = new Map();
  /** As Faber opens, what is owed only takes its place in the queue: the person sees it, and no reply starts. */
  let opening = false;
  /** The accounts were read: a report left waiting may start a reply. */
  let ready = false;
  let closing = false;

  const get = (id: string): Read | undefined => s.conversations.get(id);
  const open = (id: string): Promise<Read | undefined> => s.conversations.open(id).catch(() => undefined);
  const lost = (e: unknown): void => s.log(`a report went wrong: ${wordsOf(e)}`);
  const owe = (lead: string, child: string): void => void owed.set(lead, (owed.get(lead) ?? new Set()).add(child));
  /** False when it was marked already. */
  const mark = (child: string): boolean => get(child)?.pendingParentReport !== true && s.conversations.edit(child, 'siblings', (c) => void (c.pendingParentReport = true));
  const unmark = (child: string): void => void (get(child)?.pendingParentReport && s.conversations.edit(child, 'siblings', (c) => delete c.pendingParentReport));

  /** What its lead is told now; null while it still works, or will be told later by itself. */
  const write = async (id: string): Promise<Written | null> => {
    const c = get(id);
    if (!c || c.keepGoing || c.compacting || reportsAgain(s, c)) return null;
    const now = liveState(s, c);
    const reply = lastReply(c);
    // Faber's own stop of a silent reply is not the person's.
    const state = now === 'stopped' && !c.stopped && reply?.error !== undefined ? 'failed' : now;
    const last = conclusionLine(c) ?? `No confirmed conclusion. Latest output: ${reply ? said(reply as Message) : ''}`;
    // The exact reason travels even after delivered work.
    const words = reply?.error === undefined ? last : `${last}\nFailure reason: ${reply.error}`;
    const [title, record, reportId] = [c.title, recordLine(c as Conversation), reportIdOf(c)];
    const rung = await stronger.emptyEnd(id, now);
    const lead = c.startedBy;
    // Stopped working: the plan's step waits for its work to be joined. One that waits for an answer is not done yet.
    if (state !== 'waiting' && !s.turns.current(id) && lead !== undefined && (await open(lead))) {
      editWorkerStep(s, lead, id, (step) => void (step.worker && (step.worker = { ...step.worker, joining: true })));
    }
    const facts = [record, rung].filter((line) => line !== null && line !== '').join(' ');
    return { child: id, state, id: reportId, text: finished(title, id, state, words, facts === '' ? null : facts) };
  };

  /** The lead has it: what it waited for is over, and nothing is owed. */
  const over = async (child: string, lead: string, report: string): Promise<void> => {
    if (get(child)?.startedBy === lead) told.set(child, report);
    const wait = get(lead)?.waitingOn;
    if (wait?.ids?.includes(child)) {
      // contract-request: `Waits` should end it. A turn that starts does; here the lead is stopped, or its queue waits.
      s.conversations.edit(lead, 'waits', (c) => delete c.waitingOn);
      try {
        await s.conversations.saved(lead);
      } catch {
        s.conversations.edit(lead, 'waits', (c) => void (c.waitingOn ??= wait));
        return owe(lead, child);
      }
      s.news.say('listed', { conversation: lead });
    }
    if (get(child)?.startedBy === lead) unmark(child);
    const left = owed.get(lead);
    if (left?.delete(child) && left.size === 0) owed.delete(lead);
  };
  const onDisk = async (lead: string): Promise<boolean> => s.conversations.saved(lead).then(() => true, () => false);

  const againLater = (lead: string): void => {
    if (closing || waitingDisk.has(lead)) return;
    waitingDisk.add(lead);
    s.clock.after(DISK_AGAIN, () => {
      waitingDisk.delete(lead);
      // One that is in the queue already, for a turn the disk refused, only has to go out.
      refill(lead).then(retry).catch(lost);
    });
  };

  /** Queues or sends them as one turn: the lead reads them all at once. */
  const send = async (lead: string, all: readonly Written[]): Promise<void> => {
    const p = get(lead);
    const fresh = all.filter(({ id }) => !going.has(id + lead) && p && !delivered(p, id));
    const [first, ...rest] = fresh;
    if (!first) return;
    // Owed on the disk before it goes: Faber may close while the lead's turn is being made.
    const marked = fresh.filter(({ child }) => get(child)?.startedBy === lead && mark(child));
    const wait = (): void => fresh.forEach(({ child }) => owe(lead, child));
    if ((p?.queued?.length ?? 0) >= MAX_QUEUED) return wait();
    for (const { id } of fresh) going.add(id + lead);
    try {
      const text = rest.length === 0 ? first.text : finishedMany(first.text, false, rest.map((r) => r.text));
      await (s.turns as Sends).sendByItself(lead, text, { why: 'wake.childDone', ...(rest.length === 0 ? {} : { ids: rest.map((r) => r.id) }) }, first.id, opening);
    } catch (e) {
      const key = e instanceof Fail ? e.key : '';
      if (LATER.includes(key)) {
        wait();
        if (DISK.includes(key)) againLater(lead);
      } else if (!closing) {
        // Nobody sends it again. One the day's money refuses is not lost without a word.
        if (key === 'reason.goal.cap') (s.goals as Capped).capped?.(lead);
        else lost(e);
        const now = get(lead);
        for (const { child, id } of marked) if (!now || !delivered(now, id)) unmark(child);
      }
    } finally {
      for (const { id } of fresh) going.delete(id + lead);
    }
    const now = get(lead);
    const here = fresh.filter(({ id }) => now && delivered(now, id));
    if (here.length === 0 || !(await onDisk(lead))) return;
    for (const { child, id } of here) await over(child, lead, id);
  };
  const holds = reportHolds(s, {
    send: (report) => void flushed.set(report.lead, [...(flushed.get(report.lead) ?? []), report]),
    sent(lead) {
      const all = flushed.get(lead) ?? [];
      flushed.delete(lead);
      send(lead, all).catch(lost);
    },
    owe: (child) => void mark(child),
    stateOf(child) {
      const c = get(child);
      return c ? liveState(s, c) : 'concluded';
    },
  });

  /** Whether the lead still has to be sent it. */
  const needs = async (lead: string, { child, id }: Written): Promise<boolean> => {
    const p = await open(lead);
    if ((get(child)?.startedBy === lead && told.get(child) === id) || !p || p.archivedAt !== undefined) {
      await over(child, lead, id);
      return false;
    }
    if (!delivered(p, id)) return true;
    if (await onDisk(lead)) await over(child, lead, id);
    else {
      owe(lead, child);
      againLater(lead);
    }
    return false;
  };
  /** The one that started it, and any above that waits for this very conversation. */
  const hearersOf = async (id: string): Promise<string[]> => {
    const first = get(id)?.startedBy;
    if (first === undefined) return [];
    const all = [first];
    const seen = new Set<string>();
    for (let at = first; !seen.has(at); ) {
      seen.add(at);
      const next = (await open(at))?.startedBy;
      if (next === undefined) break;
      if ((await open(next))?.waitingOn?.ids?.includes(id)) all.push(next);
      at = next;
    }
    return all;
  };
  const tell = async (id: string): Promise<void> => {
    if (closing || get(id)?.startedBy === undefined) return;
    const report = await write(id);
    if (!report) return;
    for (const lead of await hearersOf(id)) {
      if (!(await needs(lead, report))) continue;
      if (get(id)?.startedBy === lead && holds.hold({ ...report, lead })) continue;
      await send(lead, [report]);
    }
  };
  const report = (id: string): void => {
    if (get(id)?.startedBy === undefined) return;
    const mine = (lines.get(id) ?? Promise.resolve()).then(() => tell(id)).catch(lost);
    lines.set(id, mine);
    void mine.then(() => void (lines.get(id) === mine && lines.delete(id)));
  };

  /** What the lead is owed goes out together, once its queue has room. */
  const refill = async (lead: string): Promise<void> => {
    const children = owed.get(lead);
    if (closing || !children) return;
    const p = await open(lead);
    if (!p || (p.queued?.length ?? 0) >= MAX_QUEUED || owed.get(lead) !== children) return;
    owed.delete(lead);
    const all: Written[] = [];
    for (const child of children) {
      const c = await open(child);
      if (!c) continue;
      const written = await write(child);
      if (written && (await needs(lead, written))) all.push(written);
      // At work again: the end of that turn tells it.
      else if (!written && c.startedBy !== lead) owe(lead, child);
    }
    await send(lead, all);
  };

  /** A reply the last close or a crash cut off never reaches its end: its report is owed from the start. */
  const owes = async (id: string, head: Conversation): Promise<boolean> => {
    if (head.pendingParentReport) return true;
    const last = (await s.store.conversations.page(id, -1, 1))?.messages[0];
    return last?.role === 'assistant' && last.status === 'streaming';
  };
  // contract-request: `childOnStart` and `startScan` on the store's conversations, which it already answers from its index: here
  // the record of each conversation an agent started is read.
  const readTeams = async (): Promise<void> => {
    const teams = new Map<string, { woken: boolean; readonly members: string[] }>();
    const rows = s.store.conversations.list();
    for (const row of rows) {
      if (row.startedBy === undefined) continue;
      const team = teams.get(row.startedBy) ?? { woken: false, members: [] };
      teams.set(row.startedBy, team);
      team.members.push(row.id);
      const head = await s.store.conversations.head(row.id).catch(() => null);
      if (!head) continue;
      const pending = await owes(row.id, head).catch(() => false);
      if (pending) owe(row.startedBy, row.id);
      team.woken ||= pending || head.keepGoing !== undefined || (head.queued?.length ?? 0) > 0;
    }
    quiet = new Map([...teams].flatMap(([lead, { woken, members }]) => (woken ? [] : [[lead, members] as const])));
    for (const row of rows) {
      if (!row.waitingOn) continue;
      const lead = await open(row.id);
      for (const id of lead?.waitingOn?.ids ?? []) {
        const child = await open(id);
        if (child && !child.keepGoing && !reportsAgain(s, child)) owe(row.id, id);
      }
    }
  };

  /** A report that a refused start left waiting goes out: only where one is next, so nothing the person queued goes by itself. */
  const retry = (): void => {
    if (closing || !ready) return;
    for (const c of [...s.conversations.loaded()]) if (c.queued?.[nextQueued(c)]?.wake?.why === 'wake.childDone') s.turns.drain(c.id);
  };
  const freed = ({ conversation }: { readonly conversation: string }): void => {
    if (owed.has(conversation)) refill(conversation).catch(lost);
  };
  s.news.on('turnStarted', freed);
  s.news.on('queueChanged', freed);
  s.news.on('turnEnded', freed);
  s.news.on('clis', retry);
  s.news.on('held', ({ on }) => void (on || retry()));
  s.news.on('gone', ({ conversation }) => {
    holds.forget(conversation);
    told.delete(conversation);
  });

  return {
    report,
    flush: holds.flush,
    quietTeams: (): ReadonlyMap<string, readonly string[]> => quiet,
    async start(): Promise<void> {
      await readTeams();
      opening = true;
      for (const lead of [...owed.keys()]) await refill(lead).catch(lost);
      opening = false;
      // Before the work the close cut goes on, and after the accounts were read.
      s.clock.after(RESUME_WAIT - 1000, () => {
        ready = true;
        retry();
      });
    },
    /** What works now is cut off with Faber: it owes its report, unless "Keep going" brings it back by itself. */
    async stop(): Promise<void> {
      closing = true;
      for (const c of s.conversations.loaded()) {
        if (c.startedBy !== undefined && !c.keepGoing && !c.stopped && c.messages.at(-1)?.status === 'streaming') mark(c.id);
        holds.forget(c.id);
      }
    },
  };
};
export type Reports = ReturnType<typeof reports>;
