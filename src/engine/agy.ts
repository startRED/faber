// What only Antigravity needs of the engine: its Stop may have to end the process, and its last word on the quota.
import type { Services } from '../contract/ports.ts';
import type { Vendor } from '../shared/model.ts';

/** The person stopped it and the process went with the turn: a stop, not an error. */
export const interrupted = (vendor: Vendor, message: string): boolean => vendor === 'gemini' && message === 'reason.interrupted';
/** Out of quota is the one ending that also marks the account. */
export const reasonHeard = (s: Services, vendor: Vendor, key: string): void => {
  if (vendor === 'gemini' && key === 'reason.fail.limit') s.routing.limited(vendor, key);
};
