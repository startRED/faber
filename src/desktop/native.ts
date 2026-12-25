// The native addon as this process uses it: what Windows says about the window in front. Loaded once, on first need; without
// it the shell shows no notice over what may be a game, and says so in its own output.
import type { FrontReads } from '../host/tray/front.ts';

let loaded: Promise<FrontReads | null> | undefined;

/** contract-request: `src/native/index.ts` (branch ts/native) exports its `SystemApi` as `system`. */
export function frontReads(): Promise<FrontReads | null> {
  const entry = '../native/index.ts';
  loaded ??= import(entry).then(
    (addon: { system?: FrontReads }) => addon.system ?? null,
    (error: unknown) => {
      console.error('faber: the native addon is not there:', error instanceof Error ? error.message : error);
      return null;
    },
  );
  return loaded;
}
