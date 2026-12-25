// What every driver reports to the engine, whatever CLI is behind it. The shapes are the contract's (`contract/driver.ts`);
// here is why a turn ended, in the screen's keys.
import { take } from './text.ts';

export {
  FORM_TOOL, MAX_FAILURE_SCAN_BYTES, movesReply, native, NATIVE_PAYLOAD_BYTES, TOOL_CALL, TOOL_OUTPUT_CHARS,
} from '../contract/driver.ts';

/** Startup advertisements are information, never authority to admit an automated role. Null on any other message. */
export function capabilitiesFromInit(message: unknown): string[] | null {
  if (typeof message !== 'object' || message === null) return null;
  const { type, subtype, capabilities } = message as Record<string, unknown>;
  if (type !== 'system' || subtype !== 'init' || !Array.isArray(capabilities)) return null;
  return capabilities.every((name) => typeof name === 'string') ? [...capabilities] : null;
}

const ENDINGS: Readonly<Record<string, string>> = {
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

/**
 * The `reason.*` key for how a turn ended, from the CLI's own word for it: Claude Code's terminal reason (its result subtype
 * when it names none) or ChatGPT's turn status. A word Faber does not know is `reason.other`, whose sentence says so: a raw
 * string never reaches the screen (rule 6 of docs/product/models.md).
 */
export const terminalReason = (raw: string): string => (Object.hasOwn(ENDINGS, raw) ? (ENDINGS[raw] as string) : 'reason.other');

const WORD_MAX = 80;
const WORDS_MAX = 64;

/**
 * Says once which words this version does not know: true the first time a word is seen (cut to 80 characters). Past 64
 * different words nothing is stored and nothing more is logged.
 */
export function unseenWords(): (word: string) => boolean {
  // shortcut: a short list, a few words ever come in a run.
  const seen = new Set<string>();
  return (word) => {
    const cut = take(word, WORD_MAX);
    if (seen.size >= WORDS_MAX || seen.has(cut)) return false;
    seen.add(cut);
    return true;
  };
}

const unseen = unseenWords();
const logUnknown = (word: string): void => {
  if (unseen(word)) console.error(`faber: a turn ended with a word this version does not know: ${take(word, WORD_MAX)}`);
};

/**
 * The key of a turn that did not end well, from its own words, the terminal reason first and the result subtype after it: the
 * first word Faber knows that says why. A word that says "completed" on a turn that failed is a failure. When neither word is
 * known the key is generic and the unknown word is logged once, never shown.
 */
export function failureReason(terminal: string | null, subtype: string | null, log: (word: string) => void = logUnknown): string {
  const all = [terminal, subtype].filter((w): w is string => w !== null && w !== '');
  const keys = all.map(terminalReason);
  const why = keys.find((key) => key !== 'reason.other' && key !== 'reason.complete');
  if (why) return why;
  if (keys.includes('reason.complete')) return 'reason.failed';
  all.forEach(log);
  return 'reason.other';
}
