// Going on, in a branch, from the exact point of the CLI's own session, when every part of it is known and still valid.
import { contextMessages, vendorDriver } from '../core/model.ts';
import type { Choice, Conversation, Message, NativeFork, NativePoint, Vendor } from '../shared/model.ts';

const PLAIN = /^[A-Za-z0-9_-]{1,128}$/;
const UUID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

export const validPoint = ({ session, cursor }: NativePoint, vendor: Vendor): boolean => {
  if (!PLAIN.test(session)) return false;
  const driver = vendorDriver(vendor);
  if (driver === 'claude') return UUID.test(session) && UUID.test(cursor.entry ?? '');
  return driver === 'codex' && PLAIN.test(cursor.turn ?? '');
};

export const available = (c: Pick<Conversation, 'nativeFork'>, vendor: Vendor): boolean =>
  c.nativeFork !== undefined && c.nativeFork.vendor === vendor && validPoint(c.nativeFork.point, vendor);

/** The point the history ends at: its last message is a whole answer of this vendor with a valid cursor. */
export const selected = (history: readonly Readonly<Message>[], vendor: Vendor): NativeFork | undefined => {
  const last = history.at(-1);
  if (!last || last.role !== 'assistant' || last.vendor !== vendor || last.status !== 'done') return undefined;
  const point = last.nativePoint;
  return point && validPoint(point, vendor) ? { vendor, point } : undefined;
};

/** What a branch takes of its source: who the person is, never the source's sessions or grants. */
export function inherit(source: Readonly<Conversation>, target: Conversation, vendor: Vendor): void {
  const fork = selected(target.messages, vendor);
  if (fork) target.nativeFork = fork;
  else delete target.nativeFork;
  if (source.userName === undefined) delete target.userName;
  else target.userName = source.userName;
  target.personaVersion = source.personaVersion;
  if (source.freshAfter !== undefined && target.messages.some((m) => m.id === source.freshAfter)) target.freshAfter = source.freshAfter;
  else delete target.freshAfter;
  if (fork) {
    if (vendor === 'codex' && source.codexPlan) target.codexPlan = source.codexPlan;
    const kit = source.sessionKits?.[vendor];
    if (kit && kit[0] === fork.point.session) {
      target.sessionKits = { ...target.sessionKits, [vendor]: kit };
      for (const key of ['sessionStartCards', 'sessionResourceDigests', 'sessionGuideDigests', 'sessionInstructionDigests'] as const) {
        const value = source[key]?.[vendor];
        if (value !== undefined) target[key] = { ...target[key], [vendor]: value } as never;
      }
    }
  } else if (contextMessages(target).length > 0) {
    target.rewindNotice = 'note.rewind.savedMessages';
  }
}

/** Whether a start may fork here: the same vendor, a valid point, and a Claude Code that can. Else the saved history goes. */
export const supported = (fork: NativeFork, pick: Pick<Choice, 'vendor'>, claudeFork: boolean): boolean =>
  fork.vendor === pick.vendor && validPoint(fork.point, fork.vendor) && (fork.vendor === 'codex' || claudeFork);
