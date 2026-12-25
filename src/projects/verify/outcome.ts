// How a verify came out, and what the agent reads of it: a tally, each failed check with its short failures, then one line
// per other check. The screen reads the same outcome as keys.
import { RAN } from '../../core/nudge.ts';
import { takeChars, trimEnd } from '../../lib/text.ts';
import type { VerifyCheck, VerifyLevel, VerifyOutcome, VerifyVerdict } from '../../shared/projects.ts';
import { FAILURE_LINES, LAST_LINES, read, short, SHOWN } from '../project/proof/output.ts';
import { passingTests } from '../project/proof/output/node.ts';
import type { Ran } from './run.ts';

/** How long one check may run before it is ended: a cold Cargo build of a large workspace fits. */
export const DEADLINE: number = 15 * 60 * 1000;

const STOPPED = 'reason.verify.stopped';
const NO_CHECKS = 'reason.verify.noChecks';
const NOTHING_CHANGED = 'reason.verify.nothingChanged';
type Why = typeof STOPPED | typeof NO_CHECKS | typeof NOTHING_CHANGED;

export const nothing = (level: VerifyLevel, reason: Why): VerifyOutcome => ({ level, checks: [], millis: 0, reason });

const MOVED = 'files it reads changed while it ran, both times, so its pass proves nothing of what is there now';
const NOT_RUN = 'not run';
/** A check that cannot start here, or whose files never stood still: nothing in the work can fix it. */
export const notOfTheWork = ({ verdict, summary }: VerifyCheck): boolean => verdict === 'notFinished' && (summary === NOT_RUN || summary === MOVED);
export const unstarted = (command: string, why: string): VerifyCheck => ({ command, verdict: 'notFinished', millis: 0, failures: [`${why}\n`], summary: NOT_RUN });

/** A check that found nothing wrong while its files changed under it, and again when it ran once more. */
export const shaken = ({ command, millis }: VerifyCheck): VerifyCheck => ({ command, verdict: 'notFinished', millis, summary: MOVED });

export const bad = ({ verdict }: VerifyCheck): boolean => verdict === 'failed' || verdict === 'notFinished';
/** How many checks failed or did not finish. */
export const failed = (outcome: VerifyOutcome): number => outcome.checks.filter(bad).length;
/** Whether the agent may read it as a pass: nothing failed, and the checks ran or had nothing to check. A stop or a project
 * with no checks is no pass. */
export const ok = (outcome: VerifyOutcome): boolean => failed(outcome) === 0 && outcome.reason !== STOPPED && outcome.reason !== NO_CHECKS;

const SAID: Record<Why, string> = {
  [NO_CHECKS]:
    'This project declares no checks. Faber reads the commands under a "Proof commands" heading in AGENTS.md or CLAUDE.md (a fenced list, one command per line), or finds `npm test` or `cargo test`.',
  [NOTHING_CHANGED]: 'No file changed in this folder since its base, so the fast checks had nothing to check. Ask for the full level to run every check.',
  [STOPPED]: 'These checks were stopped: a newer verify of this folder started, or Faber is closing.',
};
const TALLY: readonly (readonly [VerifyVerdict, string])[] = [
  ['failed', 'failed'],
  ['notFinished', 'did not finish'],
  ['passed', 'passed'],
  ['unchanged', 'unchanged since it passed'],
  ['leftOut', 'left out (no changed file it reads)'],
];
const seconds = (millis: number): string => (millis < 10_000 ? `${(millis / 1000).toFixed(1)} s` : `${Math.floor((millis + 500) / 1000)} s`);

/** What the agent reads. */
export function text({ level, checks, millis, log, reason }: VerifyOutcome): string {
  const said = reason !== undefined && Object.hasOwn(SAID, reason) ? SAID[reason as Why] : undefined;
  if (said !== undefined) return said;
  const tally = TALLY.flatMap(([verdict, words]) => {
    const n = checks.filter((c) => c.verdict === verdict).length;
    return n > 0 ? [`${n} ${words}`] : [];
  });
  let out = `${RAN}${level} checks of this folder in ${seconds(millis)}: ${tally.join(', ')}.\n`;
  for (const check of checks.filter(bad)) out += `\nFAILED ${check.command} (${seconds(check.millis)}): ${check.summary ?? ''}\n${(check.failures ?? []).join('')}`;
  const rest = checks.flatMap(({ verdict, command, millis: took }) => {
    if (verdict === 'passed') return [`passed: ${command} (${seconds(took)})\n`];
    if (verdict === 'unchanged') return [`unchanged since it passed: ${command}\n`];
    return verdict === 'leftOut' ? [`left out: ${command}\n`] : [];
  });
  if (rest.length > 0) out += `\n${rest.join('')}`;
  if (level === 'fast' && checks.length > 0 && checks.every((c) => c.verdict === 'passed'))
    out += '\nFast ran every declared check. For a bug fix, exercise the reported behavior if these checks do not cover it.\n';
  if (log !== undefined) out += `\nThe whole output is in ${log}.`;
  // Descriptive output stays behind the command receipts: a reporter's labels never become additional checks.
  const reporters = checks.flatMap(({ verdict, command, summary = '' }) => {
    const said = summary.startsWith('passed: ') ? summary.slice('passed: '.length) : '';
    return verdict === 'passed' && said.includes(' tests passed; reported names (sample): ') ? [[command, said] as const] : [];
  });
  for (const [command, names] of reporters.slice(0, 2))
    out += `\nReporter for ${JSON.stringify(takeChars(command, 100))}: ${takeChars(names, 620).replace(/[\p{Cc}\u2028\u2029]/gu, ' ')}`;
  return trimEnd(out);
}

/** A finished check read into its short form; its output holds no secret any more (clean.ts). Only a run that ended by itself
 * with 0 passed, and with no failed test in its own tally: one that was cut, ran out of time or never started did not finish. */
export function result(command: string, ran: Ran, root: string): VerifyCheck {
  const { millis, refused } = ran;
  if (refused !== undefined) return { ...unstarted(command, `It could not start: ${refused}.`), millis };
  const report = read(ran.output, ran.exit ?? undefined, root, { passingTests });
  const verdict = ran.exit === null || ran.timedOut || report.disagrees ? 'notFinished' : ran.exit === 0 ? 'passed' : 'failed';
  const summary = ran.timedOut ? `did not finish in ${DEADLINE / 60_000} minutes` : report.summary;
  if (verdict === 'passed') return { command, verdict, millis, summary };
  const failures = report.failures.slice(0, SHOWN).map((f) => short(f, report.fallback ? LAST_LINES : FAILURE_LINES));
  if (report.failures.length > SHOWN) failures.push(`(${report.failures.length - SHOWN} more failures in the log)\n`);
  return { command, verdict, millis, ...(failures.length > 0 && { failures }), summary };
}
