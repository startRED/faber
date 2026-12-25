// What the checks take from the open Stores: where their folders are.

export interface StoreRoots {
  /** Every open Store's folder and the places its links lead to, as `Store::data_roots`. */
  dataRoots(): readonly string[];
  /** The profiles' own folders, as `Store::profile_data_roots`. */
  profileDataRoots(): readonly string[];
  /** The Stores moved to another drive, as `Store::external_data_roots`. */
  externalDataRoots(): readonly string[];
}

let connected: StoreRoots | null = null;
/** Tells the checks where the Stores are. Until then every check that needs to know throws: "no Store" would let writes in. */
export function connectStoreRoots(roots: StoreRoots | null): StoreRoots | null {
  const before = connected;
  connected = roots;
  return before;
}
/** The Stores if they are known, for a check that hands them on. */
export const openRoots = (): StoreRoots | null => connected;
export function storeRoots(): StoreRoots {
  if (!connected) throw new Error('the permission checks do not know where the Stores are');
  return connected;
}

export const CHOICE_FILE = 'Faber-storage.json';
export const LOCAL_MODELS_FILE = 'local-models.json';

/** The shared `PermissionMode`, and `isolated`, which only the engine uses. */
export type Permissions = 'ask' | 'acceptEdits' | 'plan' | 'auto' | 'dontAsk' | 'isolated';
/** `Permissions::guarded`. */
export const guarded = (mode: Permissions): boolean => mode !== 'dontAsk' && mode !== 'isolated';
