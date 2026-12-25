// What no file of an npm package may be: native code, which would run without Node's checks, or a script npm would run at the
// install. Faber runs no script of a package, and refuses one that expects it.
import { basename } from 'node:path';
import { asciiLower } from '../../../lib/text.ts';
import { isRecord } from '../../../lib/json.ts';
import { Fail } from '../../../shared/failure.ts';

const LIFECYCLE = ['preinstall', 'install', 'postinstall'];

/** JSON text as `serde_json` takes it: real UTF-8, without a byte order mark. */
export function parsedJson(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
}
/** Throws when the file refuses its whole package. */
export function checkFile(path: string, body: Uint8Array): void {
  const name = asciiLower(basename(path));
  if (name === 'binding.gyp' || name.endsWith('.node')) throw new Fail('error.tools.native');
  if (name !== 'package.json') return;
  let manifest: unknown;
  try {
    manifest = parsedJson(body);
  } catch {
    throw new Fail('error.tools.tree');
  }
  const scripts = isRecord(manifest) ? manifest.scripts : undefined;
  if (scripts === undefined) return;
  if (!isRecord(scripts)) throw new Fail('error.tools.tree');
  if (LIFECYCLE.some((key) => Object.hasOwn(scripts, key))) throw new Fail('error.tools.scripts');
}
