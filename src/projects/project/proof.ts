// What a check prints: the scan that keeps a secret out of it. The reading of its output is in proof/output.ts.
import { byteLength, lines } from '../../lib/text.ts';

export interface SecretViolation {
  readonly pattern: string;
  readonly snippet: string;
}

const KEYS = ['-----BEGIN PRIVATE KEY-----', '-----BEGIN RSA PRIVATE KEY-----', '-----BEGIN OPENSSH PRIVATE KEY-----'];
/** A token's first letters, then letters, digits, `_` and `-` up to its shortest length. */
const TOKENS = [['ASIA', 20], ['github_pat_', 40], ['gho_', 36], ['ghs_', 36], ['sk-proj-', 32], ['glpat-', 26]].map(
  ([prefix, length]) => new RegExp(`${prefix}[A-Za-z0-9_-]{${Number(length) - String(prefix).length}}`),
);

/** What in `content` looks like a secret (a private key, a cloud or hosting token); empty when nothing does. */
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
  }
  return found;
}
export const hasSecret = (content: string): boolean => scanSecrets(content).length > 0;
