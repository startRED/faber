// Helpers: an agent of a project hands a piece of work to another AI, which does it in a session of its own, in the same folder
// and never with more access. Here the calls, the commands and what the rest of the engine asks meet the pieces that answer:
// `helpers/opening` starts one, `helpers/working` follows it to its end, `helpers/team` carries what they say to each other. The
// review, the questions on the side and the creative judges are modules beside this one.
import type { EngineEvent } from '../contract/driver.ts';
import type { Built, CallAnswerer, Helpers, ModuleFactory, Services } from '../contract/ports.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import { exhausted } from '../core/budget.ts';
import { strictness, webStrictness } from '../core/model.ts';
import { localCall, NO_ANSWER, report } from '../drivers/helper.ts';
import { field, isRecord } from '../lib/json.ts';
import { byCodePoint, takeChars, trim } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import { asides } from './aside.ts';
import { creativeJudges } from './creative_judges.ts';
import { type Asking, Gone, opening, type Opened } from './helpers/opening.ts';
import { records } from './helpers/record.ts';
import { commandsOf, type Crew, keyOf, later, MAX_RUN, NoHelper, type Run, runsIn, type Start, stands } from './helpers/run.ts';
import { team } from './helpers/team.ts';
import { working } from './helpers/working.ts';
import { unlessMissing } from './not_ported.ts';
import { reviews } from './review.ts';
import type { QuotaNews } from './routing/paid.ts';
import { Takings } from './sessions/taken_back.ts';
import { stages } from './stage.ts';

const BY_PERSON = 'the person stopped this helper; go on without this piece and do not hand it out again unless they ask';
const CLOSING = 'the calling session is closing or its turn ended';
/** How long a lead whose turn ended waits before the state of its helpers is looked at again. */
const LOOK_AGAIN = 300_000;

/**
 * contract-request: `Helpers.released`: the CLI's result of this call is no word of the helper itself: it was a question or
 * "still working", or the helper ended before it. The step keeps what it says; the call is no longer open.
 */
export interface WithReleased {
  released(conversation: string, call: string): boolean;
}
/** contract-request: `Helpers.asking`: a question on the side of this conversation has a process at work in its folder. */
export interface WithAsking {
  asking(conversation: string): boolean;
}

/** contract-request: `Helpers.workers`: how many of its helpers count in the project's limit. A review never does. */
export interface WithWorkers {
  workers(conversation: string): number;
}

/** contract-request: `Helpers.close`. `stop` with a reason lets a helper report first, up to ten seconds. */
export interface WithClose {
  /** Every helper of the conversation ends at once, with this on its call. */
  close(conversation: string, why: string): void;
  /** The conversation is about to go: its helpers and its side question end at once, before its folder is judged. */
  leave(conversation: string): void;
}

/** contract-request: `Helpers.serverGone` and `Helpers.neverTouch`: what the person took back ends the helpers that have it. */
export interface WithTakenBackFromHelpers {
  /** The person took this tool server back. In every project, without `project`. */
  serverGone(name: string, project?: string): void;
  /** What nobody may touch in this project may have changed. */
  neverTouch(project: string): Promise<void>;
}
/** contract-request: the third argument of `Projects.neverTouch`: a read that fails throws, and never answers the last list seen. */
interface StrictRules {
  neverTouch(project: string, folder: string, strict: boolean): Promise<readonly string[]>;
}

