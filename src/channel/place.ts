// Where the channel of one Faber lives. Each data folder has its own, so a test build with `FABER_DATA_DIR` never answers for
// the installed Faber, and the client finds it from the same folder the app uses.
import { join } from 'node:path';
import { placedData, roamingFolder } from '../lib/place.ts';
import { withoutLast } from '../lib/text.ts';

type Env = Readonly<Record<string, string | undefined>>;

const configFolder = (env: Env, platform: NodeJS.Platform): string | undefined => {
  if (platform === 'darwin') return env.HOME ? join(env.HOME, 'Library', 'Application Support') : undefined;
  return env.XDG_CONFIG_HOME || (env.HOME ? join(env.HOME, '.config') : undefined);
};
/** Faber's data folder: `FABER_DATA_DIR` when set, else where the person put it, the same rule as the app. */
export const dataFolder = (env: Env = process.env, platform = process.platform): string | undefined => {
  if (env.FABER_DATA_DIR !== undefined) return env.FABER_DATA_DIR;
  const config = platform === 'win32' ? roamingFolder(env) : configFolder(env, platform);
  return config && placedData(config);
};

/** FNV-1a of the UTF-8 text: what every Faber, of any build, names its pipe with. */
export const fnv1a = (text: string): bigint => {
  let hash = 0xcbf2_9ce4_8422_2325n;
  for (const byte of Buffer.from(text)) hash = ((hash ^ BigInt(byte)) * 0x0100_0000_01b3n) & 0xffff_ffff_ffff_ffffn;
  return hash;
};
/** The pipe of the Faber that keeps its data in `data`. Windows paths ignore case and either slash. */
export const pipeOf = (data: string): string => {
  const folder = withoutLast(data.replaceAll('/', '\\'), '\\').toLowerCase();
  return `\\\\.\\pipe\\faber-${fnv1a(folder).toString(16).padStart(16, '0')}`;
};

/** The file of the channel's secret inside the data folder (src/channel/secret.ts writes it). */
export const secretFile = (data: string): string => join(data, 'channel', 'secret');
