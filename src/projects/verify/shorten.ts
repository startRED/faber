// A long test run the AI started in its own shell: its whole output goes to `.faber/verify/<millis>-run.log` in the
// conversation's folder, without the lines that look like a secret, where the AI may read it, and the AI gets the run's short form instead. Nothing here starts a
// process; the CLI ran the command, and its driver hands the output over.
import { withoutLast } from '../../lib/text.ts';
import { join } from '../../store/permissions/path.ts';
import { summary } from '../project/proof/output.ts';
import { clean, type RunJobs } from './clean.ts';
import { createLog, MAX_LOG } from './log.ts';

export interface RunOutput {
  readonly command: string;
  readonly stdout: string;
  readonly stderr?: string;
  readonly exit?: number;
}

/** The short form of a test run whose output the AI's own shell returned, after its whole output was saved to a log in
 * `folder`. Undefined leaves the output as it was: the run is not one to shorten, or its log could not be written whole, since
 * the short form must never point at a log that is not there. A name already taken (another run that ended in the same
 * millisecond, or a link) is left alone and the next number is tried. */
export async function shorten({ command, stdout, stderr = '', exit }: RunOutput, folder: string, millis: number, limit: number = MAX_LOG, jobs?: RunJobs): Promise<string | undefined> {
  const said = stderr === '' ? stdout : stdout === '' ? stderr : `${withoutLast(stdout, '\n')}\n${stderr}`;
  const whole = await clean(said, jobs);
  for (let n = millis; n < millis + 1000; n++) {
    const name = `${n}-run.log`;
    // The short form names its log by its whole path, since the shell may have moved to another folder since; it is made again
    // for each name tried, and a taken name is rare.
    const text = summary(command, whole, exit, folder, join(join(join(folder, '.faber'), 'verify'), name));
    if (text === undefined) return undefined;
    const made = await createLog(folder, name, limit);
    if (made === undefined) return undefined;
    if (made === 'taken') continue;
    await made.log.write(Buffer.from(whole));
    return (await made.log.close()) ? text : undefined;
  }
  return undefined;
}