export const helpers = ((s: Services): Built<'helpers'> & { readonly port: Helpers & WithReleased & WithAsking & WithClose & WithWorkers & WithTakenBackFromHelpers } => {
  const record = records(s);
  const crew: Crew = { s, record, runs: new Map(), starting: new Map(), ending: new Map(), takings: new Takings(), closing: false };
  const { runs, starting, ending } = crew;
  /** Written by the person before the helper had a session, by `keyOf`. */
  const early = new Map<string, (readonly [string, string])[]>();
  /** Calls that started, or failed to, by `keyOf`. */
  const seen = new Set<string>();

  const review = reviews(s, {
    busy: (conversation) => running(conversation).length > 0,
    open: async (asking) => {
      const why = await begin(asking);
      return why && { quota: why.quota };
    },
  });
  const talk = team(crew, (run, id, text) => work.note(run, id, text));
  const work = working(crew, () => talk, (run, ok) => review.ended(run.conversation, run.call, ok ? run.report : null));
  const side = asides(s);
  const { open } = opening(crew);
  stages(s);

  const running = (conversation: string): readonly string[] => {
    const under = [...runs.values(), ...starting.values(), ...ending.values()].filter((one) => one.conversation === conversation).map((one) => one.call);
    return [...new Set(under)].map((call) => record.name(conversation, call)).sort(byCodePoint);
  };
  const markSeen = (key: string): void => {
    seen.add(key);
    if (seen.size > 256) for (const old of seen) if (old !== key && !runs.has(old)) seen.delete(old);
  };

  // ---- One helper, from its call to its first words ----

  /** One helper's failure stays its own. */
  const heard = (run: Run, event: EngineEvent): void => {
    const { conversation, hsid } = run;
    if (event.type === 'writers') return unlessMissing(() => s.changes.writers(conversation, hsid, event.active, event.unknown), undefined);
    if (event.type === 'writerExit') {
      if (event.confirmed) {
        commandsOf(s).exited(conversation, hsid);
        s.news.say('writersGone', { conversation, sid: hsid });
      } else unlessMissing(() => s.changes.writers(conversation, hsid, [], true), undefined);
    }
    if (!stands(crew, run)) {
      // What it left running may still end after it.
      if (event.type === 'background' && event.update.kind !== 'start') commandsOf(s).heard(conversation, hsid, run.vendor, run.session, event.update);
      return;
    }
    try {
      work.hear(run, event);
    } catch (e) {
      s.log(`an event of a helper failed (${event.type}): ${e instanceof Error ? (e.stack ?? e.message) : 'unknown'}`);
      work.end(run, false, 'Faber could not follow the helper');
    }
  };
  const act = (run: Run, { effort, job, prompt }: Opened): void => {
    const { conversation, call, vendor, model } = run;
    const reply = s.turns.current(conversation)?.reply;
    if (reply === undefined) return;
    s.conversations.message(conversation, reply, (m) => {
      m.acts = [...(m.acts ?? []), { kind: 'helper', actor: { who: 'ai', vendor, model, role: 'helper' }, what: 'act.helper.started', params: { vendor, model, effort, job, call }, sent: takeChars(prompt, 4000) }];
    });
    s.turns.show(conversation, reply, true);
  };
  /** Its session is open: from here on everything it says is heard. */
  const enter = (asking: Asking, start: Start, opened: Opened): Run => {
    const { conversation, call, input } = asking;
    const { vendor, permissions, web, folder, servers, session, hsid, release, prompt } = opened;
    const run: Run = {
      conversation, call, sid: start.sid, hsid, vendor, model: opened.model ?? vendor, permissions, web, folder, servers, protected: opened.protected, session, release,
      startedAt: s.clock.now(), paid: s.routing.paying?.(vendor) ?? (() => {}), reviewer: start.reviewer, report: '', newBlock: false, kept: 0, refused: new Set(), waiting: [], told: [], wakes: 0, spent: null, unpriced: false,
      // Antigravity says no turn start; a note to it is refused at once, never held.
      ready: vendor !== 'codex',
      early: [], questionTimed: false, sent: 0, timers: new Set(),
    };
    unlessMissing(() => s.changes.writers(conversation, hsid, ['admission'], true), undefined);
    const key = keyOf(run);
    runs.get(key)?.session.close();
    runs.set(key, run);
    starting.delete(key);
    markSeen(key);
    act(run, opened);
    session.send({ text: prompt });
    record.join(conversation, call, input);
    if (record.team(conversation, call) === undefined || record.open(conversation).includes(call)) run.leadCall = call;
    // What the person wrote while it was still starting goes in first.
    const written = early.get(key) ?? [];
    early.delete(key);
    run.waiting.push(...written.map(([id]) => id));
    run.early.push(...written);
    later(crew, run, MAX_RUN, () => work.end(run, false, 'it ran out of time'));
    work.flushEarly(run);
    if (talk.asked(conversation)) {
      talk.releaseCalls(conversation, call);
      talk.startTimers(conversation);
    }
    s.news.say('work', { conversation });
    return run;
  };
  /** Null once it works, or when nobody waits for it any more. */
  const begin = async (asking: Asking): Promise<NoHelper | null> => {
    const { conversation, call, review: reviewer } = asking;
    const live = s.sessions.live(conversation);
    const key = keyOf(asking);
    if (!live || starting.has(key) || runs.has(key)) return null;
    const start: Start = { conversation, call, sid: live.sid, reviewer: reviewer !== undefined, stop: new AbortController() };
    starting.set(key, start);
    s.news.say('work', { conversation });
    const before: EngineEvent[] = [];
    let run: Run | undefined;
    const sink = () => (event: EngineEvent): void => void (run ? heard(run, event) : before.push(event));
    try {
      await open(asking, start, sink, (opened) => {
        run = enter(asking, start, opened);
        for (const event of before.splice(0)) heard(run, event);
      });
      return null;
    } catch (e) {
      if (starting.get(key) === start) starting.delete(key);
      markSeen(key);
      record.neverRead(conversation, call, (early.get(key) ?? []).map(([id]) => id));
      early.delete(key);
      record.changeTeam(conversation, call, (its) => void (its.state = 'ended'));
      s.news.say('work', { conversation });
      if (e instanceof Gone) {
        if (record.tool(conversation, call)?.ok === undefined) record.ended(conversation, call, false, report(false, '', [], 'the calling conversation stopped or ended').text);
        return null;
      }
      return e instanceof NoHelper ? e : new NoHelper('that AI cannot start right now');
    }
  };
  /** One that cannot start answers the call at once with why, so the agent goes on alone. */
  const launch = async (conversation: string, call: string, input: unknown): Promise<void> => {
    const sid = s.sessions.live(conversation)?.sid;
    const why = await begin({ conversation, call, input });
    if (!why || sid === undefined) return;
    const { text } = report(false, '', [], why.message);
    const waited = record.team(conversation, call) === undefined || record.open(conversation).includes(call);
    const live = s.sessions.live(conversation);
    record.ended(conversation, call, false, text);
    s.turns.heard(conversation, sid, { type: 'helperDone', id: call, ok: false, text });
    if (waited && live?.sid === sid) live.session.helperReply(call, false, text);
  };
  const start: Helpers['start'] = ({ conversation, call, input }) => {
    const live = s.sessions.live(conversation);
    if (!live) return;
    const asked = live.vendor === 'local' ? localCall(input, (name) => talk.target(conversation, name) !== undefined) : input;
    if (['to', 'answer', 'tell', 'wait'].some((key) => isRecord(asked) && asked[key] !== undefined)) return talk.fromLead(conversation, call, asked);
    if (typeof field(asked, 'brief') === 'string' && trim(field(asked, 'brief') as string) !== '') record.join(conversation, call, asked);
    launch(conversation, call, asked).catch((e: unknown) => s.log(`a helper's call failed: ${e instanceof Error ? e.message : 'unknown'}`));
    if (talk.asked(conversation)) {
      talk.releaseCalls(conversation, call);
      talk.startTimers(conversation);
    }
  };

  // ---- Stopping ----

  /**
   * The lead's calls that cannot take a result any more. A helper's own call keeps waiting unless `all`: it may still report.
   */
  const letGo = (conversation: string, why: string, all: boolean): void => {
    for (const run of runsIn(crew, conversation)) {
      const pending = run.leadCall;
      if (pending === undefined || (!all && pending === run.call)) continue;
      delete run.leadCall;
      if (pending === run.call) record.release(conversation, pending);
      else talk.leadOf(run)?.session.helperReply(pending, false, `The caller stopped waiting: ${why}. The helper's final report is retained separately.`);
    }
  };
  const stopAll = (conversation: string, close: boolean, why: string): void => {
    letGo(conversation, why, close);
    review.stop(conversation);
    for (const one of starting.values()) if (one.conversation === conversation) one.stop.abort();
    for (const run of runsIn(crew, conversation)) work.stop(run, close, why, 'the calling conversation stopped or ended and the helper did not finish within ten seconds');
  };
  /** The reply was cut only because its CLI never took a report, which waits to be the next turn: the other helpers go on. */
  const cutForReport = (conversation: string): boolean => {
    const c = s.conversations.get(conversation);
    const reply = c?.messages.find((m) => m.id === s.turns.current(conversation)?.reply);
    return !crew.closing && !c?.stopped && reply?.status === 'stopped' && reply.error === undefined && (c?.queued?.some((q) => q.id.startsWith('helper-report-')) ?? false);
  };
  const settle = (conversation: string): void => {
    letGo(conversation, 'the calling turn ended; the actual helper continues', true);
    for (const run of runsIn(crew, conversation)) talk.answer(run, NO_ANSWER, true);
    const names = running(conversation);
    if (names.length === 0 || s.conversations.get(conversation)?.waitingOn) return;
    const since = s.clock.now();
    const until = since + LOOK_AGAIN;
    const note = takeChars(names.join(', '), 200);
    // At once, since whoever hears the end of this turn reads it; `waits` saves it and sets its timer.
    s.conversations.edit(conversation, 'waits', (c) => void (c.waitingOn = { note, since, until }));
    Promise.resolve(s.waits.wait(conversation, { until }, note) as unknown).catch(() => s.log('the wait for a helper was not saved'));
  };
  /** Nobody approved paid use for a helper: it ends as soon as its AI may bill beyond the plan. */
  const stopPaid = ({ vendor, spent = false }: QuotaNews): void => {
    const mine = [...runs.values()].filter((run) => run.vendor === vendor);
    if (mine.length === 0) return;
    const its = s.routing.snap(vendor);
    // An account that signed out is no plan either: every helper started on a confirmed one.
    const paid = its.billing !== 'subscription';
    if (!spent && !paid && !its.overageActive && !(its.paidFallback && exhausted(its, s.clock.now() / 1000))) return;
    for (const run of mine) work.end(run, false, 'the other AI would be billed beyond its subscription');
  };

  const inProject = ({ conversation }: { readonly conversation: string }, project: string): boolean => s.conversations.get(conversation)?.projectId === project;
  const neverTouch = async (project: string): Promise<void> => {
    crew.takings.notesChanged(project);
    const folders = [...runs.values()].filter((run) => inProject(run, project)).map((run) => run.folder);
    // One still getting ready reads the rules again by itself, but a read that fails would give it the last list seen.
    const startsIn = (start: Start): string | undefined => (inProject(start, project) ? s.sessions.live(start.conversation)?.folder : undefined);
    for (const start of starting.values()) folders.push(startsIn(start) ?? '');
    await Promise.all([...new Set(folders)].filter((folder) => folder !== '').map(async (folder) => {
      const now = await (s.projects as StrictRules).neverTouch(project, folder, true).catch(() => undefined);
      for (const start of starting.values()) {
        if (startsIn(start) !== folder) continue;
        if (now) delete start.refused;
        else start.refused = 'what nobody may touch in this project could not be read; tell the person';
      }
      for (const run of runs.values()) {
        if (!inProject(run, project) || run.folder !== folder) continue;
        // Rules that cannot be read may forbid anything.
        if (!now || now.some((path) => !run.protected.includes(path))) work.end(run, false, 'the person changed what nobody may touch in this project');
      }
    }));
  };

  s.news.on('quota', stopPaid);
  s.news.on('toolEnded', ({ conversation, call }) => {
    const key = keyOf({ conversation, call });
    if (record.tool(conversation, call)?.name === 'Helper') record.echoed(conversation, call, runs.has(key) || starting.has(key));
    talk.startTimers(conversation);
  });
  s.news.on('gone', ({ conversation }) => {
    stopAll(conversation, true, CLOSING);
    record.forget(conversation);
  });

  // ---- The person ----

  const isStarting = (conversation: string, call: string): boolean => {
    const tool = record.tool(conversation, call);
    return !seen.has(keyOf({ conversation, call })) && tool?.name === 'Helper' && tool.ended === undefined;
  };
  const ofConversation = (conversation: string, call: string): Run | undefined => runs.get(keyOf({ conversation, call }));
  /** A conversation that is gone, or cannot be read, has no helper at work: the answer says that of the helper. */
  const loaded = (id: string) => s.conversations.open(id).catch(() => undefined);
  const handlers: HandlersOf<'helpers'> = {
    ...side.handlers,
    async tell_helper({ id, callId, text }) {
      const words = trim(text);
      if (words === '') throw new Fail('error.helperEmpty');
      await loaded(id);
      const run = ofConversation(id, callId);
      if (!run && !isStarting(id, callId)) throw new Fail('error.helperDone');
      const note = s.newId();
      record.said(id, callId, (told) => void told.push({ id: note, text: words }));
      if (run) work.note(run, note, words);
      else {
        const key = keyOf({ conversation: id, call: callId });
        early.set(key, [...(early.get(key) ?? []), [note, words]]);
      }
    },
    async stop_helper({ id, callId }) {
      await loaded(id);
      const run = ofConversation(id, callId);
      // Only the person's own conversation of that helper stops it, and its lead hears who did.
      if (!run) throw new Fail(isStarting(id, callId) ? 'error.helperStarting' : 'error.helperOver');
      work.stop(run, false, BY_PERSON, 'the person stopped this helper and it did not finish within ten seconds');
    },
  };
  const helperCall: CallAnswerer = ({ conversation }, { id, input }) => start({ conversation, call: id, input });
  return {
    port: {
      running,
      stop: (conversation, why) => why === undefined && cutForReport(conversation) ? settle(conversation) : stopAll(conversation, why === undefined, why ?? (crew.closing ? 'the engine is shutting down' : CLOSING)),
      close: (conversation, why) => stopAll(conversation, true, why),
      leave(conversation) {
        stopAll(conversation, true, CLOSING);
        side.close(conversation);
      },
      settle,
      released(conversation, call) {
        const key = keyOf({ conversation, call });
        if (runs.has(key) || starting.has(key) || ending.has(key)) return true;
        const tool = record.tool(conversation, call);
        return tool?.name === 'Helper' && tool.team !== undefined && tool.ok !== undefined;
      },
      stopLooser(web) {
        for (const run of runs.values()) {
          // One whose level cannot be read is held to the strictest.
          const now = s.conversations.get(run.conversation) ? s.approvals.mode(run.conversation) : 'plan';
          if (strictness(run.permissions) < strictness(now) || webStrictness(run.web) < webStrictness(web)) work.end(run, false, "the person reduced the helper's permissions or web access");
        }
      },
      serverGone(name, project) {
        crew.takings.serverGone(project);
        for (const run of runs.values()) {
          if (run.servers.includes(name) && (project === undefined || inProject(run, project))) work.end(run, false, `the person took back the tool server ${name}`);
        }
      },
      neverTouch,
      start,
      asking: side.busy,
      workers: (conversation) => [...runs.values(), ...[...starting.values()].filter((one) => one.placed)].filter((one) => one.conversation === conversation && !one.reviewer).length,
    },
    handlers,
    calls: { helperCall, reviewCall: review.call },
    tools: { CreativeJudge: creativeJudges(s) },
    async stop() {
      crew.closing = true;
      // The record is saved in this same tick: a report that waited for its file would miss it.
      const written = [...ending.values()].map((one) => (one.now(), one.written));
      for (const conversation of new Set([...runs.values(), ...starting.values()].map((one) => one.conversation))) stopAll(conversation, true, 'the engine is shutting down');
      side.close();
      await Promise.all(written);
    },
  };
}) satisfies ModuleFactory<'helpers'>;
