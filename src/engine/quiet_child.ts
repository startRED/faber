// A conversation an agent started that went quiet tells that agent, once for each reply: a step of its own says nothing for
// half an hour, it repeats itself, or it works for an hour and delivers nothing. It stops nothing: the lead reads the line,
// then stops it, asks it or lets it go on. No timer of its own: `turns` calls these from the looks it already makes.
import type { Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { wakeCarries } from '../core/model.ts';
import { edited } from '../core/nudge.ts';
import { valueText } from '../drivers/json.ts';
import type { Message } from '../shared/model.ts';

/** Minutes a child's step may say nothing. */
export const QUIET = 30;
/** Milliseconds a child's reply may work without changing a file or passing a check. */
export const BARREN = 3_600_000;

const signOf = (m: Readonly<Message>): string | null => {
  const stall = m.stall;
  if (!stall) return null;
  if (stall.kind === 'repeat') return 'keeps starting the same step with no file changed';
  if (stall.kind === 'failing') return 'failed the same step three times with no file changed';
  return stall.kind === 'quiet' && (stall.minutes ?? 0) >= QUIET ? `has said nothing for ${stall.minutes} minutes while a step of its own runs` : null;
};
const delivers = (m: Readonly<Message>): boolean => m.tools?.some((t) => t.ok === true && !t.declined && !t.interrupted && (t.check === true || edited(t).length > 0)) ?? false;

export const quietChild = (s: Services, flush: (lead: string) => void) => {
  const replyOf = ({ conversation, reply }: TurnRef): Readonly<Message> | undefined => s.conversations.get(conversation)?.messages.find((m) => m.id === reply);
  const tell = async ({ conversation: id, reply }: TurnRef, what: string): Promise<void> => {
    const lead = s.conversations.get(id)?.startedBy;
    if (lead === undefined) return;
    const notice = `quiet-${id}-${reply}`;
    const p = await s.conversations.open(lead).catch(() => undefined);
    const c = s.conversations.get(id);
    if (!p || !c || p.archivedAt !== undefined || p.queued?.some((q) => q.id === notice) || p.messages.some((m) => wakeCarries(m.id, m.wake, notice))) return;
    const at = c.messages.findIndex((m) => m.id === reply);
    const offset = c.messages[at]?.tools?.findLastIndex((t) => t.parent === undefined) ?? -1;
    // A clipped command can still hold a secret: the lead gets the step's address instead.
    const step = offset < 0 ? '' : ` Inspect its latest recorded step with \`conversation(${valueText({ action: 'steps', id, from: at + 1, offset, limit: 1 })})\`.`;
    const text =
      `The conversation "${c.title}" (id ${id}) that you started ${what}. It still runs: Faber stopped nothing.${step} Look at it with \`read\`, then stop it, ask it with a narrower ` +
      'instruction, or let it go on; tell the person in one line if it changes what they get.';
    // Trouble never waits: reports held for the lead go out first, with this right behind them.
    flush(lead);
    await s.turns.sendByItself(lead, text, { why: 'wake.childQuiet' }, notice);
  };
  const say = (turn: TurnRef, what: string): void => {
    if (s.conversations.get(turn.conversation)?.startedBy === undefined) return;
    tell(turn, what).catch((e: unknown) => s.log(`a lead was not told of a quiet conversation: ${e instanceof Error ? e.message : 'unknown'}`));
  };
  return {
    /** The reply's sign changed. */
    stalled(turn: TurnRef): void {
      const m = replyOf(turn);
      const what = m ? signOf(m) : null;
      if (what !== null) say(turn, what);
    },
    /** A running reply was looked at. */
    looked(turn: TurnRef): void {
      const m = replyOf(turn);
      const worked = s.clock.now() - (m?.at ?? s.clock.now());
      if (!m || worked < BARREN || delivers(m) || !s.turns.stands(turn)) return;
      say(turn, `has worked for ${Math.floor(worked / 60_000)} minutes without changing a file or passing a check`);
    },
  };
};
