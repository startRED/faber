// Node on this computer, which starts the catalog's npm servers.
import { isAbsolute } from 'node:path';
import { findCliSoon, remembered } from '../../store/cli.ts';

/** Node by its whole path, when there is one. */
export type FindNode = () => string | undefined | Promise<string | undefined>;
export const nodeOnPath: FindNode = remembered(async () => {
  const command = (await findCliSoon('node'))?.command;
  return command !== undefined && isAbsolute(command) ? command : undefined;
});
