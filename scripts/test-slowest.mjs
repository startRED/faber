// A second reporter of `npm test`: the five test files that took longest, so a slow one is seen the day it gets slow.
import { relative } from 'node:path';

export default async function* slowest(events) {
  const files = new Map();
  for await (const { type, data } of events) {
    if ((type !== 'test:pass' && type !== 'test:fail') || data.nesting !== 0 || !data.file) continue;
    files.set(data.file, (files.get(data.file) ?? 0) + data.details.duration_ms);
  }
  const worst = [...files].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (worst.length) yield `Slowest test files: ${worst.map(([file, ms]) => `${relative(process.cwd(), file).replaceAll('\\', '/')} ${(ms / 1000).toFixed(1)} s`).join(', ')}\n`;
}
