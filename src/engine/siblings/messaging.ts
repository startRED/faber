// What an agent does with a conversation that is there already: asks it, stops it, goes on with it, puts it away, waits for it.
import type { Services, Turns } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { stateOf } from '../../core/conversation_state.ts';
import { message } from '../../core/project_guard.ts';
import { pinned } from '../../core/router.ts';
import { refuse } from '../../drivers/progress/common.ts';
import { ARCHIVED, asked, askPrompt } from '../../drivers/sibling.ts';
import { isBlank } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import type { Conversation } from '../../shared/model.ts';
import type { ApprovalsPlus } from '../approvals.ts';
import { unlessMissing } from '../not_ported.ts';
import { liveState } from '../plans/members.ts';
import { childKind, comingIn, projectLimits } from '../project_guard.ts';
import type { WaitsPlus } from '../waits.ts';
import { allowed, delivered, notLooser, onlyHelpers, own, reportIdOf, reportsAgain, sameProject, withMoney } from './rules.ts';

const FULL = "the conversation's inbox is full; it cannot take another message yet";
const CONTINUE = "Continue where you stopped. Check the project's state first.";
const MAX_WAITED = 12;
const keyOf = (e: unknown): string => (e instanceof Fail ? e.key : 'error.driverStopped');
/** Where it stands with no turn of its own: Stop, or a close of Faber, left it there. */
const resting = (c: Read) => stateOf(false, c as Conversation);
const cutShort = (c: Read): boolean => ['stopped', 'interrupted'].includes(resting(c));

