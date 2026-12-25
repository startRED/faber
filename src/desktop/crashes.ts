// The desktop's own crashes, in the record the engine keeps of its own (src/projects/crash.ts).
import { installHook } from '../projects/crash.ts';

/** An error nobody caught ends one piece of work, never Faber, and never opens Electron's own box with the stack in it. */
export function hearErrors(): void {
  process.on('uncaughtException', (error) => console.error('faber: an error nobody caught:', error instanceof Error ? error.stack : 'unknown'));
  // Electron only warns of a promise nobody waited for. With somebody listening, the record hears of it too.
  process.on('unhandledRejection', (error) => console.error('faber: a promise nobody waited for failed:', error instanceof Error ? error.stack : 'unknown'));
}

export function recordCrashes(dataDir: string, version: string, commit: string): void {
  try {
    installHook(dataDir, version, commit);
  } catch {
    // A data folder behind a link: nothing is written through it, and the engine tells the person why it does not open it.
  }
}
