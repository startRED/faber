// One conversation with Antigravity as a state machine: a line, a command, a call over the relay or a passing deadline goes
// in; events for the engine and lines for the CLI come out. It holds no process, no timer and no file (see `../steps.ts`).
import { called, type Tools } from '../claude/faber_server.ts';
import type { EngineEvent, EventSink, SessionCommand, UserTurn } from '../contract.ts';
import { at, isObject, type Json, list, parse, str, text, uint } from '../json.ts';
import { STDERR_KEPT } from '../process.ts';
import { dropCommand, type Input, type Machine } from '../runner.ts';
import { type Steps, Wire } from '../steps.ts';
import { type Clock, TurnWatch } from '../turn_watch.ts';
import type { Relay, RelayInput } from './bridge.ts';
import type { Calls, RelayReply } from './calls.ts';
import { cancel, elicitationAnswer, initialize, permissionAnswer, prompt, setConfigOption, setMode, setModel, successor } from './messages.ts';
import { AcpReader, exhausted, seenAntigravity, unknownRequest } from './reader.ts';

/** The turn that lost its tool server ends well; the next one starts a new process, with a new server and secret. */
export const BRIDGE_CLOSED = 'agy.bridgeClosed';
/** On a slow day this CLI took 70 seconds to say its first word (2026-12-31); two seconds is the usual. */
const STARTUP_LIMIT = 90_000;
const STOPPED = 'error.driverStopped';
const INTERRUPTED = 'reason.interrupted';
const LOST = 'error.sessionLost';

/** Faber's own tools in this process: agy sees them as the server `name`, a name of this process alone. */
export interface Builtin {
  readonly name: string;
  readonly tools: Tools;
  readonly relay: Relay;
  readonly calls: Calls;
}
export interface AgyParts {
  readonly version: string;
  /** `session/new` or `session/resume`, with the id 2. */
  readonly open: Json;
  readonly model?: string;
  readonly effort: string;
  readonly resume?: string;
  readonly builtin?: Builtin;
  /** The person's words with what the first turn of a process says ahead of them. */
  readonly firstTurn: (request: string) => string;
  /** A read-only session: whether one of agy's own tools may run. Nobody is asked. */
  readonly readOnly?: (tool: string, input: unknown) => Promise<boolean>;
  /** The real place a path of a request names; undefined when it has none. */
  readonly target: (path: string) => Promise<string | undefined>;
  /** What must never reach the log or the screen: the secret of the relay, and the conversation's token. */
  readonly secrets: readonly string[];
  /** What the person's own servers were given (their keys): never in the log. The screen may say it, as it says a file's text. */
  readonly unlogged: readonly string[];
  /** A process is owned, so an end that was not confirmed can be tried again. */
  readonly owned: boolean;
  readonly clock: Clock;
  readonly emit: EventSink;
}
const without = (words: string, secrets: readonly string[]): string => secrets.reduce((said, secret) => said.replaceAll(secret, '[redacted]'), words);
/** Only the end of stderr is kept, so its first line may start in the middle of a key, which nobody would know again. */
const wholeLines = (stderr: string): string => (stderr.length < STDERR_KEPT ? stderr : stderr.slice(stderr.indexOf('\n') + 1 || stderr.length));
type Permission = Extract<EngineEvent, { type: 'permission' }>;

export class AgyDriver implements Machine<RelayInput> {
  readonly #parts: AgyParts;
  readonly #emit: EventSink;
  readonly #clock: Clock;
  readonly #wire = new Wire();
  readonly #reader = new AcpReader();
  readonly #watch = new TurnWatch();
  /** The messages of the start still to send, each after the answer to the one before. */
  readonly #startup: Json[];
  #startupDeadline: number | undefined;
  #nextId = 2;
  /** The id of the request on its way: the next one waits for its answer. */
  #waiting: number | undefined;
  #ready = false;
  #queued: UserTurn[] = [];
  #guided = false;
  #retiring = false;
  #version = '';
  /** The relay still works, and agy asked it which tools there are. */
  #linked: boolean;
  #bridgeReady = false;
  #bridgeClosed = false;
  #ended = false;

