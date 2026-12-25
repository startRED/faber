// Why a turn did not end well, from the CLI's own ending word.
// (Rust: engine-core/src/events.rs. The events themselves are in src/contract/driver.ts.)
import { takeChars as take } from '../lib/text.ts';

export type Reason = `reason.${string}`;

const ENDINGS: Readonly<Record<string, Reason>> = {
  success: 'reason.complete',
  completed: 'reason.complete',
  end_turn: 'reason.complete',
  interrupted: 'reason.interrupted',
  cancelled: 'reason.interrupted',
  aborted_streaming: 'reason.interrupted',
  aborted_tools: 'reason.interrupted',
  error_max_turns: 'reason.turnLimit',
  max_turns: 'reason.turnLimit',
  error_max_budget_usd: 'reason.budget',
  max_budget_usd: 'reason.budget',
  error_during_execution: 'reason.failed',
  failed: 'reason.failed',
  model_error: 'reason.failed',
  api_error: 'reason.failed',
};

/** The `reason.*` key for a CLI's own word. A word Faber does not know is `reason.other`: a raw one never reaches the screen. */
export const terminalReason = (raw: string): Reason => (Object.hasOwn(ENDINGS, raw) ? (ENDINGS[raw] as Reason) : 'reason.other');

const WORD_MAX = 80;
const WORDS_MAX = 64;
const seen = new Set<string>();
/** Each unknown ending is logged once in the life of the program, and the list is bounded. */
const logUnseen = (word: string): void => {
  const cut = take(word, WORD_MAX);
  if (seen.size >= WORDS_MAX || seen.has(cut)) return;
  seen.add(cut);
  console.error(`faber: a turn ended with a word this version does not know: ${cut}`);
};

/** The key of a turn that failed, from its own words, the terminal reason first: the first word Faber knows that says why. */
export const failureReason = (terminal?: string, subtype?: string): Reason => {
  const words = [terminal, subtype].filter((w): w is string => !!w);
  const keys = words.map(terminalReason);
  const why = keys.find((key) => key !== 'reason.other' && key !== 'reason.complete');
  if (why) return why;
  if (keys.includes('reason.complete')) return 'reason.failed';
  words.forEach(logUnseen);
  return 'reason.other';
};
