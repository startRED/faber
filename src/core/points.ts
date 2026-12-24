// Where a conversation can go back to: a saved point's summary and the vendor session a reply can fork from. `rewind`
// saves and restores the points; the conversation model keeps these.
import { vendorDriver, type Vendor } from './pending_a.ts';

export interface Coverage {
  saved: number;
  skipped: number;
  unavailable: boolean;
  incomplete: boolean;
}

export interface Cursor {
  entry: string | null;
  turn: string | null;
}

export interface PointInfo {
  id: string;
  messageId: string;
  turnId: string;
  at: number;
  coverage: Coverage;
  sealed: boolean;
  cursor: Cursor;
}

/** A qualified native cut; an incomplete point never gets one. */
export interface NativeRewind {
  thread: string;
  before_turn: string;
}

/** Where a vendor's own session can fork from: the reply's native turn or entry. */
export interface NativePoint {
  session: string;
  cursor: Cursor;
}

export interface NativeFork {
  vendor: Vendor;
  point: NativePoint;
}

const HYPHENATED = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
/** The forms `Uuid::parse_str` takes. */
const UUID = new RegExp(`^(?:[0-9a-fA-F]{32}|${HYPHENATED}|\\{${HYPHENATED}\\}|urn:uuid:${HYPHENATED})$`);

const isId = (id: string): boolean => /^[0-9A-Za-z_-]{1,128}$/.test(id);

export function valid(point: NativePoint, vendor: Vendor): boolean {
  if (!isId(point.session)) return false;
  const driver = vendorDriver(vendor);
  if (driver === 'claude') return UUID.test(point.session) && point.cursor.entry != null && UUID.test(point.cursor.entry);
  if (driver === 'codex') return point.cursor.turn != null && isId(point.cursor.turn);
  return false;
}
