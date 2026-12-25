// Which model answers a turn, and why.
import { PROFILES } from './route/profiles.ts';
import type { Choice, Effort, Pick, Vendor } from '../shared/model.ts';
import { vendorNamed } from './pending_a.ts';

export type { Choice, Effort, Pick };

/**
 * Medium effort by default: high quality for most work without spending quota on easy turns. The screen's default is the
 * same (`DEFAULT_EFFORT` in `ui/api.ts`); a test keeps the two so.
 */
export const EFFORT: Effort = 'medium';

/** The picker's aliases ("sonnet") as the same full IDs as Auto's measured table. */
export function pinned(vendor: Vendor, model: string): string {
  if (vendor !== 'claude') return model;
  return PROFILES.find((p) => p.vendor === 'claude' && p.model.split('-')[1] === model)?.model ?? model;
}

/** Whether the model a CLI says it runs is the one asked for: case aside, and without a context size like `[1m]`. */
export function sameModel(asked: string, ran: string): boolean {
  const bare = (m: string) => (m.split('[', 1)[0] ?? m).trim().replace(/[A-Z]/g, (c) => c.toLowerCase());
  return bare(asked) === bare(ran);
}

/** The model a start runs when nothing named one, so that no start leaves the choice to the CLI (docs/product/models.md). */
export function defaultModel(vendor: Vendor, recommended: string | null, listed: readonly string[]): string {
  if (vendor === 'claude') return pinned('claude', 'sonnet');
  if (vendor === 'gemini') return 'gemini-helium';
  // The person's choice always names the saved model; an empty name is refused at the start.
  if (vendor === 'local') return '';
  const table = PROFILES.filter((p) => p.vendor === 'codex').map((p) => p.model);
  return recommended ?? listed.find((m) => table.includes(m)) ?? listed[0] ?? table[0] ?? '';
}

/** The same pick with the model and the effort filled in where it named none, for the start of a CLI session. */
export function resolved(pick: Omit<Pick, 'effort'> & { effort: Effort | '' }, recommended: string | null, listed: readonly string[]): Pick {
  return {
    ...pick,
    model: pick.model || defaultModel(pick.vendor, recommended, listed),
    effort: pick.effort || EFFORT,
  };
}

const VARIANT_EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh'];

/** ChatGPT without a model runs `codexRecommended`, the account's recommended model. */
// ponytail: fixed default until the measured router (phase F5) replaces it; the reason line is already shown.
export function pickModel(choice: Choice, available: readonly Vendor[], codexRecommended: string | null): Pick | null {
  const pick = (vendor: Vendor, model: string | null, reason: string): Pick => ({
    vendor,
    model: model ?? (vendor === 'codex' ? codexRecommended : null),
    effort: EFFORT,
    reason,
    pace: null,
  });
  if (choice.vendor !== 'auto') {
    const vendor = vendorNamed(choice.vendor);
    if (!vendor || !available.includes(vendor)) return null;
    const model = choice.model != null ? pinned(vendor, choice.model) : null;
    const chosen = pick(vendor, model, 'reason.chosen');
    const dash = model?.lastIndexOf('-') ?? -1;
    const variant = vendor === 'gemini' && dash >= 0 ? model!.slice(dash + 1) : '';
    chosen.effort = VARIANT_EFFORTS.find((e) => e === variant) ?? choice.effort ?? EFFORT;
    return chosen;
  }
  if (available.includes('claude')) return pick('claude', pinned('claude', 'sonnet'), 'reason.autoDefault');
  if (available.includes('codex')) return pick('codex', null, 'reason.autoOnly');
  return available.includes('gemini') ? pick('gemini', null, 'reason.autoOnly') : null;
}
