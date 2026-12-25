import type { Services } from '../../contract/ports.ts';

const NO_TOKENS = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 };
/**
 * Ends the turn now and its process with it: what it was started with is no longer allowed. Nothing it still says counts.
 * contract-request: `turns.stop(conversation)`. Until then the end is said for the session, which can say no more itself.
 */
export const stopTurn = (s: Services, id: string): void => {
  const turn = s.turns.current(id);
  if (!turn) return;
  s.sessions.live(id)?.session.interrupt();
  s.sessions.retire(id, true);
  s.turns.heard(id, turn.sid, { type: 'done', ok: false, reason: '', ...NO_TOKENS, incomplete: true });
};
