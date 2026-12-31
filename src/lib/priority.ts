// Who waits when every core is busy. Windows gives a program Faber starts the priority Faber has, so without this the tests
// and builds of an agent stood in line with the window: opening anything new took 7.6 s beside 20 busy processes, and 0.2 to
// 0.5 s with them below normal (16 cores, 2026-12-31).
import { constants, getPriority, setPriority } from 'node:os';

/** Puts a process below normal priority; one that chose a lower place keeps it. One that has ended is no error. */
export const lower = (pid: number): void => {
  try {
    const { PRIORITY_BELOW_NORMAL: place } = constants.priority;
    if (getPriority(pid) < place) setPriority(pid, place);
  } catch {
    // It ended meanwhile.
  }
};

/** Faber opened by a program that ran below normal, such as a build or an agent, would keep that place through every restart. */
export const ownPlace = (): void => {
  if (process.platform !== 'win32') return;
  try {
    if (getPriority() > constants.priority.PRIORITY_NORMAL) setPriority(constants.priority.PRIORITY_NORMAL);
  } catch {
    // Windows refused: Faber runs as it was started.
  }
};
