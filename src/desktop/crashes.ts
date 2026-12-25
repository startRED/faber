// The desktop's own crashes, in the record the engine keeps of its own (src/projects/crash.ts).
import { installHook } from '../projects/crash.ts';

export function recordCrashes(dataDir: string, version: string, commit: string): void {
  // Electron only warns of a promise nobody waited for. With somebody listening, the record hears of it too.
  process.on('unhandledRejection', (error) => console.error('faber: a promise nobody waited for failed:', error instanceof Error ? error.stack : 'unknown'));
  try {
    installHook(dataDir, version, commit);
  } catch {
    // A data folder behind a link: nothing is written through it, and the engine tells the person why it does not open it.
  }
}
