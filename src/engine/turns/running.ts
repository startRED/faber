// The list of what runs now: one row for each conversation at work or waiting for the person, and the mark a run leaves when
// it ends while nobody looked.
import { diagnoseRunning } from '../../core/batch.ts';
import { freshPlan, progressLine, resultKind } from '../../core/conversation_state.ts';
import { followOpen, planCount, queueWaits } from '../../core/model.ts';
import { firstSentence } from '../../drivers/progress.ts';
import type { Read } from '../../contract/state.ts';
import type { BackgroundWait, Conversation, EndKind, KeepWait, RunningItem } from '../../shared/model.ts';

/** What the record alone does not say. */
export interface Around {
  /** Its project is paused, which is why it waits. */
  readonly paused: boolean;
  /** The approved plan of a reply that is done waits to go on in the same turn. */
  readonly resumesPlan: boolean;
  /** The reply waits for a background command it left, until then. */
  readonly command: KeepWait | null;
  readonly background: BackgroundWait | null;
}

/** What the engine also knows of that work is not for the screen. */
const forScreen = ({ commands, agents, label, since }: BackgroundWait): BackgroundWait => ({ commands, agents, label, since });

export const runningItem = (c: Read, around: Around): RunningItem | null => {
  const reply = c.messages.at(-1);
  if (reply?.role !== 'assistant') return null;
  const streaming = reply.status === 'streaming';
  const permissions = reply.permissions ?? [];
  const parked = reply.parkedSeen ? [] : (reply.parked ?? []);
  const parkedMore = reply.parkedSeen ? 0 : (reply.parkedMore ?? 0);
  const stall = streaming || c.compacting ? reply.stall : undefined;
  const held: [number, string] | undefined = reply.follow?.held && followOpen(reply.follow.state) ? [reply.follow.number, reply.follow.head ?? ''] : undefined;
  const checks = reply.checks?.state;
  // Between two turns "Keep going" is still at work: the list says until when.
  const rest = streaming ? undefined : c.keepGoing?.waitUntil;
  const keepWait = c.keepGoing?.waiting ?? around.command ?? undefined;
  const waitingOn = streaming || c.stopped ? undefined : c.waitingOn;
  const asks = permissions.length > 0 || parked.length > 0 || parkedMore > 0 || held !== undefined || checks === 'needsYou';
  const works = streaming || c.compacting || rest !== undefined || keepWait !== undefined || waitingOn !== undefined || around.resumesPlan || checks === 'running';
  if (!asks && !works) return null;
  const stuck = (reply.tools ?? []).filter((t) => t.sign !== undefined && t.sign !== 'waiting').map((t) => t.id);
  const state = asks || stuck.length > 0 || stall !== undefined ? 'needsYou' : 'working';
  // Only the CLI's own turn is still closing, and nothing else keeps it at work: the screen reads it as done.
  const settled = state === 'working' && streaming && reply.finishedAt !== undefined && reply.waitUntil === undefined && !c.compacting && !c.keepGoing && !c.waitingOn && !queueWaits(c.queued) && checks !== 'running';
  const waitUntil = (streaming ? reply.waitUntil : undefined) ?? rest;
  const last = c.keepGoing ? progressLine(c.messages) : null;
  const item: RunningItem = {
    conversationId: c.id,
    turnId: reply.id,
    title: c.title,
    area: c.area,
    ...(c.projectId === undefined ? {} : { projectId: c.projectId }),
    ...(reply.vendor === undefined ? {} : { vendor: reply.vendor }),
    ...(reply.model === undefined ? {} : { model: reply.model }),
    state,
    since: reply.at,
    permissions: [...permissions],
    ...(parked.length ? { parked: [...parked] } : {}),
    ...(parkedMore ? { parkedMore } : {}),
    ...(stuck.length ? { stuck } : {}),
    ...(stall === undefined ? {} : { stall }),
    ...(waitUntil === undefined ? {} : { waitUntil }),
    ...(held ? { held } : {}),
    ...(c.keepGoing ? { keepGoing: true, keepProgress: { turns: c.keepGoing.work, since: c.keepGoing.since, ...(last === null ? {} : { last }) } } : {}),
    ...(keepWait ? { keepWait } : {}),
    ...(waitingOn ? { waitingOn } : {}),
    ...(around.background ? { background: forScreen(around.background) } : {}),
    ...(settled ? { settled } : {}),
    ...(c.plan ? { plan: planCount(c.plan) } : {}),
    ...(streaming && reply.now !== undefined ? { now: reply.now } : {}),
  };
  const diagnosis = diagnoseRunning(c as Conversation, item, around.paused);
  return diagnosis ? { ...item, stallDiagnosis: diagnosis } : item;
};

/** Projects in the person's order and the Chat last; a block where somebody waits for the person goes first. */
export const inOrder = (items: readonly RunningItem[], projects: readonly string[]): RunningItem[] => {
  const block = (i: RunningItem): string => (i.area === 'chat' ? '' : (i.projectId ?? '?'));
  const place = (i: RunningItem): number => {
    if (i.area === 'chat') return Infinity;
    const at = projects.indexOf(i.projectId ?? '');
    return at < 0 ? projects.length : at;
  };
  const asking = new Set(items.filter((i) => i.state === 'needsYou').map(block));
  const text = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
  return [...items].sort(
    (a, b) =>
      Number(asking.has(block(b))) - Number(asking.has(block(a))) ||
      (place(a) === place(b) ? 0 : place(a) - place(b)) ||
      text(block(a), block(b)) ||
      Number(a.state === 'working') - Number(b.state === 'working') ||
      a.since - b.since ||
      text(a.conversationId, b.conversationId),
  );
};

/** How the run ended for the person, or null when it has not: they put it away, or something still goes on with it. */
export const endKind = (c: Read): EndKind | null => (c.archivedAt !== undefined || c.keepGoing || queueWaits(c.queued) ? null : resultKind(c as Conversation));
/** The line of the done card: the closing result, and the steps of the plan still open. */
export const conclusionLine = (c: Read): string | null => {
  const open = (freshPlan(c as Conversation)?.steps ?? []).filter((step) => step.state !== 'done').map((step) => step.text).join('; ');
  const box = c.messages.at(-1)?.wrapUp;
  const parts = [...(box ? [firstSentence(box.recap)] : []), ...(open === '' ? [] : [open])];
  return parts.length ? parts.join(' · ') : progressLine(c.messages);
};
