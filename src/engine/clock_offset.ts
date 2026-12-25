// The PC's time zone as the screen last said it. The screen hears of a trip or a change of the system; this process keeps the
// zone it was started in, so its own answer serves only until the screen speaks.
import type { Services } from '../contract/ports.ts';

const LARGEST = 14 * 3600;
const said = new WeakMap<Services, number>();

export const sayOffset = (s: Services, seconds: number): void => void said.set(s, Math.min(LARGEST, Math.max(-LARGEST, seconds)));
/** Seconds east of UTC at `ms`. */
export const offsetOf = (s: Services, ms: number): number => said.get(s) ?? -new Date(ms).getTimezoneOffset() * 60;
