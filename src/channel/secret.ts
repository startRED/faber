// The channel's secret, new on every run of Faber, and the tokens that name the conversation an AI works in.
//
// The running Faber writes 32 random bytes as hex to `<data>/channel/secret`, a file only the signed-in user can read, and
// every client must say them in its `hello`. The pipe already admits only that user; the secret adds that a client can read
// Faber's own data folder in this run, so a process that only finds the channel's name (a sandboxed one, a page in a browser)
// gets nothing, and a secret copied yesterday opens nothing today.
//
// An AI's token holds 256 random bits, independent of the conversation and of the secret, and a tag. Which conversation it
// names is known only here, in memory. Any program of the same user may copy a live token from another process; the rules of
// who may do what keep a well-meant AI on its own work, and are no wall against a program of the person's that sets out to
// break them.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { retryBusy } from '../lib/files.ts';
import { writeUserOnly } from '../native/index.ts';
import { secretFile } from './place.ts';

/** One session of an AI, for as long as its token holds. */
export interface AgentSession {
  readonly conversation: string;
  /** Aborted when the token is revoked. */
  readonly revoked: AbortSignal;
}
export interface Secret {
  readonly hex: string;
  /** Whether a client said this secret. */
  saidBy(said: string): boolean;
  /** A new token for an AI that works in `conversation`. */
  token(conversation: string): string;
  /** The session of a token that still holds. */
  sessionOf(token: string): AgentSession | undefined;
  /** Whether this run made the token, also when it no longer holds. */
  made(token: string): boolean;
  /** Ends exactly this session's token, also for connections already open. The conversation's next session has another. */
  revoke(token: string): void;
}

/** Equal bytes, compared without stopping at the first difference. */
const same = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b);
/** The bytes of unpadded base64url, or undefined for any other text. */
const fromBase64 = (text: string): Buffer | undefined => {
  const bytes = Buffer.from(text, 'base64url');
  return bytes.toString('base64url') === text ? bytes : undefined;
};

/** `bytes` is given only by a test. */
export const freshSecret = (bytes: Buffer = randomBytes(32)): Secret => {
  const sessions = new Map<string, { readonly session: AgentSession; readonly end: AbortController }>();
  /** The label is there so that the tag means nothing else. */
  const tag = (payload: string): Buffer => createHmac('sha256', bytes).update('faber agent\0').update(payload).digest();
  /** The live token equal to `said`, looked for in a time that does not say how close it came. */
  const live = (said: string): string | undefined => {
    const text = Buffer.from(said);
    let found: string | undefined;
    for (const token of sessions.keys()) if (same(Buffer.from(token), text)) found = token;
    return found;
  };
  return {
    hex: bytes.toString('hex'),
    saidBy(said) {
      const text = said.trim();
      return /^[0-9a-f]{64}$/i.test(text) && same(bytes, Buffer.from(text, 'hex'));
    },
    token(conversation) {
      const payload = randomBytes(32).toString('base64url');
      const token = `fa1.${payload}.${tag(payload).toString('base64url')}`;
      const end = new AbortController();
      sessions.set(token, { session: { conversation, revoked: end.signal }, end });
      return token;
    },
    sessionOf(said) {
      const token = live(said);
      return token === undefined ? undefined : sessions.get(token)?.session;
    },
    made(said) {
      const [version, payload, given, ...more] = said.trim().split('.');
      if (version !== 'fa1' || payload === undefined || given === undefined || more.length > 0) return false;
      const bits = fromBase64(given);
      return fromBase64(payload)?.length === 32 && bits !== undefined && same(bits, tag(payload));
    },
    revoke(said) {
      const token = live(said);
      if (token === undefined) return;
      const { end } = sessions.get(token)!;
      // Out of the list first: whoever hears of the end already finds it gone.
      sessions.delete(token);
      end.abort();
    },
  };
};

/**
 * Puts the secret where clients read it, in the place of the last run's: whole and renamed into place, so a client never reads
 * half of one. Only the signed-in user is on the file's access list.
 */
export const writeSecret = async (data: string, { hex }: Secret): Promise<void> => {
  const file = secretFile(data);
  await mkdir(dirname(file), { recursive: true });
  const part = `${file}.${process.pid}.part`;
  await rm(part, { force: true });
  try {
    await writeUserOnly(part, Buffer.from(hex));
    // A command line that waits for this start reads the old one again and again, and Windows moves nothing over an open file.
    await retryBusy(() => rename(part, file));
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
};