  constructor(parts: AgyParts) {
    this.#parts = parts;
    this.#emit = parts.emit;
    this.#clock = parts.clock;
    this.#linked = parts.builtin !== undefined;
    this.#startup = [initialize(1, parts.version), parts.open];
    this.#startupDeadline = parts.clock.now() + STARTUP_LIMIT;
  }

  get over(): boolean {
    return this.#ended && (this.#wire.gone || !this.#parts.owned);
  }
  get stopDeadline(): number | undefined {
    return this.#ended ? undefined : this.#watch.deadline;
  }
  get deadline(): number | undefined {
    return this.#ended ? undefined : (this.stopDeadline ?? this.#startupDeadline);
  }

  *start(): Steps {
    if (this.#linked) yield* this.#listen();
    yield* this.#advance();
  }
  *handle(input: Input<RelayInput>): Steps {
    if (this.#ended) return yield* this.#afterEnd(input);
    switch (input.kind) {
      case 'line':
        yield* this.#line(input.line);
        break;
      case 'exit':
        yield* this.#exited();
        break;
      case 'tick':
        if ((this.deadline ?? Number.POSITIVE_INFINITY) <= this.#clock.now()) yield* this.#end(this.#why);
        break;
      case 'later':
        yield* this.#relayed(input.result);
        break;
      case 'command':
        yield* this.#command(input.command);
    }
    if (!this.#ended) yield* this.#advance();
  }
  dropLater(): void {}

  /** Why it ends now, when it did not end by itself. */
  get #why(): string {
    return this.#watch.stopping ? INTERRUPTED : STOPPED;
  }

  // -------------------------------------------------------------------------------------------------------------- the end

  *#exited(): Steps {
    const { code, stderr } = (yield { do: 'ended' }) as { code: string; stderr: string };
    console.error(`faber: Antigravity exited (code ${code}): ${this.#loggable(wholeLines(stderr))}`);
    yield* this.#end(this.#why);
  }
  /** The process ends; `why` is told when the engine did not ask for it. */
  *#end(why?: string): Steps {
    this.#ended = true;
    this.#parts.builtin?.calls.cancel(this.#emit);
    this.#unlink();
    const unsent = this.#queued.length > 0;
    this.#queued = [];
    yield* this.#wire.stop();
    if (why !== undefined) {
      if (unsent) this.#emit({ type: 'unsent' });
      this.#emit({ type: 'error', message: why, fatal: true });
    }
    this.#emit({ type: 'writerExit', confirmed: this.#wire.gone });
  }
  /** An owned process that was not confirmed gone can be stopped again; every other command finds nobody. */
  *#afterEnd(input: Input<RelayInput>): Steps {
    if (input.kind !== 'command') return;
    const { command } = input;
    if (command.kind !== 'interrupt' && command.kind !== 'close') return dropCommand(command);
    yield* this.#wire.stop();
    this.#emit({ type: 'writerExit', confirmed: this.#wire.gone });
  }
  /** False when the line could not be written, which ends the session. */
  *#write(line: unknown): Steps<boolean> {
    if (yield* this.#wire.write(line)) return true;
    yield* this.#end(this.#why);
    return false;
  }
  #clean(words: string): string {
    return without(words, this.#parts.secrets);
  }
  #loggable(words: string): string {
    return without(this.#clean(words), this.#parts.unlogged);
  }

  // --------------------------------------------------------------------------------------------------------- what goes next

