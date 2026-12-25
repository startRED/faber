// The three calls of the updater. The desktop decides when to install; the engine says whether its work allows it.
import type { InstallGate } from '../engine/install_gate.ts';
import { Fail } from '../shared/failure.ts';

export interface InstallCalls {
  /** True when nothing new starts from now on, until `release`. False when work, or another install, refuses it. */
  admit(stopping: boolean): boolean;
  /** Opens again after an install that did not happen. Nothing when none is held. */
  release(): void;
  noteResume(): Promise<void>;
}
export const installCalls = (gate: InstallGate): InstallCalls => {
  let open: (() => void) | undefined;
  return {
    admit(stopping) {
      try {
        // One already held refuses by itself, and keeps what opens it.
        open = stopping ? gate.admitStopping() : gate.admit();
        return true;
      } catch (e) {
        // Anything else is a fault: the updater hears it as one and installs nothing.
        if (e instanceof Fail && e.key === 'error.update.activeOperations') return false;
        throw e;
      }
    },
    release() {
      open?.();
      open = undefined;
    },
    noteResume: () => gate.noteResume(),
  };
};
