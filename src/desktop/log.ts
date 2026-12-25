// The small logs beside the data (`startup.log`, `update.log`): one line per event, the newest 32 KB kept, never sent.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const STARTUP_LOG = 'startup.log';
const LOG_MAX = 32 * 1024;

/** `log` with `line` added; past `LOG_MAX` only the newest whole lines stay. */
export function withLine(log: string, line: string): string {
  const text = Buffer.from(`${log}${line}\n`);
  if (text.length <= LOG_MAX) return text.toString();
  const from = text.length - LOG_MAX / 2;
  return text.subarray(text.indexOf(10, from) + 1).toString();
}

/** Only an error's own short words: every address and path is taken out, so a log never holds one of the person's. */
export function clean(detail: string): string {
  const word = (w: string) => {
    const bare = w.replace(/^["'()<>[\],;]+|["'()<>[\],;]+$/g, '');
    if (bare.includes('://')) return '<url>';
    return bare.includes('\\') || bare.includes('/') || bare.startsWith('~') ? '<path>' : w;
  };
  return [...detail.replace(/\p{Cc}/gu, '').split(' ').map(word).join(' ')].slice(0, 200).join('');
}

export function logTo(dataDir: string, name: string, stage: string, detail: string): void {
  const file = path.join(dataDir, name);
  try {
    let before = '';
    try {
      before = readFileSync(file, 'utf8');
    } catch {
      // The first line of a new log.
    }
    writeFileSync(file, withLine(before, `${Math.floor(Date.now() / 1000)} ${stage} ${clean(detail)}`));
  } catch {
    // A start never fails for its own log.
  }
}
