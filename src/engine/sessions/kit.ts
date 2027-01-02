// What a native session was started with and what it was told: the catalog's items, Faber's own guide and the start card. It is
// saved with the session, so one that goes on is told only of what changed, and one whose servers changed starts again.
import type { ToolDelivery } from '../../contract/driver.ts';
import type { StartMode } from '../../contract/ports.ts';
import type { Editable, Read } from '../../contract/state.ts';
import { changedInstructions } from '../../core/model_instructions.ts';
import { withoutOpening } from '../../projects/own_launch.ts';
import type { Vendor } from '../../shared/model.ts';
import { firstInput, guideCompacted, type LiveGuide, liveGuide, resourceDigest, resourcesChanged, resumeResources, sessionCard } from '../kits.ts';

export interface SessionKit {
  report?(reply: string): Promise<void>;
  readonly vendor: Vendor;
  readonly ids: readonly string[];
  readonly identity: string | undefined;
  readonly card: string | undefined;
  readonly guide: LiveGuide;
  /** The words of the catalog this session has, and their digest. */
  readonly note: string | undefined;
  digest: string | undefined;
  /** The person's instructions for the model this session has, by their digest (R648). */
  instructions: string | undefined;
  /** What tells a session that goes on that they changed, while it waits for the next ordinary message. */
  instructionsNote?: string;
  /** Those words while they wait for the next ordinary message. */
  resources?: string;
  /** They go in a message, which a compaction can drop; a new Codex thread has them in its instructions. */
  readonly inInput: boolean;
  /** A message went out, and nothing shows yet that the session read it. */
  unread: boolean;
  readonly toSave: () => readonly string[];
}
export interface Asked {
  readonly vendor: Vendor;
  readonly record: Read;
  readonly delivery: ToolDelivery;
  /** The person's instructions for this model, as the system prompt says them. */
  readonly instructions?: string | undefined;
  /** The native session this start would go on with. */
  readonly resume: string | null;
  readonly mode: StartMode;
}
export interface Planned {
  readonly kit: SessionKit;
  /** Null when what changed needs a new native session, which gets Faber's history. */
  readonly resume: string | null;
  readonly tools: ToolDelivery;
  /** Faber itself leaves the conversation's session, so the new one hears why it gets the history. */
  readonly reset: boolean;
}

const isServers = (identity: string | null | undefined): boolean => identity?.startsWith('servers:') ?? false;

export const sessionKit = ({ vendor, record, delivery, instructions, resume, mode }: Asked): Planned => {
  const native = resume ?? undefined;
  const saved = record.sessionKits?.[vendor];
  const mine = saved !== undefined && saved[0] === native ? saved : undefined;
  const compacting = mode === 'compact';
  const earlier = record.messages.length > 2;
  const { card, reset } = sessionCard(delivery.startCard, record.sessionStartCards?.[vendor], native, earlier, mode);
  const revoked = isServers(mine?.[2]) && delivery.kit?.saved !== undefined && withoutOpening(mine![2]!) !== withoutOpening(delivery.kit.saved.now);
  // While no checked copy is there, a thread keeps the servers it has, unless one of them was taken back.
  const known = vendor !== 'codex' || delivery.catalogReady || revoked;
  const asNow = delivery.kit?.identity;
  // An older thread without the tool to open servers goes on as it is until there is one to open: a new one costs its history.
  const older = vendor === 'codex' && delivery.opensServers !== true && isServers(mine?.[2]) && asNow !== undefined && withoutOpening(asNow) === mine![2];
  const identity = known && !older ? asNow : (mine?.[2] ?? undefined);
  const otherServers = !compacting && vendor === 'codex' && known && isServers(mine?.[2]) && mine?.[2] !== identity;
  const leaves = (record.temporary === true && earlier) || reset || (resume !== null && otherServers);
  const goesOn = resume !== null && !leaves;
  const session = goesOn ? native : undefined;

  const digests = record.sessionResourceDigests?.[vendor];
  const ids = delivery.kit?.ids ?? [];
  const inInput = vendor !== 'codex' || goesOn;
  const note = resumeResources(delivery.skillInstructions, saved, session, digests);
  const digest = resourceDigest(note);
  const tell = !compacting && inInput && note !== undefined && resourcesChanged(saved, session, { ids, identity, digest }, digests);
  const guide = liveGuide(delivery.guideNote, { mode, firstInput: inInput, saved, resume: session, digest: record.sessionGuideDigests?.[vendor] });
  // A session that goes on keeps the system prompt it began with until it is summarized, so it hears of a change in a message.
  const words = instructions === undefined ? undefined : resourceDigest(instructions);
  const hadWords = record.sessionInstructionDigests?.[vendor];
  const changed = !compacting && goesOn && hadWords !== words;
  const before = compacting ? (mine?.[1] ?? (saved ? [] : (record.messages.findLast((m) => m.vendor === vendor && m.toolKit != null)?.toolKit?.ids ?? []))) : ids;
  const now = compacting ? (mine?.[2] ?? undefined) : identity;
  const { startCard: _card, report, ...tools } = delivery;
  return {
    resume: goesOn ? resume : null,
    reset: leaves,
    tools: { ...tools, ...(card === undefined ? {} : { startCard: card }) },
    kit: {
      vendor,
      ids: before,
      ...(!compacting && report ? { report } : {}),
      identity: now,
      card,
      guide,
      note,
      digest: compacting ? (mine && digests) : digest,
      instructions: compacting ? hadWords : words,
      ...(changed ? { instructionsNote: changedInstructions(instructions) } : {}),
      ...(tell ? { resources: note } : {}),
      inInput,
      unread: false,
      toSave: () => delivery.kit?.saved?.merge(before, now) ?? before,
    },
  };
};

