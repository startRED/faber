// A reply that goes silent (rule 5 of `docs/product/models.md`). The CLI says something every few seconds while it works, so a
// reply whose CLI has said nothing for `BOUND`, with no step running and nobody to answer, is hung: Faber stops it as the
// person's Stop does, and the reply ends with `reason.silent`. A step of the agent's own that runs is not cut, since its
// process may still be at work and Faber cannot see it end; once it has said nothing for longer than its kind of work allows,
// the reply says so until the CLI speaks again. A hosted web search alone uses the ordinary cutoff. A subagent at work has
// signs of its own (`stuck_watch.ts`), and with no open step the same ten-minute sign comes before the stop.
// One entry for each running reply, written on events that already arrive, and one timer for all of them while one runs.
import { isCommand, QUIET, QUIET_COMMAND } from '../core/stuck.ts';
import type { Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';

/** What the reply says when Faber stopped it for its silence. */
export const SILENT = 'reason.silent';
/** The same when the CLI did not confirm that it stopped. */
const UNCONFIRMED = 'reason.silent.unconfirmed';
/** The process that Codex's conversations share went. */
export const SHARED_STOPPED = 'reason.sharedServiceStopped';
/** The same with a message on its way into the turn: it may be in Codex's history already. */
export const DELIVERY_UNKNOWN = 'reason.sharedServiceDeliveryUnknown';
/** These say more than the silence: the CLI's own service went. */
const KEPT = new Set([SHARED_STOPPED, 'reason.codexStartupTimeout']);
/** What a reply Faber cut for its silence says when the driver ended it with `error`. */
export const saidOf = (error: string): string => (KEPT.has(error) ? error : error === 'error.cli.stopUnconfirmed' ? UNCONFIRMED : SILENT);

/**
 * Seconds without a word after which a reply is stopped. A CLI's longest command timeout is ten minutes, so thinking, a long
 * message and a retrying request stay under it. A guess against short recordings (R396).
 */
export const BOUND = 900;
/** Seconds between two looks; the bound is counted in minutes. */
const EVERY = 30;

/** What only the owner of the running turn knows, asked at each look. */
export interface TurnHooks {
  /** Calls open at the CLI, one that a steered message left on the reply before included. */
  readonly openTools: (conversation: string) => readonly string[];
  /** A message on its way into the running turn, or one being handed over. */
  readonly steering: (conversation: string) => boolean;
  /** Who still writes, by the session's own account: only its turn, nobody apart from it, or anything else. */
  readonly writers: (turn: TurnRef) => 'turn' | 'none' | 'unsure';
  /** A stall came on the reply: the conversation that started this one may hear of it. */
  readonly stalled: (turn: TurnRef) => void;
  /** Each look at a running reply, for signs that need no event. */
  readonly looked: (turn: TurnRef) => void;
}

interface Heard {
  readonly reply: string;
  /** The process that runs the reply: one that replaced it is another reply's. */
  readonly sid: number;
  /** Seconds. */
  at: number;
  /** Faber stopped it for its silence; what follows says so. */
  cut: boolean;
  /** Its search was asked to stop, once. */
  searchAsked: boolean;
  /** Whole minutes without a word, once past the limit of what runs. */
  quiet: number | undefined;
}
/** What a running reply waits for: something that is never silence, its own steps, a lone hosted search, or only the CLI's words. */
type Wait = 'other' | 'words' | { readonly command: boolean } | { readonly search: string };

export const silenceWatch = (s: Services, hooks: TurnHooks, quietChanged: (conversation: string) => void) => {
  const heard = new Map<string, Heard>();
  let looking: (() => void) | undefined;
  let lookedAt = 0;
  const secs = (): number => s.clock.now() / 1000;
  const vendorOf = (id: string) => s.sessions.live(id)?.vendor;
  const stands = (id: string, h: Heard): boolean => {
    const turn = s.turns.current(id);
    return heard.get(id) === h && turn?.reply === h.reply && turn.sid === h.sid && s.sessions.live(id)?.sid === h.sid;
  };

  const waitOf = (id: string, h: Heard): Wait => {
    const c = s.conversations.get(id);
    const m = c?.messages.findLast((one) => one.id === h.reply);
    if (!c || !m || c.compacting || m.status !== 'streaming' || m.finishedAt !== undefined || m.permissions?.length) return 'other';
    // The call can have an answer while its helper still works.
    if (s.helpers.running(id).length > 0) return 'other';
    const steps = (m.tools ?? []).filter((t) => t.ok === undefined);
    const atCli = hooks.openTools(id);
    const [only] = steps;
    if (!only) return atCli.length > 0 ? { command: true } : 'words';
    const alone = steps.length === 1 && only.parent === undefined && atCli.length === 1 && atCli[0] === only.id && !hooks.steering(id) && !c.queued?.some((q) => q.sending) && s.sessions.background(id) === null;
    if (alone) {
      const [vendor, writers] = [vendorOf(id), hooks.writers({ conversation: id, reply: h.reply, sid: h.sid })];
      if (vendor === 'codex' && only.name === 'webSearch' && writers === 'turn') return 'words';
      if (vendor === 'claude' && only.name === 'WebSearch' && writers === 'none' && !c.stopped) return { search: only.id };
    }
    if (steps.some((t) => t.parent !== undefined || ['Agent', 'Task', 'Helper'].includes(t.name))) return 'other';
    return { command: steps.some((t) => isCommand(t.name)) };
  };

  /** Asks the driver to stop only this search. It checks with the engine again right before, since the CLI may speak meanwhile. */
  const stopSearch = (id: string, h: Heard, tool: string): void => {
    h.searchAsked = true;
    const { at } = h;
    s.sessions.live(id)?.session.interruptQuietSearch({
      tool,
      check(step) {
        if (!stands(id, h) || s.conversations.get(id)?.stopped || !h.searchAsked || h.cut) return false;
        if (step === 'deferred') h.searchAsked = false;
        else if (step === 'confirmed') h.cut = true;
        else {
          const wait = waitOf(id, h);
          return h.at === at && typeof wait === 'object' && 'search' in wait && wait.search === tool;
        }
        return true;
      },
    });
  };
  const lookAt = (id: string, h: Heard, now: number, stops: boolean): void => {
    const wait = waitOf(id, h);
    const silent = now - h.at;
    const minutes = (limit: number): number | undefined => (silent >= limit ? Math.floor(silent / 60) : undefined);
    let quiet: number | undefined;
    if (wait === 'other') h.at = now;
    else if (typeof wait === 'object' && 'command' in wait) quiet = minutes(wait.command ? QUIET_COMMAND : QUIET);
    // A model on this PC reads for many minutes before it answers; its engine's log counts as words (`localHeard`).
    else if (wait === 'words' && stops && silent >= (vendorOf(id) === 'local' ? 2 * BOUND : BOUND)) {
      h.cut = true;
      // The conversation's own state stays: nobody pressed Stop. The reply says why when it ends, since it may still finish.
      return s.turns.interrupt(id, false);
    } else if (typeof wait === 'object' && stops && silent >= BOUND && !h.searchAsked) return stopSearch(id, h, wait.search);
    else quiet = minutes(QUIET);
    if (h.quiet === quiet) return;
    h.quiet = quiet;
    quietChanged(id);
  };
  const look = (): void => {
    const now = secs();
    // The clock jumped (the PC slept): nothing could be heard meanwhile, so no reply was silent for that long.
    const gap = now - lookedAt;
    lookedAt = now;
    // Off, a quiet reply is never stopped: the screen only says how long it has been quiet.
    const stops = s.switches.automatic('watch');
    for (const [id, h] of [...heard]) {
      if (gap > 4 * EVERY) h.at += gap;
      if (!stands(id, h)) heard.delete(id);
      else if (!h.cut) {
        try {
          hooks.looked({ conversation: id, reply: h.reply, sid: h.sid });
          lookAt(id, h, now, stops);
        } catch (e) {
          s.log(`a silent reply was not looked at: ${e instanceof Error ? e.message : 'unknown'}`);
        }
      }
    }
  };
  const lookLater = (): void => {
    looking = s.clock.after(EVERY * 1000, () => {
      looking = undefined;
      look();
      if (!looking && heard.size > 0) lookLater();
    });
  };

  return {
    /** A reply started on the live process: its silence counts from now. */
    listen({ conversation, reply, sid }: TurnRef): void {
      heard.set(conversation, { reply, sid, at: secs(), cut: false, searchAsked: false, quiet: undefined });
      if (looking) return;
      lookedAt = secs();
      lookLater();
    },
    /** The CLI of the live process said something. */
    hear(conversation: string, sid: number): void {
      const h = heard.get(conversation);
      if (h?.sid !== sid || h.cut) return;
      h.at = secs();
      if (h.quiet === undefined) return;
      h.quiet = undefined;
      quietChanged(conversation);
    },
    /** The model on this PC says what it is doing: the replies that wait for it are not silent. */
    localHeard(): void {
      for (const [id, h] of heard) if (vendorOf(id) === 'local') h.at = secs();
    },
    quietFor: (conversation: string, reply: string): number | undefined => {
      const h = heard.get(conversation);
      return h?.reply === reply && !h.cut ? h.quiet : undefined;
    },
    /** Whether Faber stopped this reply for its silence. */
    silenced: (conversation: string, reply: string): boolean => {
      const h = heard.get(conversation);
      return h?.reply === reply && h.cut;
    },
    forget(conversation: string): void {
      heard.delete(conversation);
      if (heard.size > 0) return;
      looking?.();
      looking = undefined;
    },
  };
};
export type SilenceWatch = ReturnType<typeof silenceWatch>;
