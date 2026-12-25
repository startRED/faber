// The differences between two transcripts, each with the place it is at, and the ones explained.json accepts.
import { readFileSync } from 'node:fs';

/** The first place two texts part, with a little of both. */
function parted(a, b) {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  const cut = (text) => JSON.stringify(text.slice(Math.max(0, at - 60), at + 160));
  return [cut(a), cut(b)];
}

/** Guides and seeded conversations have the line ends of the checkout the answers were recorded from. A project's files count as they are. */
const GUIDES = /^\/files\/data\/(guide(-plugin)?|conversations)\//;
const plain = (text) => text.replaceAll('\r\n', '\n');

/**
 * Rust reads a number of 16 or 17 digits without its last bits (serde_json without `float_roundtrip`), so a cost the CLI
 * reports ends in another digit there. The first 14 digits have to be the same.
 */
const near = (a, b) => Math.abs(a - b) <= Math.abs(a) * 1e-14;
const shortened = (text) => text.replace(/(?<![\w.])\d+\.\d{14,}(?:e-?\d+)?(?![\w.])/g, (digits) => String(Number(Number(digits).toPrecision(14))));

export function differences(a, b, where = '', out = []) {
  if (out.length > 400 || Object.is(a, b) || (typeof a === 'number' && typeof b === 'number' && near(a, b))) return out;
  if (typeof a === 'string' && typeof b === 'string' && a !== b) [a, b] = [shortened(a), shortened(b)];
  if (a === b) return out;
  if (typeof a === 'string' && typeof b === 'string' && GUIDES.test(where) && plain(a) === plain(b)) return out;
  if (typeof a === 'string' && typeof b === 'string') {
    const [left, right] = parted(a, b);
    out.push({ where, a: left, b: right });
  } else if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[name], b[name], `${where}/${name}`, out);
  } else out.push({ where, a: JSON.stringify(a)?.slice(0, 220) ?? 'nothing', b: JSON.stringify(b)?.slice(0, 220) ?? 'nothing' });
  return out;
}

/** Said of a command nobody wrote yet: as of a name that does not exist, or that a piece it needs is still to come. */
export const absent = (step) => /^error\.host\.(unknownCommand|notPorted)\b/.test(step?.error?.key ?? step?.error ?? '');

/** `<request 9>` and `<request 8>`: a name counts those met before it, so one command less moves every later number. */
const unnumbered = (text) => text.replace(/<([a-z ]+) \d+>/g, '<$1>');
const renumbered = ({ a, b }) => a !== b && unnumbered(a) === unnumbered(b);

/**
 * Adds case `name` to `tally`, a Map of command to `{state, answered, why}`. The state is `equal`, `different`, `missing` (one
 * engine has the command and the other does not) or `unreached` (the case broke before it), and stays the worst seen.
 * `answered` says that some step got the same good answer from both, not only the same refusal; `why` is the first
 * difference, and the command not written yet that came before it in the case, which may be its only cause.
 */
export function judge(tally, a, b, found, name = '') {
  const order = ['equal', 'unreached', 'different', 'missing'];
  const parted = new Map();
  for (const one of found) {
    const step = /^\/steps\/(\d+)\//.exec(one.where)?.[1];
    if (step) parted.set(step, [...(parted.get(step) ?? []), one]);
  }
  let after;
  a.steps.forEach((step, i) => {
    if (!step.command) return;
    const other = b.steps[i];
    const gone = Boolean(other) && absent(other) !== absent(step);
    // After a missing command, only a difference that is not the count of the names is this command's own.
    const own = parted.get(String(i))?.filter((one) => !after || !renumbered(one)) ?? [];
    const state = !other ? 'unreached' : gone ? 'missing' : own.length ? 'different' : 'equal';
    const held = tally.get(step.command) ?? {};
    const answered = Boolean(held.answered) || (state === 'equal' && 'ok' in step);
    // A step not reached says nothing against one that was.
    if (!held.state || held.state === 'unreached' || (state !== 'unreached' && order.indexOf(state) > order.indexOf(held.state))) {
      const [one] = own;
      const why = state === 'different' ? { case: name, where: one.where.replace(/^\/steps\/\d+/, ''), a: one.a, b: one.b, ...(after ? { after } : {}) } : state === 'unreached' ? { case: name, ...(after ? { after } : {}) } : undefined;
      tally.set(step.command, { state, answered, ...(why ? { why } : {}) });
    } else held.answered = answered;
    if (gone) after ??= step.command;
  });
}

/** `[{case, where, reason}]`: `case` and `where` are regular expressions over the case's name and the place. */
export function explanations(file) {
  return JSON.parse(readFileSync(file, 'utf8')).map((entry) => {
    if (!entry.where || !entry.reason) throw new Error(`an accepted difference needs "where" and "reason": ${JSON.stringify(entry)}`);
    return { ...entry, name: new RegExp(entry.case ?? '.'), place: new RegExp(entry.where), used: 0 };
  });
}

export function unexplained(name, found, accepted) {
  return found.filter((one) => {
    const entry = accepted.find((other) => other.name.test(name) && other.place.test(one.where));
    if (entry) entry.used += 1;
    return !entry;
  });
}
