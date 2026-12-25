// What all clients of the channel share, so that no number of connections takes more of the engine than one.

/** Commands under way for all clients, those included whose client left: nothing here can end one. */
export const MAX_UNDER_WAY = 32;
/** And for one caller, over all its connections: the person, one conversation's AI, or the programs of an AI with no name. */
export const MAX_OF_CALLER = 8;
/** Characters of events kept for all slow readers together, and what each may keep whatever the others hold. */
const EVENT_CHARS_KEPT = 16 * 1024 * 1024;
const EVENT_CHARS_EACH = 1024 * 1024;

/** What to do the moment a client leaves. */
export type Leaving = Set<() => void>;
/** Gives a place back. Saying it twice changes nothing. */
export type GiveBack = () => void;

/** Places for `all`, and for `each` name, given in the order they are asked for; a name that is full lets the others pass. */
export const placesFor = (all: number, each: number) => {
  const asking = new Set<{ readonly name: string; readonly start: () => void }>();
  const taken = new Map<string, number>();
  let total = 0;
  const fits = (name: string): boolean => total < all && (taken.get(name) ?? 0) < each;
  const add = (name: string, by: 1 | -1): void => {
    total += by;
    const now = (taken.get(name) ?? 0) + by;
    if (now > 0) taken.set(name, now);
    else taken.delete(name);
  };
  const hold = (name: string): GiveBack => {
    add(name, 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      add(name, -1);
      // One place came free, so at most one starts.
      for (const next of asking) if (fits(next.name)) return next.start();
    };
  };
  return {
    /** A place, or undefined when the client left before one came free. */
    take(name: string, leaving: Leaving): Promise<GiveBack | undefined> {
      if (fits(name)) return Promise.resolve(hold(name));
      return new Promise((given) => {
        const over = (): void => {
          asking.delete(next);
          leaving.delete(drop);
        };
        const drop = (): void => (over(), given(undefined));
        const next = { name, start: (): void => (over(), given(hold(name))) };
        asking.add(next);
        leaving.add(drop);
      });
    },
  };
};
export type Places = ReturnType<typeof placesFor>;

export interface Room {
  /** Waits for a round of the loop in which no other request is read or started, so a click waits for one of them at most. */
  round(): Promise<void>;
  readonly commands: Places;
  /** Whether a connection that keeps `mine` characters of events may keep one more. */
  mayKeep(mine: number): boolean;
  kept(chars: number): void;
}
export const roomFor = (): Room => {
  let events = 0;
  let last = Promise.resolve();
  return {
    round: () => (last = last.then(() => new Promise((next) => void setImmediate(next)))),
    commands: placesFor(MAX_UNDER_WAY, MAX_OF_CALLER),
    mayKeep: (mine) => mine < EVENT_CHARS_EACH || events < EVENT_CHARS_KEPT,
    kept: (chars) => void (events += chars),
  };
};
