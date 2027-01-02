// The turns: what is sent, the queue behind a running one, the reply while it streams, and its end.
//
// One small object for each turn under way, in `open`. Whoever comes back from an `await` asks `stands` first: a turn that
// was stopped or replaced meanwhile gets nothing more. The rules themselves are in turns/: the queue (queue.ts), the reply's
// content (reply.ts), the running list (running.ts) and what goes to the screen (screen.ts).
import { join } from 'node:path';
import { route as routeAct, wake as wakeAct } from '../core/act.ts';
import { planLimit } from '../core/failure.ts';
import { of as lookOf } from '../core/look.ts';
import { contextMessages, fallbackNote, holdQueue, newMessage, runsInBackground, vendorDriver, vendorNamed } from '../core/model.ts';
import { of as offerOf } from '../core/nudge.ts';
import { candidates } from '../core/route.ts';
import { followed, rulesReminder } from '../core/model_instructions.ts';
import { EFFORT, sameModel } from '../core/router.ts';
import { apiPriceForPrompt } from '../core/usage.ts';
import { newEpoch } from '../lib/ids.ts';
import { field } from '../lib/json.ts';
import { isBlank, trim } from '../lib/text.ts';
import { type Payload, Trailer } from '../drivers/progress.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { DoneEvent, EngineEvent } from '../contract/driver.ts';
import type { Dispatch, LiveSession, ModuleFactory, Turns } from '../contract/ports.ts';
import type { Read, TurnRef } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { Area, Choice, Conversation, Image, Message, PermissionMode, Pick as ModelPick, QueuedTurn, RunsOn, ToolUse, Vendor, Wake } from '../shared/model.ts';
import { heldBy } from './auto/held.ts';
import { commandWakeText } from './command_wait.ts';
import { messageLater } from './conversations/later.ts';
import { available as forks, validPoint } from './native_fork.ts';
import { titleOf } from './conversations/title.ts';
import { resolveLanguage, systemLanguages } from '../projects/guide.ts';
import { withLanguageNote } from './reply_language.ts';
import { around, sentTexts } from './sent.ts';
import { IDLE_RESUME_UNCONFIRMED, TURN_START_FAILURE } from '../drivers/codex.ts';
import { interrupted, reasonHeard } from './agy.ts';
import { DELIVERY_UNKNOWN, SHARED_STOPPED, SILENT, saidOf } from './silence.ts';
import { turnWatch } from './stuck_watch.ts';
import { hasTakenBack, widerThanNow } from './sessions/level.ts';
import { reopen } from './archive.ts';
import { branch, branchHere } from './branch.ts';
import { personsMessage } from './computer.ts';
import { partsOf } from './parts.ts';
import { ownCli } from './pick_up.ts';
import { retainedFailureTail } from './siblings/masking.ts';
import { standsAlone, withMain } from './side.ts';
import { stepRunsOn } from './helpers/subagents.ts';
import { installHold } from './install_gate.ts';
import { cacheHealth } from './cache_health.ts';
import { isCliCommand, missedPictures, withMissed, sessionWasLost, unheard, withAttachments, withHistory } from './turns/history.ts';
import { askedOf, effortOf } from '../store/local_models.ts';
import { cleanTmp } from '../store/permissions.ts';
import { newFiles } from '../store/workspace.ts';
import { naming } from './turns/naming.ts';
import { available } from './turns/pick.ts';
import { coordinates, edited, first, firstToJoin, joins, marked, MAX_QUEUED, moved, needsSend, nextQueued, refusedAlone, reportsJoined, timed } from './turns/queue.ts';
import { saveAttachments } from './conversations/attachments.ts';
import { checkResearch, planResearch } from './research.ts';
import { computerOf } from './computer.ts';
import { hasOpenPermission, holdReturns } from './wait/rules.ts';
import { unattended } from './worker_memory.ts';
import { researchQuestion } from './turns/research.ts';
import { changeTool, endStep, newStream, readsCommands, release, settleFacts, type Stream, take, toolIn } from './turns/reply.ts';
import { endKind } from './turns/running.ts';
import { turnScreen } from './turns/screen.ts';
import { viewTools } from './turns/views.ts';
import { movesReply, TOOL_OUTPUT_CHARS } from '../contract/driver.ts';
import { takeChars } from '../lib/text.ts';
import { childPages } from './turns/child_pages.ts';
import { longInputs } from './turns/inputs.ts';
import { writtenFiles } from './turns/visuals.ts';

interface Turn extends Stream {
  readonly conversation: string;
  /** Moves on when a message joins the turn: what answers it is a new reply. */
  reply: string;
  /** 0 until its CLI has it. */
  sid: number;
  work?: Dispatch;
  block?: Payload;
  /** The closing saves under way, by reply: a message taken in leaves the one before it still saving. */
  closes?: Map<string, () => void>;
  /** The CLI ended, but one or more replies still have a closing block to save. */
  closing?: true;
  /** It was started again once on a new session, after the old one could not be found. */
  retried: boolean;
  resumed: boolean;
  /** Nobody is there for it, and the memory had room when it was measured. */
  admitted: boolean;
  /** It waits for that room: this gives the wait up. */
  stopWaiting?: () => void;
  /** A step ended while the message that would have joined there was still being saved. */
  passed?: boolean;
  /** Messages that were to go into it at once while its session was looked at (`hasTakenBack`): they go when nothing was. */
  readonly pressed: Set<string>;
  /** What was said ahead of its words about files the person took back. */
  undone?: string;
  /** Its CLI asked the person something, so it had read the words. */
  asked?: boolean;
  /** Why it did not end well, as the CLI said before its `done`. */
  why?: string;
  /** The message never left the driver, whose process ended of something older: another one may take it. */
  unsent?: boolean;
  /** Messages handed to it and not taken in yet, oldest first. */
  readonly steering: string[];
  /** Its end waits for those: what "Keep going" read when it ended. */
  held?: { readonly read: string | null };
}
/** One message on its way to a turn of its own. */
interface Asked {
  readonly id: string;
  readonly text: string;
  readonly images?: Image[];
  readonly attachments?: string[];
  readonly fileBytes?: number;
  readonly choice: Choice;
  readonly wake?: Wake;
}
/** What stands in the conversation for a turn Codex began, and what goes out if that turn has to move to another AI. */
const NATIVE_CONTINUATION = 'Continue the task from where you left off.';
/** Work of the reply that ends: it moves the reply too. */
const ENDS: ReadonlySet<EngineEvent['type']> = new Set(['toolResult', 'toolDetached', 'helperDone']);
/** What would go on with a reply that is over. */
const LATE: ReadonlySet<EngineEvent['type']> = new Set(['text', 'thinking', 'tool', 'childWords']);
const KEPT_REASONS = new Set(['reason.interrupted', 'reason.complete']);
const AUTO_REASONS = new Set(['reason.autoDefault', 'reason.autoOnly', 'reason.autoImmediate', 'reason.autoSimple']);
/** Before a message that goes out again: a process that ended may have read it, and even begun it. */
export const MAYBE_READ = '[The next message may already have arrived right before you were cut off. Look at what is done already, so that nothing is done twice.]';
const keyOf = (e: unknown): string => (e instanceof Fail ? e.key : 'error.driverStopped');
const wordsOf = (e: unknown): string => (e instanceof Fail ? `${e.key} ${e.detail ?? ''}` : e instanceof Error ? (e.stack ?? e.message) : 'unknown');

