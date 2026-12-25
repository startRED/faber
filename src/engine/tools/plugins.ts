// Whether a CLI takes a plugin folder. Only Claude Code has them, and an older one does not know the flag.
import type { Services } from '../../contract/ports.ts';
import type { TakesPlugins } from '../../drivers/claude/open.ts';
import type { Vendor } from '../../shared/model.ts';
import { checksOf, pluginsOff } from './start_reports.ts';

const asked = (s: Services, vendor: Vendor): Partial<TakesPlugins> => ((s as Partial<Services>).drivers?.[vendor] ?? {}) as Partial<TakesPlugins>;
/** What its own help said; undefined until it was read. */
export const saysPlugins = (s: Services, vendor: Vendor): boolean | undefined => asked(s, vendor).takesPlugins?.();
/** False too while nothing is known, and for a version that did not load the guide: what the plugin carries then goes as text,
 * which every version reads. */
export const takesPlugins = (s: Services, vendor: Vendor): boolean =>
  (asked(s, vendor).takesPlugins === undefined || saysPlugins(s, vendor) === true) && !(vendor === 'claude' && pluginsOff(checksOf(s)));
