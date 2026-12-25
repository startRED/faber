// The locks the Python runtimes install from: every package with its version and the hashes it may have.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const LOCKS = new Set([
  'audiobox-aesthetics-linux.txt', 'audiobox-aesthetics-windows.txt', 'chatterbox-multilingual-linux.txt', 'chatterbox-multilingual-windows.txt',
  'faster-whisper-linux.txt', 'faster-whisper-macos.txt', 'faster-whisper-windows.txt', 'speechmos-linux.txt', 'speechmos-macos.txt', 'speechmos-windows.txt',
  'utmosv2-linux.txt', 'utmosv2-windows.txt', 'windows-mcp-windows.txt',
]);
/** The text of a lock that ships with Faber; nothing for any other name. */
export const get = async (name: string): Promise<string | undefined> =>
  LOCKS.has(name) ? (await readFile(join(import.meta.dirname, name), 'utf8')).replaceAll('\r\n', '\n') : undefined;