export const messaging = (s: Services, report: (id: string) => void) => {
  const limits = projectLimits(s);
  const coming = comingIn(s);
  const proposesFirst = (project: string | undefined): boolean => project !== undefined && s.projects.get(project)?.limits?.proposeBeforeStart === true;

  /** One agent's question, as a turn Faber writes and never the person's. */
  const ask = async (by: string, id: string, words: string): Promise<string> => {
    if (isBlank(words)) refuse('the message was empty');
    await s.conversations.open(by);
    onlyHelpers(s, by);
    withMoney(s, by);
    const target = await sameProject(s, by, id);
    notLooser(s, by, id);
    const from = s.conversations.get(by) ?? refuse('the conversation is gone');
    // The day's money of a goal holds only what is counted there: its fix and what that started.
    if (from.goalFix !== undefined && target.startedBy !== by && from.startedBy !== id) refuse('a fix Faber started can ask only the conversations it started');
    if (target.archivedAt !== undefined) refuse('the person archived that conversation');
    const live = s.sessions.live(by);
    if (live) allowed(s, live.vendor, live.model);
    const busy = s.turns.current(id) !== undefined || resting(target) === 'working';
    if (!busy && !target.stopped && target.startedBy !== undefined && proposesFirst(target.projectId)) refuse('propose resuming that conversation before sending work to it');
    const stopped = (target.stopped ?? false) || ((target.queued?.length ?? 0) > 0 && cutShort(target));
    const { title } = target;
    await s.turns.sendByItself(id, askPrompt(from.title, by, words), { why: 'wake.asked' }).catch((e: unknown) => refuse(keyOf(e) === 'error.queueFull' ? FULL : 'it could not take the message now'));
    if (!stopped) return asked(title, id, busy);
    return `Sent to "${title}". It will read the message when it resumes. Call this tool with {"action": "read", "id": "${id}"} later to read its answer.`;
  };

  const stop = async (by: string, id: string): Promise<string> => {
    const { title } = await own(s, by, id);
    s.turns.interrupt(id, true);
    return `Stopped ${title}; it can be resumed.`;
  };

  /** After a Stop the message waits in the queue like any other; the agent that resumes it sends it on. */
  const sendOn = async (id: string, turn: string): Promise<void> => {
    const queued = s.conversations.get(id)?.queued ?? [];
    if (!queued.some((q) => q.id === turn)) return;
    try {
      // contract-request: `Turns.sendQueued`, which its port has already.
      await (s.turns as Turns & { sendQueued(id: string, turn: string): Promise<void> }).sendQueued(id, queued[0]?.id ?? turn);
    } catch (e) {
      s.conversations.edit(id, 'turns', (c) => {
        c.queued = (c.queued ?? []).filter((q) => q.id !== turn);
        c.stopped = true;
      });
      s.turns.showQueue(id);
      refuse(`the conversation could not start the queued message: ${keyOf(e)}`);
    }
  };
  const resume = async (by: string, id: string, words: string | null, approved = false): Promise<string> => {
    const target = await own(s, by, id);
    if (!approved) onlyHelpers(s, by);
    notLooser(s, by, id);
    withMoney(s, by);
    if (target.archivedAt !== undefined) refuse('the conversation is archived');
    const state = liveState(s, target);
    if (state === 'working' || coming.has(id)) refuse('the conversation is working');
    if (state === 'waiting') refuse('the conversation is waiting for the person');
    // The turn runs on its own AI, so that one's quota decides.
    const { vendor, model } = target.choice ?? { vendor: 'auto' };
    if (vendor !== 'auto') allowed(s, vendor, model === undefined ? undefined : pinned(vendor, model));
    const text = words ?? CONTINUE;
    if (isBlank(text)) refuse('the message was empty');
    const project = target.projectId;
    if (!approved && proposesFirst(project)) {
      return refuse((s.approvals as ApprovalsPlus).proposals.propose(by, { title: target.title, brief: text, start: () => resume(by, id, text, true) }));
    }
    const full = project === undefined ? null : limits.admit(project, childKind(approved));
    if (full) refuse(message(full));
    const stopped = (target.stopped ?? false) || cutShort(target);
    const turn = s.newId();
    coming.add(id);
    try {
      await s.turns
        .sendByItself(id, text, { why: 'wake.asked' }, turn)
        .catch((e: unknown) => refuse(keyOf(e) === 'error.queueFull' ? FULL : `the conversation could not take the message: ${keyOf(e)}`));
      if (stopped) await sendOn(id, turn);
    } finally {
      coming.delete(id);
    }
    return 'The conversation will continue with your message.';
  };

  /** Its own, as its last step. One the person pinned stays. */
  const archiveItself = async (by: string): Promise<string> => {
    if ((await s.conversations.open(by)).pinnedAt !== undefined) refuse('the person pinned this conversation, so it stays');
    await s.conversations.archive(by, true);
    return ARCHIVED;
  };
  /** Any finished one of the project: the person brings it back from the sidebar. */
  const archive = async (by: string, id: string): Promise<string> => {
    const c = await sameProject(s, by, id);
    if (c.archivedAt !== undefined) refuse('the conversation is already archived');
    if (c.pinnedAt !== undefined) refuse('the person pinned this conversation');
    if (c.queued?.length) refuse('the conversation has a queued turn');
    const state = liveState(s, c);
    if (state === 'working') refuse('the conversation is working or has a queued turn');
    if (state === 'waiting') refuse('the conversation is waiting');
    await s.conversations.archive(id, true);
    return 'The conversation was archived.';
  };

  const wait = async (by: string, on: readonly string[], note: string): Promise<string> => {
    if (on.length === 0 && isBlank(note)) refuse('wait needs child ids or a note');
    if (on.length > MAX_WAITED) refuse(`wait takes at most ${MAX_WAITED} ids`);
    for (const id of on) await own(s, by, id);
    const me = await s.conversations.open(by);
    // One that reported already was read by the asker: waiting for it would never end.
    const still = on.filter((id) => {
      const c = s.conversations.get(id);
      return !c || reportsAgain(s, c) || !delivered(me, reportIdOf(c));
    });
    if (still.length === 0 && on.length > 0) return 'Those conversations already reported; read their reports and continue.';
    const { until, stopped } = await (s.waits as WaitsPlus).wait(by, { conversations: still }, note).catch(() => refuse('the wait could not be saved'));
    if (stopped) return 'The person stopped this conversation: Faber will not return it by itself. End your turn now.';
    for (const id of still) report(id);
    const helpers = unlessMissing(() => s.helpers.running(by), []);
    if (helpers.length > 0) {
      return (
        `The wait is saved; do not end your turn yet if you need these reports now: ${helpers.join(', ')} still working. Use helper({"to":name,"wait":true}) for each report. ` +
        `If your turn ends, the actual workers keep running and can return you. This wait also has a state check at Unix milliseconds ${until}.`
      );
    }
    return `End your turn now; Faber wakes you on a report or checks this wait at Unix milliseconds ${until}, including after restart. A blocked return stays visible; do not poll.`;
  };
  return { ask, stop, resume, archive, archiveItself, wait };
};
export type Messaging = ReturnType<typeof messaging>;