  /** Sends the next message, one at a time: agy answers each before it gets another. */
  *#advance(): Steps {
    if (this.#parts.builtin && !this.#linked && !this.#bridgeClosed) {
      yield* this.#lostBridge();
      if (this.#ended) return;
    }
    if (this.#waiting !== undefined) return;
    const message = this.#startup.shift() ?? this.#nextPrompt();
    if (!message) return;
    this.#waiting = uint(at(message, 'id'));
    if (yield* this.#write(message)) this.#reader.sent(message);
  }
  #nextPrompt(): Json | undefined {
    if (!this.#ready || this.#retiring) return undefined;
    const turn = this.#queued.shift();
    if (!turn) return undefined;
    this.#watch.begin();
    const words = this.#guided ? turn.text : this.#parts.firstTurn(turn.text);
    this.#guided = true;
    return prompt(this.#freshId(), this.#reader.session, words, turn.images);
  }
  #freshId(): number {
    this.#nextId++;
    return this.#nextId;
  }
  /** The current answer may finish. The next turn resumes with a fresh tool server and secret. */
  *#lostBridge(): Steps {
    if (!this.#ready) return yield* this.#end(STOPPED);
    this.#bridgeClosed = true;
    this.#retiring = true;
    this.#bridgeReady = false;
    this.#parts.builtin?.calls.cancel(this.#emit);
    this.#emit({ type: 'reason', key: BRIDGE_CLOSED });
    // The engine may already have handed over a prompt nobody read. It ignores this error after retiring a session that was
    // truly idle, and settles any such prompt that raced the close.
    if (!this.#watch.active) yield* this.#end(STOPPED);
  }

  // ------------------------------------------------------------------------------------------------------------- agy's lines

  *#line(line: string): Steps {
    const parsed = parse(this.#clean(line));
    // The reader logs it.
    if (!parsed) return void this.#reader.read(this.#loggable(line));
    const msg = parsed.value;
    const answers = str(at(msg, 'method')) === undefined && this.#waiting !== undefined && uint(at(msg, 'id')) === this.#waiting;
    const events = this.#reader.readValue(msg);
    const starting = !this.#ready;
    if (answers) {
      this.#waiting = undefined;
      if (starting) yield* this.#started(msg, events);
      else this.#endTurn();
      if (this.#ended) return;
    }
    yield* this.#refuseUnknown(msg, events);
    for (const event of events) {
      if (this.#ended) return;
      yield* this.#event(event, isObject(at(msg, 'error')));
    }
    if (this.#ended) return;
    const { model } = this.#parts;
    if (starting && this.#ready && model) this.#emit({ type: 'started', sessionId: this.#reader.session, model });
    const fatal = events.some((event) => event.type === 'error' && event.fatal);
    if (fatal || (this.#retiring && answers)) yield* this.#end();
  }
  #endTurn(): void {
    this.#watch.finish();
    this.#tellEnded();
  }
  #tellEnded(): void {
    const builtin = this.#parts.builtin;
    for (const reply of builtin?.calls.cancel(this.#emit) ?? []) if (this.#linked) builtin?.relay.reply(reply);
  }

  /** An answer to one of the messages of the start. */
  *#started(msg: unknown, events: readonly EngineEvent[]): Steps {
    if (isObject(at(msg, 'error'))) return yield* this.#refusedStart(msg, events);
    const id = at(msg, 'id');
    // The version from `initialize`, read with the models of the session's answer by the update sentinels.
    if (id === 1) this.#version = text(at(msg, 'result', 'agentInfo', 'version'));
    if (id === 2) {
      const models = at(msg, 'result', 'models', 'availableModels');
      this.#emit({ type: 'startReport', seen: seenAntigravity(this.#version, models) });
      const { resume } = this.#parts;
      const { session } = this.#reader;
      if (session === '' || (resume !== undefined && resume !== session)) return yield* this.#end(LOST);
      this.#chooseModel(models);
      this.#startup.push(setMode(this.#freshId(), session, 'default'));
    }
    if (!isObject(at(msg, 'result'))) return yield* this.#end(STOPPED);
    this.#ready = this.#startup.length === 0;
    if (this.#ready) this.#startupDeadline = undefined;
  }
  *#refusedStart(msg: unknown, events: readonly EngineEvent[]): Steps {
    const said = events.find((event) => event.type === 'reason');
    const key = said?.key ?? (exhausted(msg) ? 'reason.fail.limit' : undefined);
    if (key !== undefined) this.#emit({ type: 'reason', key });
    // Opening a new conversation lost nothing; only a saved one that does not come back did.
    const lost = at(msg, 'id') === 2 && this.#parts.resume !== undefined;
    yield* this.#end(key ?? (lost ? LOST : STOPPED));
  }
  /** The model with its effort as one id when agy lists it, else the family and the effort apart. */
  #chooseModel(models: unknown): void {
    const { effort } = this.#parts;
    const model = successor(this.#parts.model ?? '');
    if (model === '') return;
    const { session } = this.#reader;
    const listed = list(models).map((one) => at(one, 'modelId'));
    const exact = [model, `${model}-${effort}`].find((id) => listed.includes(id));
    if (exact !== undefined) this.#startup.push(setModel(this.#freshId(), session, exact));
    else {
      this.#startup.push(setConfigOption(this.#freshId(), session, 'model', model));
      this.#startup.push(setConfigOption(this.#freshId(), session, 'thought_level', effort));
    }
  }

  /** agy waits for an answer to all it asks, so what Faber does not know or cannot show is refused at once. */
  *#refuseUnknown(msg: unknown, events: readonly EngineEvent[]): Steps {
    const refused = unknownRequest(msg);
    if (refused && !(yield* this.#write(refused))) return;
    if (events.length > 0) return;
    const [method, id] = [at(msg, 'method'), at(msg, 'id')];
    if (method === 'elicitation/create') yield* this.#write(elicitationAnswer(id));
    // It names no call: there is nothing to show the person, and nothing runs.
    if (method === 'session/request_permission') yield* this.#write(permissionAnswer(id));
  }

  // ------------------------------------------------------------------------------------------------------ events for the engine

  /** ACP can use a tool id again in another prompt. The engine's late answers to a tool cannot. */
  #toolId(id: string): string {
    const { builtin } = this.#parts;
    return builtin ? `${builtin.name}:${this.#nextId}:${id}` : id;
  }
  /** The bare name of one of Faber's own tools. */
  #ownTool(name: string): string | undefined {
    const { builtin } = this.#parts;
    const prefix = `mcp__${builtin?.name}__`;
    return builtin && name.startsWith(prefix) ? name.slice(prefix.length) : undefined;
  }
  *#event(event: EngineEvent, failed: boolean): Steps {
    switch (event.type) {
      case 'permission':
        return yield* this.#permission(event);
      case 'tool':
        // A call over the relay records this step itself, with its actual arguments.
        if (this.#ownTool(event.name) === undefined) this.#emit({ ...event, id: this.#toolId(event.id) });
        return;
      case 'toolResult': {
        const id = this.#toolId(event.id);
        this.#parts.builtin?.calls.observedResult(id);
        return this.#emit({ ...event, id });
      }
      case 'done':
        return this.#emit(failed ? { ...event, reason: 'reason.failed' } : event);
      default:
        this.#emit(event);
    }
  }
  *#permission(event: Permission): Steps {
    const { requestId, tool, input } = event;
    if (!this.#ready || this.#watch.stopping) {
      for (const answer of this.#reader.cancelPending()) if (!(yield* this.#write(answer))) return;
      return;
    }
    const own = this.#ownTool(tool);
    if (own !== undefined) return yield* this.#answer(requestId, this.#approves(requestId, own, input));
    const { readOnly, target } = this.#parts;
    if (readOnly) return yield* this.#decide(event, readOnly);
    // The reader gives every tool of agy's own a `file_path` that is its target or empty; a tool server's arguments are its
    // own business.
    if (tool.startsWith('mcp__') || !isObject(input) || !Object.hasOwn(input, 'file_path')) return this.#emit(event);
    const path = str(input.file_path);
    const real = path === undefined ? undefined : yield* this.#run(() => target(path));
    if (real === undefined) return yield* this.#answer(requestId, false);
    this.#emit({ ...event, input: { ...input, file_path: real } });
  }
  *#run<T>(work: () => Promise<T>): Steps<T> {
    return (yield { do: 'run', work }) as T;
  }
  *#answer(requestId: string, allow: boolean): Steps {
    const answer = this.#reader.answerPermission(requestId, allow);
    if (answer) yield* this.#write(answer);
  }
  /** The relay authorizes each tool with the same policy as the server in Claude Code's own process. */
  #approves(requestId: string, name: string, input: unknown): boolean {
    const { builtin } = this.#parts;
    const asked = this.#reader.asked(requestId);
    if (!builtin || !this.#bridgeReady || !this.#watch.active || asked?.kind !== 'permission') return false;
    return called(name, builtin.tools) && builtin.calls.approve(name, this.#toolId(asked.call), input);
  }
  /** A read-only session never shows a card: Faber decides each request itself. */
  *#decide({ requestId, tool, input }: Permission, allows: (tool: string, input: unknown) => Promise<boolean>): Steps {
    const asked = this.#reader.asked(requestId);
    if (asked?.kind === 'question') {
      // Nobody is there to answer it: it is declined, so agy never waits on it.
      const declined = this.#reader.answerQuestion(requestId);
      if (declined) yield* this.#write(declined);
      return;
    }
    // A refusal must be agy's own reject option: without one the session stops.
    if (asked?.reject === undefined) return yield* this.#end(STOPPED);
    const may = asked.once && !tool.startsWith('mcp__') && (yield* this.#run(() => allows(tool, input)));
    yield* this.#answer(requestId, may);
  }

  // ------------------------------------------------------------------------------------------------------------------ the relay

  *#listen(): Steps {
    const relay = this.#parts.builtin?.relay;
    if (relay) yield { do: 'later', work: () => relay.next() };
  }
  #unlink(): void {
    this.#linked = false;
    this.#parts.builtin?.relay.close();
  }
  #reply(reply: RelayReply | undefined): void {
    if (reply && this.#linked && this.#parts.builtin?.relay.reply(reply) === false) this.#unlink();
    else if (!this.#linked) reply?.ack?.drop();
  }
  *#relayed(input: RelayInput): Steps {
    const { builtin } = this.#parts;
    if (!builtin || !this.#linked) return;
    if (input.kind === 'lost') return this.#unlink();
    if (at(input.message, 'method') === 'tools/list') this.#bridgeReady = true;
    this.#reply(builtin.calls.receive(input.message, this.#ready && this.#watch.active && !this.#watch.stopping, this.#emit));
    if (this.#linked) yield* this.#listen();
  }

  // ------------------------------------------------------------------------------------------------------------------ commands

  *#command(command: SessionCommand): Steps {
    switch (command.kind) {
      case 'helperReply': {
        const { id, ok, text: words, pictures, ack } = command;
        const { builtin } = this.#parts;
        return builtin ? this.#reply(builtin.calls.finish(id, ok, words, pictures, ack, this.#emit)) : ack?.drop();
      }
      case 'send':
        if (!this.#retiring) this.#queued.push(command.turn);
        return;
      case 'steer':
        return this.#emit({ type: 'steerFailed', tag: command.tag });
      case 'mcpStatus':
        return command.reply.send(null);
      case 'stopBackground':
        return command.ack.send('unknown');
      case 'compact':
        return this.#emit({ type: 'compactFinished', outcome: 'failed' });
      case 'answer':
        return yield* this.#answered(command);
      case 'interrupt':
        return yield* this.#interrupt();
      case 'retire':
        if (!this.#watch.active) return yield* this.#end();
        this.#retiring = true;
        return;
      case 'close':
        return yield* this.#end();
      default:
        dropCommand(command);
    }
  }
  *#answered({ requestId, allow, reply, ack }: Extract<SessionCommand, { kind: 'answer' }>): Steps {
    const question = this.#reader.asked(requestId)?.kind === 'question';
    const answer = question ? this.#reader.answerQuestion(requestId, reply) : this.#reader.answerPermission(requestId, allow);
    if (!answer) return ack.send('unknown');
    const written = yield* this.#wire.write(answer);
    ack.send(written ? 'delivered' : 'writeFailed');
    if (!written) yield* this.#end(STOPPED);
  }
  *#interrupt(): Steps {
    if (!this.#watch.active) {
      if (!this.#ready || this.#queued.length > 0) yield* this.#end(INTERRUPTED);
      return;
    }
    if (this.#watch.stopping) return;
    this.#queued = [];
    this.#watch.interrupt(this.#clock.now());
    this.#tellEnded();
    // The stop's own deadline holds for its lines too.
    for (const line of [cancel(this.#reader.session), ...this.#reader.cancelPending()]) {
      const left = Math.max(0, (this.#watch.deadline ?? 0) - this.#clock.now());
      if (!(yield* this.#wire.write(line, undefined, left))) return yield* this.#end(INTERRUPTED);
    }
  }
}
