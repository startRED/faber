// The folders of the Stores open in this process, which the permission checks keep every agent out of. One list for the whole
// process on purpose: a check must know of every Store, whoever opened it.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { connectStoreRoots } from './permissions/ports.ts';

const profiles = new Set<{ readonly path: string }>();
const external = new Set<{ readonly path: string }>();
const paths = (of: ReadonlySet<{ readonly path: string }>): string[] => [...of].map((root) => root.path);

const protect = (of: Set<{ readonly path: string }>, path: string): (() => void) => {
  const root = { path };
  of.add(root);
  connectStoreRoots({ profileDataRoots: () => paths(profiles), externalDataRoots: () => paths(external), dataRoots: () => [...paths(profiles), ...paths(external)] });
  return () => void of.delete(root);
};

/** Protects a data folder until the answer is called. */
export const protectDataFolder = (dataDir: string): (() => void) => {
  let real = resolve(dataDir);
  try {
    real = realpathSync.native(real);
  } catch {
    // Not there yet, or cannot be asked: its own name still counts.
  }
  return protect(profiles, real);
};
/** Protects storage moved to another drive by the names recorded, even while that drive is detached. */
export const protectExternalStorage = (path: string): (() => void) => protect(external, path);
