// A helper at work: what its session says goes under the lead's call, nobody answers its cards, and its last words go back as the
// call's result, once. However it ends, the lead hears of it: in its turn, or as a message of its own when that turn is over.
import { type DoneEvent, type EngineEvent, TOOL_OUTPUT_CHARS } from '../../contract/driver.ts';
import { apiPriceForPrompt } from '../../core/usage.ts';
import { because, fromPerson, NO_ANSWER, leftNotes, report, shortReport, toldNote } from '../../drivers/helper.ts';
import { resolveLanguage, systemLanguages } from '../../projects/guide.ts';
import { charCount, takeChars } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import { unlessMissing } from '../not_ported.ts';
import { withLanguageNote } from '../reply_language.ts';
import { COMMAND_GRACE, COMMAND_OWN } from '../waits/next.ts';
import { commandsOf, type Crew, type Ending, type Held, keyOf, later, type Run, stands, STOP_GRACE, TAKEN_WITHIN, WRAP_UP_NOTE } from './run.ts';
import type { Team } from './team.ts';

const OWN_TURN = 'A background command you started has ended. Read its result and go on with the task.';
const RECOVERY =
  '\n\nFor interrupted edits, inspect the same folder before recovery. If available, use conversation with action workspace for the current project copy and observed work. Confirm writer exit separately. Describe work as running only when there is current evidence.';
const NOT_READ = '\n\nThe helper ended before receiving its queued notes. Their text is still in the conversation.';
/** A longer report is cut for the lead, and kept whole on the disk. */
const WHOLE = 2000;
/** Its words go to the pages of its call this much at a time, and before each of these: what comes next is about something else. */
const TEXT_PAGE = 8 * 1024;
const BOUNDS: ReadonlySet<EngineEvent['type']> = new Set(['tool', 'childWords', 'toolResult', 'break', 'permission', 'injected', 'steerFailed', 'settled', 'mainIdle', 'done', 'error']);

