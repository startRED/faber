// A start that cannot go on says why in a window instead of ending without a word: what happened, which folder, that nothing
// was deleted and what to do. It changes no folder: moving one is the person's step.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import catalog from '../../ui/locales/startup-refusal.json' with { type: 'json' };

export type Words = Readonly<Record<string, string>>;
/** `why` names the reason among the words; null for anything else, told with the system's own words. */
export type Refusal = { why: string | null; path: string | null; detail: string };

/** Another Faber has the data open. */
export const RUNNING = 'running';
/** The engine broke after Faber opened. */
export const STOPPED = 'stopped';

/** The words in `language` ("pt-BR", "de_DE.UTF-8"): the same language whatever its region, else English. */
export function words(language: string): Words {
  const base = (name: string) => (name.split(/[-_]/)[0] ?? '').toLowerCase();
  const all = catalog as Record<string, Words>;
  const found = Object.keys(all).find((name) => base(name) === base(language)) ?? 'en';
  return all[found] as Words;
}

/** The language of Settings, else the system's. Read from the file by itself: the engine that usually answers is not up. */
export function language(dataDir: string, system: string): string {
  try {
    const saved = (JSON.parse(readFileSync(path.join(dataDir, 'settings.json'), 'utf8')) as { language?: unknown } | null)?.language;
    if (typeof saved === 'string' && saved) return saved;
  } catch {
    // No settings yet, or a file that cannot be read.
  }
  return system;
}

export function message(said: Words, refusal: Refusal, dataDir: string): string {
  const known = refusal.why !== null && Object.hasOwn(said, refusal.why) ? refusal.why : 'other';
  const values: Words = {
    path: refusal.path ?? dataDir,
    data: dataDir,
    work: `${dataDir}-chat-work`,
    record: path.join(dataDir, 'chat-workspace.json'),
    detail: refusal.detail,
  };
  const text = (said[known] ?? '').replace(/\{(\w+)\}/g, (hole, name: string) => values[name] ?? hole);
  // Every other one is a Faber that did not open.
  return known === STOPPED ? text : `${said.start}\n\n${text}`;
}

/** Runs `show` unless the message of an earlier call is still up. */
export function oneAtATime(): (show: () => Promise<unknown>) => void {
  let up = false;
  return (show) => {
    if (up) return;
    up = true;
    void show().catch(() => {}).finally(() => {
      up = false;
    });
  };
}
