// A project copy's declared app command and the confirmation kept on its project.
import { createHash } from 'node:crypto';
import { lstat, open, realpath, stat } from 'node:fs/promises';
import { isUtf8 } from 'node:buffer';
import { packageScripts } from '../../core/map.ts';
import { missing } from '../../lib/files.ts';
import { asText, field } from '../../lib/json.ts';
import { isBlank } from '../../lib/text.ts';
import { valueText } from '../../shared/codec/json.ts';
import type { Project } from '../../shared/model.ts';
import { join } from '../../store/permissions/path.ts';
import { pathWithin } from './git.ts';

const MAX_FILE = 256 * 1024;
const CONFIGS = ['.npmrc', '.yarnrc', '.yarnrc.yml', 'bunfig.toml', 'pnpm-workspace.yaml'];
const LOCKS = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']] as const;

export interface Declaration {
  readonly manager: 'npm' | 'pnpm' | 'yarn' | 'bun';
  readonly script: 'dev' | 'start' | 'serve';
  /** The script and those the package manager runs around it, each with its line. */
  readonly scripts: readonly (readonly [name: string, line: string])[];
}
export const commandOf = ({ manager, script }: Declaration): string => `${manager} run ${script}`;

const isFile = (path: string): Promise<boolean> => stat(path).then((own) => own.isFile(), () => false);
/** The file's bytes, or null when it holds more than a declaration may. */
async function bounded(path: string): Promise<Buffer | null> {
  const file = await open(path, 'r');
  try {
    const bytes = Buffer.allocUnsafe(MAX_FILE + 1);
    let size = 0;
    for (;;) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size, null);
      size += bytesRead;
      if (size > MAX_FILE) return null;
      if (bytesRead === 0) return bytes.subarray(0, size);
    }
  } finally {
    await file.close();
  }
}

/** What the person confirms: the command, its scripts and the package manager's settings beside them. Throws when a setting
 * cannot be read, is too large or leads out of the project's folder. */
export async function stampOf({ manager, script, scripts }: Declaration, folder: string): Promise<string> {
  const digest = createHash('sha256').update(valueText([manager, script, scripts]));
  for (const name of CONFIGS) {
    let path = join(folder, name);
    digest.update(name);
    try {
      if ((await lstat(path)).isSymbolicLink()) path = await realpath(path);
    } catch (e) {
      if (!missing(e)) throw e;
      digest.update(Uint8Array.of(0));
      continue;
    }
    if (!pathWithin(path, folder) || !(await isFile(path))) throw new Error('app config must be a file in the project folder');
    const bytes = await bounded(path);
    if (bytes === null) throw new Error('app config is too large');
    digest.update(Uint8Array.of(1)).update(createHash('sha256').update(bytes).digest());
  }
  return digest.digest('hex');
}

/** What the screen sends back when the person confirms: this declaration, in this folder. */
export const seen = (stamp: string, folder: string): string => createHash('sha256').update(stamp).update(folder).digest('hex');
export const confirmed = (project: Project, stamp: string): boolean => field(project, 'runApp') === stamp;
export const confirm = (project: Project, stamp: string): Project => ({ ...project, runApp: stamp }) as Project;

/** The command that starts the project's app, from its `package.json`; null when it declares none. */
export async function declared(folder: string): Promise<Declaration | null> {
  const path = join(folder, 'package.json');
  if (!(await isFile(path))) return null;
  const bytes = await bounded(path).catch(() => null);
  const scripts = bytes && isUtf8(bytes) ? packageScripts(bytes.toString()) : null;
  if (!scripts) return null;
  const body = (key: string): string | null => {
    const line = asText(field(scripts, key));
    return line === null || isBlank(line) ? null : line;
  };
  const script = (['dev', 'start', 'serve'] as const).find((name) => body(name) !== null);
  if (script === undefined) return null;
  let manager: Declaration['manager'] = 'npm';
  for (const [lock, name] of LOCKS) {
    if (await isFile(join(folder, lock))) {
      manager = name;
      break;
    }
  }
  // The package manager can also run lifecycle scripts around the selected script.
  const around = [`pre${script}`, script, `post${script}`].flatMap((name) => {
    const line = body(name);
    return line === null ? [] : [[name, line] as const];
  });
  return { manager, script, scripts: around };
}
