// What both engines may write in their own way without anyone getting anything else. Each side is put in one form before the
// two are compared, so the stored answers stay as Rust gave them. Every rule says why.

/** The words of a normalized file, where a placeholder may stand for a number. */
const parsed = (text) => {
  try { return JSON.parse(text.replace(/([:[,]\s*)<([^<>"]+)>/g, '$1"<$2>"')); } catch { return undefined; }
};
const only = (value, keep) => Object.fromEntries(Object.entries(value).filter(([name, item]) => keep(name, item)));
/** Nothing but zeros, nulls and empty texts and lists. */
const blank = (value) => (value && typeof value === 'object' ? Object.values(value).every(blank) : !value);
/** Fields the seeds put in as if a later version had written them: Rust drops them when it writes, here they may stay. */
const LATER = new Set(['fromTheFuture', 'unknownPart', 'notKnownYet']);
const today = (value) => {
  if (Array.isArray(value)) return value.map(today);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(only(value, (name) => !LATER.has(name))).map(([name, item]) => [name, today(item)])) : value;
};
/** How long the work took, which only a record written on one line had replaced. */
const TOOK = new Set(['took', 'workMs', 'spanMs', 'tookMs', 'durationMs', 'ms']);
const timeless = (value) => {
  if (Array.isArray(value)) return value.map(timeless);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, TOOK.has(name) && item !== null ? '<time it took>' : timeless(item)])) : value;
};

/** Answers are written down as they end, and a title is asked while the next turn runs: which of the two ends first is chance. */
const paid = (held) =>
  Object.fromEntries(Object.entries(held).map(([vendor, one]) => {
    if (!Array.isArray(one?.spans) || !Array.isArray(one.work)) return [vendor, one];
    const sorted = (list) => list.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    return [vendor, { ...one, spans: sorted(one.spans), work: sorted(one.work) }];
  }));

const FILES = [
  // Rust writes its ledger as it closes, also when nothing was ever spent.
  [/^data\/budget\.json$/, (text) => { const held = parsed(text); return held === undefined ? text : blank(held) ? undefined : paid(held); }],
  // A list made again by any program that finds it was not its own, with the time each record was last written, whoever let
  // it go. A chat nobody wrote in has a row in Rust's.
  [/^data\/conversation-list\.json$/, (text) => {
    const list = parsed(text);
    return list ? { ...only(list, (name) => name !== 'build'), rows: list.rows.filter(({ index }) => index.message_count !== 0 || index.row?.title !== '').map((row) => only(row, (name) => name !== 'modified')) } : text;
  }],
  // A record is written whole when memory lets it go, which is a matter of time: then it is on one line, with every default.
  // The file of a chat nobody wrote in stays behind in Rust; here it is never written.
  [/^data\/conversations\/[^/]+\.json$/, (text) => {
    const record = parsed(text);
    if (!record || typeof record !== 'object') return text.replaceAll('\r\n', '\n');
    if (record.title === '' && record.messages?.length === 0) return undefined;
    return timeless(today({ ...record, sessions: record.sessions ?? {} }));
  }],
  // Written once, with the first page a helper leaves, for a record a crash cut: whether the person had already told the helper
  // something by then is chance. The record of the chat keeps what they told it, and that is compared.
  [/^data\/child-transcripts\/.+\/call\.json$/, (text) => { const held = parsed(text); return held?.tool ? { ...held, tool: only(held.tool, (name) => name !== 'told') } : text; }],
  [/^data\/(settings|projects)\.json$/, (text) => { const held = parsed(text); return held ? today(held) : text; }],
];

const system = (text) =>
  text
    .replace(/(Operating(?: |\+)system(?::|%3A)(?: |\+)windows(?: |\+))\d+/g, '$1<this PC>')
    .replace(/(Build(?: |\+)commit(?::|%3A)(?: |\+))(?:[0-9a-f]{7,40}|unknown)/g, '$1<the program>');
const step = (one) => {
  const { ok } = one;
  // A report names the system it is written on, and the program.
  if (one.command === 'problem_report' && ok) return { ...one, ok: { ...ok, environment: system(ok.environment), url: system(ok.url) } };
  // How far the index has read when the case asks is time. What it finds is compared.
  if (one.command === 'search_messages' && ok) return { ...one, ok: { ...ok, ready: '<when>' } };
  // The same records, some of them already let go by memory and so on one line.
  if (one.command === 'storage_usage' && ok?.byKind?.conversations > 0) return { ...one, ok: { ...ok, byKind: { ...ok.byKind, conversations: '<some>' } } };
  // The newest file first, and a file is new when memory let its conversation go.
  if (one.command === 'prompt_history' && Array.isArray(ok)) return { ...one, ok: [...ok].sort() };
  return one;
};
/**
 * The list of commands is drawn once in 33 ms by both, and a recorded command of Codex starts and ends in less: whether a draw
 * falls in between, and what it shows, is chance. The unit tests of the list cover what it says.
 */
const byChance = ({ kind, item }) => kind.startsWith('background ') && item?.vendor === 'codex';
/**
 * The settings are sent whole at every save. The reference program turns "start with the system" after it saves, so its event
 * still says the switch as it was; the Rust app, and here, turn it first. So the switch is read from the answers alone, and an
 * event that then says nothing new is no event.
 */
const settled = (list) => {
  let before;
  return list.flatMap((entry) => {
    if (byChance(entry)) return [];
    if (entry.kind !== 'settings') return [entry];
    const settings = only(entry.settings, (name) => name !== 'autostart');
    const now = JSON.stringify(Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1)));
    if (now === before) return [];
    before = now;
    return [{ ...entry, settings }];
  });
};

const idsIn = (value) => new Set(Array.from(JSON.stringify(value).matchAll(/<id (\d+)>/g), ([, number]) => Number(number)));
/** An id is numbered as it is first met: one met only in what chance shows would move the number of every later one. */
const withoutGaps = (transcript, left) => {
  const kept = idsIn(transcript);
  const gone = [...idsIn(left)].filter((number) => !kept.has(number));
  if (gone.length === 0) return transcript;
  return JSON.parse(JSON.stringify(transcript).replace(/<id (\d+)>/g, (_, number) => `<id ${number - gone.filter((one) => one < number).length}>`));
};

/** A transcript with both engines' own ways put in one form. */
export function alike(transcript) {
  const files = {};
  for (const [name, text] of Object.entries(transcript.files ?? {})) {
    const rule = typeof text === 'string' && FILES.find(([where]) => where.test(name));
    const held = rule ? rule[1](text) : text;
    if (held !== undefined) files[name] = held;
  }
  const form = {
    ...transcript,
    ...(transcript.steps && { steps: transcript.steps.map(step) }),
    ...(transcript.says && { says: Object.fromEntries(Object.entries(transcript.says).map(([name, list]) => [name, settled(list)])) }),
    files,
  };
  return withoutGaps(form, Object.values(transcript.says ?? {}).flat().filter(byChance));
}
