// The limits of each connected AI in words, from the readings Faber already holds: nothing here asks a CLI.
import type { Vendor, VendorUsage, WindowUsage } from '../../shared/model.ts';

const NAMES: Readonly<Record<Vendor, string>> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Antigravity', local: 'the model on this PC' };
const STATES: Readonly<Partial<Record<VendorUsage['state'], string>>> = { spare: 'quota to spare', ok: 'on pace', fast: 'being used fast', low: 'running low', out: 'out of included quota' };

/** In the two largest units that matter. */
function span(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const [hours, days] = [Math.trunc(minutes / 60), Math.trunc(minutes / 1440)];
  if (minutes === 0) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  return minutes < 2880 ? `${hours} h ${minutes % 60} min` : `${days} d ${hours % 24} h`;
}
/** A window Faber has no word for keeps its own name. */
const windowName = (name: string): string => name.replace('five_hour', '5-hour').replace('seven_day', 'weekly').replaceAll('_', ' ');
const share = (part: number): string => `${(part * 100).toFixed(0)}%`;
function windowLine({ name, used, elapsed, resetsAt, readAt, uncounted }: WindowUsage, now: number): string {
  const age = now > readAt && readAt > 0 ? `, read ${span(now - readAt)} ago` : '';
  const more = uncounted != null && uncounted >= 0.005 ? `, about ${share(uncounted)} more not counted yet` : '';
  return `  ${windowName(name)}: ${share(used)} used, ${share(elapsed)} of the time passed, renews in ${span(Math.max(0, resetsAt - now))}${age}${more}.`;
}

/** `now` in Unix seconds. */
export function quota(vendors: readonly VendorUsage[], now: number): string {
  if (vendors.length === 0) return 'No AI is connected.';
  const lines = vendors.flatMap((v) => {
    // A sign-in billed per use, or one the CLI has not confirmed, reads "out" inside Faber but has no quota to run out of.
    const state = v.billedPerUse || v.billingUnknown ? 'no included quota to run out of' : (STATES[v.state] ?? 'no confirmed reading');
    const billing = v.billedPerUse ? 'billed per use, so every request costs money' : v.billingUnknown ? 'billing not confirmed' : 'subscription';
    return [
      `${NAMES[v.vendor]} (${billing}${v.plan == null ? '' : `, plan ${v.plan}`}): ${state}.`,
      ...(v.windows.length === 0 ? ['  unknown: no reading yet.'] : v.windows.map((window) => windowLine(window, now))),
      `  Faber's own spend on it today: US$${v.ownSpendUsd.toFixed(2)} at API prices.`,
      ...(v.relearning ? ["  Learning this account's pace again, so the pace is rough."] : v.learning ? ["  Still learning this account's pace, so the pace is rough."] : []),
      ...(v.counting ? ['  A request is running or just ended: the figures may still rise.'] : []),
      ...(v.overageOn ? ['  Paid extra usage is on for this account.'] : []),
    ];
  });
  return ['Limits as Faber last read them. Shares are of the whole account, other people\'s use included.', ...lines].join('\n');
}
