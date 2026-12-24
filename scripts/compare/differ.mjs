// The differences between two transcripts, each with the place it is at, and the ones explained.json accepts.
import { readFileSync } from 'node:fs';

/** The first place two texts part, with a little of both. */
function parted(a, b) {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  const cut = (text) => JSON.stringify(text.slice(Math.max(0, at - 60), at + 160));
  return [cut(a), cut(b)];
}

export function differences(a, b, where = '', out = []) {
  if (out.length > 400 || Object.is(a, b)) return out;
  if (typeof a === 'string' && typeof b === 'string') {
    const [left, right] = parted(a, b);
    out.push({ where, a: left, b: right });
  } else if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[name], b[name], `${where}/${name}`, out);
  } else out.push({ where, a: JSON.stringify(a)?.slice(0, 220) ?? 'nothing', b: JSON.stringify(b)?.slice(0, 220) ?? 'nothing' });
  return out;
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
