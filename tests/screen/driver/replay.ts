// The Rust scenarios' last check: the app's own words hold no difference the fake CLI reported. That each recorded input
// arrived is proven by the answers on screen; side questions (the router) are not in these recordings.
import type { Opened } from './app.ts';
import { ensure } from './helpers.ts';

/** Call after the app was closed. */
export function sameInput(app: Opened, what: string): void {
  const said = app.output();
  ensure(!said.includes('sent user') && !said.includes('recorded user'), `${what}: ${said}`);
}
