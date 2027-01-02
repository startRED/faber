// One conversation with Claude Code as a state machine: a line, a command or a passing deadline goes in; events for the
// engine and lines for the CLI come out. It holds no process, no timer and no file (see `../steps.ts`).
import type { DoneEvent, EngineEvent, EventSink, Reply, SessionCommand, UserTurn } from '../contract.ts';
import { writerExitDetail } from '../helper.ts';
import { at, list, parse, str, text } from '../json.ts';
import type { DriverProcess, ProcessIdentity } from '../process.ts';
import { dropCommand, type Input, type Machine } from '../runner.ts';
import { type Steps, Wire } from '../steps.ts';
import { take } from '../text.ts';
import { type Clock, INTERRUPT_WAIT, TurnWatch } from '../turn_watch.ts';
import { Approvals, type Prepared, type Rules } from './approvals.ts';
import { publishesAlone } from './artifact.ts';
import { Apps } from './apps.ts';
import { Background } from './background.ts';
import { CommandOutput } from './command_output.ts';
import {
  allowedByRole,
  anyTool,
  type Mcp,
  mcpResult,
  mcpWith,
  noSuchServer,
  type ServerParts,
  toolEvent,
  type Tools,
} from './faber_server.ts';
import { Handbacks } from './handback.ts';
import { allow, COMPACT_FOCUS, controlError, controlRequest, controlSuccess, deny, userMessage, withoutPictures, wordsOf } from './input.ts';
import { type ClaudeLaunch, lasting } from './launch.ts';
import { QuietSearch } from './quiet_search.ts';
import { messageStarts, parseClaudeMessage, seenClaude } from './reader.ts';
import { ServerUse } from './server_use.ts';
import { answer as answerHook, initialize, REGISTER, type Room, type Shorten } from './test_runs.ts';
import { contextParts } from './usage.ts';
import { Writers } from './writers.ts';

const TREE_CHECK = 1_000;
/** How long the CLI has to begin with a line it was given before the stop that is owed to it goes out all the same. */
const BEGIN_WAIT = 15_000;
const UNDELIVERED = 'error.permission.undelivered';

export interface DriverParts {
  readonly launch: ClaudeLaunch;
  /** The tools of Faber's own server this launch holds. */
  readonly tools: Tools;
  readonly drawsApps: boolean;
  readonly rules: Rules;
  readonly server: ServerParts;
  /** Set for a session that registers Faber's hook on shell commands. */
  readonly shorten?: Shorten;
  /** Holds a test run or a build while the PC is almost out of memory. */
  readonly room?: Room;
  /** What this start passed of the parts the update sentinels read. */
  readonly asked: { readonly guide: boolean; readonly tools: boolean };
  /** The CLI runs with no prompts, so a denial in a result means nobody could answer, and is kept for the person. */
  readonly parking: boolean;
  /** Absent when no process is owned (a recording). */
  readonly descendants?: () => readonly ProcessIdentity[];
  readonly working?: DriverProcess['working'];
  readonly named?: () => Promise<void>;
  readonly clock: Clock;
  readonly emit: EventSink;
}
interface HookAnswered {
  readonly kind: 'hook';
  readonly id: unknown;
  readonly answer: Record<string, unknown>;
}
type Later = Prepared | HookAnswered | { readonly kind: 'tree'; readonly done: () => void };
/** A line not echoed back yet: the tag of one the person wrote while a turn ran, none for a turn's own. */
interface Unread {
  readonly tag?: string;
  readonly words: string;
  readonly pictures: number;
}
type HelperReply = Extract<SessionCommand, { kind: 'helperReply' }>;
type Permission = Extract<EngineEvent, { type: 'permission' }>;

/** What the CLI says by itself of a command or a subagent that ended, not the answer to a line. */
const ofCommand = (result: unknown): boolean => str(at(result, 'origin', 'kind')) === 'task-notification';

