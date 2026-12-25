// How long each part of a start took, for `startup.log`: the process that starts the engine calls `begin` first, each part
// calls `mark` when it ends, and `line` gives them as `name=12ms`. Without `begin` (tests, other hosts) nothing is kept.

/** More than any start has; a mark past it is dropped, so a part called again and again never grows the list. */
const MAX_MARKS = 48;

export interface Startup {
  /** The start begins now. */
  begin(): void;
  /** `stage` ended now. */
  mark(stage: string): void;
  /** The marks so far, `name=12ms` each, in the order they ended; they are forgotten, so the next line has only newer ones. */
  line(): string;
}

/** `now` is a steady clock in milliseconds. */
export function startup(now: () => number = () => performance.now()): Startup {
  let begun: number | null = null;
  let marks: string[] = [];
  return {
    begin: () => {
      begun ??= now();
    },
    mark: (stage) => {
      if (begun !== null && marks.length < MAX_MARKS) marks.push(`${stage}=${Math.floor(now() - begun)}ms`);
    },
    line: () => {
      const joined = marks.join(' ');
      marks = [];
      return joined;
    },
  };
}
