import { byteLength } from '../../lib/text.ts';
import { CURLY, asciiLower, hasSpace } from './text.ts';

const MAX_BYTES = 16_384;

/** The words of a command line made of literal words only, or null.
 *
 * shortcut: a literal argv subset, not a shell parser; refuse expansions and compound commands until an OS sandbox is
 * available. `readOnly` lets a `~` pass, for callers that judge where it leads. */
export const words = (command: string, readOnly: boolean): string[] | null => (CURLY.test(command) ? null : literalWords(command, readOnly));
/** The same for a program no shell starts: a curly quote is a letter to it. */
export function literalWords(command: string, readOnly: boolean): string[] | null {
  if (command.length > MAX_BYTES || byteLength(command) > MAX_BYTES || !command.isWellFormed()) return null;
  if (/[$`;|&<>\n\r\0(){}*?[\]%!,]/.test(command) || (!readOnly && command.includes('~'))) return null;
  const args: string[] = [];
  let word = '';
  let quote = '';
  let started = false;
  for (const char of command) {
    if (quote) {
      if (char === quote) quote = '';
      else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (!hasSpace(char)) {
      word += char;
      started = true;
    } else if (started) {
      args.push(word);
      word = '';
      started = false;
    }
  }
  if (quote) return null;
  if (started) args.push(word);
  return args.length ? args : null;
}
/** The program a command line starts, in lower case. */
export const programOf = (args: readonly string[]): string => asciiLower(args[0] ?? '');

/** The tools that only read or ask, never write. */
export const READS: readonly string[] = ['Read', 'Glob', 'Grep', 'LS', 'AskUserQuestion', 'ExitPlanMode'];
export const SHELLS: readonly string[] = ['Bash', 'PowerShell', 'item/commandExecution/requestApproval'];
/** The names a shell has where a plan is judged. */
export const PLAN_SHELLS: readonly string[] = [...SHELLS, 'command'];
export const PLAN_FILES: readonly string[] = ['file', 'fileChange', 'item/fileChange/requestApproval'];