export interface Working {
  hear(run: Run, event: EngineEvent): void;
  /** Hands it a message: into its turn, as a turn of its own, or kept until it can take one. False when it ended instead. */
  note(run: Run, id: string, text: string): boolean;
  /** What waited for it to be ready goes in, in order. */
  flushEarly(run: Run): void;
  end(run: Run, ok: boolean, error?: string, cost?: number | null, incomplete?: boolean): void;
  /** `close`: at once. Otherwise it may still report what it had. `late`: what the lead hears when it did not. */
  stop(run: Run, close: boolean, why: string, late: string): void;
}
/** `reviewed`: true when the helper was a reviewer of a review under way, which took its answer. */
export const working = (crew: Crew, team: () => Team, reviewed: (run: Run, ok: boolean) => boolean): Working => {
  const { s, record, runs } = crew;
  const current = (run: Run): string | undefined => s.turns.current(run.conversation)?.reply;
  const theirs = (text: string): string => withLanguageNote(fromPerson(text), text, resolveLanguage(s.store.settings.now().language, systemLanguages()));
  /** From the engine, or from another helper: only the person's words are framed as theirs. */
  const wordsOf = (id: string, text: string): string => (id.startsWith('team:') ? text : theirs(text));
  const waitsForCommand = (run: Run): boolean => run.held !== undefined && run.held.wait !== 'message';

  /** Why its next turn may not start. */
  const whyNotAgain = (run: Run): string | null => {
    const c = s.conversations.get(run.conversation);
    if (crew.closing || run.stopping !== undefined || !c || c.stopped || c.archivedAt !== undefined) return 'the calling conversation closed, stopped or was archived';
    if (unlessMissing(() => s.goals.outOfMoney(run.conversation), false)) return "the project's goal reached its spending limit before the helper could continue";
    return s.routing.whyNot(run.vendor, run.model, false, 'turn') === null ? null : 'account or quota evidence did not allow the helper to continue';
  };
  const flushEarly = (run: Run): void => {
    if (!run.ready && run.vendor !== 'claude') return;
    for (const [id, text] of run.early.splice(0)) run.session.steer({ text: wordsOf(id, text) }, id);
  };
  const note: Working['note'] = (run, id, text) => {
    const resting = waitsForCommand(run);
    // Codex reads a message only in a turn: at rest it gets one of its own.
    const ownTurn = resting && run.vendor === 'codex';
    run.waiting.push(id);
    const why = ownTurn ? whyNotAgain(run) : null;
    if (why !== null) {
      end(run, false, why);
      return false;
    }
    if (ownTurn) {
      delete run.held;
      run.ready = false;
      run.noteTurn = id;
      run.session.send({ text: wordsOf(id, text) });
    } else if (run.ready && !resting) run.session.steer({ text: wordsOf(id, text) }, id);
    else run.early.push([id, text]);
    return true;
  };
  /** Its CLI took a message in, or did not. With no tag, the oldest one on its way. */
  const took = (run: Run, tag: string | undefined, taken: boolean): void => {
    const at = tag === undefined ? (run.waiting.length > run.early.length ? 0 : -1) : run.waiting.indexOf(tag);
    const [id] = at < 0 ? [] : run.waiting.splice(at, 1);
    if (id === undefined) return;
    const words = record.tool(run.conversation, run.call)?.told?.find((t) => t.id === id)?.text;
    if (words !== undefined) record.said(run.conversation, run.call, (told) => told.filter((t) => t.id === id).forEach((t) => (t.taken = taken)));
    if (taken) {
      if (words !== undefined) run.told.push(words);
      // The turn that ended before it was read is not the last one: the message is a turn of its own now.
      delete run.held;
    } else if (run.waiting.length === run.early.length) {
      const { held } = run;
      if (held && held.wait !== 'message') commandEnded(run);
      else if (held && run.waiting.length === 0) {
        delete run.held;
        end(run, held.ok, held.error, held.cost, held.incomplete);
      }
    }
  };

  // ---- Its own background commands ----

  const commandEnded = (run: Run): void => {
    const { held } = run;
    if (commandsOf(s).running(run.hsid) || run.stopping !== undefined || run.waiting.length !== run.early.length || held?.wait !== 'command') return;
    run.wakes += 1;
    const wake = run.wakes;
    held.wait = { wake };
    later(crew, run, (run.vendor === 'claude' ? COMMAND_OWN : COMMAND_GRACE) * 1000, () => wakeUp(run, wake));
  };
  const wakeUp = (run: Run, wake: number): void => {
    const { held } = run;
    if (typeof held?.wait !== 'object' || held.wait.wake !== wake) return;
    if (run.waiting.length > run.early.length || commandsOf(s).running(run.hsid)) return void (held.wait = 'command');
    // Its CLI begins that turn by itself; a second one sent now could cross with it, so the lead gets the work back.
    const why = whyNotAgain(run) ?? (run.vendor === 'claude' ? "the command ended but the helper's CLI did not start a follow-up" : null);
    if (why !== null) return end(run, false, why, null, held.incomplete);
    delete run.held;
    run.ready = false;
    run.session.send({ text: OWN_TURN });
  };

  // ---- What it says ----

  /** Its words so far go into the pages of its call. Whoever reads them in the conversation needs no end of it. */
  const keepWords = (run: Run): void => {
    if (run.kept === run.report.length) return;
    s.turns.keepChild(run.conversation, run.call, 'text', run.report.slice(run.kept));
    run.kept = run.report.length;
  };

  const priced = (run: Run, event: DoneEvent): { cost: number | null; whole: boolean } => {
    const { costTotalUsd: total } = event;
    const known = total !== undefined && Number.isFinite(total) && total >= 0;
    // Its session is new: Claude Code's running total is the cost of all its turns so far, and Codex prices each turn.
    if (known) return run.vendor === 'claude' ? { cost: Math.max(total - (run.spent ?? 0), 0), whole: true } : { cost: total, whole: false };
    return { cost: apiPriceForPrompt(run.model, event.inputTokens, event.outputTokens, event.cacheReadTokens, event.cacheWriteTokens, event.cacheWrite1hTokens, 0), whole: false };
  };
  const done = (run: Run, event: DoneEvent): void => {
    const { conversation } = run;
    const reply = current(run);
    if (reply !== undefined) {
      s.conversations.message(conversation, reply, (m) => {
        m.inputTokens = (m.inputTokens ?? 0) + event.inputTokens;
        m.outputTokens = (m.outputTokens ?? 0) + event.outputTokens;
        m.cacheReadTokens = (m.cacheReadTokens ?? 0) + event.cacheReadTokens;
        m.cacheWriteTokens = (m.cacheWriteTokens ?? 0) + event.cacheWriteTokens;
        m.cacheWrite1hTokens = (m.cacheWrite1hTokens ?? 0) + event.cacheWrite1hTokens;
      });
    }
    const { cost, whole } = priced(run, event);
    const incomplete = event.incomplete || cost === null || (run.unpriced && !whole);
    const ended = (wait: Held['wait'], price: number | null): Held => ({ ok: event.ok, ...(event.ok ? {} : { error: event.reason }), cost: price, incomplete, wait });
    if (event.ok && run.stopping === undefined && commandsOf(s).running(run.hsid)) {
      Object.assign(run, { newBlock: true, unpriced: incomplete, held: ended('command', null) });
      if (cost !== null) {
        run.spent = (run.spent ?? 0) + cost;
        s.plans.spend(conversation, cost);
      }
      return commandsOf(s).turnOver(conversation, run.hsid);
    }
    // A message is still on its way: this end waits to see whether another turn follows.
    if (run.waiting.length > 0 && run.stopping === undefined) return void Object.assign(run, { newBlock: true, unpriced: true, held: ended('message', cost) });
    end(run, event.ok, event.ok ? undefined : event.reason, cost, incomplete);
  };
  const hear: Working['hear'] = (run, event) => {
    const { conversation, call, sid, session } = run;
    if (BOUNDS.has(event.type)) keepWords(run);
    switch (event.type) {
      case 'teamCall':
        return team().fromHelper(run, event.id, event.input);
      case 'background':
        if (commandsOf(s).heard(conversation, run.hsid, run.vendor, session, event.update) && event.update.kind === 'end') commandEnded(run);
        return;
      case 'ownTurn': {
        if (!waitsForCommand(run)) return;
        const why = whyNotAgain(run);
        if (why !== null) return end(run, false, why);
        delete run.held;
        return flushEarly(run);
      }
      case 'turnStarted': {
        run.ready = true;
        const { noteTurn } = run;
        delete run.noteTurn;
        if (noteTurn !== undefined) took(run, noteTurn, true);
        return flushEarly(run);
      }
      case 'tool':
        if (event.name === 'team' || event.name === 'mcp__faber__team') return;
        return s.turns.heard(conversation, sid, { ...event, parent: event.parent ?? call });
      case 'childWords':
      case 'toolResult':
        return s.turns.heard(conversation, sid, event);
      case 'break':
        run.newBlock = true;
        return;
      case 'text':
        if (run.newBlock && event.text !== '') {
          run.report = '';
          run.kept = 0;
          run.newBlock = false;
        }
        run.report += event.text;
        if (run.report.length - run.kept >= TEXT_PAGE) keepWords(run);
        return;
      // The person sees only the lead: it hears what was refused, and may do it itself where the person approves it.
      case 'permission':
        session.answer(event.requestId, false);
        run.refused.add(event.tool);
        return;
      case 'injected':
        return took(run, event.tag, true);
      case 'steerFailed':
        return took(run, event.tag, false);
      case 'quota':
        return s.routing.quota(run.vendor, event);
      case 'signals':
        return s.routing.signals(run.vendor, event.signals);
      case 'writerExit': {
        const ended = 'the helper process ended before reporting its result';
        if (!event.confirmed) return end(run, false, 'the helper session ended before reporting its result; writer exit is unconfirmed');
        return end(run, false, run.stopping === undefined ? `${ended}; the stop cause is unknown` : ended);
      }
      case 'done':
        return done(run, event);
      case 'error':
        // A turn Codex refused to start never ends on its own.
        if (event.fatal || event.message.startsWith('Codex turn/start failed')) end(run, false, event.message);
        return;
      default:
    }
  };

  // ---- Its end ----

  /** The lead's turn cannot take the result: it comes back as a turn of its own, once, behind a Stop. */
  const comeBack = async (run: Run, text: string): Promise<void> => {
    const { conversation, call, sid, hsid } = run;
    const c = s.conversations.get(conversation);
    // Nothing Faber sends brings a conversation back from the archive: the report is on its call.
    if (!c || c.archivedAt !== undefined) return;
    const receipt = `helper-report-${call}-${hsid}`;
    if (crew.closing) {
      if (c.waitingOn || c.queued?.some((q) => q.id === receipt) || c.messages.some((m) => m.id === receipt)) return;
      const at = s.clock.now();
      const words = `Helper ${takeChars(call, 64)} ended while the engine is shutting down. Read its saved tool result for the observed outcome.`;
      s.conversations.edit(conversation, 'waits', (r) => void (r.waitingOn = { note: words, since: at, until: at }));
      return;
    }
    try {
      await s.turns.sendByItself(conversation, text, { why: 'wake.childDone' }, receipt);
    } catch (e) {
      const why = e instanceof Fail ? e.key : 'unknown';
      keep(run, sid, false, `${text}\n\nThe helper ended, but its caller could not be resumed: ${why}.`);
    }
  };
  /** The call's result, whatever the CLI's wrapper says of it. */
  const keep = (run: Run, sid: number, ok: boolean, text: string): void => {
    record.ended(run.conversation, run.call, ok, text);
    s.turns.heard(run.conversation, sid, { type: 'helperDone', id: run.call, ok, text });
  };
  const deliver = (run: Run, ok: boolean, text: string): void => {
    const { conversation, sid, leadCall } = run;
    keep(run, sid, ok, text);
    const live = team().leadOf(run);
    const turn = s.turns.current(conversation);
    if (!live || turn?.sid !== sid || leadCall === undefined) return void comeBack(run, text);
    const delivered = live.session.helperReplyDelivered(leadCall, ok, text);
    let cancel = (): void => {};
    const late = new Promise<undefined>((over) => void (cancel = s.clock.after(TAKEN_WITHIN, () => over(undefined))));
    void Promise.race([delivered.value, late]).then((got) => {
      cancel();
      if (got === 'delivered') return;
      delivered.cancel();
      // The CLI never took it: that turn would wait for good.
      const now = s.turns.current(conversation);
      if (now?.reply === turn.reply && now.sid === sid) team().leadOf(run)?.session.interrupt();
      return comeBack(run, text);
    });
  };
  const over = (run: Run, ok: boolean, text: string, cost: number | null, incomplete: boolean): void => {
    const { conversation, call, sid } = run;
    record.neverRead(conversation, call, run.waiting);
    if (reviewed(run, ok)) {
      const words = ok ? text : 'error.review.failed';
      record.ended(conversation, call, ok, words);
      s.turns.heard(conversation, sid, { type: 'helperDone', id: call, ok, text: words });
    } else if (run.reviewer && !crew.closing) {
      // Its review is over without it: the lead asked for a verdict, and never for one reviewer's words.
      keep(run, sid, ok, text);
    } else deliver(run, ok, text);
    record.changeTeam(conversation, call, (its) => void (its.state = 'ended'));
    const reply = current(run);
    if (reply !== undefined && (incomplete || cost !== null)) {
      s.conversations.message(conversation, reply, (m) => {
        if (incomplete) m.incomplete = true;
        if (cost !== null) m.costUsd = (m.costUsd ?? 0) + cost;
      });
      s.turns.show(conversation, reply);
    }
    s.news.say('work', { conversation });
  };
  const end: Working['end'] = (run, given, error, cost = null, incomplete = cost === null) => {
    if (!stands(crew, run)) return;
    team().answer(run, NO_ANSWER, true);
    keepWords(run);
    const { conversation, call, vendor, model, startedAt, stopping, refused } = run;
    if (stopping !== undefined) record.stopped(conversation, call);
    runs.delete(keyOf(run));
    for (const cancel of run.timers) cancel();
    commandsOf(s).turnOver(conversation, run.hsid);
    run.session.close();
    run.release();
    if (cost !== null) s.plans.spend(conversation, cost);
    const spent = run.spent === null ? cost : run.spent + (cost ?? 0);
    s.routing.spent({ part: run.reviewer ? 'review' : 'helper', vendor, model, startedAt, ...(spent === null ? {} : { costUsd: spent }), incomplete });
    run.paid();
    const why = stopping === undefined ? error : error === undefined ? stopping : `${stopping}; helper result: ${error}`;
    const { ok, text } = report(given && stopping === undefined, run.report, [...refused], why ?? null);
    const rest = (!ok && !run.reviewer ? RECOVERY : '') + (run.notes.length ? leftNotes(run.notes) : '') + (run.told.length ? toldNote(run.told) : '') + (run.early.some(([id]) => id !== WRAP_UP_NOTE) ? NOT_READ : '');
    const folder = s.sessions.live(conversation)?.folder;
    if (charCount(text) <= WHOLE || folder === undefined) return over(run, ok, text + rest, spent, incomplete);
    const cause = !ok && why !== undefined ? `\nFailure reason: ${takeChars(because(why), 300)}` : '';
    const denied = refused.size > 0 ? `\nThe helper was refused approval for: ${takeChars([...refused].join(', '), 200)}.` : '';
    const tail = cause + denied + rest;
    // As much as its call keeps, and why it ended.
    const cut = takeChars(text, Math.max(TOOL_OUTPUT_CHARS - charCount(tail), WHOLE)) + tail;
    if (crew.closing) return over(run, ok, cut, spent, incomplete);
    // Still at work for everybody else until its report is written down.
    const handOver = (words: string): void => {
      if (crew.ending.get(keyOf(run)) !== mine) return;
      crew.ending.delete(keyOf(run));
      over(run, ok, words, spent, incomplete);
    };
    const written = shortReport(folder, text, ok)
      .catch(() => takeChars(text, WHOLE))
      .then((short) => handOver(short + tail))
      .catch((e: unknown) => s.log(`a helper's report was not handed over: ${e instanceof Error ? e.message : 'unknown'}`));
    const mine: Ending = { conversation, call, now: () => handOver(cut), written };
    crew.ending.set(keyOf(run), mine);
  };
  const stop: Working['stop'] = (run, close, why, late) => {
    if (close || run.question !== undefined || waitsForCommand(run)) {
      run.stopping = why;
      return end(run, false, why);
    }
    if (run.stopping !== undefined) return;
    run.stopping = why;
    run.session.interrupt();
    // One whose turn had not begun cannot be interrupted.
    later(crew, run, STOP_GRACE, () => end(run, false, late));
  };
  return { hear, note, flushEarly, end, stop };
};
