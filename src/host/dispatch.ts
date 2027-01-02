// Runs one command for one caller: who may send it, whether its arguments fit, the handler, and the answer in the shape the
// table promises. Everything that sends a command comes through here: the screen's port, the command line and the AI's tools.
import { type Codec, DecodeError } from '../shared/codec/codec.ts';
import { toWire } from '../shared/codec/json.ts';
import { Fail } from '../shared/failure.ts';
import type { BackgroundList } from '../shared/model.ts';
import type { HostEvent } from '../shared/screen.ts';
import type { AllHandlers, Call } from '../contract/handlers.ts';
import type { CommandSpec } from '../contract/command.ts';
import { specOf } from '../contract/info.ts';
import { validId } from '../lib/ids.ts';
import { type AskBook, askLabel } from './asks.ts';
import { lostKey } from './lost.ts';
import { ASK_PERSON, type Acted, type Caller, followsMode, refusalOf, SCREEN_ONLY, targetOf } from './reach.ts';

/** What the rules need to know of the conversations. The permissions and conversations modules answer it. */
export interface Access {
  /** The first conversation of `id`'s family, undefined for one that does not exist. */
  familyOf(id: string): string | undefined;
  /** Whether the agent of `id` acts in Full access now: its stored mode, and the one of the session running in it. */
  fullAccess(id: string): boolean;
  /** The conversation a background command belongs to. */
  backgroundOwner(id: string): string | undefined;
  /** Why the agent of `id` may not start another agent's turn now, in English for the agent; undefined when it may. */
  whyNoOthers(id: string): string | undefined;
  /** Whether `target` has more access than `id`, whose agent then may not drive it (board F08). */
  looser(id: string, target: string): boolean;
  /** The conversation of `id` says that a command ran without asking, also one that failed. */
  noteRanUnasked(id: string, label: string, ok: boolean): void;
}

export interface DispatchOptions {
  handlers: AllHandlers;
  access: Access;
  asks: AskBook;
  announce(event: HostEvent): void;
  /** The commands only a test build has exist. */
  testHooks?: boolean;
  /** The isolated first-user walkthrough: what leaves the test folder is refused, and `blocked` hears its name. */
  firstUser?: { blocked(command: string): void };
  /** Hears an error that is not a refusal, for the log. */
  crashed(command: string, error: unknown): void;
}

export interface Sending {
  /** Aborted once the caller's access was taken away. */
  revoked?: AbortSignal;
}
/** Answers the command's result as it crosses, or throws `Fail`. */
export type Dispatch = (caller: Caller, command: string, args: unknown, sending?: Sending) => Promise<unknown>;

/** Pictures of the live browser may show the person's own tab: they stay on the screen. */
const LIVE_PICTURE = 'live-';
const PROJECT_IDS = new Set(['project_memory', 'project_atlas', 'edit_project_memory', 'project_skills', 'project_settings', 'trust_project_rules', 'set_project_skill', 'remove_project_skill', 'project_lessons', 'change_lesson']);

const FIRST_USER_BLOCKED = new Set(
  (
    'open_link open_terminal show_file open_linked_file show_damaged_conversation show_project add_project open_folders open_theme save_theme export_conversation save_file ' +
    'setup_install setup_sign_in tools_install tools_replace tools_remove tools_set_enabled tools_restore skill_bring skill_ask dictation_model_install site_open site_go site_step site_tab'
  ).split(' '),
);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The arguments the command names, and nothing else of what came. `by` is the conversation of an AI Faber started, whatever
 * the caller says: nobody acts in another's name.
 */
const readArgs = (spec: CommandSpec, given: unknown, by: string | undefined): Json => {
  const args = given ?? {};
  if (!isObject(args)) throw new Fail('error.host.badArgs');
  const out: Json = {};
  try {
    for (const [name, arg] of Object.entries(spec.args)) {
      const said = name === 'by' ? by : Object.hasOwn(args, name) ? args[name] : undefined;
      const value = arg.field.read(said, name);
      if (value !== undefined) out[name] = value;
    }
  } catch (e) {
    if (e instanceof DecodeError) throw new Fail('error.host.badArgs');
    throw e;
  }
  return out;
};

