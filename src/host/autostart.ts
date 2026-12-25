// Start with the system (opt-in): the arguments a start at login carries, and what the setting's switch shows. Registering
// Faber with the system is the shell's own call. Faber started this way begins in the tray, with no window.

/** The argument the system start passes, so Faber knows to begin in the tray. */
export const AUTOSTART_FLAG = '--autostart';

/** A start at login makes no window; any other start does. */
export function createsWindow(args: readonly string[]): boolean {
  return !args.includes(AUTOSTART_FLAG);
}

export interface AutostartKeeper {
  registered(): Promise<boolean>;
  set(on: boolean): Promise<void>;
}

/** Tests and sandbox runs: never touches the system. */
export function fakeAutostart(registered = false): AutostartKeeper {
  return {
    registered: async () => registered,
    set: async (on) => {
      registered = on;
    },
  };
}

/** How long what was asked ahead stands: the opening of a window, whose screen asks three times. */
const AHEAD_MS = 10_000;

/** The same keeper with the first question asked before anybody needs the answer: Windows takes a tenth of a second for it, and
 * a new screen shows nothing until it has everything. */
export function askedAhead(keeper: AutostartKeeper, now: () => number = () => performance.now()): AutostartKeeper & { ahead(): void; ready(): void } {
  let early: { answer: Promise<boolean>; at: number } | null = null;
  return {
    ahead() {
      early = { answer: keeper.registered(), at: now() };
      // Whoever asks hears of it.
      early.answer.catch(() => {});
    },
    ready() {
      early = null;
    },
    async registered() {
      if (early && now() - early.at < AHEAD_MS) return early.answer;
      return keeper.registered();
    },
    set(on) {
      early = null;
      return keeper.set(on);
    },
  };
}

/** What the switch shows: whether the system will really start Faber. The registration can go without Faber (a cleanup
 * tool), and the setting alone would then still say on. One that cannot be read leaves the setting as saved. */
export async function shownAutostart(keeper: AutostartKeeper, saved: boolean): Promise<boolean> {
  return keeper.registered().catch(() => saved);
}

/** Changes the registration and the settings together: a registration that fails stores nothing, and settings that fail
 * put the registration back. `enabled` is absent when the change does not carry the switch. */
export async function saveAutostart<T>(keeper: AutostartKeeper, enabled: boolean | undefined, persist: () => T | Promise<T>): Promise<T> {
  if (enabled === undefined) return persist();
  const failed = (error: unknown): never => {
    console.error('faber: autostart registration failed:', error);
    throw new Error('error.settings.autostartFailed');
  };
  const before = await keeper.registered().catch(failed);
  await keeper.set(enabled).catch(failed);
  try {
    return await persist();
  } catch (error) {
    await keeper.set(before).catch(failed);
    throw error;
  }
}
