// Names a tool may bring to the disk: the same on every system, and never a way out of the folder they go to.
import { asciiLower, byteLength } from '../../lib/text.ts';

const RESERVED = new Set(['con', 'prn', 'aux', 'nul', 'conin$', 'conout$']);
/** A name every system holds the same way: no Windows stream (`a:b`), reserved character or device, and no dot or space at the
 * end, which Windows would drop. What the digest read is then all that was written. */
export function portableName(name: string): boolean {
  const stem = asciiLower(name.split('.')[0]!);
  const device = RESERVED.has(stem) || /^(?:com|lpt)[0-9¹²³]$/.test(stem);
  return name !== '' && byteLength(name) <= 255 && !device && !/[. ]$/.test(name) && !/[\p{Cc}<>:"|?*\\]/u.test(name);
}
/** A path under a folder, with `/` between portable names. `.` and `..` are not portable: they end in a dot. */
export const portablePath = (path: string): boolean => path.split('/').every(portableName);

/** A tool's id names its folder: lowercase letters, digits and dashes only. */
export const validId = (id: string): boolean => /^[a-z0-9-]{1,64}$/.test(id);
/** A pinned digest or commit: exactly so many hexadecimal digits. */
export const isPin = (text: string, length = 64): boolean => text.length === length && /^[0-9a-fA-F]+$/.test(text);