export const dispatcher = ({ handlers, access, asks, announce, testHooks, firstUser, crashed }: DispatchOptions): Dispatch => {
  const mine = (id: string, acted: Acted): boolean => {
    const owner = 'conversation' in acted ? acted.conversation : access.backgroundOwner(acted.background);
    const theirs = owner === undefined ? undefined : access.familyOf(owner);
    return theirs !== undefined && theirs === access.familyOf(id);
  };

  /** Refuses, or answers the conversation whose agent runs this unasked in Full access. */
  const admit = (caller: Exclude<Caller, { kind: 'screen' }>, command: string, spec: CommandSpec, args: unknown, checkRevoked: () => void): string | undefined => {
    const id = caller.kind === 'agent' ? caller.conversation : undefined;
    if (caller.kind === 'agent' && command === 'send') throw new Fail('error.session.useSession');
    if (id && (spec.kind === 'startsTurn' || command === 'tell_helper')) {
      const why = access.whyNoOthers(id);
      if (why !== undefined) throw new Fail('error.session.refused', why);
    }
    const refusal = refusalOf(caller, command, spec, args, access.familyOf);
    if (refusal === undefined) return undefined;
    if (refusal !== ASK_PERSON || !id) throw new Fail(refusal);
    checkRevoked();
    if (followsMode(caller, command, spec.reach, args, refusal, access.fullAccess(id), (acted) => mine(id, acted))) return id;
    const allowed = asks.spend(id, command, args);
    const request = allowed ? undefined : asks.record(id, command, args);
    announce({ type: 'asks', asks: asks.pending() });
    if (request !== undefined) throw new Fail(refusal, undefined, { request });
    return undefined;
  };

  const run = async (spec: CommandSpec, command: string, args: unknown, by: string | undefined, call: Call): Promise<unknown> => {
    if (firstUser && FIRST_USER_BLOCKED.has(command)) {
      firstUser.blocked(command);
      throw new Fail('error.host.firstUserBlocked');
    }
    const given = readArgs(spec, args, by);
    if ((spec.module === 'apps' || command.startsWith('terminal_')) && typeof given.id === 'string' && !validId(given.id)) throw new Fail('error.journal.badId');
    if (PROJECT_IDS.has(command) && typeof given.projectId === 'string' && !validId(given.projectId)) throw new Fail('error.journal.badId');
    const handler = (handlers as Record<string, ((args: Json, call: Call) => unknown) | undefined>)[command];
    if (!handler) throw new Fail('error.host.notPorted', command);
    call.checkRevoked();
    return await handler(given, call);
  };

  const onWire = (spec: CommandSpec, command: string, answer: unknown): unknown => {
    try {
      return toWire(spec.result as Codec<unknown>, answer);
    } catch (e) {
      crashed(command, e);
      throw new Fail('error.host.badReply');
    }
  };

  return async (caller, command, args, sending = {}) => {
    // Checked whoever asks, so a wrong name never looks like a refusal.
    const spec = specOf(command);
    if (!spec || (spec.testOnly && !testHooks)) throw new Fail('error.host.unknownCommand');
    const outside = caller.kind !== 'screen';
    const changes = spec.kind === 'write' || spec.kind === 'startsTurn';
    const checkRevoked = (): void => {
      if (changes && sending.revoked?.aborted) throw new Fail('error.channel.revoked');
    };
    const agent = caller.kind === 'agent' ? (caller.conversation ?? undefined) : undefined;
    if (caller.kind === 'agent' && command === 'site_picture' && isObject(args) && typeof args.call === 'string' && args.call.startsWith(LIVE_PICTURE)) throw new Fail(SCREEN_ONLY);
    const unasked = outside ? admit(caller, command, spec, args, checkRevoked) : undefined;
    // An agent never drives a conversation with more access than its own, even in its family.
    if (agent && spec.conversation && changes) {
      const target = targetOf(args, spec.conversation);
      if ('id' in target && target.id !== undefined && access.looser(agent, target.id)) throw new Fail(ASK_PERSON);
    }
    if (command === 'asks' && outside) return agent ? asks.forConversation(agent) : [];

    let ok = false;
    try {
      let answer = await run(spec, command, args, agent, { outside, agent: caller.kind === 'agent', checkRevoked });
      if (command === 'background_commands' && caller.kind === 'agent') answer = ownFamily(answer as BackgroundList, agent, access);
      const wire = onWire(spec, command, answer);
      ok = true;
      return wire;
    } catch (e) {
      if (e instanceof Fail) throw e;
      crashed(command, e);
      throw new Fail(lostKey(command));
    } finally {
      // Failed too: a command can change part of what it touches before it fails, and that is never silent.
      if (unasked !== undefined) access.noteRanUnasked(unasked, askLabel(command), ok);
    }
  };
};

/** The background commands of an agent's own family: another family's commands and output stay theirs. */
export const ownFamily = <L extends Pick<BackgroundList, 'items'>>(list: L, agent: string | undefined, access: Pick<Access, 'familyOf'>): L => {
  const owner = agent === undefined ? undefined : access.familyOf(agent);
  return { ...list, items: owner === undefined ? [] : list.items.filter((item) => access.familyOf(item.conversationId) === owner) };
};
