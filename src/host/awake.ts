// When the PC should stay awake: while a turn runs, if the setting is on. This is only the policy; asking the system is the
// shell's. The display is never kept awake.

export interface AwakePolicy {
  setEnabled(enabled: boolean): void;
  /** The runs going on now, which replace the ones counted so far: a run that vanished stops counting. */
  syncRuns(runs: Iterable<string>): void;
  /** The program is closing: nothing keeps the PC awake again, however late an event or a setting arrives. */
  shutdown(): void;
  wanted(): boolean;
}

export function awakePolicy(enabled: boolean): AwakePolicy {
  let stopped = false;
  let runs = new Set<string>();
  return {
    setEnabled: (on) => void (enabled = on),
    syncRuns: (now) => void (runs = new Set(now)),
    shutdown() {
      stopped = true;
      runs.clear();
    },
    wanted: () => !stopped && enabled && runs.size > 0,
  };
}

/** Keeps the system's answer in step with the policy: asks only when it changes, and asks again after a refusal. */
export function keepInStep(policy: AwakePolicy, ask: (awake: boolean) => void): AwakePolicy {
  let awake = false;
  const apply = () => {
    if (policy.wanted() === awake) return;
    try {
      ask(!awake);
      awake = !awake;
    } catch (error) {
      console.error('faber: the system power request failed:', error);
    }
  };
  return {
    setEnabled: (on) => (policy.setEnabled(on), apply()),
    syncRuns: (runs) => (policy.syncRuns(runs), apply()),
    shutdown: () => (policy.shutdown(), apply()),
    wanted: policy.wanted,
  };
}
