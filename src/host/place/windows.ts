// Windows' own programs, by their whole path, for what it only tells or does through them.
import { join } from 'node:path';
import { spawn } from '../../native/index.ts';

/** What `System32\<name>` wrote. Throws when it fails or takes longer than `ms`. */
export async function windowsSays(name: string, args: readonly string[], ms = 10_000): Promise<string> {
  using child = await spawn({ file: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name), args });
  const late = setTimeout(() => child.close(), ms);
  try {
    child.stdin.end();
    child.stderr.resume();
    let said = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => { said += text; });
    const read = new Promise((resolve) => child.stdout.once('close', resolve));
    const code = await child.exited;
    await read;
    if (code !== 0) throw new Error(`${name} ended with ${code}`);
    return said;
  } finally {
    clearTimeout(late);
  }
}
