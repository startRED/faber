// The PC's one build budget: a make-style jobserver every Cargo and rustc a check starts takes its tokens from, so several
// agents building at once share about half the processor instead of each taking all of it. It is one kernel object, held only
// while a check, an app or an agent's CLI runs.
import { availableParallelism } from 'node:os';
import { type NativeChild, openBuildBudget, type SpawnOptions } from '../../native/index.ts';

/** The same for Faber's own lanes and the app, so every build on the PC shares one budget. */
const NAME = 'faber-build-jobs';

/** The shared tokens: half the logical processors less two, at least one (each Cargo keeps one more of its own, so a build
 * alone keeps its speed). A configured positive number wins, at most 256. */
export function budgetTokens(logical: number, configured?: string): number {
  const said = configured?.trim() ?? '';
  const set = /^\+?[0-9]+$/.test(said) ? Number(said) : 0;
  return set > 0 && set <= 0x7fff_ffff ? Math.min(set, 256) : Math.max(Math.floor(logical / 2) - 2, 1);
}

/** Never where a child already has a jobserver (it runs under make or another Cargo), and never on CI, whose machine is the
 * job's alone. */
export const wantsBudget = (env: Readonly<Record<string, string | undefined>>): boolean =>
  env.CARGO_MAKEFLAGS === undefined && env.MAKEFLAGS === undefined && env.CI !== 'true';

let holders = 0;
let held: { close(): void } | undefined;
/** Holds the budget for one program: what its environment gets and what lets it go. Nothing on other systems, or where Windows
 * refuses it: builds then keep Cargo's own job count. */
export function holdBudget(): { env: Record<string, string>; release(): void } {
  const none = { env: {}, release: () => {} };
  if (process.platform !== 'win32' || !wantsBudget(process.env)) return none;
  try {
    held ??= openBuildBudget(NAME, budgetTokens(availableParallelism(), process.env.FABER_BUILD_BUDGET));
  } catch {
    return none;
  }
  holders++;
  let mine = true;
  return {
    // Only Cargo's own variable: `MAKEFLAGS` would make a plain `make` parallel.
    env: { CARGO_MAKEFLAGS: `-j --jobserver-auth=${NAME}` },
    release() {
      if (!mine) return;
      mine = false;
      if (--holders > 0) return;
      held?.close();
      held = undefined;
    },
  };
}

type Spawn = (options: SpawnOptions) => Promise<NativeChild>;
/** Starts an agent's program on the budget, held until it ends: every build it runs shares the PC with the others. */
export const onBudget = (spawn: Spawn, hold = holdBudget): Spawn => async (options) => {
  const { env, release } = hold();
  try {
    const child = await spawn({ ...options, env: { ...env, ...options.env } });
    void child.exited.then(release, release);
    return child;
  } catch (e) {
    release();
    throw e;
  }
};
