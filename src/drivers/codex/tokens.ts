// Every conversation of a server shares one output: this keeps the conversations' tokens out of it.

/** The command channel mints tokens with this prefix. Other formats are still matched, one by one. */
const TOKEN_PREFIX = 'fa1.';

/** The tokens of every conversation the server ever had: late output of a closed one must not show its token to a peer. */
export class WireTokens {
  private readonly values = new Set<string>();
  private otherFormat = false;

  get used(): boolean {
    return this.values.size > 0;
  }
  add(token: string): void {
    this.otherFormat ||= !token.startsWith(TOKEN_PREFIX);
    this.values.add(token);
  }
  redact(line: string): string {
    if (!this.used || (!this.otherFormat && !line.includes(TOKEN_PREFIX))) return line;
    let safe = line;
    for (const token of this.values) safe = safe.replaceAll(token, '[redacted]');
    return safe;
  }
}
