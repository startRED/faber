// The signature on every Faber download, checked as the 2.0 updater checked it (minisign, with the version inside the signed
// comment). `latest.json` itself is not signed: a changed one could offer an old, vulnerable Faber under a new number, and
// the signed version is what refuses it.
import { createPublicKey, verify as verifyEd25519, type KeyObject } from 'node:crypto';
import { parseVersion, compareVersions } from './version.ts';

export type SignatureFault = 'encoding' | 'algorithm' | 'key' | 'signature' | 'no-version' | 'version';

export class SignatureError extends Error {
  readonly fault: SignatureFault;
  constructor(fault: SignatureFault) {
    super(`update signature refused: ${fault}`);
    this.fault = fault;
  }
}

export interface PublicKey { id: Buffer; key: KeyObject }
export interface Signature { id: Buffer; signature: Buffer; comment: string; global: Buffer }

const TRUSTED = 'trusted comment: ';
/** An Ed25519 public key as SubjectPublicKeyInfo starts with these bytes; the 32 of the key follow. */
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');

function base64(text: string | undefined, length?: number): Buffer {
  const clean = text?.trim() ?? '';
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) throw new SignatureError('encoding');
  const bytes = Buffer.from(clean, 'base64');
  if (length !== undefined && bytes.length !== length) throw new SignatureError('encoding');
  return bytes;
}

/** Tauri writes both the key and the signature as the base64 of the whole minisign text. */
const lines = (encoded: string): string[] => base64(encoded).toString('utf8').split(/\r?\n/);

/** The key as `tauri.conf.json` had it. */
export function decodePublicKey(encoded: string): PublicKey {
  const bytes = base64(lines(encoded)[1], 42);
  if (!['Ed', 'ED'].includes(bytes.toString('latin1', 0, 2))) throw new SignatureError('algorithm');
  return { id: bytes.subarray(2, 10), key: createPublicKey({ key: Buffer.concat([SPKI, bytes.subarray(10)]), format: 'der', type: 'spki' }) };
}

/** The `signature` of `latest.json`. Only the kind over a hash of the file (`ED`) is taken, the only one Faber's releases
 * ever had: the older kind would need the whole installer in memory. */
export function decodeSignature(encoded: string): Signature {
  const [, first, trusted, second] = lines(encoded);
  const bytes = base64(first, 74);
  if (!trusted?.startsWith(TRUSTED)) throw new SignatureError('encoding');
  if (bytes.toString('latin1', 0, 2) !== 'ED') throw new SignatureError('algorithm');
  return { id: bytes.subarray(2, 10), signature: bytes.subarray(10), comment: trusted.slice(TRUSTED.length), global: base64(second, 64) };
}

/** The `version:` of a signed comment, which holds tab separated `name:value` pairs. */
export function signedVersion(comment: string): string | null {
  return comment.split('\t').find((field) => field.startsWith('version:'))?.slice('version:'.length) ?? null;
}

/** Throws unless `hash` (BLAKE2b-512 of the whole file) was signed by `key` for `version`. The comment is read only once the
 * second signature, which covers it, was checked. */
export function checkRelease(hash: Buffer, signature: Signature, key: PublicKey, version: string): void {
  if (!signature.id.equals(key.id)) throw new SignatureError('key');
  if (!verifyEd25519(null, hash, key.key, signature.signature)) throw new SignatureError('signature');
  const covered = Buffer.concat([signature.signature, Buffer.from(signature.comment, 'utf8')]);
  if (!verifyEd25519(null, covered, key.key, signature.global)) throw new SignatureError('signature');
  const signed = signedVersion(signature.comment);
  if (signed === null) throw new SignatureError('no-version');
  const [a, b] = [parseVersion(signed), parseVersion(version)];
  if (a && b ? compareVersions(a, b) !== 0 : signed !== version) throw new SignatureError('version');
}
