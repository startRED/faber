// How long this start took to show its window: one line in `startup.log`, the file Faber 2.0 keeps, so a slow start can be
// explained afterwards. Only the first window of a run is written down.
import { logTo } from './update/notes.ts';

export const STARTUP_LOG = 'startup.log';

let built = 0;
let written = false;
/** Milliseconds since this process started. */
const since = () => Math.round(performance.now());

export function setBuilt(): void {
  built ||= since();
}

export function shownOnce(dataDir: string, by: 'paint' | 'failsafe'): void {
  if (written) return;
  written = true;
  logTo(dataDir, STARTUP_LOG, 'shown', `window=${built}ms shown=${since()}ms by=${by}`);
}

export function log(dataDir: string, stage: string, detail: string): void {
  logTo(dataDir, STARTUP_LOG, stage, detail);
}
