// Diagnostics another agent may read: terminal controls taken out, and every line that could hold a credential hidden whole.
import { MAX_FAILURE_SCAN_BYTES, TOOL_OUTPUT_CHARS } from '../../contract/driver.ts';
import { mask } from '../../core/browser/mask.ts';
import { asciiLower, byteLength, charCount, isBlank, lastChars, lines } from '../../lib/text.ts';

const HIDDEN_LINE = '[sensitive diagnostic line hidden]';
export const MAX_DIAGNOSTIC_BYTES = 16 * 1024;
export const DIAGNOSTIC_CHARS = 1500;

const ESCAPE = String.fromCharCode(0x1b);
const SEQUENCE = /^\[([\d;:?]*)([\s\S])/;
/** Colours, erasing and moves of the cursor: what they leave out is never text. */
const presentation = (args: string, end: string): boolean => {
  if (end === 'm') return !args.includes('?');
  if (end === 'J' || end === 'K') return ['', '0', '1', '2'].includes(args);
  if (end >= 'A' && end <= 'G') return /^\d*$/.test(args);
  if (end === 'H' || end === 'f') return /^\d*(?:;\d*)?$/.test(args);
  return (end === 'h' || end === 'l') && args === '?25';
};
/** The line without its known controls; null when one is unknown. */
const plainLine = (line: string): string | null => {
  const [first = '', ...rest] = line.split(ESCAPE);
  let plain = first;
  for (const part of rest) {
    const found = SEQUENCE.exec(part);
    if (!found || !presentation(found[1] as string, found[2] as string)) return null;
    plain += part.slice(found[0].length);
  }
  // Without discarding any text that might carry a credential label.
  return plain.replaceAll('\r', '');
};

const CREDENTIAL = /(?:^|[^a-z0-9])(?:authorization|auth|api[ _-]?key|token|password|passwd|cookie|credentials?|secret)['"]*\s*[:=]/;
const CONTROL = /[^\P{Cc}\t]/u;
const userInAddress = (line: string): boolean => line.split('://').slice(1).some((rest) => (rest.split(/[/\\?# \t'"<>]/, 1)[0] ?? '').includes('@'));
const sensitive = (line: string): boolean => {
  const lower = asciiLower(line);
  return line === HIDDEN_LINE || CREDENTIAL.test(lower) || /bearer[ \t]/.test(lower) || userInAddress(line) || CONTROL.test(line);
};

export const maskedDiagnostic = (text: string, limitBytes = MAX_DIAGNOSTIC_BYTES): string => {
  if (byteLength(text) > limitBytes) return '[oversized diagnostic hidden]';
  const plain = lines(text).map((line) => plainLine(line) ?? HIDDEN_LINE).join('\n');
  // An indented line goes on with the one above it, so it is hidden with it.
  let hiding = false;
  return lines(mask(plain))
    .map((line) => {
      hiding = sensitive(line) || (hiding && /^[ \t]/.test(line));
      return hiding ? HIDDEN_LINE : line;
    })
    .join('\n');
};

/**
 * The end of a failure too long to be kept whole. contract-request: `turns` keeps it as the call's `failure_tail` when a tool
 * fails; until then a long failure shows its beginning.
 */
export const retainedFailureTail = (text: string): string | undefined => {
  if (byteLength(text) > MAX_FAILURE_SCAN_BYTES || charCount(text) <= TOOL_OUTPUT_CHARS) return undefined;
  // Masked before the cut: a private key or a folded credential can start before the excerpt.
  const tail = lastChars(maskedDiagnostic(text, MAX_FAILURE_SCAN_BYTES), DIAGNOSTIC_CHARS);
  return isBlank(tail) ? undefined : tail;
};
