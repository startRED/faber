// The signs of work that seems stuck. Each subagent of the running reply is followed through the steps the CLI reports under
// it, and its sign goes on the call itself, so the reply's row says it and the running list counts a stuck one as needing the
// person. A timer looks again while a subagent works, because silence brings no event. The main agent's own steps are
// followed too: the same step many times, or failing with nothing changed, puts a sign on the reply, beside the one for a
// step that says nothing (`silence.ts`). A sign never stops anything. `turns` makes one watch and tells it what it hears.
import { inputHash } from '../core/model.ts';
import { Child, edits, root, type Sign } from '../core/stuck.ts';
import type { Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import type { Message, Permission, Stall, ToolUse } from '../shared/model.ts';
import { silenceWatch, type TurnHooks } from './silence.ts';

/** Milliseconds between two looks at a reply with a subagent at work. */
const EVERY = 15_000;

interface Watched extends TurnRef {
  readonly children: Map<string, Child>;
  /** The main agent's own steps, once it ran one. */
  main?: Child;
  cancel?: () => void;
}

/** A call that hands work to a subagent of the agent's own CLI, or to a helper from another one. */
const isSubagentCall = (tool: Readonly<ToolUse>): boolean => tool.parent === undefined && ['Agent', 'Task', 'Helper'].includes(tool.name);

const unsigned = (tool: Readonly<ToolUse>): ToolUse => {
  const plain = { ...tool };
  delete plain.sign;
  return plain;
};

const KINDS: Readonly<Record<string, string>> = { command: 'commandExecution', file: 'fileChange', fileChange: 'fileChange' };
/** Whether a question is about this step. One CLI asks by the tool's own name, another by its kind; both carry the input. */
export const asksAbout = (question: Readonly<Permission>, step: Readonly<ToolUse>): boolean =>
  step.ok === undefined && (question.tool === step.name || KINDS[question.tool] === step.name) && (step.detail?.hash ?? inputHash(step.input)) === inputHash(question.input);

/** The subagents whose question the person has not answered, and whether one asks that nobody can name. */
const askers = (m: Readonly<Message>, children: ReadonlyMap<string, Child>): { readonly calls: ReadonlySet<string>; readonly unsure: boolean } => {
  const tools = m.tools ?? [];
  const steps = (m.permissions ?? []).map((q) => tools.findLast((t) => asksAbout(q, t)));
  // A step of the main agent's own belongs to no subagent.
  const calls = new Set(steps.flatMap((step) => (step ? (root(tools, step) ?? []) : [])));
  const unplaced = steps.includes(undefined);
  if (unplaced && children.size === 1) for (const call of children.keys()) calls.add(call);
  return { calls, unsure: unplaced && children.size > 1 };
};

export const turnWatch = (s: Services, hooks: TurnHooks) => {
  const watched = new Map<string, Watched>();
  const secs = (): number => s.clock.now() / 1000;
  const messageOf = (id: string, reply: string): Readonly<Message> | undefined => s.conversations.get(id)?.messages.findLast((m) => m.id === reply);
  const current = (w: Watched): boolean => {
    const turn = s.turns.current(w.conversation);
    return turn?.reply === w.reply && turn.sid === w.sid;
  };

  /** Puts the main agent's own sign on its reply: its steps first, then the silence. True when it changed, and the screen knows. */
  const showStall = (id: string): boolean => {
    const turn = s.turns.current(id);
    const m = turn && messageOf(id, turn.reply);
    if (!turn || !m) return false;
    const w = watched.get(id);
    const own = w?.reply === turn.reply ? w.main?.mainSign() : null;
    const minutes = silence.quietFor(id, turn.reply);
    const stall: Stall | undefined = own ? { kind: own === 'failing' ? 'failing' : 'repeat' } : minutes === undefined ? undefined : { kind: 'quiet', minutes };
    if (m.stall?.kind === stall?.kind && m.stall?.minutes === stall?.minutes) return false;
    s.conversations.message(id, turn.reply, (one) => {
      if (stall) one.stall = stall;
      else delete one.stall;
    });
    s.turns.show(id, turn.reply, true);
    s.news.say('work', { conversation: id });
    if (stall) hooks.stalled(turn);
    return true;
  };
  const silence = silenceWatch(s, hooks, showStall);

  /** The reply ended: nothing is followed, and no sign outlives it. */
  const unwatch = (id: string, reply = watched.get(id)?.reply ?? s.turns.current(id)?.reply): void => {
    watched.get(id)?.cancel?.();
    watched.delete(id);
    const m = reply === undefined ? undefined : messageOf(id, reply);
    if (!m || (m.stall === undefined && !m.tools?.some((t) => t.sign !== undefined))) return;
    s.conversations.message(id, m.id, (one) => {
      delete one.stall;
      if (one.tools) one.tools = one.tools.map(unsigned);
    });
  };
  /**
   * Puts each subagent's sign on its call and the main agent's on the reply. A question the person has not answered stops the
   * clock of the subagent that asked it, and only that one's: another that hangs meanwhile is still seen. When nobody can
   * tell which of several asked, all of them wait, and their other signs still show.
   */
  const weigh = (id: string): void => {
    const w = watched.get(id);
    if (!w) return;
    if (!current(w)) return unwatch(id);
    const m = messageOf(id, w.reply);
    if (!m) return;
    const now = secs();
    const { calls, unsure } = askers(m, w.children);
    const signs = new Map<string, Sign | null>();
    for (const [call, child] of w.children) {
      if (calls.has(call) || unsure) child.asked(now);
      signs.set(call, calls.has(call) ? 'waiting' : child.sign(now));
    }
    const changed = m.tools?.some((t) => signs.has(t.id) && (t.sign ?? null) !== signs.get(t.id)) ?? false;
    if (changed)
      s.conversations.message(id, w.reply, (one) => {
        one.tools = one.tools?.map((tool) => {
          const sign = signs.get(tool.id);
          return signs.has(tool.id) ? { ...unsigned(tool), ...(sign ? { sign } : {}) } : tool;
        }) ?? [];
      });
    if (showStall(id) || !changed) return;
    s.turns.show(id, w.reply, true);
    s.news.say('work', { conversation: id });
  };
  const lookAgain = (w: Watched): void => {
    w.cancel?.();
    w.cancel = s.clock.after(EVERY, () => {
      delete w.cancel;
      if (watched.get(w.conversation) !== w || w.children.size === 0) return;
      try {
        weigh(w.conversation);
      } catch (e) {
        s.log(`the subagents of a reply were not looked at: ${e instanceof Error ? e.message : 'unknown'}`);
      }
      if (watched.get(w.conversation) === w) lookAgain(w);
    });
  };

  return {
    listen: silence.listen,
    hear: silence.hear,
    localHeard: silence.localHeard,
    silenced: silence.silenced,
    weigh,
    /** A step started in the running reply: a new subagent, one more step of one, or one of the main agent's own. */
    started(id: string, call: string): void {
      const turn = s.turns.current(id);
      const tools = turn && messageOf(id, turn.reply)?.tools;
      const tool = tools?.findLast((t) => t.id === call);
      if (!turn || !tools || !tool) return;
      let w = watched.get(id);
      // A reply that moved to a new process left its subagents behind.
      if (w?.reply !== turn.reply || w.sid !== turn.sid) {
        w?.cancel?.();
        w = { ...turn, children: new Map() };
        watched.set(id, w);
      }
      const now = secs();
      if (isSubagentCall(tool)) {
        w.children.set(call, new Child(now));
        lookAgain(w);
      } else if (tool.parent === undefined) (w.main ??= new Child(now)).started(tool, now);
      else w.children.get(root(tools, tool) ?? '')?.started(tool, now);
      weigh(id);
    },
    /** A step ended, once its outcome is on the reply: a subagent's call is followed no more. */
    ended(id: string, call: string): void {
      const w = watched.get(id);
      const tools = w && messageOf(id, w.reply)?.tools;
      const tool = tools?.findLast((t) => t.id === call);
      if (!w || !tools) return;
      const now = secs();
      if (w.children.delete(call)) {
        if (tool?.sign !== undefined)
          s.conversations.message(id, w.reply, (m) => {
            m.tools = (m.tools ?? []).map((t) => (t.id === call ? unsigned(t) : t));
          });
      } else if (tool && tool.parent === undefined) w.main?.ended(tool, now);
      else if (tool) {
        const child = w.children.get(root(tools, tool) ?? '');
        child?.ended(tool, now);
        // A helper that changed a file changed it for the main agent too.
        if (child && edits(tool)) w.main?.changed();
      }
      weigh(id);
    },
    /** The reply ended, or its conversation is gone. */
    over(id: string, reply?: string): void {
      unwatch(id, reply);
      silence.forget(id);
    },
  };
};
export type TurnWatch = ReturnType<typeof turnWatch>;
