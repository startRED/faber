// The project skills the CLI is told to skip (R606). Antigravity reads `.agents/skills` of the folder it works in by itself
// and has no setting for one session; what it has is `exclude` in `config/skills.json` of its profile, read before each turn
// and applied by folder name wherever it looks. Faber runs it with a profile of its own, so the list there is the names every
// open session needs skipped: a name is skipped for all of them while one of them needs it, which errs on the side of not
// loading. A read-only session works in an empty folder and names none.
import { lstat, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { missing, replaceForeign } from '../../lib/files.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { valueTextPretty } from '../../shared/codec/json.ts';
import { isObject, type Json, parse } from '../json.ts';
import { openFolder } from './paths.ts';

/** Held by a session for as long as its process may read the profile; released, its names leave the list. */
export interface Skips {
  release(): Promise<void>;
}
interface Open {
  readonly profile: string;
  readonly names: readonly string[];
}
const LIMIT = 1024 * 1024;
const open = new Set<Open>();
const oneAtATime = keyedMutex();

/** What the file says now; undefined when there is none. Throws when it is no plain file. */
const found = async (file: string): Promise<string | undefined> => {
  try {
    const meta = await lstat(file);
    if (!meta.isFile() || meta.size > LIMIT) throw new Error("the skills list of Antigravity's profile is not a plain file");
    return await readFile(file, 'utf8');
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
};
const write = async (profile: string): Promise<void> => {
  const names = [...new Set([...open].filter((one) => one.profile === profile).flatMap((one) => one.names))].sort();
  const file = join(profile, 'config', 'skills.json');
  const text = await found(file);
  if (text === undefined && names.length === 0) return;
  // Whatever else the file says is kept as it is; only `exclude` is Faber's.
  const said = parse(text ?? '')?.value;
  const { exclude: _, ...rest } = isObject(said) ? said : ({} as Json);
  const list = names.length > 0 ? { ...rest, exclude: names } : rest;
  if (Object.keys(list).length === 0) return rm(file);
  await openFolder(profile, 'config');
  await replaceForeign(file, valueTextPretty(list));
};

/**
 * Registers this session's names and writes the list before its process starts. It throws when the CLI could load a skill
 * that is not in use: the caller does not start it.
 */
export const skip = (profile: string, names: readonly string[]): Promise<Skips> =>
  oneAtATime.run(profile, async () => {
    const mine: Open = { profile, names };
    const release = (): Promise<void> =>
      oneAtATime.run(profile, async () => {
        if (open.delete(mine)) await write(profile).catch(() => {});
      });
    open.add(mine);
    try {
      await write(profile);
    } catch (error) {
      // A session with nothing to skip starts even when a stale list could not be cleared: that only skips more.
      if (names.length > 0) {
        open.delete(mine);
        await write(profile).catch(() => {});
        throw error;
      }
    }
    return { release };
  });
