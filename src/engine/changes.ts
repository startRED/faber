// What a turn changed in the person's files, and taking it back: a baseline before each turn (`rewind.ts`), and the commands
// that restore (`rewind/commands.ts`).
import type { ModuleFactory } from '../contract/ports.ts';
import { rewinding } from './rewind.ts';
import { rewindCommands } from './rewind/commands.ts';
import type { OpenHistory } from './rewind/history.ts';

/** `open`: a test puts its own history in the place of the thread. */
export const changesWith = (open?: OpenHistory): ModuleFactory<'changes'> => (s) => {
  const rewind = rewinding(s, open);
  const { handlers, recover } = rewindCommands(s, rewind.rewinding);
  return { port: rewind.port, handlers, start: () => rewind.start(recover), stop: rewind.stop };
};
export const changes: ModuleFactory<'changes'> = changesWith();
