// What the Antigravity driver needs of this computer and of the rest of Faber.
import { fileURLToPath } from 'node:url';
import { cliBinary } from '../core/proc.ts';
import type { DriverParts } from '../drivers/index.ts';
import { foundBy, home } from '../projects/project_settings.ts';

type AntigravityParts = NonNullable<DriverParts['gemini']>;

/**
 * How agy starts Faber's own program as the tool server of one conversation: the command line, which only joins its streams
 * to this engine (src/drivers/agy/stdio.ts). An installed Faber has it as a program of its own, so nothing here opens a
 * window or holds the app's archive. From the sources the program that runs this engine runs it, as plain Node.
 */
export const toolServer = (shipped = cliBinary(), program = process.execPath, electron = process.versions.electron !== undefined): NonNullable<AntigravityParts['toolServer']> => {
  if (shipped !== undefined) return { command: shipped };
  return { command: program, args: [fileURLToPath(new URL('../cli/main.ts', import.meta.url))], ...(electron && { env: { ELECTRON_RUN_AS_NODE: '1' } }) };
};

export const antigravityParts = (): AntigravityParts => {
  const person = home();
  return {
    ...(person !== undefined && { home: person }),
    toolServer: toolServer(),
    bringsOwnConfig: async (folder) => (await foundBy('gemini', folder, person)).size > 0,
  };
};