export class ClaudeDriver implements Machine<Later> {
  readonly #parts: DriverParts;
  /** The CLI's own id of this session, once it said it. */
  #session: string | undefined;
  readonly #emit: EventSink;
  readonly #clock: Clock;
  readonly #wire = new Wire();
  readonly #watch = new TurnWatch();
  readonly #writers = new Writers();
  readonly #background = new Background();
  readonly #approvals: Approvals;
  readonly #output: CommandOutput;
  readonly #apps: Apps;
  readonly #search = new QuietSearch();
  readonly #handbacks = new Handbacks();
  readonly #servers = new ServerUse();
  /** Calls of Faber's own tools waiting for their report: the call's id to the request that carried it. */
  readonly #calls = new Map<string, { readonly request: string; readonly rpc: unknown }>();
  /** Turns sent while the one before was being stopped. */
  #queued: UserTurn[] = [];
  /** In the order they were written. An echo is matched by its words, so an older recording reads the same. */
  #unread: Unread[] = [];
  #echoes = false;
  /** The person stopped the reply to a line the CLI had not begun with. It begins with it all the same, and is stopped again:
   * nothing of it is anybody's. What is sent meanwhile waits for the end of that. */
  #unwanted: 'waits' | 'begun' | undefined;
  /** By then it is told to stop although it said nothing of having begun. */
  #beginBy: number | undefined;
  readonly #replays: boolean;
  #asked: DriverParts['asked'] | undefined;
  #usageRequest: string | undefined;
  /** When the running turn was handed to the CLI. Set once per turn, so there is never more cache warmth than told. */
  #turnSent: number;
  /** When the latest request of the running turn began; unknown until its first word came. */
  #requestBegan: number | undefined;
  #treeCheck: number | undefined;
  #closed = false;
  #closeDeadline: number | undefined;
  #retiring = false;
  #ended = false;
  /** Commands that came while the session was closing: a stop among them may retry an end that was not confirmed. */
  #late: SessionCommand[] = [];

  constructor(parts: DriverParts) {
    this.#parts = parts;
    this.#emit = parts.emit;
    this.#clock = parts.clock;
    this.#approvals = new Approvals(parts.rules, this.#wire);
    this.#output = new CommandOutput(this.#wire, parts.emit, parts.clock);
    this.#apps = new Apps(parts.drawsApps);
    this.#asked = parts.asked;
    this.#replays = parts.launch.instructions === undefined;
    this.#turnSent = parts.clock.unix();
  }

