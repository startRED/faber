// A helper's long report: the agent reads its beginning, and the whole of it stays on disk beside the logs of verify.
import { randomUUID } from 'node:crypto';
import { lstat, readdir, unlink } from 'node:fs/promises';
import { createLog, KEPT_LOGS } from '../../projects/verify/log.ts';
import { join } from '../../store/permissions/path.ts';
import { charCount, takeChars, trimEnd } from '../../lib/text.ts';

const WHOLE = 2000;
const START = 1600;

/** Its first characters, up to the last blank line there, else the last end of a sentence. */
const beginning = (text: string): string => {
  const start = takeChars(text, START);
  const blank = start.lastIndexOf('\n\n');
  const sentence = [...start.matchAll(/[.?!](?=\p{White_Space})/gu)].at(-1);
  return trimEnd(blank >= 0 ? start.slice(0, blank) : sentence ? start.slice(0, sentence.index + 1) : start);
};
/** The newest reports stay, the one just written first of all. */
async function forgetOld(dir: string, newest: string): Promise<void> {
  const names = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const logs = await Promise.all(
    names
      .filter((e) => e.isFile() && e.name.startsWith('helper-') && e.name.endsWith('.log') && e.name !== newest)
      .map(async ({ name }) => ({ name, at: await lstat(join(dir, name)).then((own) => own.mtimeMs, () => null) })),
  );
  const dated = logs.filter((one): one is { name: string; at: number } => one.at !== null).sort((a, b) => b.at - a.at);
  for (const { name } of dated.slice(KEPT_LOGS - 1)) await unlink(join(dir, name)).catch(() => {});
}
async function save(folder: string, name: string, text: string): Promise<string | null> {
  const made = await createLog(folder, name);
  if (made === undefined || made === 'taken') return null;
  await made.log.write(Buffer.from(text));
  return (await made.log.close()) ? made.at : null;
}

/** What the agent reads of a report: all of a short one, or the beginning of a long one and where the rest is. */
export async function shortReport(folder: string, text: string, ok: boolean): Promise<string> {
  if (charCount(text) <= WHOLE) return text;
  const said = `${beginning(text)}${ok ? '' : '\nThe helper stopped or failed.'}`;
  const name = `helper-${randomUUID().replaceAll('-', '')}.log`;
  const at = await save(folder, name, text);
  if (at === null) return `${said}\nThe full report could not be saved; it is visible in the helper view.`;
  await forgetOld(join(folder, '.faber/verify'), name);
  return `${said}\nFull report: ${at}`;
}
