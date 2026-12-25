// The decisions a person kept: what identifies one, and what their records say about the notes as they are now. A record lives
// outside the project, where no agent can write it.
import type { KeptDecision } from '../../shared/kept.ts';
import type { MemoryList } from '../../shared/store.ts';
import { revision } from '../../lib/ids.ts';
import { lines, trim, words } from '../../lib/text.ts';
import { isDecisions } from './entries.ts';

type Item = Exclude<KeptDecision, string>;

/** The record of these words: its place is the first line, whatever its bullet and spacing, and its content is all of them. */
export const keptOf = (body: string): Item => ({ id: revision(words(trim(lines(body)[0] ?? '').replace(/^[-*+] /, '')).join(' ')), hash: revision(trim(body)) });
export const keptMatches = (kept: KeptDecision, other: KeptDecision): boolean => {
  if (typeof kept === 'string') return kept === (typeof other === 'string' ? other : other.hash.slice(0, 32));
  return typeof other !== 'string' && kept.id === other.id && kept.hash === other.hash;
};

/** Gives the records of an older Faber their whole form, where their words are still there. No record is ever dropped. */
export const upgradeKept = (list: MemoryList, kept: readonly KeptDecision[]): KeptDecision[] => {
  const items = list.files.flatMap((f) => f.entries).flatMap((e) => (e.body === undefined ? [] : [keptOf(e.body)]));
  return kept.map((old) => (typeof old === 'string' ? (items.find((item) => keptMatches(old, item)) ?? old) : old));
};

/**
 * Marks the decisions the person kept or wrote. A `[by person]` mark with no record is an agent's claim, so it reads as an AI
 * decision not yet reviewed, whatever the file says.
 */
export const markKept = (list: MemoryList, kept: readonly KeptDecision[]): void => {
  for (const entry of list.files.flatMap((f) => f.entries)) {
    const item = entry.body === undefined ? undefined : keptOf(entry.body);
    const records = item ? kept.filter((record) => keptMatches(record, item)) : [];
    const recorded = records.length > 0;
    const stale = records.some((record) => typeof record !== 'string' && record.stale === true);
    if (item) entry.stale = entry.author === 'person' && recorded ? stale : (entry.stale ?? false) || stale;
    if (entry.author === 'person' && !recorded) entry.author = 'ai';
    entry.reviewed = entry.author === 'ai' && recorded;
  }
};

/** The kept decisions still in the notes; undefined when they were read only in part, which proves nothing was lost. */
export const presentKept = (list: MemoryList, kept: readonly KeptDecision[]): KeptDecision[] | undefined => {
  const files = list.files.filter((file) => isDecisions(file.path));
  if (list.incomplete || files.some((file) => file.tooLarge)) return undefined;
  const items = files.flatMap((file) => file.entries).flatMap((entry) => (entry.body === undefined ? [] : [keptOf(entry.body)]));
  return kept.filter((record) => items.some((item) => keptMatches(record, item)));
};
