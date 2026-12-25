// The ledger of passed checks: one that passed on exactly the same content, command, tools and variables is not run again,
// whichever copy or agent asks, and across restarts. One small file per pass, the newest kept. A pass that cannot be written
// or read only costs a later run.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { missing } from '../../lib/files.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { join } from '../../store/permissions/path.ts';

/** What a check's result depends on. */
export interface Proof {
  /** The content's own hash. */
  readonly content: string;
  readonly command: string;
  /** What names the compiler and tools. */
  readonly toolchain: string;
  /** The variables that change the result, any order. */
  readonly variables: readonly (readonly [name: string, value: string])[];
}

/** The same for the same proof from any copy or agent, and different when any part differs: each field goes with its length,
 * so two cannot run into each other. */
export function proofKey({ content, command, toolchain, variables }: Proof): string {
  const digest = createHash('sha256');
  const put = (text: string): void => {
    const bytes = Buffer.from(text);
    const size = Buffer.alloc(8);
    size.writeBigUInt64LE(BigInt(bytes.length));
    digest.update(size).update(bytes);
  };
  for (const text of ['proof-v1', content, toolchain, command, '--variables--']) put(text);
  for (const pair of [...variables].sort((a, b) => byteOrder(a[0], b[0]) || byteOrder(a[1], b[1]))) pair.forEach(put);
  return digest.digest('hex').slice(0, 40);
}

/** At most this many passes are kept, none older than three days. */
export const KEEP = 300;
export const KEEP_FOR: number = 3 * 24 * 60 * 60 * 1000;

export interface Ledger {
  has(key: string): Promise<boolean>;
  record(key: string): Promise<void>;
  /** Takes back a pass: the same proof failed since. Throws when it could not. */
  forget(key: string): Promise<void>;
  prune(keep: number, keepFor: number): Promise<void>;
}

/** Passes kept only while Faber is open. */
export function memoryLedger(most: number): Ledger {
  const passes = new Set<string>();
  return {
    has: async (key) => passes.has(key),
    async record(key) {
      if (passes.size >= most) passes.clear();
      passes.add(key);
    },
    forget: async (key) => void passes.delete(key),
    prune: async () => {},
  };
}

export function ledger(dir: string, now: () => number = Date.now): Ledger {
  const file = (key: string): string => {
    if (!/^[0-9a-fA-F]{40}$/.test(key)) throw new Error('not a ledger key');
    return join(dir, `${key}.pass`);
  };
  const seconds = (): number => Math.floor(now() / 1000);
  const prune = async (keep: number, keepFor: number): Promise<void> => {
    const passes: { path: string; at: number }[] = [];
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.pass')) continue;
      const path = join(dir, name);
      const own = await stat(path).catch(() => undefined);
      if (own) passes.push({ path, at: own.mtimeMs });
    }
    passes.sort((a, b) => b.at - a.at);
    for (const [i, { path, at }] of passes.entries()) if (i >= keep || at < now() - keepFor) await rm(path, { force: true }).catch(() => {});
  };
  return {
    prune,
    async has(key) {
      const text = await readFile(file(key), 'utf8').catch(() => '');
      const at = /^([0-9]+)\n/.exec(text)?.[1];
      return at !== undefined && seconds() - Number(at) < KEEP_FOR / 1000;
    },
    async record(key) {
      const path = file(key);
      await mkdir(dir, { recursive: true });
      const temporary = join(dir, `${key}.${process.pid}.new`);
      await writeFile(temporary, `${seconds()}\n`);
      await rename(temporary, path);
      await prune(KEEP, KEEP_FOR);
    },
    async forget(key) {
      await rm(file(key)).catch((e: unknown) => {
        if (!missing(e)) throw e;
      });
    },
  };
}
