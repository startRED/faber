// Deep research: a turn in Plan mode that asks for a plan, then the ordinary turn of its approved card, which writes the
// report. Nothing of its own is kept: the messages say where it stands, after a restart too.
//
// `turns` checks and plans, and `sessions` asks for the phase; both are pieces and hold no state.
import type { Permissions } from '../contract/driver.ts';
import type { Services } from '../contract/ports.ts';
import { isBlank } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import type { Message } from '../shared/model.ts';
import { levels, stopLooserHelpers } from './approvals/access.ts';
import { researchQuestion } from './turns/research.ts';

/** Refuses a request for research that asks nothing, or that has no web to search. Any other message passes. */
export const checkResearch = (s: Pick<Services, 'store'>, text: string): void => {
  const question = researchQuestion(text);
  if (question === undefined) return;
  if (isBlank(question)) throw new Fail('error.research.question');
  if (s.store.settings.now().webSearch === 'off') throw new Fail('error.research.searchOff');
};

/** What the next start tells the AI to do: edits of the plan stay in it, and a later ordinary message ends the research. */
export const researchPhase = (messages: readonly Pick<Message, 'role' | 'text' | 'wake'>[], level: Permissions): 'plan' | 'report' | undefined => {
  const start = messages.findLastIndex((m) => m.role === 'user' && !m.wake && researchQuestion(m.text) !== undefined);
  if (start < 0) return undefined;
  const approved = messages.findIndex((m, at) => at >= start && m.wake?.why === 'wake.approvedPlan');
  if (approved < 0) return level === 'plan' ? 'plan' : undefined;
  return messages.findLastIndex((m) => m.role === 'user') === approved ? 'report' : undefined;
};

export interface PlannedResearch {
  /** The write that carried the level failed: the conversation has the level and the grants it had. */
  undo(): void;
  /** That write is on the disk: helpers looser than Plan stop, and the screen shows the new level. */
  applied(): void;
}
/**
 * Moves only this conversation to Plan, and only in the record: the caller saves it together with the message that asks, so
 * no later write can fail between the two. Undefined when there is nothing to change.
 */
export const planResearch = (s: Services, conversation: string, text: string): PlannedResearch | undefined => {
  const access = levels(s);
  if (researchQuestion(text) === undefined || access.level(conversation) === 'plan') return undefined;
  const change = access.put(conversation, 'plan');
  return {
    undo: change.undo,
    applied() {
      stopLooserHelpers(s, s.store.settings.now().webSearch ?? 'live');
      // Plan is the strictest level, so no "Always allow" is left.
      s.tell({ type: 'access', conversationId: conversation, level: 'plan', own: true, always: [] });
    },
  };
};
