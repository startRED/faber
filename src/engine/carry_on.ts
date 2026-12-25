// A project turn that stops before the job the person asked for is done, with no real question for them, is sent on instead
// of waiting for someone to say "continue". The closing box says it in structure, in any language: work left in `notDone`.
// A real question survives it: the agent ends again with it, saying why it is theirs. Only `notDone` sends a turn on, never
// what was left out on purpose. At most `MAX_CARRY_ON` for each message of the person, and none after a carry-on turn that
// changed no file: an agent that answered it with the same box meant it.
import { outcomeOf, unansweredQuestion } from '../core/conversation_state.ts';
import { queueWaits } from '../core/model.ts';
import { edited } from '../core/nudge.ts';
import { trim } from '../lib/text.ts';
import type { Read } from '../contract/state.ts';
import type { Message } from '../shared/model.ts';

/** Going further is "Keep going", which the person turns on. */
export const MAX_CARRY_ON = 3;
const MOST = 600;
const CARRY_ON = 'Faber sends this, not the person: your closing box leaves work for later ({left}). The person asked for the whole job, so do not stop at a checkpoint or ask leave to go on: carry on now until it is done and verified. Stop only for what only the person can give (a choice of direction or taste, money, an account or access, or something only they can see or do); then end with outcome needs_you and ask exactly that, saying why it is theirs. If your question was already one only the person can answer, end again with the same box and change nothing. If what is left is only what the person did not ask for, end again with your closing box and move it to left_out; a requested part or check you cannot do here is could_not_reach, never left_out.';

export const carryOnText = (left: string): string => CARRY_ON.replace('{left}', () => left);

const isCarryOn = (m: Readonly<Message> | undefined): boolean => m?.role === 'user' && m.wake?.why === 'wake.carryOn';
/** The reply ended well, with nothing on it for the person to answer or decide. */
const endedPlainly = (m: Readonly<Message>): boolean =>
  m.role === 'assistant' &&
  m.status === 'done' &&
  m.error === undefined &&
  !m.closed &&
  m.halt === undefined &&
  !unansweredQuestion(m as Message) &&
  (m.checks === undefined || m.checks.state === 'passed') &&
  !m.permissions?.length &&
  !m.parked?.length;

/** What is left, when the latest reply stopped short of the job with no real question for the person. */
export const leftUndone = (c: Read): string | null => {
  if (c.area !== 'project' || c.keepGoing || c.waitingOn || queueWaits(c.queued) || c.stopped || c.archivedAt !== undefined || c.compacting) return null;
  const reply = c.messages.at(-1);
  const box = reply?.wrapUp;
  if (!reply || !box || !endedPlainly(reply) || box.answered !== undefined || box.proof?.labelled || outcomeOf(box) === null) return null;
  const left = trim(box.summary?.notDone ?? '');
  if (left === '') return null;
  const asked = c.messages.findLastIndex((m) => m.role === 'user' && !m.wake && !m.joins);
  const sent = c.messages.slice(asked + 1).filter(isCarryOn).length;
  const changed = reply.tools?.some((t) => !t.declined && t.ok !== false && edited(t).length > 0) ?? false;
  if (sent >= MAX_CARRY_ON || (isCarryOn(c.messages.at(-2)) && !changed)) return null;
  return [...left].slice(0, MOST).join('');
};
