// What a file may hold that is not what the engine reads: old spellings, and values that stopped being true.

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks that were running when the file was written stopped with their engine: they are read as none. */
export const settledChecks = (v: unknown): unknown => (isObject(v) && v.state === 'running' ? null : v);

/** A wait saved before waits had an end lasts five minutes from its start. */
export const savedWaitingOn = (v: unknown): unknown =>
  isObject(v) && (v.until === undefined || v.until === null) && typeof v.since === 'number' ? { ...v, until: v.since + 300_000 } : v;

const PRESENT: readonly unknown[] = ['comparison', 'media', 'sites', 'summary'];
/** A way to present a reply that this Faber does not know is no way at all. */
export const presentOrNone = (v: unknown): unknown => (PRESENT.includes(v) ? v : null);
/** `Parked.kind` was free text once. */
export const kindOrOther = (v: unknown): unknown => (v === '' ? 'other' : v);

/** What a notification says when "keep going" stops by itself, until the screen has sent its own words. */
export const defaultStopped = (): Record<string, string> => ({
  done: '{title}: kept going until nothing was left',
  silent: '{title}: stopped keeping going after two turns with nothing new and no conclusion',
  asked: '{title}: stopped keeping going to ask you something',
  failed: '{title}: stopped keeping going after two turns failed',
  cap: '{title}: stopped keeping going after a long run on its own',
  pace: '{title}: stopped keeping going so {ai} stays on pace',
  quota: '{title}: stopped keeping going until {ai} has quota again',
  billed: '{title}: stopped keeping going, {ai} may be billed per use',
  goal: '{title}: Faber could not fix this goal by itself',
  stage: '{title}: done, come and look',
  decision: '{title}: needs a decision from you',
});
