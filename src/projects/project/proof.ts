// What a check prints: the scan that keeps a secret out of it. The reading of its output is in proof/output.ts.
import { byteLength, lines } from '../../lib/text.ts';
import { plain } from './proof/output.ts';

export interface SecretViolation {
  readonly pattern: string;
  readonly snippet: string;
}

const KEYS = ['-----BEGIN PRIVATE KEY-----', '-----BEGIN RSA PRIVATE KEY-----', '-----BEGIN OPENSSH PRIVATE KEY-----'];
/** A token's first letters, then letters, digits, `_` and `-` up to its shortest length. */
const TOKENS = [['ASIA', 20], ['github_pat_', 40], ['gho_', 36], ['ghs_', 36], ['sk-proj-', 32], ['glpat-', 26]].map(
  ([prefix, length]) => new RegExp(`${prefix}[A-Za-z0-9_-]{${Number(length) - String(prefix).length}}`),
);

/** A password written in an address: `postgres://user:password@host`. A path holds a `/` before its `@`. Only the
 * end of the scheme is looked at: from its start, a long line without one would be read again from every letter. */
const ADDRESS = /(?<=[a-z0-9+.-]):\/\/[^\s/:@"']*:[^\s/@"']+@/i;
/** What a request signs in with. A word after `Bearer` that is only letters is a sentence. */
const SIGN_IN = /\bbearer\s+(?=[^\s]*[\d.])[\w.~+/-]{8,}|\bauthorization["']?\s*[:=]\s*["']?(?:basic|token)\s+\S{8,}/i;

/** Whether any line of `text`, or two halves of a word a colour code cuts, may hold what `scanSecrets` looks for: one quick
 * look, so an ordinary output is never read line by line. */
export const suspect = (text: string): boolean => {
  const may = /PRIVATE KEY-----|A[KS]IA|gh[pos]_|github_pat_|sk-proj-|glpat-|:\/\/[^\s/@]*@|bearer|authorization/i;
  return may.test(text) || (text.includes('\x1b') && may.test(plain(text, '')));
};

/** What in `content` looks like a secret (a private key, a cloud or hosting token, a password in an address, what a request
 * signs in with); empty when nothing does. */
export function scanSecrets(content: string): SecretViolation[] {
  const found: SecretViolation[] = [];
  if (KEYS.some((key) => content.includes(key))) found.push({ pattern: 'private_key', snippet: 'private key header found' });
  const redacted = (pattern: string): void => void found.push({ pattern, snippet: '[redacted]' });
  for (const line of lines(content)) {
    const aws = line.indexOf('AKIA');
    if (aws >= 0 && /^[A-Za-z0-9]{20}/.test(line.slice(aws))) redacted('aws_access_key');
    const github = line.indexOf('ghp_');
    if (github >= 0 && byteLength(line.slice(github)) >= 36) redacted('github_pat');
    for (const token of TOKENS) if (token.test(line)) redacted('token');
    if (ADDRESS.test(line)) redacted('url_password');
    if (SIGN_IN.test(line)) redacted('authorization');
  }
  return found;
}
export const hasSecret = (content: string): boolean => scanSecrets(content).length > 0;
