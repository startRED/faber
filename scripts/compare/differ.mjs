// The differences between two transcripts, each with the place it is at, and the ones explained.json accepts.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

/** The first place two texts part, with a little of both. */
function parted(a, b) {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  const cut = (text) => JSON.stringify(text.slice(Math.max(0, at - 60), at + 160));
  return [cut(a), cut(b)];
}

/** Guides, seeded conversations and seeded trust have the line ends of the checkout the answers were recorded from. A project's files count as they are. */
const GUIDES = /^\/files\/data\/(guide(-plugin)?|conversations|faber-trust)\//;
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

/** Where the JSON value that starts at `at` ends, in a text whose replaced parts (`<time>`) are no JSON. */
function valueEnd(text, at) {
  let [deep, quoted] = [0, false];
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i += 1;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') deep += 1;
    else if ((c === '}' || c === ']') && deep) deep -= 1;
    else if ((c === ',' || c === '}' || c === ']') && !deep) return at + text.slice(at, i).trimEnd().length;
  }
  return text.length;
}
const OPEN_POINT = /("id":\s*"[^"]*",\s*"messageId":\s*"[^"]*"[^{}]*"coverage":\s*\{[^{}]*\},\s*)("sealed":\s*)false(,\s*"cursor":\s*)(\{[^{}]*\})/g;
const GAUGE = /("plan":(?:null|\{[^{}]*\}),"context":)(null|\{"used":\d+,"window":\d+\})(?=,"summary":)/;
/**
 * The point of a line handed to a turn under way (nobody can say who writes then): Rust copies the conversation before it opens
 * the history, here it is copied after, with the files. A reply that says in between how full the AI is leaves that in the point
 * here and nothing in Rust's. The same for a message right after a Stop: here its turn waits for the stopped AI to end, and so
 * knows both how full it was and who wrote. Only that way round.
 */
function gaugeAsRust(a, b) {
  const unsure = [a, b].every((text) => text.startsWith('{"info":')) && a.endsWith(',"unknown_author":true}');
  return unsure && GAUGE.exec(a)?.[2] === 'null' ? b.replace(GAUGE, '$1null') : b;
}
const WRITERS = /"writers":\[([^\]]*)\](?=[^{}]*\}$)/;
function openText(a, b) {
  let text = gaugeAsRust(a, b);
  for (const [, point, sealed, cursor, none] of a.matchAll(OPEN_POINT)) {
    const from = text.indexOf(`${point}${sealed}true${cursor}`);
    if (from < 0) continue;
    const at = from + `${point}${sealed}true${cursor}`.length;
    text = `${text.slice(0, from)}${point}${sealed}false${cursor}${none}${text.slice(valueEnd(text, at))}`;
    // The point's own record: closing it adds what the turn left, who wrote and the AI's session to go back to.
    if (!text.startsWith('{"info":')) continue;
    for (const field of ['"after":', '"writers":', '"review_shared":', '"native":']) {
      const [mine, own] = [text.indexOf(field), a.indexOf(field)];
      if (mine < 0) continue;
      const end = valueEnd(text, mine + field.length);
      text = own < 0 ? text.slice(0, mine).replace(/,$/, '') + text.slice(end) : text.slice(0, mine) + a.slice(own, valueEnd(a, own + field.length)) + text.slice(end);
    }
  }
  // Who may have written: Rust counts the console Windows opens beside its own AI. Only that way round, and only that name.
  if (a.startsWith('{"info":') && text.startsWith('{"info":')) {
    const [rust, here] = [a, text].map((record) => WRITERS.exec(record));
    if (rust && here && rust[1].replace('"process-tree:<pid>",', '') === here[1]) text = text.replace(WRITERS, () => rust[0]);
  }
  // Whether something else wrote while the files were read: for Rust its own AI did, by that console.
  if (a.startsWith('{"info":') && text.startsWith('{"info":') && a.endsWith(',"unknown_author":true}')) text = text.replace(/,"unknown_author":false\}$/, ',"unknown_author":true}');
  return text;
}
const only = (one, wanted) => Object.entries(wanted).every(([name, value]) => one[name] === value);
/**
 * A preview asked while the AI only waits for its next message: Rust names that console as the only thing running and, its last
 * point being open, lists every file it saved as a conflict and none that the turn made. Null when anything else differs.
 */
