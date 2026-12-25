/** What the tests read of `native-build.mjs`. */
export function sourceHash(root?: string): string;
export function prebuiltFolder(target?: string): string;
/** Why the committed binary is not the one of these sources, or null. */
export function staleness(folder?: string): string | null;
