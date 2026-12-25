// JSON lines: what the CLIs speak on their pipes and what logs are made of.
import { StringDecoder } from 'node:string_decoder';

/** One value as a line, ready to write. JSON never holds a bare line break, so one line is one value. */
export const jsonLine = (value: unknown): string => `${JSON.stringify(value)}\n`;

/**
 * Cuts a stream of bytes into lines, whatever the pieces it came in, without breaking a character. A line past `max` bytes
 * is dropped whole and `tooLong` hears it once: no program can fill the memory with a line that never ends.
 */
export interface LineCutter {
  push(chunk: Uint8Array): string[];
  /** What was left without a line break. */
  end(): string[];
}
export const lineCutter = (max: number, tooLong: () => void = () => {}): LineCutter => {
  const decoder = new StringDecoder('utf8');
  let parts: string[] = [];
  let size = 0;
  let dropping = false;
  const add = (text: string): void => {
    if (dropping || !text) return;
    size += Buffer.byteLength(text);
    if (size > max) {
      dropping = true;
      parts = [];
      tooLong();
    } else parts.push(text);
  };
  const cut = (out: string[]): void => {
    const line = parts.join('');
    if (!dropping) out.push(line.endsWith('\r') ? line.slice(0, -1) : line);
    parts = [];
    size = 0;
    dropping = false;
  };
  return {
    push(chunk) {
      const text = decoder.write(chunk as Buffer);
      const out: string[] = [];
      let from = 0;
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', from)) {
        add(text.slice(from, at));
        cut(out);
        from = at + 1;
      }
      add(text.slice(from));
      return out;
    },
    end() {
      add(decoder.end());
      const out: string[] = [];
      if (parts.length) cut(out);
      return out;
    },
  };
};

/** The JSON of a line, or undefined for one that is not JSON (a program's stray print). */
export const parseLine = (line: string): unknown => {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
};
