// The checks of one request, as the rest of Faber asks them. An AI chooses how long a request is, and judging a megabyte takes
// seconds: a short one is judged at once, any other in a thread of its own, so that nothing else in Faber waits.
import { type Workers, workers } from '../../lib/workers.ts';
import { GIT_VARIABLES, HEAVY } from './git_places.ts';
import { moves } from './moves.ts';
import * as names from './names.ts';
import { type Var, SIGN_IN_VARIABLES, environment } from './places.ts';
import { type Permissions, type StoreRoots, connectStoreRoots, openRoots } from './ports.ts';

/** As the engine's own limit: no model writes that much in one call. */
const LONGEST = 4_000_000;
/** The characters a check reads, counted only until they are over `most`. */
function size(input: unknown, most: number, contents: boolean): number {
  let count = 0;
  const waiting = [input];
  while (count <= most && waiting.length) {
    const value = waiting.pop();
    // Each may be a path the disk is asked about.
    count += 20;
    if (typeof value === 'string') count += value.length;
    else if (typeof value === 'object' && value !== null) {
      for (const [name, inner] of Object.entries(value)) {
        count += name.length;
        if (contents || !names.CONTENTS.includes(name)) waiting.push(inner);
      }
    }
  }
  return count;
}

/** What a check needs of this process, in a form that crosses to a thread. */
interface Place {
  cwd: string | null;
  variables: Record<string, string | null>;
  roots: Record<keyof StoreRoots, readonly string[]> | null;
}
interface Asked {
  namesProtected: [tool: string, input: unknown, paths: readonly string[]];
  deniesDataWrite: [mode: Permissions, tool: string, input: unknown];
  touchesCredentials: [input: unknown];
  touchesSignIn: [input: unknown, tool: string];
}
export type Check = keyof Asked;
/** The characters judged at once, some ten milliseconds of work at worst: every check asks the disk about the paths. */
const SHORT = 1_000;
/** The files looked up at once: the disk is asked about each folder on the way to one, about a millisecond in all. */
const AT_ONCE = 5;
/** The moves of a command (`cd a`) followed at once. */
const MOVED_AT_ONCE = 2;
let last: Promise<unknown> = Promise.resolve();
/** Each look on the main loop in a turn of its own, one after another: a request has five, and many may come together. */
function inTurn<T>(look: () => T): Promise<T> {
  const mine = last.then(() => new Promise<void>((done) => void setImmediate(done))).then(look);
  last = mine.catch(() => {});
  return mine;
}
export type Question = { [C in Check]: { check: C; asked: Asked[C]; place: Place } }[Check];

function judged({ check, asked, place }: Question): boolean {
  const { cwd } = place;
  const read: Var = (name) => place.variables[name] ?? null;
  switch (check) {
    case 'namesProtected':
      return names.namesProtected(asked[0], asked[1], cwd, asked[2]);
    case 'deniesDataWrite':
      return names.deniesDataWrite(asked[0], asked[1], asked[2], cwd);
    case 'touchesCredentials':
      return names.touchesCredentials(asked[0], cwd, read);
    case 'touchesSignIn':
      return names.touchesSignIn(asked[0], cwd, read, asked[1]);
  }
}
/** The job of the thread, which knows no Store of its own. */
export function judgeRequest(question: Question): boolean {
  const { roots } = question.place;
  connectStoreRoots(roots && { dataRoots: () => roots.dataRoots, profileDataRoots: () => roots.profileDataRoots, externalDataRoots: () => roots.externalDataRoots });
  return judged(question);
}

let thread: Workers | null = null;
/** Every check answers true for what must be refused, and so does a request nobody could read whole. */
async function ask(input: unknown, question: Question): Promise<boolean> {
  // Only the check of credentials reads what a request writes.
  const long = size(input, LONGEST, question.check === 'touchesCredentials');
  if (long > LONGEST) return true;
  // A command is read again from each folder it moves to, and each move counts from all of those before it.
  const moved = long <= SHORT ? moves(input) : [];
  if (long * (1 + moved.flat().length) <= SHORT && moved.every((line) => line.length <= MOVED_AT_ONCE) && names.pathTexts(input, false).length <= AT_ONCE) return inTurn(() => judged(question));
  thread ??= workers();
  return thread.run('judgeRequest', question);
}
function placeOf(cwd: string | null, read?: Var): Place {
  const open = openRoots();
  return {
    cwd,
    variables: read ? Object.fromEntries(SIGN_IN_VARIABLES.map((name) => [name, read(name)])) : {},
    roots: open && { dataRoots: open.dataRoots(), profileDataRoots: open.profileDataRoots(), externalDataRoots: open.externalDataRoots() },
  };
}

/** `names.namesProtected`, without holding the main loop. */
export const namesProtected = (tool: string, input: unknown, cwd: string | null, paths: readonly string[]): Promise<boolean> =>
  paths.length === 0 ? Promise.resolve(false) : ask(input, { check: 'namesProtected', asked: [tool, input, paths], place: placeOf(cwd) });
/** `names.deniesDataWrite`, without holding the main loop. */
export const deniesDataWrite = (mode: Permissions, tool: string, input: unknown, cwd: string | null): Promise<boolean> =>
  // Full access only looks for the names of Faber's records.
  mode === 'dontAsk' ? new Promise((done) => done(names.deniesDataWrite(mode, tool, input, cwd))) : ask(input, { check: 'deniesDataWrite', asked: [mode, tool, input], place: placeOf(cwd) });
/** `names.touchesCredentials`, without holding the main loop. */
export const touchesCredentials = (input: unknown, cwd: string | null, read: Var): Promise<boolean> =>
  ask(input, { check: 'touchesCredentials', asked: [input], place: placeOf(cwd, read) });
/** `names.touchesSignIn`, without holding the main loop. */
export const touchesSignIn = (input: unknown, cwd: string | null, read: Var, tool: string = ''): Promise<boolean> =>
  ask(input, { check: 'touchesSignIn', asked: [input, tool], place: placeOf(cwd, read) });
/** `names.landing`, without holding the main loop. */
export const landing = async (paths: readonly string[], cwd: string | null, edits: boolean): Promise<names.Landing> => {
  // What git runs is looked up around each file.
  if (paths.length <= (edits ? 1 : AT_ONCE) && size(paths, SHORT, true) <= SHORT) {
    const found = await inTurn(() => names.landing(paths, cwd, edits, undefined, true)).catch((error: unknown) => {
      if (error !== HEAVY) throw error;
      return null;
    });
    if (found) return found;
  }
  thread ??= workers();
  return thread.run('landing', paths, cwd, edits, Object.fromEntries(GIT_VARIABLES.map((name) => [name, environment(name)])));
};
/** `names.landings`, without holding the main loop. */
export const landings = async (asked: readonly (readonly string[])[], cwd: string | null): Promise<string[]> => {
  if (asked.flat().length <= AT_ONCE && size(asked, SHORT, true) <= SHORT) return inTurn(() => names.landings(asked, cwd));
  thread ??= workers();
  return thread.run('landings', asked, cwd);
};
