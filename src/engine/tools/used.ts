// What the topbar's panel says of a conversation's tools: the ones used, with why, and the makers' own that are on.
import type { LiveSession, Services } from '../../contract/ports.ts';
import { type ToolUsed, toolsUsed } from '../../shared/tools_used.ts';
import { Fail } from '../../shared/failure.ts';

/** What Faber turned on for this session: `ctx.on.*` of the screen. A model on this PC has none of the makers' tools. */
const madeOn = ({ vendor, permissions, tuning, pages }: LiveSession, codex: boolean): string[] => {
  if (vendor === 'local' || permissions === 'isolated') return [];
  const [claude, drawsItself] = [vendor === 'claude', vendor === 'codex'];
  return [
    ...(pages ? ['pages'] : []),
    ...(drawsItself || (claude && codex && permissions !== 'plan') ? ['pictures'] : []),
    ...(drawsItself && permissions === 'dontAsk' ? ['apps'] : []),
    ...((tuning?.web ?? 'off') === 'off' ? [] : ['web']),
  ];
};

export const toolsUsedIn = (s: Services) => async ({ id }: { id: string }): Promise<[ToolUsed[], string[]]> => {
  const record = await s.conversations.open(id).catch((error: unknown) => {
    if (error instanceof Fail && error.key === 'error.conversationGone') return undefined;
    throw error;
  });
  const live = s.sessions.live(id);
  return [record ? toolsUsed(record.messages) : [], live ? madeOn(live, s.launcher.cli('codex') !== undefined) : []];
};
