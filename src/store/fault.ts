// The four ways a file of Faber's own can fail (`Fault` of the first engine), as the errors the screen translates.
import { DecodeError } from '../shared/codec/codec.ts';
import { Fail } from '../shared/failure.ts';
import { type FaultKey, missing } from '../lib/files.ts';

export const fault = (kind: 'full' | 'write' | 'read' | 'corrupt', detail?: string): Fail => new Fail(`error.store.${kind}` satisfies FaultKey, detail);
export const isFault = (error: unknown, kind: 'full' | 'write' | 'read' | 'corrupt'): boolean => error instanceof Fail && error.key === `error.store.${kind}`;

/** What a file that was read but is not what it should be throws while it is taken apart. */
const damaged = (error: unknown): boolean => error instanceof SyntaxError || error instanceof DecodeError || error instanceof TypeError;
export const readFault = (error: unknown): unknown => {
  if (error instanceof Fail) return error;
  return fault(damaged(error) ? 'corrupt' : 'read');
};

/** The answer, or undefined for a file that is not there. */
export const unlessMissing = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch (e) {
    if (missing(e)) return undefined;
    throw e;
  }
};

const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** The text of a file, whose every byte must be UTF-8. Throws a `TypeError` otherwise. */
export const utf8 = (bytes: Uint8Array): string => strict.decode(bytes);

/** A conversation id that may become a file name. Ids are UUIDs; anything else could point outside the folder. */
export const plainId = (id: string): boolean => /^[A-Za-z0-9-]+$/.test(id);
