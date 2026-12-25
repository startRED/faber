// A long run of turns that delivers nothing, under "Keep going", spends the person's quota with nobody there. Before the next
// turn goes out this file reads what the last ones brought: after an hour and a dozen with no result the agent is asked once
// to change approach, to ask the person or to say it is blocked, and a few turns later the run stops.
// The mark is saved on the conversation, so a restart asks no second time. It is read from the replies, never from the times
// it was written at: a clock that jumps neither keeps it nor loses it.
import { tally } from '../core/results.ts';
import type { Services } from '../contract/ports.ts';
import { lines, takeChars, trim } from '../lib/text.ts';
import type { Conversation, Stuck } from '../shared/model.ts';

const TURNS = 12;
const HOUR_MS = 3_600_000;
/** Replies the agent gets after it was asked. */
const AFTER_ASK = 3;
const LINE = 200;

/** What a run with no result calls for: go on, ask its agent once with this text, or stop. */
export type DryGate = 'go' | 'halt' | { readonly ask: string };

const askText = (turns: number, ms: number, usd: number, last: string): string => {
  const [hours, cost] = [(ms / HOUR_MS).toFixed(1), usd.toFixed(2)];
  return `The last ${turns} turns over ${hours} hours delivered nothing: no file changed, no check passed, no commit, no pull request, no answer to the person, and no closing box with done. They cost about US$${cost} at API price. Your last line: "${last}". Choose exactly one: (a) change approach and say in one sentence what is different; (b) ask the person with the question tool; or (c) end with the faber-wrap-up block with outcome blocked and say what is not done. Waiting on CI, a queue, a build or another conversation is not a result and must not be repeated as a loop.`;
};
/** The last words the agent said, for it to recognise the loop it is in. */
const lastLine = (c: Conversation): string => {
  for (const m of c.messages.toReversed()) {
    if (m.role !== 'assistant' || m.status !== 'done') continue;
    const line = lines(m.text).map((one) => trim(one)).findLast((one) => one !== '');
    if (line !== undefined) return takeChars(line, LINE);
  }
  return '';
};

export const dryRuns = (s: Services) => {
  const get = (id: string): Conversation | undefined => s.conversations.get(id) as Conversation | undefined;
  const mark = (id: string, stuck: Stuck | undefined): void => {
    s.conversations.edit(id, 'plans', (c) => {
      if (stuck) c.stuck = stuck;
      else delete c.stuck;
    });
    s.news.say('listed', { conversation: id });
  };
  /** The mark goes once its run is over: something was delivered, whether or not another dry run began since. */
  const clear = (id: string): void => {
    const c = get(id);
    if (!c?.stuck) return;
    const { dry } = tally(c);
    if (dry.turns === 0 || dry.since !== c.stuck.since) mark(id, undefined);
  };
  /** When a conversation this one started last delivered something; 0 when none did. */
  const childDelivery = (id: string): number => {
    let latest = 0;
    for (const row of s.store.conversations.list()) {
      if (row.startedBy !== id) continue;
      const child = get(row.id);
      latest = Math.max(latest, (child ? tally(child) : row.results)?.lastDelivery ?? 0);
    }
    return latest;
  };

  return {
    clear,
    gate(id: string): DryGate {
      clear(id);
      const c = get(id);
      if (!c) return 'go';
      const { dry } = tally(c);
      const now = s.clock.now();
      if (typeof dry.since !== 'number' || dry.turns < TURNS || now - dry.since < HOUR_MS) return 'go';
      // What a conversation it started delivered is its result too, and the run counts from there.
      const child = childDelivery(id);
      const since = Math.max(dry.since, child);
      const wallMs = now - since;
      if (wallMs < HOUR_MS) {
        if (c.stuck && child > c.stuck.noticedAt) mark(id, undefined);
        return 'go';
      }
      if (c.stuck?.askedAt !== undefined) {
        if (dry.turns < c.stuck.askTurns + AFTER_ASK) return 'go';
        // A person who goes on starts a new run, and the agent is asked again before anything stops it.
        mark(id, undefined);
        return 'halt';
      }
      const ask = askText(dry.turns, wallMs, dry.usd, lastLine(c));
      mark(id, { noticedAt: c.stuck?.noticedAt ?? now, since, turns: dry.turns, wallMs, usd: dry.usd, askedAt: now, askTurns: dry.turns });
      return { ask };
    },
    /** The question never went out: the mark stays, and the next end of a turn asks. */
    unask(id: string): void {
      const stuck = get(id)?.stuck;
      if (!stuck) return;
      const { askedAt: _, ...rest } = stuck;
      mark(id, { ...rest, askTurns: 0 });
    },
  };
};