/** `watch`: a test puts its own answers in the place of the hooks. */
export const turnsWith = (watching: typeof turnWatch = turnWatch): ModuleFactory<'turns'> => (s) => {
  const open = new Map<string, Turn>();
  /** Turns a CLI began by itself that nothing could take, by the number of their session: interrupted, and not over yet. */
  const cuts = new Map<string, { readonly sid: number; readonly over: Promise<void>; readonly end: () => void; readonly after: (() => void)[] }>();
  /** Turns whose checks hold their end. */
  const ending = new Map<string, Turn>();
  /** The folder of a chat's last turn, while its temporary files go and the files it made are listed: the next turn waits. */
  const scratch = new Map<string, Promise<void>>();
  const names = naming(s);
  const texts = sentTexts(s.dataDir);
  /** Conversations whose next turn looks at its folder first: what comes meanwhile waits behind it. Each with what to do if none starts. */
  const starting = new Map<string, { readonly after: (() => void)[]; cut: boolean }>();
  /** Chats moving to a project, each until it is over: no turn starts and no file is saved in the old folder meanwhile. */
  const moves = new Map<string, Promise<void>>();
  /** Messages of the queue whose own save has not ended: whoever sent one may still hear that it was not kept, so no agent gets it. */
  const saving = new Set<string>();
  /** Queued messages the person changed, each with the words the disk may not have yet: no running turn gets them before it does. */
  const edits = new Map<string, string>();
  /** Messages an agent was handed right before its process went: it may have read them, and they go out again. */
  const maybeRead = new Set<string>();
  /** Faber is closing: a reply under way stays as it is, and the next start offers to go on with it. */
  let closing = false;
  const installing = installHold(s);
  const inputs = longInputs(s);
  const written = writtenFiles(s);
  /** Messages of the queue that the person never timed: Faber says when they join. */
  const timedByFaber = new Map<string, string>();
  /** The queue changed: what is read of its messages follows it, and then the screen. */
  const showQueue = (id: string): void => {
    const queued = s.conversations.get(id)?.queued ?? [];
    for (const [message, owner] of timedByFaber) if (owner === id && !queued.some((q) => q.id === message)) timedByFaber.delete(message);
    soft('routing.queued', () => {
      const reads = s.routing.queued;
      reads.tidy(id);
      const other = new Set(reads.apart(id, new Set(timedByFaber.keys())));
      if (other.size) s.conversations.edit(id, 'turns', (c) => void (c.queued = (c.queued ?? []).map((q) => (other.has(q.id) ? marked(q, !q.after) : q))));
    }, undefined);
    screen.showQueue(id);
    s.news.say('queueChanged', { conversation: id });
  };
  /**
   * Whether the question of a reply reached its CLI, while nothing else in the reply shows it. One nobody can vouch for did
   * not: also one that an earlier run handed over, and Faber closed before a word came back.
   */
  const reach = new Map<string, boolean>();
  const reached = (m: Message): boolean => reach.get(m.id) ?? (m.sent !== undefined && !(m.closed && nothingSaid(m)));
  /** News of files taken back that a message carried without reaching its CLI: the next one says it. */
  const undone = new Map<string, string>();
  /** Records of what was sent that are still being written. */
  const recording = new Set<Promise<void>>();

  /** A step of another module that must not keep this conversation from going on. */
  const soft = <T>(what: string, ask: () => T, otherwise: T): T => {
    try {
      return ask();
    } catch (e) {
      s.log(`${what} was left out: ${wordsOf(e)}`);
      return otherwise;
    }
  };
  const resumesPlan = (id: string): boolean => {
    const c = s.conversations.get(id);
    const turn = open.get(id);
    return turn !== undefined && c?.messages.at(-1)?.status === 'done' && (c.queued ?? []).some((q) => q.wake?.why === 'wake.approvedPlan' && (!c.stopped || c.sendAfterStop === q.id));
  };
  const screen = turnScreen(s, resumesPlan, soft);
  /** Who each session last said still writes, its own turn included. */
  const writers = new Map<string, Extract<EngineEvent, { type: 'writers' }> & { readonly sid: number }>();
  const watch = watching(s, {
    openTools: (id) => [...(open.get(id)?.openTools ?? [])],
    steering: (id) => (open.get(id)?.steering.length ?? 0) > 0,
    writers({ conversation, sid }) {
      const last = writers.get(conversation);
      if (last?.sid !== sid || last.unknown || s.checks.running(conversation) || s.changes.blocked(conversation)) return 'unsure';
      const [only, ...others] = last.active;
      if (only === undefined) return 'none';
      return others.length === 0 && /^turn:./.test(only) ? 'turn' : 'unsure';
    },
    // A lead hears that its child is stuck.
    stalled: (turn) => soft('siblings.stalled', () => s.siblings.stalled(turn), undefined),
    looked: (turn) => soft('siblings.looked', () => s.siblings.looked(turn), undefined),
  });

  const refOf = ({ conversation, reply, sid }: Turn): TurnRef => ({ conversation, reply, sid });
  const stands = (turn: Pick<TurnRef, 'conversation' | 'reply'>): boolean => (open.get(turn.conversation) ?? ending.get(turn.conversation))?.reply === turn.reply;
  const replyOf = (turn: Turn): Readonly<Message> | undefined => s.conversations.get(turn.conversation)?.messages.findLast((m) => m.id === turn.reply);
  const change = (turn: Turn, make: (m: Message) => void): boolean => s.conversations.message(turn.conversation, turn.reply, make);
  /** Every closing save under way, by conversation: one may outlive its turn, and ends with the conversation or with Faber. */
  const closings = new Map<string, Set<() => void>>();
  const cancelClosings = (conversation: string): void => {
    for (const cancel of [...(closings.get(conversation) ?? [])]) cancel();
  };
  /** A stop ends the reply it finds. What an earlier one had finished stays. */
  const cancelCloses = (turn: Turn | undefined): void => {
    if (!turn?.closes) return;
    turn.closes.get(turn.reply)?.();
    delete turn.closing;
  };
  const show = (turn: Turn, now = false): void => screen.show(turn.conversation, turn.reply, now);
  /** Something has the conversation: a new message waits behind it. */
  const taken = (id: string): boolean => {
    const c = s.conversations.get(id);
    return open.has(id) || ending.has(id) || starting.has(id) || moves.has(id) || cuts.has(id) || (c?.compacting ?? false) || c?.messages.at(-1)?.status === 'streaming';
  };

  // ---- Starting a turn ----

  const placeOf = (c: Read) => (file: string): string => (c.area === 'chat' ? `attachments/${file}` : `${s.dataDir}/attachments/${c.id}/${file}`);
  const withFiles = (c: Read, text: string, files: readonly string[] = []): string => withAttachments(text, c.area, files.map(placeOf(c)));

  /** The pictures of what never reached a CLI go with this message: they are on no file it could open. */
  const missedImages = (turn: Turn, work: Dispatch): Image[] => {
    const c = s.conversations.get(work.conversation);
    if (!c || isCliCommand(work.pick.vendor, work.text)) return [];
    const said = contextMessages(c as Conversation);
    const all = said.slice(0, Math.max(0, said.findIndex((m) => m.id === turn.reply) - 1));
    return missedPictures(all, work.pick.vendor, reached).flatMap((m) => m.images ?? []);
  };

  /** What goes to the CLI: with all that was said before when its session knows none of it. */
  const textFor = (turn: Turn, work: Dispatch, fresh: boolean, reset: boolean): string => {
    const c = s.conversations.get(work.conversation);
    if (!c || isCliCommand(work.pick.vendor, work.text)) return work.text;
    const said = contextMessages(c as Conversation);
    const at = said.findIndex((m) => m.id === turn.reply);
    const all = said.slice(0, Math.max(0, at - 1));
    const before = fresh ? all : unheard(all, work.pick.vendor, reached);
    const words = work.whole ? work.text : before.length === 0 ? withMissed(all, work.text, work.pick.vendor, reached, placeOf(c)) : withHistory(before, work.text, c.temporary ? 'temporary' : reset ? 'reset' : 'other', placeOf(c), missedPictures(all, work.pick.vendor, reached));
    const news = [undone.get(c.id), s.changes.notice(c.id)].filter((one) => typeof one === 'string').join('\n\n');
    undone.delete(c.id);
    if (news !== '') turn.undone = news;
    const again = maybeRead.has(said[at - 1]?.id ?? '') ? `${MAYBE_READ}\n\n${words}` : words;
    const text = news === '' ? again : `${news}\n\n${again}`;
    // A session given the whole history has the person's words already.
    const whole = work.whole || (fresh && before.length > 0) ? text : s.sessions.context.pinned(c.id, text);
    const told = s.waits.withLost(c.id, whole);
    const rules = rulesReminder(followed(s.store.modelInstructions.now(), work.pick.vendor, available(s, work.pick).model));
    return inTheirLanguage(rules === undefined ? told : `${told}\n\n${rules}`, c.messages.findLast((m) => m.role === 'user' && !m.wake)?.text ?? '');
  };
  const inTheirLanguage = (text: string, words: string): string => withLanguageNote(text, words, resolveLanguage(s.store.settings.now().language, systemLanguages()));
  /** An update of Faber or of a tool is being put in: the restart would cut what starts now. */
  const nothingHeld = (): void => {
    if (installing()) throw new Fail('error.update.activeOperations');
  };
  /** Why no turn of this conversation may start now, whoever asks for it. */
  const mayStart = (id: string): void => {
    nothingHeld();
    if (s.changes.blocked(id)) throw new Fail('error.rewind.busy');
  };
  /** Keeps what Faber added around the person's words, without holding the turn: the reply shows it once it is on the disk. */
  const record = ({ conversation, reply }: Pick<TurnRef, 'conversation' | 'reply'>, given: LiveSession['given'], body: string): void => {
    const c = s.conversations.get(conversation);
    if (!c || c.temporary) return;
    const at = c.messages.findLastIndex((m) => m.id === reply);
    const asked = c.messages.slice(0, Math.max(0, at)).findLast((m) => m.role === 'user');
    const kept = texts
      .keep(conversation, [...given, ...around(asked?.wake ? undefined : asked?.text, body)])
      .then((sent) => {
        if (sent.length > 0 && reach.get(reply) !== false && s.conversations.message(conversation, reply, (m) => void (m.sent = sent))) screen.show(conversation, reply);
      })
      .catch((e: unknown) => s.log(`what was sent for a reply was not kept: ${wordsOf(e)}`))
      .finally(() => recording.delete(kept));
    recording.add(kept);
  };
  /**
   * This account may not take the turn. It moves to another, or waits for the reset; what the person did not pick by hand also
   * leaves an account that bills by use while another has room. Otherwise the reply says why.
   */
  const elsewhere = async ({ conversation, reply, pick, byHand }: Dispatch, why: string): Promise<void> => {
    const billed = why === 'error.billedPerUse' || why === 'error.billingUnknown';
    const room = (): boolean => s.routing.vendors().some((vendor) => vendor !== pick.vendor && s.routing.whyNot(vendor, undefined, false, 'turn') === null);
    if (why === 'error.quotaOut' || (billed && !byHand && room())) {
      const moved = await s.routing.recover(conversation, reply).catch((e: unknown) => {
        s.log(`a turn could not move to another account: ${wordsOf(e)}`);
        return false;
      });
      if (moved) return;
    }
    throw new Fail(why);
  };
  /** Whoever waits only to hear that the message of a conversation was taken. */
  const accepted = new Map<string, () => void>();
  const dispatch = async (work: Dispatch): Promise<void> => {
    const { conversation, reply, pick } = work;
    const before = open.get(conversation);
    const message = s.conversations.get(conversation)?.messages.findLast((m) => m.id === reply);
    if (!message) throw new Fail('error.messageGone');
    mayStart(conversation);
    // Money first: an account that is billed by use, or has no quota left, is not spent on without the person.
    const why = s.routing.whyNot(pick.vendor, available(s, pick).model ?? undefined, work.byHand, 'turn', { conversation, reply });
    if (why !== null) return elsewhere(work, why);
    const turn: Turn = { ...newStream(message), conversation, reply, sid: 0, work, retried: before?.reply === reply && before.retried, resumed: false, admitted: before?.reply === reply && before.admitted, steering: [], pressed: new Set() };
    cancelCloses(before);
    open.set(conversation, turn);
    // Its session goes with the attempt: a line it was handed and never took in waits in the queue again.
    if (before && before.steering.length > 0 && unsend(conversation, before)) showQueue(conversation);
    const cleaning = scratch.get(conversation);
    change(turn, (m) => {
      m.vendor = pick.vendor;
      if (pick.model === null) delete m.model;
      else m.model = pick.model;
      // A model on this PC has levels of its own.
      const effort = pick.vendor === 'local' ? effortOf(s.store.localModels.now().models.find(({ id }) => id === pick.model), askedOf(s.conversations.get(turn.conversation)?.choice, pick.effort)) : pick.effort;
      if (effort) m.effort = effort;
      else delete m.effort;
      // Sent again, it keeps why it was chosen. What moved it to another AI said so already.
      if (m.reason === 'reason.routing' || m.reason === 'reason.waiting') m.reason = pick.reason;
      // A model picked again after a limit is not the one learning lifted.
      if (m.pace?.kind === 'learned' && pick.pace?.kind !== 'learned') {
        if (pick.pace) m.pace = pick.pace;
        else delete m.pace;
      }
      m.status = 'streaming';
      m.openingSession = true;
      delete m.waitUntil;
      delete m.error;
      delete m.finishedAt;
    });
    const now = s.conversations.get(conversation) as Read;
    // A model on this PC fills the memory by itself, and would wait for what only it can free.
    if (pick.vendor !== 'local' && !turn.admitted && unattended(now, reply)) return waitForRoom(turn, work);
    const { area } = now;
    // The message is kept and may run: the screen is answered now, as a copy of a big project or a look through its files takes
    // seconds. Nothing was waited for since this turn took the conversation, so it is this message that is answered for.
    if (!now.temporary) accepted.get(conversation)?.();
    // Its own copy of the project is made before anything runs or is looked at there.
    if (area === 'project') await s.copies.ready(conversation, reply);
    // The last turn's temporary files go before this one makes its own.
    if (cleaning) await cleaning;
    s.conversations.edit(conversation, 'turns', (c) => delete c.projectStartPending);
    // The files as they are before the turn writes: the person counts on taking the changes back.
    await s.changes.capture(refOf(turn));
    if (!stands(turn)) return;
    show(turn, true);
    const wanted = (): boolean => open.get(conversation) === turn;
    const started = await s.sessions.start(conversation, pick, 'turn', wanted).catch((e: unknown) => {
      // The person stopped it: how its start ended is nobody's error.
      if (wanted()) throw e;
      return null;
    });
    // A session that opened for it all the same rests from now on.
    if (!started || !wanted()) return s.news.say('work', { conversation });
    const { live, fresh, reset } = started;
    // A session that goes on has Faber's rules file made again too. It is whole before the AI has the words: written later, it
    // would come back after an undo of this turn.
    if (area === 'project') await s.projects.rulesFile(conversation);
    if (!wanted()) return s.news.say('work', { conversation });
    // A turn the CLI began by itself and Faber interrupted ends first: its end is not this reply's.
    while (cuts.has(conversation)) {
      await cuts.get(conversation)?.over;
      if (!wanted()) return s.news.say('work', { conversation });
    }
    // The quota may have run out during all that: money is asked again right before the message goes.
    const late = s.routing.whyNot(pick.vendor, available(s, pick).model ?? undefined, work.byHand, 'turn', { conversation, reply });
    if (late !== null) return elsewhere(work, late);
    // Its process may have gone since it was handed over: what is sent there would be lost.
    if (live.retiring || s.sessions.live(conversation)?.sid !== live.sid) {
      if (turn.retried) throw new Fail('error.driverStopped');
      return startAgain(turn, work);
    }
    turn.sid = live.sid;
    turn.resumed = !fresh;
    written.hold(conversation, live.folder);
    const mode = fallbackNote(live.permissions, live.runs);
    change(turn, (m) => {
      if (mode === null) delete m.mode;
      else m.mode = live.vendor === 'local' ? 'mode.fallback.local' : mode;
    });
    // It said its model before this turn: only the reply it says it in names the one it was asked for, as Rust does.
    if (live.model !== undefined) {
      change(turn, (m) => {
        m.model = live.model as string;
        delete m.openingSession;
      });
    }
    const text = textFor(turn, work, fresh, reset ?? false);
    const { ahead, body, images } = s.sessions.first(conversation, text, [...missedImages(turn, work), ...work.images]);
    computerOf(s)?.turn(conversation, reply, false);
    // Before it goes: the driver may say at once that it never left.
    reach.set(reply, true);
    s.sessions.context.handed(conversation, work.text);
    live.session.send({ text: ahead + body, images });
    watch.listen(refOf(turn));
    record(turn, isBlank(ahead) ? live.given : [...live.given, { kind: 'guide', text: trim(ahead) }], body);
    s.news.say('turnStarted', { ...refOf(turn), vendor: pick.vendor });
    s.news.say('work', { conversation });
    show(turn, true);
  };
  /** Work nobody is there for starts once the memory has room. Whoever sent it goes on; everything is asked again after the wait. */
  const waitForRoom = (turn: Turn, work: Dispatch): void => {
    const waiting = new AbortController();
    turn.stopWaiting = () => waiting.abort();
    show(turn, true);
    s.sessions.room(turn.conversation, turn.conversation, waiting.signal).then(
      () => {
        if (open.get(turn.conversation) !== turn) return;
        turn.admitted = true;
        dispatch(work).catch((e: unknown) => void (stands(turn) && fail(turn, keyOf(e))));
      },
      // Given up: whoever did that ended the turn.
      () => {},
    );
  };
  /** The model that answers, and the one it was started with when that is another. */
  const named = (m: Message, pick: ModelPick | undefined, model: string): void => {
    m.model = model;
    const asked = pick === undefined ? null : available(s, pick).model;
    if (asked !== null && !sameModel(asked, model)) m.askedModel = asked;
    // Antigravity says its own model first and the one it was asked for right after.
    else delete m.askedModel;
    delete m.openingSession;
  };

  /** Auto's own pick for this request; the fallback when it has none. The reply says why, by the router or here. */
  const routed = async (turn: Turn, asked: Asked, fallback: ModelPick): Promise<ModelPick> => {
    const { conversation } = turn;
    const images = asked.images?.length ?? 0;
    const pick = await s.routing.route({ conversation, text: asked.text, images, attached: images + (asked.attachments?.length ?? 0), fileBytes: asked.fileBytes ?? 0 }) ?? fallback;
    if (AUTO_REASONS.has(pick.reason)) change(turn, (m) => void (m.acts?.some((act) => act.kind === 'route') || (m.acts = [...(m.acts ?? []), routeAct(pick, { who: 'faber' })])));
    return pick;
  };
  /** What Auto falls back to at the level the turn runs at. Throws when no AI may run there: nothing is saved of such a message. */
  const fallbackOf = (choice: Choice, area: Area, project: string | undefined, text: string, level: () => PermissionMode): ModelPick => {
    const pick = s.routing.fallback(choice, area, project);
    if (choice.vendor !== 'auto') return pick;
    return s.routing.offAntigravity(researchQuestion(text) === undefined ? level() : 'plan', pick);
  };
  /** Puts the message and its reply in the record, on the disk, and starts it. A save that fails leaves nothing behind. */
  const begin = async (id: string, asked: Asked, fallback: ModelPick, keepChoice = false): Promise<void> => {
    const c = s.conversations.get(id);
    if (!c) throw new Fail('error.conversationGone');
    const at = s.clock.now();
    const auto = asked.choice.vendor === 'auto';
    const before = { choice: c.choice, updatedAt: c.updatedAt, stopped: c.stopped, waitingOn: c.waitingOn, title: c.title, count: c.messages.length };
    // The files were saved for it already when it was to join a turn that ended first.
    const point = s.changes.steered(asked.id);
    const question: Message = {
      ...newMessage(asked.id, 'user', asked.text, at),
      ...(asked.images?.length ? { images: asked.images } : {}),
      // An empty list too: only a message that waited, or one of Faber's own, has none.
      ...(asked.attachments ? { attachments: asked.attachments } : {}),
      ...(asked.wake ? { wake: asked.wake, acts: [wakeAct(asked.wake, asked.text)] } : {}),
      ...(point ? { rewind: point } : {}),
    };
    const reply: Message = {
      ...newMessage(point?.turnId ?? s.newId(), 'assistant', '', at),
      ...(auto ? { reason: 'reason.routing' } : { vendor: fallback.vendor, ...(fallback.model === null ? {} : { model: fallback.model }), reason: fallback.reason }),
      ...(!auto && sessionWasLost(c, fallback.vendor) && !forks(c, fallback.vendor) ? { note: 'note.historyResent' } : {}),
      tools: [],
      status: 'streaming',
    };
    const turn: Turn = { ...newStream(reply), conversation: id, reply: reply.id, sid: 0, retried: false, resumed: false, admitted: false, steering: [], pressed: new Set() };
    open.set(id, turn);
    s.conversations.edit(id, 'turns', (r) => {
      if (!keepChoice) r.choice = { ...asked.choice, ...(auto || asked.choice.vendor === 'local' ? {} : { effort: asked.choice.effort ?? EFFORT }) };
      if (auto && !keepChoice) delete r.choice?.effort;
      delete r.stopped;
      // In the same write as the message it becomes: on the disk it is always in one of the two.
      if (r.queued?.some((q) => q.id === asked.id)) r.queued = r.queued.filter((q) => q.id !== asked.id);
      r.updatedAt = at;
    });
    s.conversations.edit(id, 'turns', (r) => delete r.waitingOn);
    // In the first save already: the list leaves out a conversation without a title, so a crash right after would hide it.
    const title = before.title === '' ? titleOf(asked.text, s.store.settings.now().language ?? 'en') : undefined;
    if (title !== undefined) s.conversations.title(id, title, 'first');
    // In the same write as the message, so research never runs with more access than Plan.
    const research = planResearch(s, id, asked.text);
    // Not when Auto's route is back: the screen opens the conversation right after this and hears of no copy later.
    const unname = soft('copies.name', () => s.copies.name(id), undefined);
    try {
      await s.conversations.appendSaved(id, [question, reply]);
    } catch (e) {
      unname?.();
      research?.undo();
      if (open.get(id) === turn) open.delete(id);
      if (title !== undefined) s.conversations.title(id, '', 'first');
      s.conversations.edit(id, 'turns', (r) => {
        if (before.choice) r.choice = before.choice;
        else delete r.choice;
        if (before.stopped) r.stopped = true;
        r.updatedAt = before.updatedAt;
      });
      if (before.waitingOn) s.conversations.edit(id, 'turns', (r) => void (r.waitingOn = before.waitingOn as NonNullable<typeof before.waitingOn>));
      throw e;
    }
    if (title !== undefined && before.count === 0) names.watch(id, title);
    s.changes.forgetSteer(asked.id);
    s.news.say('listed', { conversation: id });
    // A start that was only getting ready lets go of the place.
    s.news.say('work', { conversation: id });
    screen.show(id, question.id, true);
    research?.applied();
    if (!stands(turn)) return;
    const start = async (): Promise<void> => {
      // It may have waited in the queue while the settings changed: the reply says why it did not run.
      checkResearch(s, asked.text);
      const pick = auto ? await routed(turn, asked, fallback) : fallback;
      if (!stands(turn)) return;
      if (auto) {
        const current = s.conversations.get(id);
        if (current && sessionWasLost(current, pick.vendor, reply.id) && !forks(current, pick.vendor)) change(turn, (m) => void (m.note = 'note.historyResent'));
      }
      const words = withFiles(c, researchQuestion(asked.text) ?? asked.text, asked.attachments);
      const noted = s.routing.noted(id, reply.id, words);
      const text = c.sideOf === undefined || isCliCommand(pick.vendor, words) ? noted : await withMain(s, id, pick.vendor, noted);
      if (!stands(turn)) return;
      await dispatch({ conversation: id, reply: reply.id, pick, text, images: asked.images ?? [], byHand: !auto && personsMessage(s.conversations.get(id) as Read, reply.id) !== undefined });
    };
    // The reply never got a CLI: it ends with the error instead of staying at work for good.
    const failed = (e: unknown): void => void (stands(turn) && fail(turn, keyOf(e)));
    // Auto may ask a model first: the message is on the disk, so whoever sent it goes on.
    if (auto) return void start().catch(failed);
    await start().catch((e: unknown) => {
      failed(e);
      throw e;
    });
  };

  // ---- The end of a turn ----

  const said = (ref: TurnRef, ok: boolean): void => {
    const { conversation } = ref;
    const next = starting.get(conversation);
    if (next) return void next.after.push(() => said(ref, ok));
    // Told once that one is over. Whoever takes the conversation by then has an end of its own.
    const cutting = cuts.get(conversation);
    if (cutting) return void cutting.after.push(() => said(ref, ok));
    if (taken(conversation)) return;
    const c = s.conversations.get(conversation);
    if (!c) return;
    s.news.say('turnEnded', { ...ref, ok, stopped: c.stopped ?? false, end: endKind(c) });
    soft('changes.seal', () => s.changes.seal(conversation), undefined);
  };
  /** The reply ends with this error and never ran. */
  const fail: Turns['fail'] = ({ conversation, reply }, error) => {
    if (closing) return;
    const turn = open.get(conversation) ?? ending.get(conversation);
    const ref: TurnRef = { conversation, reply, sid: turn?.reply === reply ? turn.sid : 0 };
    if (turn?.reply === reply) {
      cancelCloses(turn);
      flush(turn, false);
      turn.stopWaiting?.();
      doubt(turn);
      open.delete(conversation);
      ending.delete(conversation);
    }
    computerOf(s)?.endTurn(conversation);
    watch.over(conversation, reply);
    written.letGo(conversation);
    s.sessions.context.drop(conversation);
    s.conversations.message(conversation, reply, (m) => {
      m.status = 'error';
      m.error = error;
      delete m.openingSession;
      delete m.permissions;
    });
    names.answered(conversation, false);
    unsend(conversation, turn);
    screen.show(conversation, reply, true);
    s.news.say('listed', { conversation });
    s.news.say('work', { conversation });
    drain(conversation);
    said(ref, false);
  };
  /** What was handed to the turn and not taken in goes out like the rest of the queue. */
  const unsend = (id: string, turn: Turn | undefined): boolean => {
    if (turn && s.sessions.live(id)?.sid !== turn.sid) for (const message of turn.steering) maybeRead.add(message);
    if (turn) turn.steering.length = 0;
    if (!s.conversations.get(id)?.queued?.some((q) => q.sending)) return false;
    s.conversations.edit(id, 'turns', (c) => {
      c.queued = (c.queued ?? []).map((q) => {
        const { sending: _, ...rest } = q;
        return rest;
      });
    });
    return true;
  };
  const finish = (turn: Turn): void => {
    const { conversation } = turn;
    cancelCloses(turn);
    turn.stopWaiting?.();
    written.letGo(conversation);
    computerOf(s)?.endTurn(conversation);
    s.sessions.commands.turnOver(conversation, turn.sid);
    const reply = replyOf(turn);
    if (!reply) return void open.delete(conversation);
    // A reply a fatal error cut still has the words that were held back for a closing block.
    flush(turn, false);
    const ok = reply.status === 'done';
    soft('helpers', () => (ok ? s.helpers.settle(conversation) : s.helpers.stop(conversation)), undefined);
    soft('approvals.turnOver', () => s.approvals.turnOver(conversation), undefined);
    const live = s.sessions.live(conversation);
    if (turn.steering.length > 0 && live?.sid === turn.sid && vendorDriver(live.vendor) === 'claude') {
      // Claude Code reads a line it was handed at the turn's next step; one still unread when the turn ends is the next turn
      // by itself, after a stop too. Nothing starts before it. With its process gone nobody reads it: it goes out again.
      turn.held = { read: soft('waits.read', () => s.waits.read(conversation, turn.reply), null) };
      s.conversations.edit(conversation, 'turns', (c) => void (c.updatedAt = s.clock.now()));
      show(turn, true);
      s.news.say('listed', { conversation });
      return;
    }
    end(turn);
  };
  /**
   * The process went before the first word: nobody knows whether it read the question. A reply that says something, asked
   * something (a plan may have no words of its own) or was ended by its CLI shows it did.
   */
  const doubt = (turn: Turn): void => {
    const reply = replyOf(turn);
    if (!nothingSaid(reply) || turn.asked || reply?.status === 'done') {
      reach.delete(turn.reply);
      const said = s.conversations.get(turn.conversation)?.messages ?? [];
      maybeRead.delete(said[said.findLastIndex((m) => m.id === turn.reply) - 1]?.id ?? '');
    }
    else if (s.sessions.live(turn.conversation)?.sid !== turn.sid) notRead(turn);
  };
  const notRead = (turn: Turn): void => {
    reach.set(turn.reply, false);
    if (turn.undone !== undefined) undone.set(turn.conversation, turn.undone);
    delete turn.undone;
  };
  const end = (turn: Turn, readBefore?: { readonly read: string | null }): void => {
    const { conversation } = turn;
    open.delete(conversation);
    doubt(turn);
    const unsent = unsend(conversation, turn);
    tidyFolder(turn);
    const ok = replyOf(turn)?.status === 'done';
    // Its own request goes with it; a compaction an earlier turn started does not.
    if (!ok && !s.conversations.get(conversation)?.compacting) s.sessions.context.drop(conversation);
    s.conversations.edit(conversation, 'turns', (c) => {
      c.updatedAt = s.clock.now();
      // A note about a compaction that this turn never took in is not worth one of its own.
      if (c.queued) c.queued = c.queued.filter((q) => q.wake?.why !== 'wake.recalled');
    });
    const approving = replyOf(turn)?.permissions?.some((p) => p.tool === 'ExitPlanMode') ?? false;
    if (!approving && !readBefore) {
      ending.set(conversation, turn);
      if (soft('checks.holdsEnd', () => s.checks.holdsEnd(refOf(turn)), false)) {
        shown(turn, ok, unsent);
        return;
      }
      ending.delete(conversation);
    }
    const read = readBefore ? readBefore.read : soft('waits.read', () => s.waits.read(conversation, turn.reply), null);
    if (soft('sessions.background', () => s.sessions.background(conversation), null)) soft('waits.waitForCommand', () => s.waits.waitForCommand(conversation, turn.reply), undefined);
    shown(turn, ok, unsent);
    goOn(turn, ok, approving, read);
  };
  /** A chat's own folder keeps no temporary files of the turn that ended, and its reply shows the files the turn made. */
  const tidyFolder = (turn: Turn): void => {
    // A cancelled first start made no files. Its cleanup would also replace the previous turn's pending cleanup.
    if (turn.sid === 0 && !turn.retried && !turn.work?.again) return;
    const { conversation } = turn;
    const c = s.conversations.get(conversation);
    const since = replyOf(turn)?.at;
    if (c?.area !== 'chat' || since === undefined) return;
    // Beside another one the folder is that one's, which may be at work in it: nothing is cleaned, and its files are not this reply's.
    if (c.sideOf !== undefined && taken(c.sideOf)) return;
    const own = c.workingFolder === undefined && c.sideOf === undefined;
    const look = async (): Promise<void> => {
      const folder = await s.conversations.folder(conversation);
      if (own) await cleanTmp(folder).catch(() => {});
      const files = await newFiles(folder, since);
      if (files.length === 0) return;
      s.conversations.message(conversation, turn.reply, (m) => void (m.files = files));
      show(turn, true);
    };
    const tidying = look().catch(() => {}).finally(() => void (scratch.get(conversation) === tidying && scratch.delete(conversation)));
    scratch.set(conversation, tidying);
  };
  const shown = (turn: Turn, ok: boolean, unsent: boolean): void => {
    const { conversation } = turn;
    show(turn, true);
    names.answered(conversation, ok);
    s.news.say('listed', { conversation });
    if (unsent) showQueue(conversation);
    s.news.say('work', { conversation });
  };
  /** What the person sent on after Stop goes out now that the conversation is free. */
  const sendAsked = (id: string): boolean => {
    const requested = s.conversations.get(id)?.sendAfterStop;
    // One still being saved goes out when that ended.
    if (requested === undefined || saving.has(requested)) return false;
    s.conversations.edit(id, 'turns', (c) => delete c.sendAfterStop);
    sendQueued(id, requested).catch((e: unknown) => s.log(`a message sent after Stop stayed in the queue: ${keyOf(e)}`));
    return true;
  };
  const goOn = (turn: Turn, ok: boolean, approving: boolean, read: string | null): void => {
    const { conversation } = turn;
    if (!sendAsked(conversation) && !approving) drain(conversation);
    if (!approving) soft('waits.goOn', () => s.waits.goOn(conversation, read), undefined);
    const over = (): void => {
      if (!taken(conversation)) soft('waits.carryOn', () => s.waits.carryOn(conversation), false);
      said(refOf(turn), ok);
    };
    const cutting = cuts.get(conversation);
    if (cutting) cutting.after.push(over);
    else over();
  };
  const checked: Turns['checked'] = (ref) => {
    const turn = ending.get(ref.conversation);
    if (turn?.reply !== ref.reply) return;
    ending.delete(ref.conversation);
    const ok = replyOf(turn)?.status === 'done';
    const read = soft('waits.read', () => s.waits.read(ref.conversation, turn.reply), null);
    shown(turn, ok, false);
    goOn(turn, ok, false, read);
  };

  const completion = (m: Message, c: Read, now: number): void => {
    delete m.nudge;
    delete m.selfCheck;
    delete m.look;
    if (m.status !== 'done') {
      delete m.finishedAt;
      delete m.took;
      return;
    }
    m.took = Math.max(0, now - m.at);
    m.finishedAt ??= now;
    if (!soft('offers', () => s.switches.automatic('offers'), false)) return;
    const others = c.messages.filter((other) => other.id !== m.id);
    const before = { selfCheck: others.findLast((other) => other.role === 'assistant')?.selfCheck ?? false, modelBar: others.some((other) => other.nudge?.reason === 'nudge.modelBar') };
    const offer = offerOf(m, c.area, soft('candidates', () => candidates(s.routing.vendors(), s.routing.codexModels().map((model) => model.id)), []), before);
    if (offer?.kind === 'rung') m.nudge = offer.nudge;
    else if (offer && !s.switches.off('checks')) m.selfCheck = true;
    const look = lookOf(m);
    if (look) m.look = look;
  };
  const cacheUse = cacheHealth(s);
  /** What a turn cost goes to the account that paid, whether or not a reply shows it. */
  const counted = (conversation: string, vendor: Vendor, model: string, startedAt: number, event: DoneEvent): number | undefined => {
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens, incomplete, costTotalUsd: native } = event;
    const cost = native ?? apiPriceForPrompt(model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens, vendor === 'codex' ? 0 : inputTokens) ?? undefined;
    soft('routing.spent', () => s.routing.spent({ part: 'main', conversation, vendor, model, startedAt, ...(cost === undefined ? {} : { costUsd: cost }), incomplete: cost === undefined || ((native === undefined || vendor === 'codex') && incomplete) }), undefined);
    return cost;
  };
  const done = (turn: Turn, event: DoneEvent): void => {
    const { conversation } = turn;
    const c = s.conversations.get(conversation);
    const reply = replyOf(turn);
    const live = s.sessions.live(conversation);
    if (!c || !reply) {
      cancelCloses(turn);
      return void open.delete(conversation);
    }
    // A turn completed before it was interrupted (an approved plan) stays done while its counters arrive.
    const ended = reply.status === 'done';
    const ok = event.ok || ended;
    if (!ok) cancelCloses(turn);
    const byPerson = c.stopped ?? false;
    const limit = !ok && planLimit(event.reason);
    // A reply Faber cut for its silence says so only if it really ended stopped: one that finished meanwhile is fine.
    const silent = !ok && watch.silenced(conversation, turn.reply);
    const why = silent ? SILENT : ok || byPerson || limit || turn.why === undefined || KEPT_REASONS.has(turn.why) ? undefined : turn.why;
    delete turn.why;
    watch.over(conversation, turn.reply);
    const vendor = reply.vendor ?? live?.vendor ?? 'claude';
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens, incomplete } = event;
    const model = live?.model ?? reply.model ?? '';
    cacheUse(conversation, vendor, model, live, event);
    const now = s.clock.now();
    const cost = counted(conversation, vendor, model, reply.at, event);
    change(turn, (m) => {
      m.status = !ok ? 'stopped' : turn.block ? 'streaming' : 'done';
      if (why !== undefined) m.error = why;
      if (cost !== undefined) m.costUsd = (m.costUsd ?? 0) + cost;
      m.inputTokens = (m.inputTokens ?? 0) + inputTokens;
      m.outputTokens = (m.outputTokens ?? 0) + outputTokens;
      m.cacheReadTokens = (m.cacheReadTokens ?? 0) + cacheReadTokens;
      m.cacheWriteTokens = (m.cacheWriteTokens ?? 0) + cacheWriteTokens;
      m.cacheWrite1hTokens = (m.cacheWrite1hTokens ?? 0) + cacheWrite1hTokens;
      if (incomplete) m.incomplete = true;
      // Codex plans and edited drafts restored after a failed save outlive the process.
      const retry = ended && m.permissions?.some((p) => p.tool === 'ExitPlanMode' && field(p.input, 'retryEdited') === true);
      if (ok && (vendor === 'codex' || retry) && m.permissions) m.permissions = m.permissions.filter((p) => p.tool === 'ExitPlanMode');
      else delete m.permissions;
      delete m.openingSession;
      completion(m, c, now);
    });
    soft('plans.spend', () => s.plans.spend(conversation, cost ?? null), undefined);
    // Claude Code runs a line it was handed and had not read as its next turn: that turn goes on instead of this one.
    const unread = live?.vendor === 'claude' && turn.steering.length > 0;
    if (!ok && !byPerson && !unread && soft('routing.overloaded', () => s.routing.overloaded(refOf(turn), why), false)) {
      Object.assign(turn, { breakPending: true, settled: false });
      return watch.listen(refOf(turn));
    }
    // An update leaves a running process on the old version: the next message starts the updated program.
    if (why === 'reason.fail.cliTooOld') s.sessions.retire(conversation, true);
    // The CLI sends the whole session each time, so what the engine of a model on this PC refused once it refuses for good (a
    // picture the agent opened, 2026-12-30). The next message starts a new session with the words said so far.
    if (vendor === 'local' && why === 'reason.fail.rejected') {
      s.sessions.retire(conversation, true);
      s.sessions.forget(conversation, vendor);
    }
    if (!ok && !byPerson && moveBroke(turn, limit)) return;
    if (limit) return limited(turn, event.reason);
    if (ended) s.sessions.retire(conversation, true);
    if (ok && (turn.block || turn.closes?.size)) {
      turn.closing = true;
      return closeReply(turn, now);
    }
    finish(turn);
  };
  /** A message taken into the turn ends the old reply too, but the CLI goes straight on to the new one. */
  const closeReply = (turn: Turn, now?: number): void => {
    const { conversation, reply, block } = turn;
    if (!block) return;
    delete turn.block;
    const controller = new AbortController();
    const saved = soft('plans.closed', () => s.plans.closed(refOf(turn), block, controller.signal), undefined);
    const closes = (turn.closes ??= new Map<string, () => void>());
    const over = (): void => {
      closes.delete(reply);
      const all = closings.get(conversation);
      if (all?.delete(abort) && all.size === 0) closings.delete(conversation);
    };
    const abort = (): void => {
      over();
      cancel();
      controller.abort();
      if (reply !== turn.reply && s.conversations.get(conversation)) screen.show(conversation, reply, true);
    };
    const close = (ok: boolean): void => {
      if (controller.signal.aborted) return;
      over();
      cancel();
      if (!ok) controller.abort();
      const c = s.conversations.get(conversation);
      if (!c) return;
      s.conversations.message(conversation, reply, (m) => {
        m.status = ok ? 'done' : 'error';
        if (!ok) m.error = 'error.chat.saveFailed';
        if (now !== undefined) completion(m, c, now);
      });
      if (turn.reply !== reply) screen.show(conversation, reply, true);
      if (turn.closing && !closes.size && open.get(conversation) === turn) finish(turn);
    };
    const cancel = s.clock.after(30_000, () => close(false));
    if (!saved) return close(true);
    closes.set(reply, abort);
    closings.set(conversation, (closings.get(conversation) ?? new Set()).add(abort));
    void saved.then(() => close(true), () => close(false));
  };
  /** It had moved here from another AI, and its reply is ended as it was there. */
  const moveBroke = (turn: Turn, limit: boolean): boolean => soft('routing.moveBroke', () => s.routing.moveBroke(turn, limit), false);
  /** The plan's limit ended it: it moves to another vendor, waits for the reset, or says that it cannot go on. */
  const limited = (turn: Turn, words: string): void => {
    const { conversation, reply } = turn;
    const vendor = replyOf(turn)?.vendor ?? 'claude';
    soft('routing.limited', () => s.routing.limited(vendor, words), undefined);
    soft('helpers.stop', () => s.helpers.stop(conversation), undefined);
    s.sessions.retire(conversation, true);
    s.routing.recover(conversation, reply).then(
      (goesOn) => void (!goesOn && stands(turn) && finish(turn)),
      (e: unknown) => void (stands(turn) && fail(turn, keyOf(e))),
    );
  };

  /** Its CLI no longer has the session this start went on from, in the words each says it. */
  const sessionLost = (message: string): boolean => /no rollout found|no conversation found|already has an active writer/i.test(message);
  /** Nothing of the reply ran yet, in this try or in one before it: it may begin again unasked. */
  const untried = (turn: Turn): boolean => !turn.retried && !turn.work?.again && nothingSaid(replyOf(turn));
  const nothingSaid = (m: Readonly<Message> | undefined): boolean => m !== undefined && isBlank(m.text) && !m.thinking && !m.tools?.length;
  /** On a new session, with what was said before in the message. */
  const startAgain = (turn: Turn, work: Dispatch): void => {
    const c = s.conversations.get(turn.conversation);
    change(turn, (m) => {
      if (contextMessages(c as Conversation).findIndex((one) => one.id === turn.reply) > 1) m.note = 'note.historyResent';
      else delete m.note;
    });
    onNew(turn, work);
  };
  const onNew = (turn: Turn, work: Dispatch): void => {
    turn.retried = true;
    dispatch(work).catch((e: unknown) => void (open.get(turn.conversation)?.reply === turn.reply && fail(turn, keyOf(e))));
  };
  const broke = (turn: Turn, event: Extract<EngineEvent, { type: 'error' }>): void => {
    const { conversation, work } = turn;
    if (!event.fatal) {
      change(turn, (m) => void (m.error = event.message));
      return show(turn);
    }
    cancelCloses(turn);
    // Its message may be in Codex's history already: only the person sends it again.
    const unsure = event.message === SHARED_STOPPED && (s.conversations.get(conversation)?.queued?.some((q) => q.sending) ?? false);
    const words = unsure ? DELIVERY_UNKNOWN : watch.silenced(conversation, turn.reply) ? saidOf(event.message) : event.message;
    watch.over(conversation, turn.reply);
    const reply = replyOf(turn);
    // The counters of a turn that had ended never came: missing ones are not shown as zero.
    if (reply?.status === 'done' && !unsure) {
      change(turn, (m) => void (m.incomplete = true));
      return finish(turn);
    }
    const stopped = s.conversations.get(conversation)?.stopped ?? false;
    const vendor = work?.pick.vendor ?? reply?.vendor;
    // A start that was refused speaks of this request alone: not of the account, nor of the session.
    const rejected = vendor === 'codex' && event.message.startsWith(TURN_START_FAILURE);
    // Killed for not answering the person's own Stop, or because that is how its CLI stops: it stopped, as asked.
    if (stopped && (rejected || event.message === 'error.cli.interruptTimeout' || (vendor !== undefined && interrupted(vendor, event.message)))) {
      change(turn, (m) => {
        m.status = 'stopped';
        delete m.error;
        delete m.permissions;
        delete m.openingSession;
      });
      return finish(turn);
    }
    if (turn.unsent && work && !stopped && !turn.retried && nothingSaid(reply)) return onNew(turn, work);
    // The driver could not take the old thread up again and sent it nothing: what Faber saved may open a new one.
    const unopened = vendor === 'codex' && event.message === IDLE_RESUME_UNCONFIRMED;
    const lost = !rejected && turn.resumed && vendor !== undefined && sessionLost(event.message);
    if (unopened && turn.resumed && work && !stopped && untried(turn) && s.conversations.get(conversation)?.tentative?.codex === undefined) {
      s.sessions.forget(conversation, 'codex');
      return startAgain(turn, work);
    }
    if (lost) {
      const c = s.conversations.get(conversation);
      // Only a session that never took a turn is replaced in silence, and only for a reply that holds no work.
      const silent = c?.tentative?.[vendor] === undefined && !stopped && untried(turn) && !c?.messages.some((m) => m.role === 'assistant' && m.vendor === vendor && m.status !== 'error' && m.id !== turn.reply);
      s.sessions.forget(conversation, vendor);
      if (silent) {
        startAgain(turn, work as Dispatch);
        return;
      }
    }
    change(turn, (m) => {
      m.status = 'error';
      m.error = lost ? 'error.sessionLost' : unopened ? 'reason.codexThreadOpenTimeout' : words;
      delete m.permissions;
      delete m.openingSession;
      delete m.finishedAt;
    });
    // Another agent goes on under these words, and what was held back for a closing block belongs to them.
    flush(turn, false);
    const limit = !lost && !rejected && planLimit(words);
    if (!stopped && moveBroke(turn, limit)) return;
    if (!limit) return finish(turn);
    // What it was handed and never took in died with its process: it waits in the queue again.
    if (unsend(conversation, turn)) showQueue(conversation);
    limited(turn, words);
  };

  // ---- What the session says while the turn runs ----

  const pages = childPages(s);
  const refuse = (live: LiveSession | undefined, event: { readonly id: string }): void => live?.session.helperReply(event.id, false, 'The turn has ended.');
  const permission = (turn: Turn | undefined, live: LiveSession | undefined, event: Extract<EngineEvent, { type: 'permission' }>): void => {
    const deny = (): void => void live?.session.answer(event.requestId, false);
    if (!turn || turn.closing || replyOf(turn)?.status !== 'streaming') return deny();
    // At once, since the CLI may take it back in the same breath. Whatever breaks while it is decided, the answer is no.
    const decided = async (): Promise<void> => {
      await s.approvals.asked(refOf(turn), { requestId: event.requestId, tool: event.tool, input: event.input, askedAt: s.clock.now() });
      watch.weigh(turn.conversation);
    };
    decided().catch((e: unknown) => {
      s.log(`a permission request was refused: ${wordsOf(e)}`);
      deny();
    });
  };
  const stepsAfter = (conversation: string, reply: string): ToolUse[] => {
    const { messages = [] } = s.conversations.get(conversation) ?? {};
    return messages.slice(messages.findLastIndex((m) => m.id === reply) + 1).flatMap((m) => m.tools ?? []);
  };
  /** The result goes to the reply that holds the call, which may be an earlier one. */
  const stepEnded = (conversation: string, turn: Turn | undefined, said: Extract<EngineEvent, { type: 'toolResult' }>, folder: string): void => {
    turn?.openTools.delete(said.id);
    const owner = s.conversations.get(conversation)?.messages.findLast((m) => toolIn(m, said.id));
    const tool = toolIn(owner, said.id);
    // The CLI let go of a helper's call that Faber settles itself: its step stays as it is.
    if (owner && soft('helpers.released', () => s.helpers.released(conversation, said.id), false)) {
      s.news.say('toolEnded', { conversation, reply: owner.id, call: said.id, ok: said.ok, output: said.text });
      return void (turn && handOver(turn));
    }
    // What the agent read of a command was for it alone: its echo stays out of the work log.
    const event = said.ok && tool && readsCommands(tool) ? { ...said, text: '', parts: [] } : said;
    const child = tool?.transcript ? tool.id : tool?.parent;
    // A long failure of a connector comes whole for its last lines, and its page keeps the beginning.
    if (tool && child !== undefined) pages.keep(conversation, child, 'result', !event.ok && (tool.name === 'mcpToolCall' || (tool.name.startsWith('mcp__') && !tool.name.startsWith('mcp__faber__'))) ? takeChars(event.text, TOOL_OUTPUT_CHARS) : event.text, event.id);
    // A helper in the background answers its call as soon as it starts; its end comes as `helperDone`.
    if (owner && tool && (event.declined || !runsInBackground(tool))) {
      const parts = event.parts.length ? partsOf(s).keep(conversation, event.id, event.parts) : [];
      const c = s.conversations.get(conversation);
      // The end of a long failure is what a lead and a check read.
      const failureTail = !event.ok && !event.declined && c?.area === 'project' && !c.temporary && !tool.interrupted ? retainedFailureTail(event.text) : undefined;
      const end = (m: Message): void => void endStep(m, event, parts, folder, s.clock.now(), failureTail, stepsAfter(conversation, owner.id));
      if (tool.parent === undefined) s.conversations.message(conversation, owner.id, end);
      else messageLater(s, conversation, owner.id, end);
      screen.show(conversation, owner.id);
      s.news.say('toolEnded', { conversation, reply: owner.id, call: event.id, ok: event.ok, output: event.text });
      watch.ended(conversation, event.id);
      if (event.ok) written.wrote(conversation, event.id);
    }
    if (turn) handOver(turn);
  };
  const helperDone = (conversation: string, event: Extract<EngineEvent, { type: 'helperDone' }>): void => {
    const owner = s.conversations.get(conversation)?.messages.findLast((m) => toolIn(m, event.id));
    if (!owner) return;
    pages.keep(conversation, event.id, 'result', event.text, event.id);
    s.conversations.message(conversation, owner.id, (m) => {
      if (toolIn(m, event.id)?.ok === undefined) changeTool(m, event.id, (tool) => ({ ...tool, ok: event.ok, ended: s.clock.now(), output: takeChars(event.text, TOOL_OUTPUT_CHARS) }));
      settleFacts(m, event.id, stepsAfter(conversation, owner.id));
    });
    watch.ended(conversation, event.id);
    screen.show(conversation, owner.id);
  };
  const withdrawn = (conversation: string, request: string): void => {
    const owner = s.conversations.get(conversation)?.messages.findLast((m) => m.permissions?.some((p) => p.requestId === request));
    soft('approvals.withdrawn', () => s.approvals.withdrawn(conversation, request), undefined);
    if (!owner) return;
    s.conversations.message(conversation, owner.id, (m) => {
      const left = (m.permissions ?? []).filter((p) => p.requestId !== request);
      if (left.length) m.permissions = left;
      else delete m.permissions;
    });
    watch.weigh(conversation);
    screen.show(conversation, owner.id, true);
  };
  const inProject = (turn: Turn): boolean => s.conversations.get(turn.conversation)?.area === 'project';
  /** A break can be followed by another closing block. Only the last one ends the reply. */
  const flush = (turn: Turn, kept: boolean): void => {
    if (!kept) delete turn.block;
    if (turn.trailer.isEmpty()) return;
    change(turn, (m) => {
      const payload = release(m, turn);
      if (kept && payload) turn.block = payload;
    });
  };
  /** A project's reply may end with a block for Faber alone: its words wait until it is known that they are none. */
  const withoutClosing = (turn: Turn, event: Extract<EngineEvent, { type: 'text' }>): EngineEvent => {
    if (event.text !== '') turn.settled = false;
    return { ...event, text: turn.trailer.feed(event.text) };
  };
  const atBoundary = (turn: Turn, event: EngineEvent): void => {
    if (event.type === 'break' || (event.type === 'tool' && event.parent === undefined)) {
      flush(turn, true);
      turn.trailer.begin(replyOf(turn)?.text.length ?? 0);
    } else if (event.type === 'settled' || event.type === 'mainIdle' || event.type === 'done') flush(turn, event.type !== 'done' || event.ok);
  };
  /** What the reply says or does moves it, and it is not over after all when the main thread goes on. */
  const movesOn = (m: Message, event: EngineEvent): void => {
    m.movedAt = s.clock.now();
    delete m.overloadRetry;
    if (movesReply(event)) delete m.finishedAt;
  };
  /** Words and steps. `runsOn`: the model Faber set for the subagent this step starts. */
  const content = (turn: Turn, event: EngineEvent, runsOn?: RunsOn): void => {
    if (event.type === 'tool' && event.name === 'Helper' && (event.input as { to?: unknown } | null)?.to !== undefined) return;
    const now = s.clock.now();
    const ofChild = movesReply(event) === false;
    const work = (m: Message): void => {
      if (movesReply(event) !== undefined) movesOn(m, event);
      take(m, turn, event, now);
      if (runsOn && event.type === 'tool') changeTool(m, event.id, (tool) => ({ ...tool, runsOn }));
    };
    if (ofChild) messageLater(s, turn.conversation, turn.reply, work);
    else change(turn, work);
    if (event.type === 'tool') watch.started(turn.conversation, event.id);
    if (event.type === 'settled') handOver(turn);
    if (event.type !== 'break') show(turn, event.type === 'settled');
  };

  /** Interrupts it. Nothing else goes to that session until it ended: its end would be taken for the next reply's. */
  const cut = (id: string, { sid, session }: LiveSession, compacting: boolean): void => {
    // The end of a compaction is read by the compaction.
    if (!compacting) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const before = cuts.get(id);
      before?.end();
      cuts.set(id, { sid, over: promise, end: resolve, after: before?.after ?? [] });
      s.news.say('work', { conversation: id });
    }
    session.interrupt();
  };
  /** The interrupted one is over, or its process is: the conversation is free again. */
  const cutOver = (id: string, sid: number): void => {
    const cut = cuts.get(id);
    if (cut?.sid !== sid) return;
    cuts.delete(id);
    cut.end();
    s.news.say('work', { conversation: id });
    if (!sendAsked(id)) drain(id);
    for (const tell of cut.after) tell();
  };
  const heard: Turns['heard'] = (conversation, sid, event) => {
    const under = open.get(conversation);
    const turn = under?.sid === sid ? under : undefined;
    const live = s.sessions.live(conversation);
    if (turn?.closing) {
      if (event.type === 'done' || event.type === 'error' || event.type === 'settled') return;
      // Claude can already be answering a line it had not read when the previous reply ended.
      if (event.type === 'injected' && (live?.sid !== sid || vendorDriver(live.vendor) !== 'claude' || !event.tag || !turn.steering.includes(event.tag))) return;
    }
    // An approved plan ends its reply while the process still closes: it may tell what it used, and starts no more work.
    const over = turn !== undefined && (turn.closing || replyOf(turn)?.status === 'done');
    if (over && LATE.has(event.type)) return;
    // The end of a step of the main agent is saved at once by what the step itself keeps.
    if (turn && ENDS.has(event.type)) messageLater(s, turn.conversation, turn.reply, (m) => movesOn(m, event));
    if (event.type === 'writers') return void writers.set(conversation, { ...event, sid });
    watch.hear(conversation, sid);
    switch (event.type) {
      case 'permission':
        if (turn) turn.asked = true;
        return permission(turn, live, event);
      case 'permissionWithdrawn':
        return withdrawn(conversation, event.requestId);
      case 'toolResult':
        return stepEnded(conversation, turn, event, live?.folder ?? '');
      case 'native':
        return soft('parts.note', () => partsOf(s).note(conversation, event.vendor, event.kind, event.call, event.payload), undefined);
      case 'app':
        // Its step may belong to a reply that ended already.
        return soft('tools.app', () => s.tools.app(conversation, event), undefined);
      case 'helperDone':
        return helperDone(conversation, event);
      case 'browseCall':
      case 'conversationCall':
      case 'verifyCall':
      case 'mapCall':
      case 'toolboxCall':
      case 'faberCall':
      case 'progressCall':
      case 'reviewCall':
      case 'helperCall':
        if (!turn || over) return refuse(live, event);
        return void s.answer(refOf(turn), event, (ok, words, pictures) => live?.session.helperReply(event.id, ok, words, pictures));
      case 'teamCall':
        return live?.session.helperReply(event.id, false, 'Team is available only to helpers.');
      case 'steerFailed':
        return steerFailed(conversation, event.tag);
      case 'ownTurn':
        return live?.sid === sid ? ownTurn(conversation, live) : undefined;
      default:
    }
    if (!turn) {
      if (event.type !== 'done' || live?.sid !== sid) return;
      const cost = counted(conversation, live.vendor, live.model ?? '', s.clock.now(), event);
      soft('plans.spend', () => s.plans.spend(conversation, cost ?? null), undefined);
      return cutOver(conversation, sid);
    }
    if (inProject(turn)) atBoundary(turn, event);
    switch (event.type) {
      case 'turnStarted':
        return soft('approvals.accepted', () => s.approvals.accepted(conversation), undefined);
      case 'started':
        change(turn, (m) => named(m, turn.work?.pick, event.model));
        return show(turn, true);
      case 'text':
        return content(turn, inProject(turn) ? withoutClosing(turn, event) : event);
      case 'childWords':
        pages.keep(conversation, event.parent, 'text', event.text);
        return content(turn, event);
      case 'tool':
        content(turn, event, stepRunsOn(live, event));
        inputs.keep(conversation, turn.reply, event.id);
        return event.parent === undefined ? undefined : pages.keep(conversation, event.parent, 'tool', '', event.id);
      case 'thinking':
      case 'break':
      case 'settled':
        return content(turn, event);
      case 'mainIdle':
        turn.settled = true;
        return handOver(turn);
      case 'toolDetached':
        turn.openTools.delete(event.id);
        return handOver(turn);
      case 'cursor': {
        const cursor = { entry: event.entry ?? null, turn: event.turn ?? null };
        const c = s.conversations.get(conversation);
        // A temporary chat has nothing to go back to: its CLI keeps no session.
        const session = c?.temporary ? undefined : c?.sessions[live?.vendor ?? 'claude'];
        s.changes.cursor(refOf(turn), cursor, session);
        const point = session === undefined ? undefined : { session, cursor };
        if (point && validPoint(point, live?.vendor ?? 'claude')) change(turn, (m) => void (m.nativePoint = point));
        return;
      }
      case 'cacheWarm':
        // Counted from the start of the request, which the CLI says some seconds late.
        if (event.startedMs === undefined) return;
        return void change(turn, (m) => void (m.cacheWarmUntil = (event.startedMs as number) + event.secs * 1000 - 5000));
      case 'unsent':
        notRead(turn);
        turn.unsent = event.again === true;
        s.sessions.context.returned(conversation);
        return void change(turn, (m) => delete m.sent);
      case 'reason':
        turn.why = event.key;
        return soft('routing.limited', () => reasonHeard(s, replyOf(turn)?.vendor ?? live?.vendor ?? 'claude', event.key), undefined);
      case 'parked':
        return soft('approvals.parked', () => s.approvals.parked(refOf(turn), event), undefined);
      case 'injected':
        // A team's own note is no message of the person's: an unknown tag would take the first one on its way.
        return event.tag?.startsWith('team:') ? undefined : takenIn(turn, event.tag);
      case 'done':
        return done(turn, event);
      case 'error':
        return broke(turn, event);
      default:
    }
  };

  // ---- The queue ----

  const inQueue = (id: string, make: (queued: QueuedTurn[]) => QueuedTurn[]): void => {
    const c = s.conversations.get(id);
    if (!c) throw new Fail('error.conversationGone');
    const next = make(c.queued ?? []);
    s.conversations.edit(id, 'turns', (r) => void (r.queued = next));
  };
  /** The same, on the disk or not at all. */
  const inQueueSaved = async (id: string, make: (queued: QueuedTurn[]) => QueuedTurn[], also: (r: { sendAfterStop?: string }) => void = () => {}): Promise<void> => {
    const c = s.conversations.get(id);
    const before = { queued: c?.queued ?? [], after: c?.sendAfterStop };
    inQueue(id, make);
    const tried = s.conversations.get(id)?.queued ?? [];
    s.conversations.edit(id, 'turns', also);
    try {
      await s.conversations.saved(id);
    } catch (e) {
      const earlier = new Set(before.queued.map((q) => q.id));
      const added = new Set(tried.filter((q) => !earlier.has(q.id)).map((q) => q.id));
      s.conversations.edit(id, 'turns', (r) => {
        // Only what this call added goes. What others did meanwhile stays, and the order comes back.
        const now = new Map((r.queued ?? []).map((q) => [q.id, q]));
        // One this call did not change keeps what others made of it, and one on its way stays so.
        const back = (q: QueuedTurn): QueuedTurn[] => {
          const is = now.get(q.id);
          return !is ? [] : tried.includes(q) ? [is] : [{ ...q, text: is.text, ...(is.sending ? { sending: true } : {}) }];
        };
        r.queued = before.queued.flatMap(back).concat([...now.values()].filter((q) => !earlier.has(q.id) && !added.has(q.id)));
        if (before.after === undefined) delete r.sendAfterStop;
        else r.sendAfterStop = before.after;
      });
      throw e;
    }
  };
  /** The goal behind the conversation has no money left today. Only the person's own yes to a plan goes on then. */
  const outOfMoney = (c: Read, wake: Wake | undefined): boolean => wake !== undefined && !['wake.approvedPlan', 'wake.goalBroke'].includes(wake.why) && c.goalFix !== undefined && s.goals.outOfMoney(c.id);
  const roomInQueue = (c: Read | undefined): void => {
    if ((c?.queued?.length ?? 0) >= MAX_QUEUED) throw new Fail('error.queueFull');
  };
  /** `later`: it waits there although nothing runs. */
  const enqueue = async (id: string, asked: Asked, later = false): Promise<void> => {
    const c = s.conversations.get(id);
    roomInQueue(c);
    const { id: turnId, text, choice, images, attachments, wake } = asked;
    const item: QueuedTurn = { id: turnId, text, ...(images?.length ? { images } : {}), ...(attachments?.length ? { attachments } : {}), choice, at: s.clock.now(), ...(wake ? { wake } : {}) };
    const { stopped, sendAfterStop, updatedAt, waitingOn } = c ?? {};
    // The approved plan goes first: a message still waiting must not run before it, in the new mode.
    const ahead = wake?.why === 'wake.approvedPlan';
    // The return and the end of its wait are kept together, or neither is.
    const returns = wake?.why === 'wake.wait' && waitingOn !== undefined;
    if (returns) s.conversations.edit(id, 'turns', (r) => delete r.waitingOn);
    const putAway = wake ? undefined : reopen(s, id);
    s.conversations.edit(id, 'turns', (r) => {
      r.queued = ahead ? [item, ...(r.queued ?? [])] : [...(r.queued ?? []), item];
      if (!wake) r.updatedAt = item.at;
      if (stopped && !wake) r.sendAfterStop ??= item.id;
    });
    saving.add(turnId);
    try {
      await s.conversations.saved(id);
    } catch (e) {
      saving.delete(turnId);
      s.conversations.edit(id, 'turns', (r) => {
        r.queued = (r.queued ?? []).filter((q) => q.id !== item.id);
        if (updatedAt !== undefined) r.updatedAt = updatedAt;
        if (sendAfterStop === undefined && r.sendAfterStop === item.id) delete r.sendAfterStop;
      });
      if (returns) s.conversations.edit(id, 'turns', (r) => void (r.waitingOn ??= waitingOn));
      putAway?.();
      // What stood behind it may have waited for that.
      drain(id);
      throw e;
    }
    saving.delete(turnId);
    if (putAway) s.news.say('listed', { conversation: id });
    if (!wake) timedByFaber.set(turnId, id);
    soft('routing.queued', () => s.routing.queued.sent(id), undefined);
    showQueue(id);
    const turn = open.get(id);
    // With only helpers left at work no step will end: it goes in now. And the turn may have ended while it was saved.
    if (turn && (turn.settled || turn.passed)) handOver(turn);
    else if (turn && coordinates(item)) handOver(turn, true);
    else if (!later && !taken(id) && !sendAsked(id)) drain(id);
  };
  /** The agent's step ended: what waits at the head of the queue goes into its turn now. `onlyAgents`: just what they tell each other. */
  const handOver = (turn: Turn, onlyAgents = false): void => {
    if (turn.closing) return;
    const { conversation } = turn;
    let handed = false;
    delete turn.passed;
    for (;;) {
      const c = s.conversations.get(conversation);
      const live = s.sessions.live(conversation);
      const next = c && firstToJoin(c);
      if (!c || !live || !next || turn.openTools.size > 0 || live.sid !== turn.sid || c.stopped || replyOf(turn)?.finishedAt !== undefined) break;
      // The turn may go on for hours with what the person took back. When it is only being looked at, `looked` asks again.
      if (hasTakenBack(live)) {
        turn.passed = true;
        break;
      }
      if (!joins(c, next, live) || (onlyAgents && !next.wake)) break;
      // What Faber wrote costs like any turn nobody sent by hand: it waits where the queue asks again, and never joins one that runs.
      if (next.wake && (outOfMoney(c, next.wake) || s.routing.whyNot(live.vendor, live.model, false, 'turn') !== null)) break;
      // Its step ended while the message was being saved: the end of the save hands it over.
      if (saving.has(next.id)) {
        turn.passed = true;
        break;
      }
      if (edits.has(next.id)) {
        turn.passed = true;
        void keepEdit(turn, next.id, onlyAgents);
        break;
      }
      steer(turn, live, next);
      handed = true;
    }
    if (handed) showQueue(conversation);
  };
  /** One that cannot be saved stays in the queue with its new words, and the next step tries again. */
  const keepEdit = async (turn: Turn, message: string, onlyAgents: boolean): Promise<void> => {
    const words = edits.get(message);
    try {
      await s.conversations.saved(turn.conversation);
    } catch {
      return;
    }
    if (edits.get(message) === words) edits.delete(message);
    if (turn.passed && open.get(turn.conversation) === turn) handOver(turn, onlyAgents);
  };
  const steer = (turn: Turn, live: LiveSession, item: QueuedTurn): void => {
    const { conversation } = turn;
    if (turn.closing) return;
    if (!s.conversations.get(conversation)?.queued?.some((q) => q.id === item.id && !q.sending)) return;
    inQueue(conversation, (queued) => queued.map((q) => (q.id === item.id ? { ...q, sending: true } : q)));
    s.changes.steer(conversation, item.id).then(
      () => {
        // The turn may have ended while its files were saved: the line is in the queue again then, or went out by itself.
        const queued = s.conversations.get(conversation)?.queued?.find((q) => q.id === item.id);
        if (!queued) return s.changes.forgetSteer(item.id);
        if (open.get(conversation) !== turn || turn.closing || !queued.sending) return;
        if (s.sessions.live(conversation)?.sid === live.sid && live.sid === turn.sid && !hasTakenBack(live) && !s.conversations.get(conversation)?.stopped && !s.changes.blocked(conversation)) hand(turn, live, item);
        else {
          turn.pressed.add(item.id);
          notTaken(conversation, item.id);
        }
      },
      (e: unknown) => {
        s.log(`a message could not join its turn: ${keyOf(e)}`);
        notTaken(conversation, item.id);
      },
    );
  };
  const notTaken = (conversation: string, id: string): void => {
    if (!s.conversations.get(conversation)) return;
    inQueue(conversation, (queued) => queued.map(({ sending, ...q }) => (q.id === id || !sending ? q : { ...q, sending })));
    showQueue(conversation);
  };
  const joinedText = (c: Read, item: QueuedTurn, live: LiveSession | undefined): string => {
    const pick: ModelPick | undefined = live && { vendor: live.vendor, model: live.asked ?? live.model ?? null, effort: EFFORT, reason: '', pace: null };
    const rules = pick && rulesReminder(followed(s.store.modelInstructions.now(), pick.vendor, available(s, pick).model));
    const said = withFiles(c, item.text, item.attachments);
    const words = inTheirLanguage(rules === undefined ? said : `${said}\n\n${rules}`, item.text);
    return maybeRead.has(item.id) ? `${MAYBE_READ}\n\n${words}` : words;
  };
  const hand = (turn: Turn, live: LiveSession, item: QueuedTurn): void => {
    const c = s.conversations.get(turn.conversation) as Read;
    turn.steering.push(item.id);
    live.session.steer({ text: joinedText(c, item, live), images: item.images ?? [] }, item.id);
  };
  /** The CLI took a message in: it joins the conversation, and what answers it is a new reply under it. */
  const takenIn = (turn: Turn, tag: string | undefined): void => {
    const { conversation } = turn;
    const at = Math.max(0, tag === undefined ? 0 : turn.steering.indexOf(tag));
    const [id] = turn.steering.splice(at, 1);
    const c = s.conversations.get(conversation);
    const item = c?.queued?.find((q) => q.id === id);
    if (!c || !item) return;
    const held = turn.held !== undefined || turn.closing;
    delete turn.held;
    delete turn.closing;
    if (inProject(turn)) flush(turn, true);
    if (turn.block) closeReply(turn);
    const point = s.changes.steered(item.id);
    s.changes.forgetSteer(item.id);
    const before = turn.reply;
    const last = replyOf(turn);
    if (last?.status === 'streaming') change(turn, (m) => void (m.status = 'done'));
    const now = s.clock.now();
    const question: Message = {
      ...newMessage(item.id, 'user', item.text, now),
      ...(item.images ? { images: item.images } : {}),
      ...(item.attachments ? { attachments: item.attachments } : {}),
      ...(item.wake ? { wake: item.wake, acts: [wakeAct(item.wake, item.text)] } : held || soft('routing.queued', () => s.routing.queued.newSubject(item.id), false) ? {} : { joins: true }),
      ...(point ? { rewind: point } : {}),
    };
    const live = s.sessions.live(conversation);
    const model = live?.model;
    const reason = heldBy(c.messages, live)?.reason;
    const reply: Message = {
      ...newMessage(point?.turnId ?? s.newId(), 'assistant', '', now),
      ...(last?.vendor === undefined ? {} : { vendor: last.vendor }),
      ...(model === undefined ? {} : { model }),
      ...(reason === undefined ? {} : { reason }),
      tools: [],
      status: 'streaming',
    };
    s.conversations.edit(conversation, 'turns', (r) => {
      delete r.stopped;
      r.queued = (r.queued ?? []).filter((q) => q !== item);
      r.updatedAt = now;
    });
    s.conversations.edit(conversation, 'turns', (r) => delete r.waitingOn);
    s.conversations.append(conversation, [question, reply]);
    Object.assign(turn, { reply: reply.id, answerStarted: false, breakPending: false, settled: false, trailer: new Trailer() });
    // Its words alone carry nothing of what was said before.
    const { whole: _, ...work } = turn.work ?? {};
    if (turn.work) turn.work = { ...(work as Dispatch), reply: reply.id, text: withFiles(c, item.text, item.attachments), images: item.images ?? [], ...(item.wake ? { byHand: false } : {}) };
    // The person wrote again. What Faber hands in by itself changes nothing for the turn it joins.
    if (!item.wake) computerOf(s)?.turn(conversation, reply.id, !held);
    watch.listen(refOf(turn));
    reach.set(reply.id, true);
    record(turn, s.sessions.live(conversation)?.given ?? [], joinedText(c, item, s.sessions.live(conversation)));
    maybeRead.delete(item.id);
    s.news.say('listed', { conversation });
    showQueue(conversation);
    screen.show(conversation, question.id, true);
    screen.show(conversation, before, true);
    show(turn, true);
  };
  /**
   * A turn the CLI began by itself: Claude Code when a command it left running ends, Codex when it goes on with its goal. It
   * runs already, so it joins the conversation under a quiet line, and its words have a reply to land in. Where none may run it
   * is stopped, so nothing works unseen.
   */
  const ownTurn = (conversation: string, live: LiveSession): void => {
    const c = s.conversations.get(conversation);
    if (!c || open.get(conversation)?.sid === live.sid) return;
    const { sid, vendor } = live;
    // Codex may go on with its goal right before the compaction it was asked for: that one goes on holding the queue.
    const compacting = c.compacting === true ? vendor !== 'codex' : s.sessions.context.planned(conversation);
    const wake: Wake = { why: vendor === 'codex' ? 'wake.nativeContinuation' : 'wake.commandDone' };
    // A reply whose words are still on their way to this session streams too, and is not this one's.
    // While the chat moves or its files go back its session is about to be left, and with it the end of this turn.
    const leaving = moves.has(conversation) || s.changes.blocked(conversation);
    const wider = widerThanNow(s, conversation, live);
    const may = !leaving && !wider && !open.get(conversation)?.closing && !ending.has(conversation) && !compacting && !c.stopped && c.archivedAt === undefined && c.messages.at(-1)?.status !== 'streaming';
    if (closing || !may || outOfMoney(c, wake) || soft('checks.running', () => s.checks.running(conversation), false)) {
      cut(conversation, live, c.compacting === true);
      // Each one it would begin costs tokens and is cut too.
      if (wider) s.sessions.wider(conversation);
      return;
    }
    const text = vendor === 'codex' ? NATIVE_CONTINUATION : commandWakeText(c);
    const held = heldBy(c.messages, live);
    const pick: ModelPick = { vendor, model: live.model ?? null, effort: live.effort ?? held?.effort ?? 'medium', reason: held?.reason ?? 'reason.autoDefault', pace: null };
    const at = s.clock.now();
    const question: Message = { ...newMessage(s.newId(), 'user', text, at), wake, acts: [wakeAct(wake, text)] };
    const model = c.messages.findLast((m) => m.role === 'assistant' && m.vendor === vendor)?.model ?? live.model;
    const reply: Message = {
      ...newMessage(s.newId(), 'assistant', '', at),
      vendor,
      ...(model === undefined ? {} : { model }),
      ...(held ? { reason: held.reason } : {}),
      tools: [],
      status: 'streaming',
    };
    const work: Dispatch = { conversation, reply: reply.id, pick, text, images: [], byHand: false };
    const turn: Turn = { ...newStream(reply), conversation, reply: reply.id, sid, retried: false, resumed: false, admitted: false, steering: [], pressed: new Set(), work };
    open.set(conversation, turn);
    s.conversations.append(conversation, [question, reply]);
    reach.set(reply.id, true);
    s.conversations.edit(conversation, 'turns', (r) => void (r.updatedAt = at));
    watch.listen(refOf(turn));
    s.news.say('turnStarted', { ...refOf(turn), vendor });
    s.news.say('listed', { conversation });
    showQueue(conversation);
    screen.show(conversation, question.id, true);
    show(turn, true);
  };
  /** The turn did not take it: it stays in the queue, and goes out as the next one. */
  const steerFailed = (conversation: string, tag: string): void => {
    s.changes.forgetSteer(tag);
    inQueue(conversation, (queued) => queued.map(({ sending, ...q }) => (q.id === tag || !sending ? q : { ...q, sending })));
    const turn = open.get(conversation);
    if (turn?.steering.includes(tag)) turn.steering.splice(turn.steering.indexOf(tag), 1);
    if (turn?.held && turn.steering.length === 0) return end(turn, turn.held);
    showQueue(conversation);
    drain(conversation);
  };

  /** The message stays in the queue until its turn takes it from there: whatever cuts this start leaves it where the person sees it. */
  const startQueued = async (id: string, asked: QueuedTurn): Promise<void> => {
    const own = asked.wake?.why === 'wake.approvedPlan';
    const waiting = { after: [] as (() => void)[], cut: false };
    starting.set(id, waiting);
    const over = (): void => {
      if (starting.get(id) === waiting) starting.delete(id);
    };
    const goOn = (): void => {
      if (!taken(id)) for (const after of waiting.after) after();
    };
    const before = s.conversations.get(id);
    try {
      if (!before) throw new Fail('error.conversationGone');
      if (!before.queued?.some((q) => q.id === asked.id)) inQueue(id, (queued) => [asked, ...queued]);
      if (before.projectId !== undefined) await s.projects.folder(before.projectId);
      const c = s.conversations.get(id);
      if (!c) throw new Fail('error.conversationGone');
      // The person may have changed it meanwhile, taken it back, or stopped everything.
      const item = c.queued?.find((q) => q.id === asked.id);
      // The agent began a turn by itself meanwhile: this one goes out when that ends.
      if (open.has(id)) return over();
      if (!item || waiting.cut) {
        over();
        if (!sendAsked(id)) drain(id);
        return goOn();
      }
      if (c.projectId !== undefined && !own && s.projects.paused(c.projectId)) throw new Fail('reason.project.paused');
      if (outOfMoney(c, item.wake)) throw new Fail('reason.goal.cap');
      mayStart(id);
      // What Faber queued by itself runs on the conversation's choice of today. An approved plan keeps the vendor it was approved for.
      const keepChoice = own && c.choice !== undefined && c.choice.vendor !== 'auto' && c.choice.vendor !== item.choice.vendor;
      const choice = item.wake && c.choice && !keepChoice ? c.choice : item.choice;
      const pick = fallbackOf(choice, c.area, c.projectId, item.text, () => s.approvals.mode(id));
      // From here on the turn itself is what holds the conversation.
      over();
      await begin(id, { ...item, choice }, pick, keepChoice).catch((e: unknown) => {
        // With no turn made of it, it goes back to the front; one that has its reply shows the failure there.
        const now = s.conversations.get(id);
        if (now && !now.messages.some((m) => m.id === item.id)) inQueue(id, (queued) => [item, ...queued.filter((q) => q.id !== item.id)]);
        throw e;
      });
      edits.delete(item.id);
    } catch (e) {
      over();
      // What Faber wrote for a goal with no money left is dropped: kept, it would come back at every end of a turn. The last reply
      // says why, and what the person wrote behind it goes out.
      if (keyOf(e) === 'reason.goal.cap' && s.conversations.get(id)) {
        inQueue(id, (queued) => queued.filter((q) => q.id !== asked.id));
        soft('goals.capped', () => s.goals.capped(id), undefined);
        drain(id);
      }
      goOn();
      throw e;
    }
  };
  /** `cut`: the last reply was stopped only so that a compaction could begin, and holds nothing back. */
  const drain = (id: string, cut = false): void => {
    // A compaction the agent asked for comes first; the queue goes out when it ended.
    if (taken(id) || soft('compaction', () => s.sessions.context.due(id), false)) return;
    const c = s.conversations.get(id);
    if (!c) return;
    // A turn that failed holds what the person queued behind it; "Keep going" tries again by itself.
    if (!c.keepGoing && c.messages.at(-1)?.status === 'error' && !refusedAlone(c) && c.queued?.some((q) => !q.wake && !q.held)) {
      s.conversations.edit(id, 'turns', (r) => void holdQueue(r.queued));
      showQueue(id);
    }
    const item = cut ? c.queued?.find((q) => !q.held && !needsSend(q)) : c.queued?.[nextQueued(c)];
    if (!item || c.stopped || soft('checks.running', () => s.checks.running(id), false)) return;
    if (c.projectId !== undefined && soft('projects.paused', () => s.projects.paused(c.projectId as string), true)) return;
    if (saving.has(item.id)) return;
    // Five reports cost the lead one turn, not five.
    const joined = reportsJoined(c.queued ?? [], c.queued?.indexOf(item) ?? 0, saving);
    if (joined !== c.queued) inQueue(id, () => [...joined]);
    startQueued(id, joined.find((q) => q.id === item.id) ?? item)
      .catch((e: unknown) => s.log(`a queued message did not start: ${keyOf(e)}`))
      .finally(() => showQueue(id));
  };
  const sendQueued = async (id: string, turnId: string): Promise<void> => {
    const c = s.conversations.get(id);
    if (!c) throw new Fail('error.conversationGone');
    const { item, rest, at } = first(c.queued ?? [], turnId);
    if (item.sending) return;
    // The person's yes to a plan is theirs, in a paused project too.
    if (c.projectId !== undefined && item.wake?.why !== 'wake.approvedPlan' && s.projects.paused(c.projectId)) throw new Fail('reason.project.paused');
    if (!taken(id)) {
      inQueue(id, () => rest.toSpliced(at, 0, item));
      try {
        await startQueued(id, item);
      } finally {
        showQueue(id);
      }
      return;
    }
    // A stopped turn takes nothing more in, even while its last word has not come yet.
    const stopped = c.stopped ?? false;
    const mine = !saving.has(item.id);
    let reserved: QueuedTurn | undefined;
    saving.add(item.id);
    try {
      await inQueueSaved(id, () => rest.toSpliced(at, 0, stopped ? item : { ...item, sending: true }), (r) => void (stopped && (r.sendAfterStop = item.id)));
      edits.delete(item.id);
    } finally {
      if (mine) saving.delete(item.id);
      if (!stopped) {
        reserved = s.conversations.get(id)?.queued?.find((q) => q.id === item.id && q.sending);
        if (reserved) notTaken(id, item.id);
      }
      // The turn may have ended while it was saved.
      if (!taken(id) && !sendAsked(id)) drain(id);
    }
    const turn = open.get(id);
    if (turn && reserved) press(turn, reserved);
    showQueue(id);
  };
  /** Into the turn at once, also in the middle of a step. */
  const press = (turn: Turn, item: QueuedTurn): void => {
    const live = s.sessions.live(turn.conversation);
    if (live?.sid !== turn.sid || !s.conversations.get(turn.conversation) || item.wake?.why === 'wake.wait' || researchQuestion(item.text) !== undefined || ![live.vendor, 'auto'].includes(item.choice.vendor)) return;
    if (hasTakenBack(live)) turn.pressed.add(item.id);
    else steer(turn, live, item);
  };

  // ---- What others ask ----

  /** What a reply that Stop ends no longer says: what it waited for, and any way to go on. */
  const stoppedReply = (m: Message): void => {
    m.status = 'stopped';
    for (const field of ['waitUntil', 'error', 'recovery', 'permissions', 'openingSession', 'overloadRetry'] as const) delete m[field];
  };
  const stopWaiting = (id: string): boolean => soft('routing.stopWaiting', () => s.routing.stopWaiting(id), false);
  /** Stop with no turn open: the last reply may wait for its quota, or move to another AI. Nothing of it is sent any more. */
  const endWaiting = (id: string): void => {
    const c = s.conversations.get(id);
    const last = c?.messages.at(-1);
    if (last?.role !== 'assistant' || c?.compacting || ending.has(id)) return;
    const offered = stopWaiting(id);
    const waited = last.status === 'streaming';
    if (!waited && !offered) return;
    s.conversations.message(id, last.id, stoppedReply);
    watch.over(id, last.id);
    screen.show(id, last.id, true);
    s.news.say('listed', { conversation: id });
    s.news.say('work', { conversation: id });
    // One that had ended said so then.
    if (waited) said({ conversation: id, reply: last.id, sid: 0 }, false);
  };
  const interrupt: Turns['interrupt'] = (id, byPerson) => {
    const c = s.conversations.get(id);
    if (!c) return;
    const turn = open.get(id);
    const next = starting.get(id);
    if (next && byPerson) next.cut = true;
    const rested = soft('routing.stopRest', () => s.routing.stopRest(id), false);
    if (turn) change(turn, (m) => delete m.overloadRetry);
    if (byPerson) {
      s.conversations.edit(id, 'turns', (r) => {
        r.stopped = true;
        delete r.sendAfterStop;
        if (r.queued) {
          r.queued = r.queued.filter((q) => q.wake?.why !== 'wake.approvedPlan').map((q) => ({ ...q }));
          holdQueue(r.queued);
          const after = r.messages.at(-1)?.id;
          for (const q of r.queued) if (q.wake?.why === 'wake.wait' && after !== undefined) q.wake = { ...q.wake, waitRestart: { needsSend: { after } } };
        }
      });
      if (c.waitingOn) {
        s.conversations.edit(id, 'turns', (r) => {
          if (!r.waitingOn) return;
          const { storageBlocked: _, ...waiting } = r.waitingOn;
          r.waitingOn = { ...waiting, problem: 'reason.wait.stopped' };
        });
        s.news.say('listed', { conversation: id });
      }
    }
    const opening = turn && replyOf(turn)?.openingSession;
    if (turn && opening) {
      change(turn, (m) => delete m.openingSession);
      show(turn, true);
    }
    showQueue(id);
    s.sessions.context.drop(id);
    if (byPerson) soft('waits.off', () => s.waits.off(id), undefined);
    soft('helpers.stop', () => s.helpers.stop(id, `${byPerson ? 'an explicit stop request' : turn && watch.silenced(id, turn.reply) ? 'the silence watchdog' : 'the engine'} interrupted the calling conversation`), undefined);
    soft('sessions.stopReplaced', () => s.sessions.stopReplaced(id), undefined);
    const live = s.sessions.live(id);
    if (turn && (turn.closing || rested || live?.sid !== turn.sid)) {
      // Its CLI never had it, is gone, or rests after a cut: there is nothing to wait for. What runs beside the turn still stops.
      if (rested) live?.session.interrupt();
      stopWaiting(id);
      change(turn, stoppedReply);
      if (computerOf(s)?.holds(id)) s.sessions.retire(id, true);
      return finish(turn);
    }
    cancelCloses(turn);
    live?.session.interrupt();
    // The process that may operate the computer goes with the reply, and its hold on the desktop with it.
    computerOf(s)?.endSession(id);
    if (turn) return;
    soft('checks.stop', () => s.checks.stop(id), undefined);
    endWaiting(id);
  };

  /** The person's own Stop. */
  const stoppedByPerson = (id: string): void => {
    soft('sessions.holdGoal', () => s.sessions.holdGoal(id), undefined);
    interrupt(id, true);
  };
  /** The reply stops and this waiting message is the next turn. The others go on waiting as they were: the person only put one first. */
  const cutIn = async (id: string, turnId: string): Promise<void> => {
    const queued = s.conversations.get(id)?.queued ?? [];
    const item = queued.find((q) => q.id === turnId);
    // Already gone out, or taken by the reply: that reply is not the one the person wanted to stop.
    if (!item) throw new Fail('error.messageGone');
    if (item.sending) return;
    const free = new Set(queued.filter((q) => !q.held).map((q) => q.id));
    const hold = (on: boolean): void => {
      if (!s.conversations.get(id)?.queued?.some((q) => free.has(q.id))) return;
      s.conversations.edit(id, 'turns', (c) => {
        c.queued = (c.queued ?? []).map((q) => {
          const { held: _, ...rest } = q;
          return !free.has(q.id) ? q : on ? { ...rest, held: true } : rest;
        });
      });
    };
    stoppedByPerson(id);
    const sending = sendQueued(id, turnId);
    // Before any wait: a Stop pressed meanwhile holds them again.
    hold(false);
    showQueue(id);
    await sending.catch((e: unknown) => {
      hold(true);
      showQueue(id);
      throw e;
    });
  };

  /** What the person sends closes a temporary chat left open elsewhere. An agent never closes one the person has open. */
  const others = (id: string): Promise<void> => s.conversations.closeOtherTemporary(id);
  /** A first message that was not saved leaves no conversation behind: the words are back with the person, who may try again. */
  const unbegun = async (id: string): Promise<void> => {
    if (s.conversations.get(id)?.messages.length !== 0) return;
    s.conversations.edit(id, 'approvals', (c) => delete c.access);
    if (!s.sessions.returnDraft(id)) await s.conversations.remove(id).catch(() => {});
  };
  /** `level`: what a new conversation starts with, in the same record as its first message. One under way keeps its own. */
  const send = async (asking: Parameters<Turns['send']>[0], level?: PermissionMode, { wake, outside = false, screen: person = false }: { readonly wake?: Wake; readonly outside?: boolean; readonly screen?: boolean } = {}): Promise<string> => {
    nothingHeld();
    const keptAnswer = (c: Read | undefined) => {
      const first = c?.messages[1];
      return !wake && c?.messages.length === 2 && !c.temporary && first?.role === 'assistant' && first.status === 'done' ? { id: first.id, reason: first.reason } : undefined;
    };
    const current = asking.conversationId ? s.conversations.get(asking.conversationId) : undefined;
    const kept = current ? keptAnswer(current) : null;
    if (asking.conversationId) await moves.get(asking.conversationId);
    // What the person typed to a conversation that is gone starts a new one, so the words are never lost.
    const known = asking.conversationId
      ? await s.conversations.open(asking.conversationId).catch((e: unknown) => {
          if (e instanceof Fail && e.key === 'error.conversationGone') return undefined;
          throw e;
        })
      : undefined;
    const answer = kept === null ? keptAnswer(known) : kept;
    // A session picked up from a terminal is asked again with its own CLI.
    const req = ownCli(s, asking);
    // Beside another conversation (R654): where that one works, this one does too. It opens only from the screen.
    if (known) standsAlone(s, known);
    const beside = known ? known.sideOf : person && !outside ? (req.sideOf ?? undefined) : undefined;
    // While the main one moves to a project nothing starts beside it, and nothing at all once it is being deleted.
    if (beside !== undefined) await moves.get(beside);
    if (beside !== undefined && s.conversations.leaving(beside)) throw new Fail('error.conversationGone');
    const main = known || beside === undefined ? undefined : await s.conversations.open(beside);
    if (main && (main.temporary || main.sideOf !== undefined)) throw new Fail('error.side.unavailable');
    const area = (known ?? main)?.area ?? req.area;
    const projectId = known || main ? (known ?? main)?.projectId : (req.projectId ?? undefined);
    if (area === 'project') {
      if (projectId === undefined) throw new Fail('error.projectGone');
      await s.projects.folder(projectId);
      if (s.projects.paused(projectId)) throw new Fail('reason.project.paused');
    }
    checkResearch(s, req.text);
    const waits = (): boolean => known !== undefined && (taken(known.id) || soft('checks.running', () => s.checks.running(known.id), false));
    const mode = (): PermissionMode => (known ? s.approvals.mode(known.id) : (level ?? s.store.settings.now().permissions ?? 'dontAsk'));
    // One that waits is looked at when its turn comes.
    const pick = waits() ? s.routing.fallback(req.choice, area, projectId) : fallbackOf(req.choice, area, projectId, req.text, mode);
    if (known && s.changes.blocked(known.id)) throw new Fail('error.rewind.busy');
    if (known && waits()) roomInQueue(known);
    const access = level && { level, epoch: newEpoch(), revision: newEpoch() };
    // Its session may be starting since the person began to type.
    const draft = known || main ? undefined : s.sessions.takeDraft(area);
    if (draft !== undefined && access) s.conversations.edit(draft, 'approvals', (c) => void (c.access = access));
    // The copy made while the person typed goes to their own words, never to what an agent starts.
    const ahead = person && !known && !main && area === 'project' && projectId !== undefined ? s.copies.take(projectId) : undefined;
    const id = known?.id ?? draft ?? s.conversations.create({ area, ...(projectId === undefined ? {} : { projectId }), ...(ahead !== undefined && { id: ahead }), ...(main && { sideOf: main.id }), ...(access && { access }) }).id;
    if (person) await others(id);
    // The files are on the disk before anything is said: from here to the turn nothing waits, so no other message comes between.
    const keep = async (): Promise<string[]> => (req.files.length === 0 ? [] : saveAttachments(s, id, req.files));
    let attachments = await keep().catch(async (e: unknown) => {
      if (!known) await s.conversations.remove(id).catch(() => {});
      throw e;
    });
    // It moved to a project meanwhile, which keeps its files somewhere else.
    if (moves.has(id)) await moves.get(id);
    if (known && known.area !== area) attachments = await keep();
    const fileBytes = req.files.reduce((all, { base64 }) => all + Math.floor(base64.length / 4) * 3, 0);
    const asked: Asked = { id: s.newId(), text: req.text, images: req.images, attachments, fileBytes, choice: req.choice, ...(wake ? { wake } : {}) };
    if (outside) computerOf(s)?.unattended(id, asked.id);
    const take = async (): Promise<void> => {
      if (waits()) return enqueue(id, asked);
      const taking = Promise.withResolvers<void>();
      if (person) accepted.set(id, taking.resolve);
      const begun = begin(id, asked, pick).finally(() => accepted.get(id) === taking.resolve && accepted.delete(id));
      // What fails after that stands in the reply.
      await Promise.race([begun, taking.promise]);
    };
    await take().catch(async (e: unknown) => {
      if (!known) await unbegun(id);
      throw e;
    });
    if (answer?.reason !== undefined && known) {
      const now = s.conversations.get(id);
      const first = now?.messages[1];
      const next = now?.messages[2] ?? now?.queued?.[0];
      if (!now?.temporary && first?.id === answer.id && first.status === 'done' && first.reason === answer.reason && next?.id === asked.id)
        s.news.say('answerKept', { reason: answer.reason });
    }
    return id;
  };
  const port: Turns = {
    shrink: inputs.shrink,
    isMoving: (id) => moves.has(id),
    moving(id) {
      const { promise, resolve } = Promise.withResolvers<void>();
      moves.set(id, promise);
      return () => {
        moves.delete(id);
        resolve();
        if (!taken(id) && !sendAsked(id)) drain(id);
      };
    },
    needsYou: screen.needsYou,
    keepChild: pages.keep,
    looked(id) {
      const turn = open.get(id);
      const c = s.conversations.get(id);
      if (!turn || !c || c.stopped) return;
      const pressed = (c.queued ?? []).filter((q) => turn.pressed.has(q.id) && !q.sending && !q.held && !q.after);
      turn.pressed.clear();
      for (const item of pressed) press(turn, item);
      if (pressed.length > 0) showQueue(id);
      if (turn.settled || turn.passed) handOver(turn);
    },
    startAgain(id) {
      const turn = open.get(id);
      if (!turn?.work || !untried(turn)) return false;
      s.sessions.retire(id, true);
      startAgain(turn, turn.work);
      return true;
    },
    send: (req) => send(req),
    sendQueued,
    // `later`: it waits in the queue, on the screen, until `drain`: nothing starts for it now.
    async sendByItself(conversation: string, text: string, wake: Wake, id = s.newId(), later = false) {
      // At once when it is in memory: whoever hears that the last turn ended must already see this one.
      const c = s.conversations.get(conversation) ?? (await s.conversations.open(conversation));
      // The same report twice is one report: it is already said, or already waits.
      if (c.messages.some((m) => m.id === id) || c.queued?.some((q) => q.id === id)) return;
      const approved = wake.why === 'wake.approvedPlan';
      if (!approved && c.projectId !== undefined && s.projects.paused(c.projectId)) throw new Fail('reason.project.paused');
      if (outOfMoney(c, wake)) throw new Fail('reason.goal.cap');
      const choice: Choice = c.choice ?? { vendor: 'auto' };
      // What goes on with a reply that was cut goes before the messages that wait.
      const goesOn = wake.why === 'wake.updated' || wake.why === 'wake.resumed';
      const behind = !goesOn && c.queued?.some((q) => !q.held && !needsSend(q));
      const stopped = c.stopped ?? false;
      if (later || taken(conversation) || soft('checks.running', () => s.checks.running(conversation), false) || stopped || behind) {
        await enqueue(conversation, { id, text, wake, choice }, later);
        // The approval is the person's own send: it goes out after a Stop too.
        if (approved && stopped) await sendQueued(conversation, id);
        return;
      }
      try {
        await startQueued(conversation, { id, text, wake, choice, at: s.clock.now() });
      } catch (e) {
        // Whoever sent it tries again, so it must not wait here too. A report has nobody to send it twice.
        if (wake.why !== 'wake.childDone' && s.conversations.get(conversation)?.queued?.some((q) => q.id === id)) inQueue(conversation, (queued) => queued.filter((q) => q.id !== id));
        throw e;
      }
    },
    current: (id) => {
      const turn = open.get(id);
      return turn && refOf(turn);
    },
    stands,
    busy: (id) =>
      taken(id) ||
      soft('checks.running', () => s.checks.running(id), false) ||
      soft('helpers.running', () => s.helpers.running(id).length > 0, false) ||
      soft('tools.working', () => s.tools.working(id), false) ||
      soft('sessions.background', () => s.sessions.background(id) !== null, false),
    interrupt,
    show: screen.show,
    showQueue,
    drain: (id) => drain(id),
    compacting: {
      betweenSteps(id) {
        const turn = open.get(id);
        return turn !== undefined && turn.sid !== 0 && turn.openTools.size === 0;
      },
      queue(id, text, wake) {
        const at = s.clock.now();
        s.conversations.edit(id, 'turns', (c) => {
          c.queued = [...(c.queued ?? []), { id: s.newId(), text, wake, at, choice: c.choice ?? { vendor: 'auto' } }];
          c.updatedAt = at;
        });
        showQueue(id);
      },
      drain,
      sendAsked,
      ended(id) {
        const last = s.conversations.get(id)?.messages.findLast((m) => m.role === 'assistant');
        if (last) said({ conversation: id, reply: last.id, sid: s.sessions.live(id)?.sid ?? 0 }, last.status === 'done');
      },
    },
    fail,
    heard,
    checked,
    dispatch,
    running: screen.running,
  };

  s.news.on('listed', screen.refresh);
  s.news.on('work', screen.refresh);
  s.news.on('projects', screen.refresh);
  s.news.on('sessionEnded', ({ conversation, sid }) => cutOver(conversation, sid));
  s.news.on('gone', ({ conversation, removed }) => {
    cancelClosings(conversation);
    cuts.get(conversation)?.end();
    cuts.delete(conversation);
    open.delete(conversation);
    ending.delete(conversation);
    names.forget(conversation, removed);
    // Deleted in the middle of a reply: the folder still held would keep its copy on the disk until Faber closes.
    written.letGo(conversation);
    watch.over(conversation);
    writers.delete(conversation);
    undone.delete(conversation);
    if (removed) void texts.forget(conversation);
    screen.refresh();
  });

  const loaded = async (id: string): Promise<Read> => s.conversations.open(id);
  /** An AI stops only what came from it, at any depth: not itself, nor the one that started it. */
  const startedBy = async (by: string, id: string): Promise<boolean> => {
    const seen = new Set<string>();
    for (let at: string | undefined = id; at !== undefined && !seen.has(at); ) {
      seen.add(at);
      at = (await loaded(at).catch(() => undefined))?.startedBy;
      if (at === by) return true;
    }
    return false;
  };
  const handlers: HandlersOf<'turns'> = {
    async set_choice({ id, choice }) {
      if (choice.vendor !== 'auto' && !vendorNamed(choice.vendor)) throw new Fail('error.noSubscription');
      await loaded(id);
      const { effort, ...rest } = choice;
      // A model on this PC that was given no level follows its own setting, also one its engine says later.
      const stored: Choice = choice.vendor === 'auto' ? rest : choice.vendor === 'local' ? choice : { ...rest, effort: effort ?? EFFORT };
      s.conversations.edit(id, 'turns', (c) => {
        c.choice = stored;
        // The person's waiting messages follow the chip too; Faber's own read it when they start.
        if (c.queued) c.queued = c.queued.map((q) => (q.sending || q.wake ? q : { ...q, choice: stored }));
      });
      showQueue(id);
    },
    async interrupt({ id, by }) {
      if (by != null && !(await startedBy(by, id))) throw new Fail('error.session.refused', 'that conversation was not started by you');
      if (await loaded(id).catch(() => undefined)) stoppedByPerson(id);
    },
    send: ({ req, access }, { outside }) => send(req, access ?? undefined, { outside, screen: true }),
    async follow_up({ id, file, dismiss }) {
      await s.plans.followUp(id, file, dismiss);
      if (!dismiss) await others(id);
    },
    async branch({ req }, { outside }) {
      nothingHeld();
      return branch(s, req, false, (request, wake) => send(request, undefined, { ...(wake ? { wake } : {}), outside, screen: true }));
    },
    async branch_here({ conversationId, messageId }) {
      nothingHeld();
      return branchHere(s, conversationId, messageId);
    },
    sent_text: ({ id, text }) => texts.read(id, text),
    async remove_queued({ id, turnId }) {
      const c = await loaded(id).catch(() => undefined);
      if (saving.has(turnId)) throw new Fail('error.queueChanged');
      const queued = c?.queued ?? [];
      const left = queued.filter((q) => q.id !== turnId || q.sending);
      if (!c || left.length === queued.length) return;
      edits.delete(turnId);
      s.conversations.edit(id, 'turns', (r) => {
        r.queued = left;
        if (r.sendAfterStop !== turnId) return;
        // It was to go out once the reply stops. With it gone nothing sends the others: they wait for the person.
        delete r.sendAfterStop;
        holdQueue(r.queued);
      });
      showQueue(id);
    },
    async time_queued({ id, turnId, after }) {
      await loaded(id);
      inQueue(id, (queued) => timed(queued, turnId, after));
      timedByFaber.delete(turnId);
      showQueue(id);
      const turn = open.get(id);
      if (!after && turn?.settled) handOver(turn);
    },
    async move_queued({ id, turnId, up }) {
      await loaded(id);
      inQueue(id, (queued) => moved(queued, turnId, up));
      showQueue(id);
    },
    async edit_queued({ id, turnId, text }, { outside }) {
      if (isBlank(text)) throw new Fail('error.queueEmpty');
      checkResearch(s, text);
      await loaded(id);
      if (saving.has(turnId)) throw new Fail('error.queueChanged');
      const at = s.clock.now();
      const turn = open.get(id);
      saving.add(turnId);
      try {
        await s.conversations.saveDraft(id, (c) => {
          c.queued = edited(c.queued ?? [], turnId, text);
          c.updatedAt = Math.max(c.updatedAt, at);
        });
      } finally {
        saving.delete(turnId);
      }
      if (closing || s.conversations.leaving(id) || !s.conversations.get(id)) return;
      if (outside) computerOf(s)?.unattended(id, turnId);
      soft('routing.queued', () => s.routing.queued.drop(turnId), undefined);
      edits.set(turnId, text);
      // Its new words are read again, unless the person told it to wait.
      if (!s.conversations.get(id)?.queued?.find((q) => q.id === turnId)?.after) timedByFaber.set(turnId, id);
      showQueue(id);
      if (turn && turn === open.get(id) && turn.passed) handOver(turn);
      else if (!taken(id) && !sendAsked(id) && turn) drain(id);
    },
    async send_queued({ id, turnId, cut }, { outside }) {
      await loaded(id);
      if (saving.has(turnId)) throw new Fail('error.queueChanged');
      if (outside) computerOf(s)?.unattended(id, turnId);
      await (cut ? cutIn : sendQueued)(id, turnId);
    },
  };
  /** Closing Faber cuts what still answers. That is not the person's Stop: the next start offers to go on, and says it was cut. */
  const cutByClosing = (c: Read): void => {
    const last = c.messages.at(-1);
    if (!last) return;
    // The answer to a request on its reply may still change things: what the wait brings goes after the person's own word.
    if (hasOpenPermission(c) && c.queued?.some((q) => q.wake?.why === 'wake.wait')) {
      s.conversations.edit(c.id, 'turns', (r) => void (r.queued = holdReturns(r.queued ?? [], last.id)));
    }
    if (last.status !== 'streaming') return;
    // The leader hears of it at the next start (`siblings`).
    if (!c.stopped && c.startedBy !== undefined && !c.keepGoing) s.conversations.edit(c.id, 'siblings', (r) => void (r.pendingParentReport = true));
    s.conversations.message(c.id, last.id, (m) => {
      if (!c.stopped) m.closed = true;
      m.status = 'stopped';
      for (const name of ['overloadRetry', 'openingSession', 'waitUntil', 'error', 'recovery', 'permissions'] as const) delete m[name];
    });
    screen.show(c.id, last.id, true);
    s.news.say('work', { conversation: c.id });
  };
  const views = viewTools(s);
  return {
    port,
    handlers: { ...handlers, ...views.handlers },
    tools: views.tools,
    async stop() {
      closing = true;
      for (const conversation of [...closings.keys()]) cancelClosings(conversation);
      for (const turn of open.values()) {
        delete turn.closing;
        turn.steering.length = 0;
        // The words that waited to be known as none of a closing block are the reply's.
        soft('the words held back', () => flush(turn, false), undefined);
        const reply = replyOf(turn);
        // What it spent is not known any more. Its session may be closed by now: what had one was asked for something.
        const vendor = turn.sid > 0 ? reply?.vendor : undefined;
        if (reply && vendor) soft('routing.spent', () => s.routing.spent({ part: 'main', conversation: turn.conversation, vendor, model: reply.model ?? '', startedAt: reply.at, incomplete: true }), undefined);
      }
      open.clear();
      ending.clear();
      for (const c of [...s.conversations.loaded()]) soft('the cut of a reply', () => cutByClosing(c), undefined);
      await Promise.all([...recording, ...scratch.values(), pages.settled(), inputs.settled(), written.settled()]);
    },
  };
};
export const turns = turnsWith();
