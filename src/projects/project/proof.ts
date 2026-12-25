// What a check prints: the scan that keeps a secret out of it. The reading of its output is in proof/output.ts.
import { PREFIXES } from '../../core/browser/mask.ts';
import { lines } from '../../lib/text.ts';
import { bare, KEY_BEGINS } from './proof/output.ts';

export interface SecretViolation {
  readonly pattern: string;
  readonly snippet: string;
}

/** A name that ends by saying what its value is. */
const NAMED = '(?:password|passwd|passphrase|secret|(?:access|auth|api|bot|session|refresh|id|csrf|db|npm|gh|github)[_-]?token|_token|(?<![a-z])token|(?:api|access|secret|private|encryption|signing|account|master)[_-]?key)';
/** Not a value: another variable, a call, a type, or stars somebody already put there. */
const VALUE = '(?![$<({*%\\[]|process\\.|undefined|null|true|false|\\w{1,40}[.(])';

/** The rules, by what a finding is called. Each reads one line in one pass: a part that may repeat has a limit, or starts only
 * where a word does (tests/node/slow_patterns.test.ts). */
const RULES: readonly (readonly [pattern: string, rule: RegExp])[] = [
  ['private_key', KEY_BEGINS],
  ['aws_access_key', /AKIA[A-Za-z0-9]{16}/],
  ['github_pat', /ghp_[^\n]{32}/],
  // First letters a service gives its tokens, then letters, digits, `_` and `-` up to the shortest length.
  ...[['ASIA', 20], ['github_pat_', 40], ['gho_', 36], ['ghs_', 36], ['sk-proj-', 32], ['glpat-', 26]].map(
    ([prefix, length]) => ['token', new RegExp(`${prefix}[A-Za-z0-9_-]{${Number(length) - String(prefix).length}}`)] as const,
  ),
  // The shapes the browser hides too. A name in a program starts like some of them (`npm_config_registry`, `sk-learn-...`):
  // a token holds a digit or a capital letter.
  ...PREFIXES.map(
    ([prefix, length]) =>
      ['token', new RegExp(`(?<![A-Za-z0-9])${prefix.replaceAll('.', '\\.')}(?=[a-z_-]{0,200}[A-Z0-9])[A-Za-z0-9_.-]{${length - prefix.length}}`)] as const,
  ),
  ['token', /AIza[A-Za-z0-9_-]{35}/],
  ['token', /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{8,}/],
  // A password in an address, `postgres://user:password@host`. A slash in it is taken for one only when no port comes first.
  ['url_password', /(?<=[a-z0-9+.-]):\/\/[^\s/:@"']*:[^\s/@"']+@/i],
  ['url_password', /(?<=[a-z0-9+.-]):\/\/[^\s/:@"']{0,200}:(?!\d{1,5}\/)[^\s@"']{1,200}@/i],
  // A token in the place of the user, `https://<token>@host`.
  ['url_password', /(?<=[a-z0-9+.-]):\/\/[^\s/:@"']{16,}@/i],
  // What a request signs in with. A word after `Bearer` that is short and only letters is a sentence.
  ['authorization', /\bbearer[ \t]{1,9}(?=[^\s]{0,200}[\d.])[\w.~+/-]{8}/i],
  ['authorization', /\bbearer[ \t]{1,9}[\w.~+/-]{20}/i],
  ['authorization', /\bauthorization["']?[ \t]{0,9}[:=][ \t]{0,9}["']?(?:basic|token|bearer)[ \t]{1,9}\S{8}/i],
  ['authorization', /\bx-(?:api-key|auth-token|access-token)["']?[ \t]{0,9}[:=][ \t]{0,9}["']?[^\s"']{8}/i],
  ['authorization', /\bcookie["']?[ \t]{0,9}:[ \t]{0,9}["']?[\w.-]{1,99}=[^\s;"']{6}/i],
  // `NAME=value` where the name says what it is: `DB_PASSWORD=...`, `aws_secret_access_key=...`, `?access_token=...`.
  ['named', new RegExp(`${NAMED}=["']?${VALUE}[^\\s"'&;,]{6}`, 'i')],
  // Written with a colon it is as often a sentence or a type, so its value holds a digit: `"password": "hunter22"`.
  ['named', new RegExp(`${NAMED}["']?[ \\t]{0,9}[:=][ \\t]{0,9}["']?${VALUE}(?=[^\\s"'&;,]{0,200}\\d)[^\\s"'&;,]{8}`, 'i')],
];

/** Whether any line of `text`, or two halves of a word a colour code or the zero bytes of UTF-16 cut, may hold what
 * `scanSecrets` looks for: one quick look, so an ordinary output is never read line by line. */
export const suspect = (text: string): boolean => {
  const may = (said: string): boolean => RULES.some(([, rule]) => rule.test(said));
  return may(text) || ((text.includes('\x1b') || text.includes('\0')) && may(bare(text)));
};

/** What in `content` looks like a secret (a private key, a service's token, a password in an address or beside its name, what a
 * request signs in with); empty when nothing does. */
export const scanSecrets = (content: string): SecretViolation[] =>
  lines(content).flatMap((line) =>
    RULES.flatMap(([pattern, rule]) => (rule.test(line) ? [{ pattern, snippet: pattern === 'private_key' ? 'private key header found' : '[redacted]' }] : [])),
  );
export const hasSecret = (content: string): boolean => scanSecrets(content).length > 0;
