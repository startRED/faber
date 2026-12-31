// What Faber keeps of a helper while it works, and of one that is still getting ready. None of it is saved: the call on the reply
// holds what the person sees, and a restart ends every helper.
import type { Permissions, Session } from '../../contract/driver.ts';
import type { BackgroundCommands, Services } from '../../contract/ports.ts';
import { Refused } from '../../drivers/progress/common.ts';
import type { Vendor, WebSearch } from '../../shared/model.ts';
import type { Takings } from '../sessions/taken_back.ts';
import type { Records } from './record.ts';

/** The longest a helper may work: the agent and its turn wait for it all that time. */
export const MAX_RUN = 30 * 60_000;
/** How long before that it is told to hand back what it has: a helper cut off mid-work leaves its lead nothing to go on. */
export const WRAP_UP = 5 * 60_000;
export const WRAP_UP_NOTE = 'team:time';
/** How long a stopped helper has to report before it is ended. */
export const STOP_GRACE = 10_000;
/** How long the lead's CLI has to take a report. */
export const TAKEN_WITHIN = 35_000;

/** A reason the lead's agent reads as the result of its call. */
export class NoHelper extends Refused {
  /** The account did not let it start. */
  readonly quota: boolean;
  constructor(words: string, quota = false) {
    super(words);
    this.quota = quota;
  }
}

/** The end of one of its turns, kept until what may still bring another one is settled. */
export interface Held {
  readonly ok: boolean;
  readonly error?: string;
  readonly cost: number | null;
  readonly incomplete: boolean;
  /** A message on its way, a command still running, or a command that ended and may wake it (`wake`). */
  wait: 'message' | 'command' | { readonly wake: number };
}
export interface Run {
  readonly conversation: string;
  /** The call it answers for: its name everywhere. */
  readonly call: string;
  /** The lead's process that asked: the report goes back only to that one. */
  readonly sid: number;
  /** Its own session: tells a late word of an earlier helper of the same call apart. */
  readonly hsid: number;
  readonly vendor: Vendor;
  readonly model: string;
  readonly permissions: Permissions;
  readonly web: WebSearch;
  readonly folder: string;
  /** The tool servers it was given, by name, and the paths it may not touch. The person may take back either. */
  readonly servers: readonly string[];
  readonly protected: readonly string[];
  readonly session: Session;
  readonly startedAt: number;
  /** Its cost was counted. */
  readonly paid: () => void;
  readonly reviewer: boolean;
  /** Lets go of its prepared files. */
  readonly release: () => void;
  /** Its latest block of words: the last one is the report. */
  report: string;
  newBlock: boolean;
  /** How much of `report` is in the call's pages already. */
  kept: number;
  /** Tools it was refused, since nobody sees its cards. */
  readonly refused: Set<string>;
  /** Messages it did not take in yet, by id, and the person's words it did. */
  waiting: string[];
  readonly told: string[];
  /** What it told its lead while the lead read nothing: goes back with its report. */
  readonly notes: string[];
  held?: Held;
  wakes: number;
  /** What its earlier turns cost, once a command made it take more than one. */
  spent: number | null;
  /** An earlier turn has a cost nobody knows. */
  unpriced: boolean;
  /** Why it was stopped: the turn that ends now is its last. */
  stopping?: string;
  /** A message can reach its turn now. Codex takes one only once the turn began. */
  ready: boolean;
  /** The message that is its present turn. */
  noteTurn?: string;
  /** What was written before it could take a message. */
  early: (readonly [id: string, text: string])[];
  /** The lead's call that waits for it now: its own, or a later one. */
  leadCall?: string;
  question?: string;
  questionTimed: boolean;
  /** Team messages so far. */
  sent: number;
  readonly timers: Set<() => void>;
}
/** A call whose helper has no session yet: it waits for memory, or for its tools. */
export interface Start {
  readonly conversation: string;
  readonly call: string;
  readonly sid: number;
  readonly reviewer: boolean;
  /** Its job never changes a file. */
  readonly reads: boolean;
  readonly stop: AbortController;
  /** It was let in: until then it takes nobody's place. */
  placed?: boolean;
  /** Why it may not start as things are now, said to its lead. */
  refused?: string;
}
export interface Ending {
  readonly conversation: string;
  readonly call: string;
  /** Hands the report over without waiting for its file. */
  readonly now: () => void;
  readonly written: Promise<void>;
}
/** A CLI may give two conversations the same call id: a helper is known by both. */
export const keyOf = ({ conversation, call }: { readonly conversation: string; readonly call: string }): string => `${conversation}\n${call}`;
/** Every map is by `keyOf`. */
export interface Crew {
  readonly s: Services;
  readonly record: Records;
  readonly runs: Map<string, Run>;
  readonly starting: Map<string, Start>;
  /** Ended, with a long report still being written down. */
  readonly ending: Map<string, Ending>;
  /** What the person took back: a start that was getting ready meanwhile looks again. */
  readonly takings: Takings;
  /** Faber closes. */
  closing: boolean;
}

/** The commands helpers left running, on the list of the conversation that called them. */
export const commandsOf = (s: Services): BackgroundCommands['helper'] => s.sessions.commands.helper;
/** Its processes count in the memory limit from here until the answer is called. */
export const counted = (s: Services, session: Session): (() => void) => s.sessions.owns(session);

export const runsIn = ({ runs }: Crew, conversation: string): Run[] => [...runs.values()].filter((run) => run.conversation === conversation);
/** The same helper is still at work: asked again after any wait. */
export const stands = ({ runs }: Crew, run: Run): boolean => runs.get(keyOf(run)) === run;
export const later = (crew: Crew, run: Run, ms: number, then: () => void): void => {
  const cancel = crew.s.clock.after(ms, () => {
    run.timers.delete(cancel);
    if (stands(crew, run)) then();
  });
  run.timers.add(cancel);
};