  get over(): boolean {
    // A tree that was not confirmed gone keeps its session, so a stop can try the same one again.
    return this.#ended && (this.#wire.gone || !this.#parts.descendants);
  }
  get stopDeadline(): number | undefined {
    return this.#ended ? undefined : (this.#closeDeadline ?? this.#watch.deadline ?? this.#beginBy);
  }
  get deadline(): number | undefined {
    if (this.#ended) return undefined;
    const all = [this.#output.deadline, this.#treeCheck, this.stopDeadline].filter((d) => d !== undefined);
    return all.length > 0 ? Math.min(...all) : undefined;
  }

  *start(put: (input: Input<Later>) => void): Steps {
    const named = this.#parts.named;
    if (named) this.#recheck = async () => {
      if (this.#ended) return;
      await named();
      await new Promise<void>((done) => put({ kind: 'later', result: { kind: 'tree', done } }));
    };
    if (lasting(this.#parts.launch)) yield* this.#wire.write(initialize(this.#parts.shorten !== undefined));
    this.#tellWriters();
  }
  *handle(input: Input<Later>): Steps {
    if (this.#ended) {
      if (input.kind === 'command') this.#late.push(input.command);
      if (input.kind === 'later') this.dropLater(input.result);
      return yield* this.#afterEnd();
    }
    switch (input.kind) {
      case 'line':
        yield* this.#line(input.line);
        break;
      case 'exit':
        yield* this.#exited();
        break;
      case 'tick':
        yield* this.#tick();
        break;
      case 'later':
        if (input.result.kind === 'tree') {
          const pending = this.#writers.treePending;
          this.#checkTree();
          if (this.#writers.treePending) this.#tellWriters();
          else if (pending) this.#emit(this.#writers.snapshot());
          input.result.done();
        } else if (input.result.kind === 'hook') yield* this.#answerHook(input.result.id, input.result.answer);
        else yield* this.#approvals.prepared(input.result, this.#takesAnswers);
        break;
      case 'command':
        if (this.#closed) this.#late.push(input.command);
        else yield* this.#command(input.command);
    }
    if (!this.#ended && this.#retiring && !this.#watch.active && !this.#writers.busy && !this.#output.reading) yield* this.#leave();
    if (this.#ended) yield* this.#afterEnd();
  }
  dropLater(result: Later): void {
    if (result.kind === 'prepared') result.ack.drop();
    else if (result.kind === 'tree') result.done();
  }

  #tellWriters(): void {
    this.#emit(this.#writers.snapshot(this.#recheck));
  }
  #recheck: (() => Promise<void>) | undefined;
  get #takesAnswers(): boolean {
    return this.#watch.active && !this.#stopping && !this.#retiring && !this.#closed;
  }
  /** What runs was told to stop, or will be as soon as it begins. */
  get #stopping(): boolean {
    return this.#watch.stopping || this.#unwanted !== undefined;
  }

  // -------------------------------------------------------------------------------------------------------------- the end

  #shutdown(confirmed: boolean): void {
    this.#writers.shutdown(confirmed, this.#watch.active);
    this.#emit(this.#writers.snapshot());
  }
  /** Nothing runs: the process is ended quietly. */
  *#leave(): Steps {
    this.#shutdown(yield* this.#wire.stop());
    this.#finish();
  }
  *#exited(): Steps {
    const confirmed = yield* this.#wire.stop();
    this.#shutdown(confirmed);
    if (!this.#closed) {
      const { code, stderr } = (yield { do: 'ended' }) as { code: string; stderr: string };
      const message = `${this.#exitDetail(confirmed)}Claude Code stopped (exit ${code}). ${stderr}`.trim();
      this.#broken(message);
    }
    this.#finish();
  }
  /** A fatal error closes a helper before its writer event. */
  #exitDetail(confirmed: boolean): string {
    return writerExitDetail(this.#parts.launch.helper, confirmed);
  }
  /** The session cannot go on. A message that waited here for the end of a stop never reached the CLI. */
  #broken(message: string): void {
    if (this.#queued.length > 0) this.#emit({ type: 'unsent', again: true });
    this.#emit({ type: 'error', message, fatal: true });
  }
  /** The session cannot go on: it is told why, and its process ends. */
  *#abandon(message: string): Steps {
    this.#broken(message);
    yield* this.#wire.stop();
    if (this.#writers.treePending) this.#emit(this.#writers.snapshot());
    this.#finish();
  }
  #finish(): void {
    this.#ended = true;
    this.#recheck = undefined;
    if (!this.#parts.descendants && !this.#watch.active && !this.#writers.busy) this.#wire.gone = true;
    this.#apps.drop();
    this.#output.drop();
    this.#emit({ type: 'writerExit', confirmed: this.#wire.gone });
  }
  /** An owned tree that was not confirmed gone can be stopped again; every other command finds nobody. */
  *#afterEnd(): Steps {
    for (const command of this.#late.splice(0)) {
      if (this.over || (command.kind !== 'interrupt' && command.kind !== 'close')) {
        dropCommand(command);
        continue;
      }
      const confirmed = yield* this.#wire.stop();
      this.#shutdown(confirmed);
      this.#emit({ type: 'writerExit', confirmed });
    }
  }

  // ---------------------------------------------------------------------------------------------------------------- time

  *#tick(): Steps {
    const now = this.#clock.now();
    yield* this.#output.expire(now);
    if (this.#treeCheck !== undefined && this.#treeCheck <= now) {
      this.#checkTree();
      this.#tellWriters();
    }
    const deadline = this.#closeDeadline ?? this.#watch.deadline;
    if (deadline === undefined && this.#beginBy !== undefined && this.#beginBy <= now) return yield* this.#cutUnwanted();
    if (deadline === undefined || deadline > now) return;
    // It was told to stop and did not.
    const confirmed = yield* this.#wire.stop();
    this.#shutdown(confirmed);
    this.#broken(confirmed ? 'error.cli.interruptTimeout' : 'error.cli.stopUnconfirmed');
    this.#finish();
  }
  /** What the session's processes are doing, asked again in a while when any still runs. */
  #checkTree(): void {
    if (this.#parts.descendants) this.#writers.observeTree(this.#descendants(), this.#onlyServers());
    this.#treeCheck = this.#writers.treePending ? this.#clock.now() + TREE_CHECK : undefined;
  }
  #descendants(): readonly ProcessIdentity[] | undefined {
    try {
      const { descendants, working } = this.#parts;
      const since = this.#servers.since(this.#clock.unix());
      return working && since ? working(since) : descendants?.();
    } catch {
      return undefined;
    }
  }