/** What the session was not told yet, to go ahead of this message. */
export const firstOf = (kit: SessionKit, text: string): string => {
  const waiting = { guide: kit.guide, ...(kit.resources === undefined ? {} : { resources: kit.resources }) };
  const whole = firstInput(text, waiting);
  if (waiting.resources === undefined) delete kit.resources;
  kit.unread = true;
  return whole.slice(0, whole.length - text.length);
};
/** That the person's instructions changed, once, to go right before the message. */
export const changeOf = (kit: SessionKit): string => {
  const { instructionsNote } = kit;
  delete kit.instructionsNote;
  return instructionsNote === undefined ? '' : `${instructionsNote}\n\n`;
};
/** What `firstOf` is about to use up, to be put back when that message never left. */
export const beforeFirst = (kit: SessionKit): (() => void) => {
  const { resources, instructionsNote, unread, guide } = kit;
  const { pending, digest } = guide;
  return () => {
    kit.unread = unread;
    if (resources !== undefined) kit.resources = resources;
    if (instructionsNote !== undefined) kit.instructionsNote = instructionsNote;
    if (pending !== undefined) guide.pending = pending;
    if (digest === undefined) delete guide.digest;
    else guide.digest = digest;
  };
};
type Record = Editable<'sessions'>;
type Digests = 'sessionResourceDigests' | 'sessionGuideDigests' | 'sessionStartCards' | 'sessionInstructionDigests';
const put = <K extends Digests>(c: Record, field: K, vendor: Vendor, value: NonNullable<Record[K]>[Vendor] | undefined): void => {
  const { [vendor]: _, ...others } = c[field] ?? {};
  const next = value === undefined ? others : { ...others, [vendor]: value };
  if (Object.keys(next).length) c[field] = next as NonNullable<Record[K]>;
  else delete c[field];
};
/** What the session is known to have read. */
export const saveDigests = (c: Record, kit: SessionKit): void => {
  put(c, 'sessionResourceDigests', kit.vendor, kit.resources === undefined ? kit.digest : undefined);
  put(c, 'sessionGuideDigests', kit.vendor, kit.guide.digest);
  if (kit.instructionsNote === undefined) put(c, 'sessionInstructionDigests', kit.vendor, kit.instructions);
};
/** The CLI took a turn on this native session. */
export const saveKit = (c: Record, native: string, kit: SessionKit): void => {
  put(c, 'sessionStartCards', kit.vendor, kit.card === undefined ? undefined : [native, kit.card]);
  c.sessionKits = { ...c.sessionKits, [kit.vendor]: [native, [...kit.toSave()], kit.identity ?? null] };
  if (!kit.unread) saveDigests(c, kit);
};
/** The CLI compacted: what went in a message is a summary now, so the next message carries it again. */
export const kitCompacted = (c: Record, kit: SessionKit): void => {
  if (guideCompacted(kit.guide)) put(c, 'sessionGuideDigests', kit.vendor, undefined);
  if (!kit.inInput || kit.note === undefined) return;
  kit.resources = kit.note;
  kit.digest = resourceDigest(kit.note);
  put(c, 'sessionResourceDigests', kit.vendor, undefined);
};
