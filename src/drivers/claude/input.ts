// The lines Faber writes to Claude Code: a turn, a control request, and the answers to what the CLI asks.
import type { UserTurn } from '../contract.ts';
import { at, isObject, type Json, list, str } from '../json.ts';

/**
 * What a compaction Faber asks for keeps (`/compact <instructions>`): the summary is all the next turn knows, so the person's
 * words and what is left must survive it, and the file contents and command output already acted on may go.
 */
export const COMPACT_FOCUS =
  "Keep the person's requests word for word, the plan and what is left of it, decisions and why, open problems, the files changed and the commands that check them. Drop file contents and command output already acted on.";

export const userMessage = (turn: UserTurn): Json => ({
  type: 'user',
  message: {
    role: 'user',
    content: turn.images?.length
      ? [
          ...turn.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.base64 } })),
          { type: 'text', text: turn.text },
        ]
      : turn.text,
  },
  parent_tool_use_id: null,
  session_id: '',
});
/** The words of a user line's content, plain or in blocks: what an echo is matched by. */
export const wordsOf = (content: unknown): string =>
  str(content) ??
  list(content)
    .map((block) => str(at(block, 'text')) ?? '')
    .join('');

export const controlRequest = (id: string, request: Json): Json => ({ type: 'control_request', request_id: id, request });
export const controlSuccess = (id: unknown, response: Json): Json => ({
  type: 'control_response',
  response: { subtype: 'success', request_id: id, response },
});
export const controlError = (id: unknown, error: string): Json => ({
  type: 'control_response',
  response: { subtype: 'error', request_id: id, error },
});

export const deny = (message: string): Json => ({ behavior: 'deny', message });
/**
 * Allows only this request; the permission mode is chosen when the next process launches. A question the agent asked comes
 * back with the person's choices: the question list as it was, plus `answers`.
 */
export const allow = (tool: string, input: unknown, reply?: unknown): Json => ({
  behavior: 'allow',
  updatedInput: tool === 'AskUserQuestion' && reply !== undefined && isObject(input) ? { ...input, answers: reply } : input,
});
