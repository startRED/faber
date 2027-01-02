// Room for the tests and builds an agent starts in its own shell. With memory free every one starts at once: several together
// end sooner than one after the other. When the PC is almost out of memory they start one by one, or wait a little, so that a
// burst of agents neither pushes the PC into paging nor takes the memory a local model works in. Nothing is held for long.
import { endsByItself, segments } from '../../core/nudge.ts';
import type { Clock } from '../../lib/clock.ts';
import { type Free, freeMemory, RESERVE } from './admit.ts';

/** From here up, no command waits. */
const PLENTY = 2 * RESERVE;
/** With less than that, how far apart two starts are: the free memory shows what the first one takes. */
const APART = 3000;
const LOOK = 1000;
/** How long a command waits for memory. Those that waited together then start `APART` too, all of them before `LAST`. */
export const LONGEST = 45_000;
/** Under the minute the CLI gives a hook. */
const LAST = 56_000;
/** Test runs and builds that `endsByItself` does not count as proof of the work: the words of one command, from its program. */
const MORE = /^(?:\w+=\S* )*(?:(?:npx|pnpx|bunx|(?:npm|pnpm|yarn) exec|pnpm|yarn) )?(?:-\S+ )*(?:vitest|jest|playwright test|vite build|next build|(?:npm|pnpm|yarn|bun) run (?:proof|dist|test:\S+|build:\S+))(?: |$)/;
const heavy = (line: string): boolean => endsByItself(line) || (segments(line)?.some((words) => MORE.test(words.join(' '))) ?? false);

/** Ends when `command` may start. */
export type Room = (command: string) => Promise<void>;

export const room = (clock: Clock, free: Free = freeMemory): Room => {
  let last = -Infinity;
  const fits = (waited: number): boolean => {
    const now = free();
    return now === undefined || now >= PLENTY || waited >= LAST || ((now >= RESERVE || waited >= LONGEST) && clock.steady() - last >= APART);
  };
  return async (command) => {
    if (!heavy(command)) return;
    const began = clock.steady();
    while (!fits(clock.steady() - began)) await new Promise<void>((go) => void clock.after(LOOK, go));
    last = clock.steady();
  };
};