function waitingAsRust(a, b) {
  const waits = (one) => one.unknown === true && one.writers.length > 0 && one.writers.every((name) => /^process-tree(:|$)/.test(name));
  if (![a.running, b.running, a.files, b.files].every(Array.isArray) || !a.running.length || !a.running.every(waits) || b.running.length) return null;
  const [mine, theirs] = [b, a].map(({ files }) => new Map(files.map((file) => [file.path, file])));
  const more = a.files.every((file) => mine.has(file.path) || only(file, { action: 'replace', conflict: true, unavailable: false }));
  const same = b.files.every((file) => {
    const other = theirs.get(file.path);
    return other ? other.conflict && other.action === file.action && other.unavailable === file.unavailable : only(file, { action: 'remove', conflict: false, unavailable: false });
  });
  const counted = [a, b].every(({ files, conflicts, ...counts }) => conflicts === files.filter((file) => file.conflict).length &&
    [['replace', 'replacements'], ['recreate', 'recreations'], ['remove', 'removals']].every(([action, count]) => counts[count] === files.filter((file) => file.action === action).length));
  if (!more || !same || !counted) return null;
  const { running, files, conflicts, replacements, recreations, removals } = a;
  return { ...b, running, files, conflicts, replacements, recreations, removals };
}
/** What the fake CLI notes of a stop that found it idle, between two turns. */
const IDLE = 'sent control_request interrupt, recorded (no input expected)';
/**
 * A session let go while the AI only waits: Rust takes its console for work under way and sends it an interrupt before it ends
 * it. Seen on 2026-12-25 with the reference program: it is the title's session, let go once its answer was taken in, or one a
 * case ends with; `conhost.exe` was the only thing under each CLI. Null when that is not the
 * one thing more that Rust sent.
 */
function idleAsRust(a, b) {
  const own = b.mismatches ?? [];
  if (!Array.isArray(a.sent) || !Array.isArray(b.sent) || a.sent.length !== b.sent.length + 1 || a.mismatches?.length !== own.length + 1) return null;
  const at = a.sent.findIndex((one, i) => one.request?.subtype === 'interrupt' && isDeepStrictEqual(a.sent.toSpliced(i, 1), b.sent));
  const noted = a.mismatches.indexOf(IDLE);
  return at < 0 || noted < 0 || !isDeepStrictEqual(a.mismatches.toSpliced(noted, 1), own) ? null : { ...b, sent: a.sent, mismatches: a.mismatches };
}
/**
 * `b` with the saved points open that `a`, Rust's, left open. Rust counts the console Windows gives every AI process
 * (`conhost.exe`) as a program that may still write, so while an AI only waits for its next message no point closes there. Here
 * it does, which was accepted. Only that way round, and only what closing adds: the rest of the point is compared.
 */
export function openAsRust(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return a === b ? b : openText(a, b);
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return b;
  const waiting = waitingAsRust(a, b);
  if (waiting) return waiting;
  b = idleAsRust(a, b) ?? b;
  if (Array.isArray(b)) return b.map((one, i) => openAsRust(a[i], one));
  const out = Object.fromEntries(Object.entries(b).map(([name, one]) => [name, openAsRust(a[name], one)]));
  if (a.sealed !== false || typeof b.sealed !== 'boolean' || !a.cursor || !b.cursor) return out;
  // Read and about to be closed: it knows where the AI was already, which Rust's never learns while that console counts.
  return b.sealed || Object.values(a.cursor).every((place) => place === null) ? { ...out, sealed: false, cursor: a.cursor } : out;
}
/**
 * Both sides as Rust leaves its points, `a` being the play Rust began. In a case that goes on with the other engine each side
 * holds points of both, so there one that is open in either may be Rust's: after the change `a` is ours.
 */
export function openAlike(a, b, changes) {
  const other = openAsRust(a, b);
  return [changes ? openAsRust(other, a) : a, other];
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
