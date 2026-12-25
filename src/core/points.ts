// Where a conversation can go back to: a saved point's summary and the vendor session a reply can fork from. `rewind`
// saves and restores the points; the conversation model keeps these.
import type {
  NativeFork,
  NativePoint,
  NativeRewind,
  RewindCoverage as Coverage,
  RewindCursor as Cursor,
  RewindPoint as PointInfo,
  Vendor,
} from '../shared/model.ts';
import { vendorDriver } from './pending_a.ts';

export type { Coverage, Cursor, NativeFork, NativePoint, NativeRewind, PointInfo };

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
