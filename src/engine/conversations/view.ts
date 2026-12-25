// A conversation as the screen gets it: no more messages than it asked for, and nothing it would only throw away.
import { replyChecks } from '../../core/proof.ts';
import { charCount } from '../../lib/text.ts';
import type { Read } from '../../contract/state.ts';
import type { Conversation, Message, ToolUse } from '../../shared/model.ts';

/** Messages the screen opens a conversation with, and gets at once when it asks for earlier ones. */
export const PAGE = 40;

const slimmed = new WeakMap<ToolUse, ToolUse>();
/**
 * One step without what only the engine reads. A step never changes in place (`freezeTools`), so the same one gives the same
 * answer: the feed tells by that which steps the screen already has.
 */
const shownTool = (tool: ToolUse): ToolUse => {
  if (!tool.verify_checks && tool.failure_tail === undefined && tool.exitCode === undefined && !tool.words?.length) return tool;
  const before = slimmed.get(tool);
  if (before) return before;
  const { verify_checks: _checks, failure_tail: _tail, exitCode: _code, words, ...rest } = tool;
  const shown = words?.length ? { ...rest, wordsChars: words.reduce((sum, w) => sum + charCount(w.text), 0) } : rest;
  slimmed.set(tool, shown);
  return shown;
};

/** A subagent's words load when its side chat opens, pictures and pages when they are looked at. */
export const shownMessage = (message: Readonly<Message>): Message => {
  // What a turn out of quota would send again is the engine's.
  const { visualFiles, tools, recovery: _recovery, ...rest } = message;
  const checks = message.status !== 'streaming' || message.finishedAt !== undefined ? replyChecks(message as Message) : [];
  return {
    ...rest,
    ...(visualFiles?.length ? { visualFileCount: visualFiles.length } : {}),
    ...(tools ? { tools: tools.map(shownTool) } : {}),
    ...(checks.length ? { replyChecks: checks } : {}),
  };
};

/** The newest `newest` messages, and how many came before them. */
export const shownConversation = (c: Read, newest: number, needsYou: boolean): Conversation => {
  const earlier = Math.max(0, c.messages.length - newest);
  const messages = c.messages.slice(earlier).map(shownMessage);
  const last = messages.at(-1);
  if (needsYou && last?.role === 'assistant') last.needsYou = true;
  const { sessionStartCards: _cards, codexGoalIntent: _intent, plan, ...rest } = c as Conversation;
  const estimate = c.estimate;
  return { ...rest, ...(plan ? { plan: { ...plan, ...(estimate === undefined ? {} : { estimate }) } } : {}), ...(earlier ? { earlier } : {}), messages };
};
