// The native addon as this process uses it: what Windows says about the window in front. Loaded on first need; without it the
// shell shows no notice over what may be a game, and says so in its own output.
import type { FrontReads } from '../host/tray/front.ts';
import { frontWindow, notificationState, requireNative } from '../native/index.ts';

let loaded: FrontReads | null | undefined;

export function frontReads(): FrontReads | null {
  if (loaded !== undefined) return loaded;
  try {
    requireNative();
    loaded = { frontWindow, notificationState };
  } catch (error) {
    console.error('faber: the native addon is not there:', error instanceof Error ? error.message : error);
    loaded = null;
  }
  return loaded;
}
