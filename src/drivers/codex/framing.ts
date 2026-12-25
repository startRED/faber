// The app server speaks one JSON message per line. This splits its output into lines and keeps conversations' tokens out of
// them, whatever way the bytes were cut.
const NEWLINE = 0x0a;
const RETURN = 0x0d;

/** Pieces of output in, whole lines out. Pieces are joined once, when their line ends, so a huge line costs one copy. */
export class LineSplitter {
  private pieces: Buffer[] = [];
  private readonly decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  /** The lines `chunk` completes. Throws on bytes that are no text: nothing after them can be trusted. */
  push(chunk: Buffer): string[] {
    const lines: string[] = [];
    let from = 0;
    for (let end = chunk.indexOf(NEWLINE); end !== -1; end = chunk.indexOf(NEWLINE, from)) {
      this.pieces.push(chunk.subarray(from, end));
      lines.push(this.take());
      from = end + 1;
    }
    if (from < chunk.length) this.pieces.push(chunk.subarray(from));
    return lines;
  }

  /** What was left without a line end when the output closed. */
  end(): string | undefined {
    return this.pieces.length === 0 ? undefined : this.take(false);
  }

  private take(ended = true): string {
    const line = this.pieces.length === 1 ? (this.pieces[0] as Buffer) : Buffer.concat(this.pieces);
    this.pieces = [];
    return this.decoder.decode(ended && line.at(-1) === RETURN ? line.subarray(0, -1) : line);
  }
}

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
