import { createHash, randomUUID } from 'node:crypto';

/** A conversation, message or request id. */
export const newId = (): string => randomUUID();
/** 64 hexadecimal characters, for what must not be guessed: grants and one session's life. */
export const newEpoch = (): string => (randomUUID() + randomUUID()).replaceAll('-', '');
/** An id that may be part of a file name. Everything that turns an id into a path checks it first. */
export const validId = (id: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(id);
/** SHA-256 in hexadecimal: how a file's content is recognised later. */
export const revision = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
