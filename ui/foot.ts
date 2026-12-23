import { createEffect, createSignal, onCleanup, type Accessor } from 'solid-js';
import type { Message, Results } from './api.ts';
import { windowHidden } from './appearance.ts';
import { t } from './i18n.ts';
import type { RunningItem } from './api.ts';
import { backgroundLine, elapsed, waitingOnWords } from './running.ts';
import { footResults } from './results.ts';

// The quiet line in the foot of a reply (docs/design/layout.md, "Answers"): that it finished, how long it worked, and, on the
// newest reply only, how long ago it last changed; while it works, only a quiet stretch.

/** A reply that worked less than this says nothing of its work: "Done" next to a short answer would only be noise. */
const WORK_MIN_MS = 60_000;
/** A reply at work says nothing in its foot until it went this long without a change: the top bar and its own live line already
 * say it works (R593); a quiet stretch is what the person cannot see anywhere else. */
const QUIET_MS = 2 * 60_000;
/** Past a day the age is the sidebar's to tell, not the foot's. */
const AGE_MAX_MS = 24 * 3_600_000;
const [now, setNow] = createSignal(Date.now());

/** The time the foot counts its age against. It moves once a minute while a newest reply shows an age and the window is shown;
 * a check sets it by hand. */
export const ageNow: Accessor<number> = now;
export const setAgeNow = setNow;

/** The agent said all it will say (or the turn ended well) while the CLI may still be closing its turn. */
export const finished = (m: Pick<Message, 'status' | 'finishedAt'>) => m.status === 'done' || (m.status === 'streaming' && m.finishedAt !== undefined);

/** True while the newest reply shows an age that can still change. */
export function agePending(m: Message, last: boolean, at: number): boolean {
  const from = ageFrom(m);
  return last && from !== undefined && at - from < AGE_MAX_MS && (m.status === 'streaming' || m.status === 'done');
}

/** When the reply last changed: its words or tools while it works, the moment the agent finished once it did. */
function ageFrom(m: Message): number | undefined {
  return finished(m) ? (m.finishedAt ?? m.movedAt) : (m.movedAt ?? m.at);
}

/** What the newest reply that finished says in place of "Done" while its conversation's work goes on between turns: it waits for
 * the conversations its agent started, or Keep going rests before the next turn. Undefined when the work is really over. */
function stillGoing(row: RunningItem | undefined, at: number): string | undefined {
  if (!row || row.state !== 'working') return undefined;
  if (row.waitingOn) {
    const words = waitingOnWords(row.waitingOn);
    if (!row.waitingOn.since) return words;
    const e = elapsed(row.waitingOn.since, at);
    return `${words} · ${t('foot.since', { time: t(e.key, { n: e.n }) })}`;
  }
  if (row.background) return backgroundLine(row.background, at);
  if (row.keepWait) return t(`run.kg.wait.${row.keepWait.why}`);
  if (row.keepGoing) return t('run.keepGoing');
  return undefined;
}

/** The line opens with a capital whatever its first words are: it has no "Done" when the AI never said so. */
const sentence = (line: string) => line.charAt(0).toLocaleUpperCase() + line.slice(1);

const workedMs = (m: Message) => (m.finishedAt ?? m.movedAt ?? m.at) - m.at;

/** Whether the foot line of this finished reply says how long the work took, so the hover bar beside it does not say it again. */
export const saysWork = (m: Message) => finished(m) && workedMs(m) >= WORK_MIN_MS;

/** The foot line of a reply, or '' when there is nothing to say (an error, a stop, or a reply from before Faber kept the times).
 * `row` is the conversation's running row and `results` what the conversation delivered, both read only for the newest reply.
 * Delivered words take the place of the age: the line says what the person needs and no more. `unconcluded`: the AI never said
 * it finished, which the row above says, so the line does not say "Done" under it. */
export function footText(m: Message, last: boolean, at: number, row?: RunningItem, results?: Results, unconcluded = false): string {
  if (m.status !== 'streaming' && m.status !== 'done') return '';
  if (m.movedAt === undefined && m.finishedAt === undefined) return '';
  const done = finished(m);
  const going = done && last ? stillGoing(row, at) : undefined;
  if (going) return going;
  if (!done) {
    const from = last ? ageFrom(m) : undefined;
    if (from === undefined || at - from < QUIET_MS || at - from >= AGE_MAX_MS) return '';
    const e = elapsed(from, at);
    return t('foot.quiet', { time: t(e.key, { n: e.n }) });
  }
  const parts = unconcluded ? [] : [t('foot.done')];
  if (saysWork(m)) {
    const e = elapsed(0, workedMs(m));
    parts.push(t('foot.work', { time: t(e.key, { n: e.n }) }));
  }
  const delivered = last && results ? footResults(results) : [];
  if (delivered.length) return sentence([...parts, ...delivered].join(' · '));
  const from = last ? ageFrom(m) : undefined;
  if (from !== undefined && at - from < AGE_MAX_MS) {
    const e = elapsed(from, at);
    parts.push(e.key === 'time.seconds' ? t('foot.justNow') : t('foot.updated', { time: t(e.key, { n: e.n }) }));
  }
  return sentence(parts.join(' · '));
}

/** Moves `ageNow` once a minute while `enabled` and the window is shown. A hidden window has no timer; the time catches up the
 * moment it comes back. */
export function tickWhile(enabled: Accessor<boolean>): void {
  createEffect(() => {
    if (!enabled() || windowHidden()) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    onCleanup(() => clearInterval(timer));
  });
}
