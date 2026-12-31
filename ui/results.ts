import type { Results } from './api.ts';
import { duration, lang, money, t } from './i18n.ts';
import type { Key } from './locales/en.ts';

const time = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  if (seconds < 3600) return duration(seconds);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const h = new Intl.NumberFormat(lang(), { style: 'unit', unit: 'hour', unitDisplay: 'short' }).format(hours);
  return minutes ? `${h} ${duration(minutes * 60)}` : h;
};

export function delivered(results: Results): string {
  const d = results.delivered;
  if (!d.files && !d.edits && !d.checksPassed && !d.commits && !d.prs && !d.artifacts && !d.answers && !d.concluded) {
    return t('results.nothing');
  }
  const parts: string[] = [];
  for (const [value, key] of [[d.files, 'results.files'], [d.checksPassed, 'results.checksPassed'], [d.checksFailed, 'results.checksFailed'], [d.commits, 'results.commits'], [d.prs, 'results.prs'], [d.artifacts, 'results.artifacts'], [d.answers, 'results.answers']] as [number, Key][]) {
    if (value) parts.push(t(key, { n: value }));
  }
  if (d.concluded) parts.push(t('results.concluded'));
  return parts.join(', ');
}

export function cost(results: Results): string {
  const { unpriced, turns, usd, workMs, byVendor } = results.cost;
  const vendors = (['claude', 'codex'] as const).flatMap((vendor) => {
    const item = byVendor[vendor];
    return item ? [`${vendor === 'claude' ? 'Claude' : 'Codex'} ${money(item.usd)}`] : [];
  });
  // Nothing priced at all: a "$0.00" would read as free.
  if (unpriced >= turns && usd === 0) return t('results.costDetailNone', { time: time(workMs) });
  const split = vendors.length > 1 ? `: ${vendors.join(', ')}` : '';
  return t(unpriced ? 'results.costDetailAtLeast' : 'results.costDetail', { time: time(workMs), amount: money(usd) }) + split;
}

export const resultsLine = (results: Results) => t('results.line', { delivered: delivered(results), cost: cost(results) });

/** What the conversation cost so far, for the tooltip of the newest reply's own cost. Undefined on a first reply, whose cost is
 * the same number, and when nothing was priced, so a "$0.00" never reads as free. */
export function conversationCost(results: Results | undefined): string | undefined {
  if (!results) return undefined;
  const { unpriced, turns, usd } = results.cost;
  if (turns < 2 || (unpriced >= turns && usd === 0)) return undefined;
  return t('answer.costAll', { amount: unpriced ? t('foot.costAtLeast', { amount: money(usd) }) : money(usd) });
}

/** The short words a finished reply's foot says about what was delivered (docs/design/answer-line.md): a failed check comes
 * first. The numbers count the whole conversation, so past its first reply they say so, and leave the checks out: one that
 * failed hours ago and passed since would read as broken work under a reply that ended well. How many replies there were, and
 * that the AI concluded, are left out: the person sees both. */
export function footResults(results: Results): string[] {
  const d = results.delivered;
  const whole = results.cost.turns > 1;
  const parts: string[] = [];
  if (d.checksFailed && !whole) parts.push(t('results.checksFailed', { n: d.checksFailed }));
  if (d.files) parts.push(t('foot.files', { n: d.files }));
  if (d.checksPassed && !whole) parts.push(t('results.checksPassed', { n: d.checksPassed }));
  if (d.commits) parts.push(t('results.commits', { n: d.commits }));
  if (d.prs) parts.push(t('results.prs', { n: d.prs }));
  // A file it made is among the changed ones already: "1 file, 1 file made" would count it twice.
  if (d.artifacts && !d.files) parts.push(t('results.artifacts', { n: d.artifacts }));
  return parts.length && whole ? [t('foot.conversation', { what: parts.join(', ') })] : parts;
}
