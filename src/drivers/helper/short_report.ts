// A helper's long report: the agent reads its beginning, and the whole of it stays on disk beside the logs of verify.
import { randomUUID } from 'node:crypto';
import { lstat, readdir, unlink } from 'node:fs/promises';
import { createLog, KEPT_LOGS } from '../../projects/verify/log.ts';
import { join } from '../../store/permissions/path.ts';
import { charCount, takeChars, trimEnd } from '../../lib/text.ts';

const WHOLE = 2000;
const START = 1600;
/** A change is read by the reviewers of one round, and no longer. */
const KEPT_CHANGES = 3;

/** Its first characters, up to the last blank line there, else the last end of a sentence. */
const beginning = (text: string): string => {
  const start = takeChars(text, START);
  const blank = start.lastIndexOf('\n\n');
  const sentence = [...start.matchAll(/[.?!](?=\p{White_Space})/gu)].at(-1);
  return trimEnd(blank >= 0 ? start.slice(0, blank) : sentence ? start.slice(0, sentence.index + 1) : start);
};
/** A helper's report, or a change a reviewer reads. */
type Kind = 'helper' | 'changes';
/** The newest of each kind stay, the one just written first of all: many reviews push no report out. */
async function forgetOld(dir: string, kind: Kind, newest: string): Promise<void> {
  const names = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const logs = await Promise.all(
    names
      .filter((e) => e.isFile() && e.name.startsWith(`${kind}-`) && e.name.endsWith('.log') && e.name !== newest)
      .map(async ({ name }) => ({ name, at: await lstat(join(dir, name)).then((own) => own.mtimeMs, () => null) })),
  );
  const dated = logs.filter((one): one is { name: string; at: number } => one.at !== null).sort((a, b) => b.at - a.at);
  for (const { name } of dated.slice((kind === 'changes' ? KEPT_CHANGES : KEPT_LOGS) - 1)) await unlink(join(dir, name)).catch(() => {});
}
/** Writes what a helper said, or is to read, beside the logs of verify; its place in the folder, or null. */
export async function saveBeside(folder: string, kind: Kind, text: string): Promise<string | null> {
  const name = `${kind}-${randomUUID().replaceAll('-', '')}.log`;
  const made = await createLog(folder, name);
  if (made === undefined || made === 'taken') return null;
  await made.log.write(Buffer.from(text));
  if (!(await made.log.close())) return null;
  await forgetOld(join(folder, '.faber/verify'), kind, name);
  return made.at;
}

/** What the agent reads of a report: all of a short one, or the beginning of a long one and where the rest is. */
export async function shortReport(folder: string, text: string, ok: boolean): Promise<string> {
  if (charCount(text) <= WHOLE) return text;
  const said = `${beginning(text)}${ok ? '' : '\nThe helper stopped or failed.'}`;
  const at = await saveBeside(folder, 'helper', text);
  if (at === null) return `${said}\nThe full report could not be saved; it is visible in the helper view.`;
  return `${said}\nFull report: ${at}`;
}
