import type { Message } from './api.ts';
import { isProgressCall } from './worklog.ts';

// What the agent last said it is doing, and when that is too old to show as it is.

/** A status this old says its age on screen. */
export const STATUS_OLD = 3 * 60_000;

/** The agent's status with when it was set once that is over `STATUS_OLD` ago; none when it is old and one of the agent's own
 * steps opened after it is still running, so an old status never hides a newer real step. */
export function statusOf(m: Message, clock = Date.now()): { text: string; old?: number } | undefined {
  const text = m.now?.trim();
  if (!text) return undefined;
  const at = m.nowAt;
  if (at === undefined || clock - at < STATUS_OLD) return { text };
  const newer = (m.tools ?? []).some((tool) => !tool.parent && !isProgressCall(tool) && tool.ok === undefined && (tool.started ?? 0) > at);
  return newer ? undefined : { text, old: at };
}