  #onlyServers(): boolean {
    try {
      return this.#parts.working?.(this.#servers.forFiles(this.#clock.unix())).length === 0;
    } catch {
      return false;
    }
  }

  // --------------------------------------------------------------------------------------------------------- the CLI's lines

  *#line(line: string): Steps {
    if (!/\S/.test(line)) return;
    const parsed = parse(line);
    if (!parsed) {
      this.#writers.lost(this.#watch.active);
      this.#tellWriters();
      return this.#emit({ type: 'error', message: `Unexpected output from Claude Code: ${take(line, 200)}`, fatal: false });
    }
    const msg = parsed.value;
    const type = str(at(msg, 'type')) ?? '';
    this.#apps.learn(msg);
    if (type === 'control_response' && (yield* this.#answered(msg))) return;
    yield* this.#output.observe(msg);
    this.#noteWriters(msg, type);
    this.#noteTurn(msg, type);
    if (this.#unwanted && messageStarts(msg)) yield* this.#unwantedBegins();
    // Another process has the conversation: this one only sees its commands to their end, and those outlive an interrupt. Left
    // alone, the turn the CLI starts for an ended one would work on beside the new process, with nobody to see or stop it.
    if (this.#retiring && !this.#closed && !this.#watch.active && messageStarts(msg)) yield* this.#control({ subtype: 'interrupt' });
    // The turn's own answer ended, so its line was taken in, echoed or not: what subagents left running say after it is no crossing.
    if (type === 'result' && !ofCommand(msg)) this.#ownRead();
    const finished = this.#background.endsReply(msg, this.#stopping) && (this.#stopping || !this.#crossed(msg));
    if (finished) this.#endTurn(msg);
    if (this.#replays && type === 'user' && at(msg, 'isReplay') === true) return this.#echoed(at(msg, 'message', 'content'));
    if (type === 'control_request' && (yield* this.#request(msg))) return;
    if (type === 'control_cancel_request') return this.#withdrawn(text(at(msg, 'request_id')));
    if (type === 'system' && at(msg, 'subtype') === 'init' && this.#asked) {
      this.#emit({ type: 'startReport', seen: seenClaude(msg, this.#asked) });
      this.#asked = undefined;
    }
    for (const parsed of parseClaudeMessage(msg)) {
      const event = this.#handbacks.read(parsed);
      if (event) yield* this.#event(event, finished);
      if (this.#ended) return;
    }
    yield* this.#afterEvents(msg, type, finished);
  }

  /** An answer to one of Faber's own requests. */
  *#answered(msg: unknown): Steps<boolean> {
    const response = at(msg, 'response');
    const id = str(at(response, 'request_id'));
    // It answers once the start hooks ended.
    if (id === REGISTER) {
      if (at(response, 'subtype') === 'success') this.#emit({ type: 'ready' });
      return true;
    }
    if (id !== undefined && id === this.#usageRequest) {
      this.#usageRequest = undefined;
      if (at(response, 'subtype') === 'success') this.#emit({ type: 'contextParts', parts: contextParts(at(response, 'response')) });
      return true;
    }
    const events = this.#apps.answer(msg);
    events?.forEach(this.#emit);
    return events !== undefined || this.#search.answer(response) || (yield* this.#output.answer(response));
  }

  #noteWriters(msg: unknown, type: string): void {
    const subtype = type === 'system' ? str(at(msg, 'subtype')) : undefined;
    const task = subtype === 'task_started' || subtype === 'task_notification';
    this.#writers.observe(msg);
    this.#servers.observe(msg, this.#clock.unix());
    this.#search.line(msg, this.#writers.busy);
    if (type === 'result' || task || subtype === 'init') {
      this.#checkTree();
      if (this.#writers.treePending) this.#tellWriters();
    }
    // Tool launches are announced before their calls reach the engine, but idle only after `done`.
    if (type === 'assistant' || type === 'user' || task) this.#tellWriters();
  }
  #noteTurn(msg: unknown, type: string): void {
    if ((type === 'assistant' || type === 'user') && at(msg, 'parent_tool_use_id') === null) {
      const entry = str(at(msg, 'uuid'));
      if (entry) this.#emit({ type: 'cursor', entry });
    }
    if (!messageStarts(msg)) return;
    this.#requestBegan = this.#turnSent;
    if (this.#watch.active || this.#closed || this.#retiring) return;
    // A turn nobody sent: the CLI tells its agent that a background command ended, and the agent answers. It is watched like
    // any turn: a stop reaches it, and its result ends it.
    this.#watch.begin();
    this.#tellWriters();
    this.#turnSent = this.#clock.unix();
    this.#emit({ type: 'ownTurn' });
  }
  get #ownUnread(): boolean {
    return this.#unread.some((line) => line.tag === undefined);
  }
  /** The turn's own line was not taken in yet. Only a CLI that echoed a line before can tell: with another a reply would never end. */
  get #ahead(): boolean {
    return this.#echoes && this.#ownUnread;
  }
  /** The end of what the CLI said of a command that had ended, while the turn's own line was on its way: the answer to that line
   * comes after it, in the same reply. With no turn in it nobody was asked anything, so it answers no line, echo or not: a new
   * process says that first of a command that died with the one before. */
  #crossed(msg: unknown): boolean {
    return at(msg, 'type') === 'result' && ofCommand(msg) && (this.#ahead || (this.#ownUnread && at(msg, 'num_turns') === 0));
  }
  #ownRead(): void {
    this.#unread = this.#unread.filter((line) => line.tag !== undefined);
  }
  #endTurn(result: unknown): void {
    this.#search.finished(result);
    // A command may be announced as left running after the reply that started it ended.
    this.#output.endTurn();
    this.#watch.finish();
    this.#approvals.endTurn();
  }
  /** The CLI echoes each line when it takes it in, so one the person wrote while it worked is known to be read. */
  #echoed(content: unknown): void {
    this.#echoes = true;
    const read = this.#readBy(content);
    this.#unread = this.#unread.filter((line) => !read.includes(line));
    for (const { tag } of read) if (tag !== undefined) this.#emit({ type: 'injected', tag });
  }
  /** Lines that waited for the same turn come back as one: their words with a line break between them, or their blocks one after
   * the other once one has a picture. It takes them in the order they came, so the run that began first is the one meant. */
  #readBy(content: unknown): readonly Unread[] {
    const [plain, pictures] = [str(content), list(content).filter((block) => str(at(block, 'type')) === 'image').length];
    const bare = (words: string): string => words.replaceAll(/\s+/g, '');
    const same = (run: readonly Unread[]): boolean =>
      plain !== undefined ? run.map(({ words }) => words).join('\n') === plain
        : run.reduce((all, line) => all + line.pictures, 0) === pictures && bare(run.map(({ words }) => words).join('')) === bare(wordsOf(content));
    for (let from = 0; from < this.#unread.length; from += 1) {
      for (let to = from + 1; to <= this.#unread.length; to += 1) if (same(this.#unread.slice(from, to))) return this.#unread.slice(from, to);
    }
    return [];
  }
  #withdrawn(id: string): void {
    for (const [call, { request }] of this.#calls) if (request === id) this.#calls.delete(call);
    if (this.#approvals.withdraw(id)) this.#emit({ type: 'permissionWithdrawn', requestId: id });
  }

  /** What the CLI asks of its host, except the use of a tool; false for that one. The CLI waits for each answer. */
  *#request(msg: unknown): Steps<boolean> {
    const [id, request] = [at(msg, 'request_id'), at(msg, 'request')];
    const subtype = str(at(request, 'subtype'));
    if (subtype === 'can_use_tool') return false;
    if (subtype === 'mcp_message') yield* this.#mcp(id, request);
    else if (subtype === 'hook_callback') yield* this.#hook(id, request);
    // Silence would leave it waiting, so what Faber has no answer for is refused in the CLI's own shape.
    else yield* this.#wire.write(controlError(id, `Faber does not handle ${subtype ?? 'this request'} yet.`));
    return true;
  }
  *#mcp(id: unknown, request: unknown): Steps {
    const step = this.#unwanted ? noSuchServer(at(request, 'message')) : this.#mcpStep(at(request, 'message'), at(request, 'server_name') === 'faber');
    if ('answer' in step) {
      yield* this.#wire.write(controlSuccess(id, { mcp_response: step.answer }));
      return;
    }
    const { call } = step;
    // Its answer comes back as a `helperReply` for the call's id.
    this.#calls.set(call.id, { request: text(id), rpc: call.rpc });
    this.#emit(toolEvent(call.tool, call.id, call.input));
  }
  #mcpStep(message: unknown, ours: boolean): Mcp {
    const { launch, tools, server } = this.#parts;
    const team = at(message, 'method') === 'tools/call' && at(message, 'params', 'name') === 'team';
    if (ours && team && launch.helper === 'reviewer') {
      return { answer: mcpResult(at(message, 'id'), false, 'Nobody can answer: decide yourself.') };
    }
    return ours && anyTool(tools) ? mcpWith(message, tools, launch.tuning, server) : noSuchServer(message);
  }
  /** The shell's command, or its result, waits for this answer. The log is written aside, while the session keeps taking a stop. */
  *#hook(id: unknown, request: unknown): Steps {
    const { shorten, room } = this.#parts;
    if (!shorten) return yield* this.#answerHook(id, {});
    yield { do: 'later', work: async (): Promise<HookAnswered> => ({ kind: 'hook', id, answer: await answerHook(request, shorten, room) }) };
  }
  /** An answer that could not be written leaves the CLI waiting for nothing, so it stops. */
  *#answerHook(id: unknown, answer: Record<string, unknown>): Steps {
    if (!(yield* this.#wire.write(controlSuccess(id, answer)))) yield* this.#wire.stop();
  }

  // -------------------------------------------------------------------------------------------------------- events for the engine

  *#event(event: EngineEvent, finished: boolean): Steps {
    if (this.#unwanted) {
      if (event.type === 'permission') yield* this.#decide(event.requestId, deny('The person stopped this.'));
      if (event.type === 'done') this.#background.hold(event);
      return;
    }
    this.#search.event(event);
    if (event.type === 'started') this.#session = event.sessionId;
    switch (event.type) {
      case 'settled':
        return this.#emit(this.#background.owes || this.#ahead ? { type: 'mainIdle' } : event);
      case 'done':
        return this.#done(event, finished);
      case 'parked':
        // With the host answering, a denial is the person's own refusal or the engine's: no request to keep.
        return this.#parts.parking ? this.#emit(event) : undefined;
      case 'cacheWarm': {
        // A turn whose request start was never seen has no trustworthy expiry: nothing is shown.
        const startedMs = this.#requestBegan;
        this.#requestBegan = undefined;
        return startedMs === undefined ? undefined : this.#emit({ ...event, startedMs });
      }
      case 'permission':
        return yield* this.#permission(event);
      default:
        this.#emit(event);
    }
  }
  #done(event: DoneEvent, finished: boolean): void {
    if (finished) this.#emit(this.#background.close(event));
    else this.#background.hold(event);
  }
  *#permission(event: Permission): Steps {
    const { requestId, tool, input } = event;
    const { launch, tools } = this.#parts;
    const refused = yield* this.#approvals.refusal(tool, input);
    if (refused !== undefined) return yield* this.#decide(requestId, deny(refused));
    if (allowedByRole(tool, { ...launch, views: tools.views })) {
      yield* this.#wire.write(controlSuccess(requestId, allow(tool, input)));
      return;
    }
    const { checks, cwd } = this.#parts.rules;
    if (yield { do: 'run', work: () => publishesAlone(launch, checks, { cwd, session: this.#session, tool, input }).catch(() => false) }) return yield* this.#decide(requestId, allow(tool, input));
    // Only the isolated mode answers for itself. Full access hands the request to the engine, which decides with the mode in
    // force at that moment, so a switch to Ask is never raced.
    if (launch.permissions === 'isolated') return yield* this.#decide(requestId, yield* this.#approvals.isolated(tool, input));
    this.#approvals.ask(requestId, tool, input);
    this.#emit(event);
  }
  /** Faber's own decision. The CLI waits for it, and no card says so: one that cannot be delivered ends the session. */
  *#decide(id: string, response: Record<string, unknown>): Steps {
    if (!(yield* this.#wire.write(controlSuccess(id, response)))) yield* this.#abandon(UNDELIVERED);
  }

  *#afterEvents(msg: unknown, type: string, finished: boolean): Steps {
    // After the step and its result are with the engine.
    this.#apps.observe(msg).forEach(this.#emit);
    if (this.#apps.wantsList) yield* this.#wire.write(this.#apps.listRequest(this.#wire.freshId()));
    if (type === 'result') this.#tellWriters();
    if (this.#closed && !this.#watch.active && !this.#writers.busy) return yield* this.#leave();
    if (!finished) return;
    if (this.#crossed(msg)) {
      // What was stopped is over, and the CLI begins with the line now.
      this.#unwanted = 'waits';
      this.#beginBy = this.#clock.now() + BEGIN_WAIT;
      return this.#watch.begin();
    }
    this.#unwanted = undefined;
    this.#beginBy = undefined;
    // A turn's own line is echoed before its result. A line the person wrote that is still unread is a turn of its own, and
    // it starts now, after a stop too (fixtures `steer*`, `helper-told-later`).
    this.#ownRead();
    if (this.#unread.length > 0) this.#watch.begin();
    const queued = this.#queued;
    this.#queued = [];
    for (const turn of queued) yield* this.#send(turn);
  }

  // ----------------------------------------------------------------------------------------------------- the engine's commands

  *#command(told: SessionCommand): Steps {
    const { local } = this.#parts.launch.tuning;
    const command = local && !local.pictures ? withoutPictures(told) : told;
    switch (command.kind) {
      case 'send':
        this.#search.callOff();
        if (this.#stopping) this.#queued.push(command.turn);
        else yield* this.#newTurn(command.turn);
        return;
      case 'compact':
        // The CLI's own command, as a line of its own: it compacts and answers with a result like any turn.
        this.#search.callOff();
        if (this.#unwanted) this.#queued.push({ text: `/compact ${COMPACT_FOCUS}` });
        else if (!this.#watch.stopping) yield* this.#newTurn({ text: `/compact ${COMPACT_FOCUS}` });
        return;
      case 'steer':
        this.#search.callOff();
        return yield* this.#steer(command.turn, command.tag);
      case 'answer':
        return yield* this.#approvals.answer(command, this.#takesAnswers);
      case 'helperReply':
        return yield* this.#helperReply(command);
      case 'interrupt':
        this.#search.callOff();
        if (this.#unwanted && this.#queued.length > 0) return this.#dropQueued();
        if (!this.#stopping && (this.#watch.active || this.#writers.busy)) yield* this.#interrupt(true);
        return;
      case 'interruptQuietSearch':
        return yield* this.#interruptSearch(command.search);
      case 'contextUsage':
        // Counted from the last response and local estimates: no turn.
        this.#usageRequest = yield* this.#control({ subtype: 'get_context_usage', detail: 'summary' });
        return;
      case 'apps': {
        const line = this.#apps.request(this.#wire.freshId(), command.request, command.reply);
        if (line) yield* this.#wire.write(line);
        return;
      }
      case 'stopBackground':
        return yield* this.#output.stop(command.id, command.ack);
      case 'mcpStatus':
        return command.reply.send(null);
      case 'releaseIdle':
        return;
      case 'retire':
        this.#search.callOff();
        this.#retiring = true;
        return;
      case 'close':
        this.#search.callOff();
        return yield* this.#close();
    }
  }
  *#control(request: Record<string, unknown>): Steps<string> {
    const id = this.#wire.freshId();
    yield* this.#wire.write(controlRequest(id, request));
    return id;
  }

  *#newTurn(turn: UserTurn): Steps {
    this.#requestBegan = undefined;
    yield* this.#send(turn);
  }
  *#send(turn: UserTurn): Steps {
    this.#watch.begin();
    this.#tellWriters();
    this.#turnSent = this.#clock.unix();
    if (this.#replays) this.#unread.push({ words: turn.text, pictures: turn.images?.length ?? 0 });
    yield* this.#wire.write(userMessage(turn));
  }
  /**
   * A line written mid-turn is folded into a turn that uses tools at its next step, and becomes a turn of its own after a
   * plain reply or a stop (fixtures `steer*`, `queued*`, `helper-told*`). Its echo says which turn took it in.
   */
  *#steer(turn: UserTurn, tag: string): Steps {
    const takes = this.#replays && this.#watch.active && !this.#stopping;
    if (takes && (yield* this.#wire.write(userMessage(turn)))) this.#unread.push({ tag, words: turn.text, pictures: turn.images?.length ?? 0 });
    else this.#emit({ type: 'steerFailed', tag });
  }
  *#helperReply({ id, ok, text: words, pictures, ack }: HelperReply): Steps {
    if (ack?.closed) return;
    const call = this.#calls.get(id);
    // A call no longer waiting drops `ack`: the engine then resumes the caller another way.
    if (!call) return ack?.drop();
    this.#calls.delete(id);
    const line = controlSuccess(call.request, { mcp_response: mcpResult(call.rpc, ok, words, pictures) });
    if (yield* this.#wire.write(line, ack as Reply<unknown> | undefined)) ack?.send('delivered');
    else ack?.drop();
  }
  /** `turn`: the running turn is told to stop and gets its deadline. */
  *#interrupt(turn: boolean): Steps {
    if (turn) this.#watch.interrupt(this.#clock.now());
    this.#writers.interrupt();
    this.#tellWriters();
    yield* this.#control({ subtype: 'interrupt' });
  }
  /** The stopped line is being answered after all. It has the time of any stop from now, also when one went out too early. */
  *#unwantedBegins(): Steps {
    if (this.#unwanted === 'waits') {
      this.#watch.finish();
      this.#watch.begin();
    }
    this.#unwanted = 'begun';
    yield* this.#cutUnwanted();
  }
  *#cutUnwanted(): Steps {
    this.#beginBy = undefined;
    this.#watch.interrupt(this.#clock.now());
    yield* this.#control({ subtype: 'interrupt' });
  }
  /** Stopped before it went out: it never does. */
  #dropQueued(): void {
    this.#queued = [];
    this.#emit({ type: 'unsent' });
    this.#emit({ type: 'done', ok: false, reason: 'interrupted', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
  }
  *#interruptSearch(search: Extract<SessionCommand, { kind: 'interruptQuietSearch' }>['search']): Steps {
    const other = this.#unread.length > 0 || this.#queued.length > 0 || this.#calls.size > 0 || this.#approvals.waiting;
    const working = this.#background.owes || this.#writers.busy || this.#search.out || this.#retiring;
    // Only a search with nothing else beside it, in a session known to run nothing but the person's own tool servers.
    const alone = !other && !working && this.#watch.active && !this.#stopping && this.#descendants()?.length === 0;
    if (!alone || !search.check('current')) {
      search.check('deferred');
      return;
    }
    const id = this.#wire.freshId();
    if (yield* this.#wire.write(controlRequest(id, { subtype: 'interrupt' }))) this.#search.sent(id, search);
  }
  *#close(): Steps {
    this.#closed = true;
    if (!this.#watch.active && !this.#writers.busy) return yield* this.#leave();
    if (!this.#watch.stopping) yield* this.#interrupt(this.#watch.active);
    this.#closeDeadline = this.#watch.deadline ?? this.#clock.now() + INTERRUPT_WAIT;
  }
}
