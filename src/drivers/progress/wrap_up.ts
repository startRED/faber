// The closing box of a task and the few words of what the agent is doing now.
import { withoutLast } from '../../lib/text.ts';
import { trim } from '../text.ts';
import { at, lean, list, refuse, textOf } from './common.ts';
import type { ConclusionSummary, Outcome, Present, Requirement, WrapUp } from './types.ts';

export const STATUS_CHARS = 50;
/** The longest each part of a conclusion is, in characters. */
export const PART_CHARS = 300;
/** A done conclusion lists at most this many requirements. */
const REQUIREMENTS = 12;
const ASK_CHARS = 120;
const ACTION_CHARS = 40;

/** What a `status` call shows. */
export const status = (input: unknown): string => textOf(at(input, 'text'), STATUS_CHARS) ?? refuse('Send the status as text: 3 to 6 words.');

/** The outcome named in a closing call, in the words the schema gives and the camel-case one the screen stores. */
const outcomeOf = (v: unknown): Outcome | undefined => {
  if (v === null) return undefined;
  if (v === 'done' || v === 'blocked') return v;
  if (v === 'needs_you' || v === 'needsYou') return 'needsYou';
  return refuse('Send outcome as done, blocked or needs_you.');
};

const part = (v: unknown): string => textOf(v, PART_CHARS) ?? '';

/** Agents fill an empty field with "nothing" or "none" (seen in the done-with-proof bench, 2026-11-13). */
const unlessEmpty = (s: string): string => (['nothing', 'none', 'n/a', 'na', '-'].includes(withoutLast(trim(s), '.').toLowerCase()) ? '' : s);

const PRESENT: readonly unknown[] = ['comparison', 'media', 'sites', 'summary'] satisfies Present[];

/**
 * The closing box a `wrap_up` call draws. A question needs at least one action, and actions need a question. A call with an
 * `outcome` is a conclusion: `did` and `result` are required, and `done` also needs `verified`, what the agent saw. The older
 * shape (`recap` and `done`) still loads from stored conversations but is refused here, so no live call can claim done unchecked.
 */
export const wrapUp = (input: unknown): WrapUp => {
  const said = outcomeOf(at(input, 'outcome'));
  const asked = textOf(at(input, 'ask'), ASK_CHARS);
  const actions = asked
    ? list(at(input, 'actions'))
        .flatMap((a) => textOf(a, ACTION_CHARS) ?? [])
        .slice(0, 2)
    : [];
  if (!said) return refuse('Send outcome (done, blocked or needs_you), did and result.');
  const requirements = list(at(input, 'requirements')).flatMap((r): Requirement[] => {
    const what = textOf(at(r, 'asked'), PART_CHARS);
    return what ? [lean({ asked: what, proof: part(at(r, 'proof')) })] : [];
  });
  const summary: ConclusionSummary = lean(
    {
      did: part(at(input, 'did')),
      result: part(at(input, 'result')),
      notDone: part(at(input, 'not_done')),
      verified: part(at(input, 'verified')),
      requirements: requirements.slice(0, REQUIREMENTS),
      assumed: part(at(input, 'assumed')),
      couldNotReach: unlessEmpty(part(at(input, 'could_not_reach'))),
      leftOut: unlessEmpty(part(at(input, 'left_out'))),
    },
    ['did', 'result'],
  );
  if (!summary.did || !summary.result) return refuse('A conclusion needs did (what you did) and result (what is now true).');
  // Something the agent could not reach (a key, a login) is never done: it is the person's to give.
  const outcome = said === 'done' && summary.couldNotReach ? 'needsYou' : said;
  if (outcome === 'done' && !summary.verified) {
    return refuse(
      'A done conclusion needs verified: what you ran or looked at that shows the result. If you did not check it, conclude with needs_you or blocked and say what is not verified in not_done.',
    );
  }
  // The line the sidebar, the cards, the notices and a lead's report show: what is now true, what is left, and what was left
  // outside the request, so a caveat is seen even when it sends nobody on.
  let recap = summary.result;
  for (const [label, words] of [
    ['Not done', summary.notDone],
    ['Left out', summary.leftOut],
  ]) {
    if (words) recap = `${withoutLast(recap, '.')}. ${label}: ${words}`;
  }
  const present = at(input, 'present');
  return lean(
    {
      recap,
      ask: actions.length ? asked : undefined,
      actions,
      done: outcome === 'done',
      outcome,
      summary,
      present: PRESENT.includes(present) ? (present as Present) : undefined,
    },
    ['recap'],
  );
};
