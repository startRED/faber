// What may differ between two runs of the same case, and nothing else. Every rule says why; anything not here has to be
// equal, or listed in explained.json with its own reason.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { program, ROOT } from './engine.mjs';

/** Files that are not compared, by their path in the world folder (`/` separators). */
export const LEFT_OUT = [
  [/^data\/channel\/secret$/, 'the random secret of this run'],
  [/(^|\/)\.git(\/|$)/, 'git writes times and hashes of them; commits, branches and worktrees are compared as `git` says them'],
  [/^data\/rewind\/[^/]+\/(objects|refs|hooks|info|logs|index|packed-refs|description)(\/|$)/, 'the inside of a git repository; its saved points are compared'],
  [/^(fake|tmp)(\/|$)/, 'the comparator’s own notes and the temporary folder'],
  [/^data\/engine-slow\.log$/, 'written only when a step held the engine for long: the speed of the moment'],
  [/^home\/AppData\/Local\/npm-cache\//, 'npm’s own log of the app command a case starts'],
  [/\.lock$/, 'an empty file held while the program runs; who made it first depends on timing'],
];

/** Texts replaced by a placeholder whatever they are, by the name of their field. */
const RANDOM = {
  FABER_AGENT_AUTH: 'a random token per session', FABER_AGENT_TOKEN: 'a random token per session', FABER_AGY_MCP_SECRET: 'a random secret per process',
  root_identity: 'the disk’s own number for a folder',
};
/** Numbers replaced by a placeholder. */
const MOVING = {
  FABER_PID: 'a process id', pid: 'a process id', port: 'a free port', revision: 'counts events, which are grouped by time',
  freeBytes: 'the free space on this disk', freeMb: 'the free memory of this PC', cores: 'the processor of this PC', totalBytes: 'counts files whose times have other lengths', rest: 'the same, by kind', len: 'the length of a file with times in it',
  workMs: 'how long the work took', spanMs: 'the same', took: 'the same', tookMs: 'the same', durationMs: 'the same', ms: 'the same', speedMs: 'the same',
};
const moving = new RegExp(`"(${Object.keys(MOVING).join('|')})":-?\\d+(\\.\\d+)?`, 'g');
const random = new RegExp(`"(${Object.keys(RANDOM).join('|')})":("[^"]*"|\\[[^\\]]*\\])`, 'g');

const HOUR = 3_600_000;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches a folder however it is written: `F:\a\b`, `F:\\a\\b`, `f:/a/b`, `//f/a/b`, `F%3A%5Ca%5Cb`, `F--a-b`. */
function folder(where) {
  const [drive, ...parts] = path.resolve(where).split(/[\\/]+/).filter(Boolean);
  const between = '(?:[\\\\/]+|%5C|%2F|-)';
  const first = /^[a-z]:$/i.test(drive) ? `(?:\\\\\\\\\\?\\\\|/{1,2})?${drive[0]}(?::|%3A|-)?` : `/?${escaped(drive)}`;
  return new RegExp([first, ...parts.map((part) => escaped(part).replaceAll('-', '[-_]'))].join(between), 'gi');
}

/** Where a digest is one of this run's own path, and nothing else tells: `sent` texts are checked against their content. */
const PLACES = [
  [/^data\/rewind\/([0-9a-f]{64})\//, 'the saved points of a folder, by the digest of its path'],
];
const HELD = [
  [/"sessionGuideDigests":\{[^}]*\}/g, 'the instructions of a session, which name files by their path'],
  [/"folder":"[0-9a-f]{64}"/g, 'the folder of a saved point, by its path and disk number'],
  [/"(grantsEpoch|permissionsRevision)":\s*"[0-9a-f]{64}"/g, 'a random mark made at every change of a permission'],
  [/"modeRevision":\s*"[0-9a-f]{64}"/g, 'the same, of the question about a plan'],
  [/"epoch":\s*"[0-9a-f]{64}",\s*"revision":\s*"[0-9a-f]{64}"/g, 'the same, of one conversation'],
];
/** Lists in a file whose order is a matter of time. */
const LISTS = { 'data/conversation-list.json': ['rows', 'file', 'rows are kept as they were read, by several threads'] };

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Where the AI's session was, in a saved point. Counted apart: a point that is closed in one engine alone would move every later id. */
const POINT_CURSOR = /"sealed":\s*(?:true|false),\s*"cursor":\s*\{[^{}]*\}/g;

export class Normal {
  /** `started` is when the run began: only times near it are the run's own; a stored or recorded one is compared. */
  constructor(world, started) {
    this.from = started - HOUR;
    this.to = Date.now() + 45 * 24 * HOUR;
    this.names = new Map();
    /** The folders above the world, which are as many as the checkout is deep. */
    this.above = new Set();
    for (let dir = path.dirname(world); !this.above.has(dir.toLowerCase()); dir = path.dirname(dir)) this.above.add(dir.toLowerCase());
    /** Digests that take in this run's own path; any other digest has to be the same. */
    this.digests = new Set();
    this.folders = [
      [folder(world), '<world>', 'each run has its own folder'],
      [folder(program('rust')[0]), '<engine>', 'the program that runs'],
      [folder(path.dirname(program('rust')[0])), '<programs>', 'where the program is'],
      [folder(ROOT), '<repo>', 'the checkout'],
      [folder(process.execPath), '<node>', 'the Node that runs the fake CLI'],
    ];
  }

  named(kind, value) {
    const held = `${kind} ${value.toLowerCase()}`;
    if (!this.names.has(held)) this.names.set(held, `<${kind} ${1 + [...this.names.keys()].filter((name) => name.startsWith(`${kind} `)).length}>`);
    return this.names.get(held);
  }

  /** Learns the digests of this run's path from the files on disk, before any text is read. */
  learn(files) {
    for (const [name, text] of files) {
      for (const [rule] of PLACES) if (rule.test(name)) this.digests.add(rule.exec(name)[1]);
      const sent = /^data\/sent\/.*?([0-9a-f]{64})\.txt$/.exec(name);
      if (sent && createHash('sha256').update(text).digest('hex') === sent[1] && this.text(text) !== text) this.digests.add(sent[1]);
      for (const [rule] of HELD) for (const found of text.match(rule) ?? []) for (const digest of found.match(/[0-9a-f]{64}/g) ?? []) this.digests.add(digest);
    }
    this.names.clear();
  }

  /** A compared file's text; `name` is its path in the world. */
  file(name, raw) {
    if (!(name in LISTS)) return this.text(raw);
    const [list, by] = LISTS[name];
    const held = this.value(JSON.parse(raw));
    // Which program wrote it last: a case that ends in the other engine names the other one.
    if ('build' in held) held.build = '<build>';
    held[list].sort((a, b) => a[by].localeCompare(b[by], 'en', { numeric: true }));
    return JSON.stringify(held);
  }

  near(digits) {
    const at = digits.length === 10 ? Number(digits) * 1000 : Number(digits);
    return at >= this.from && at <= this.to;
  }

  text(raw) {
    let text = raw;
    for (const [where, name] of this.folders) text = text.replace(where, name);
    return text
      .replace(moving, (_, name) => `"${name}":<${name}>`)
      .replace(random, (_, name) => `"${name}":<${name}>`)
      .replace(/(^|")[0-9a-f]{5,8}-[0-9a-f]{1,8}-[0-9a-f]{1,8}(?=[":]|$)/g, '$1<folder number>')
      .replace(/"(\w*identity)":\[[\d,]*\]/g, '"$1":<folder number>')
      // A server a case starts takes any free port.
      .replace(/(127\.0\.0\.1|localhost):\d{4,5}(?!\d)/g, '$1:<port>')
      .replace(/process-tree:\d+/g, 'process-tree:<pid>')
      // How many a CLI had started, its console among them, depends on when each one was seen: whether there was any is compared.
      .replace(/(?:"process-tree:<pid>",\s*)+(?="process-tree:<pid>")/g, '')
      .replace(/local-[0-9a-f]{12}(?![0-9a-f])/g, (id) => this.named('model', id))
      .replace(/"build":"[^"]*"/g, '"build":"<the program>"')
      // Only the new engine notes that a redo's messages were given back; 2.0 passes over the field. Narrower than explaining the whole record.
      .replace(/"messages_restored":true,/g, '')
      .replace(/Build commit: (?:[0-9a-f]{7,40}|unknown)/g, 'Build commit: <the program>')
      // A file's time with its nanoseconds.
      .replace(/\[(\d{10}),\d{1,9}\]/g, (all, digits) => (this.near(digits) ? '<time>' : all))
      .replace(POINT_CURSOR, (all) => all.replace(UUID, (id) => this.named('cursor', id)))
      // Generated ids, by the order they are met: which conversation is which still has to agree.
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => this.named('id', id))
      .replace(/(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi, (id) => this.named('id', id))
      // A folder of a digest's own name keeps texts that hold this run's path: the digest was checked against the text.
      .replace(/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/gi, (digest) => (this.digests.has(digest) ? this.named('digest', digest) : digest))
      .replace(/(?<![\w.])(\d{4}-\d\d-\d\d)T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)/g, (all) => (Date.parse(all) >= this.from && Date.parse(all) <= this.to ? '<time>' : all))
      .replace(/(?<![\w.-])(\d{13}|\d{10})(?:\.\d+)?(?![\w-])/g, (all, digits) => (this.near(digits) ? '<time>' : all));
  }

  /** Any JSON value, its keys in one order so ids are met in the same order whoever wrote it. */
  value(value, field = '') {
    // A request to the person has a short random id.
    if ((field === 'request' || field === 'id') && typeof value === 'string' && /^[0-9a-f]{8}$/.test(value)) return this.named('request', value);
    // A commit Faber makes carries the time it was made.
    if (field === 'commit' && typeof value === 'string' && /^[0-9a-f]{7,40}$/.test(value)) return this.named('commit', value);
    // What the person was shown of the app command, by a digest that takes in the folder's path.
    if (field === 'seen' && /^[0-9a-f]{64}$/.test(value)) return '<digest of the app command>';
    if (field in RANDOM && value) return `<${field}>`;
    if (field in MOVING && typeof value === 'number') return `<${field}>`;
    if (field === 'sessionGuideDigests') for (const digest of Object.values(value ?? {})) this.digests.add(digest);
    // The build of the model engine is chosen by the graphics card, and the speech model to recommend by the memory left.
    if (field === 'ownEngine' && value) return { ...value, size: '<size>' };
    if (value?.kit && value.models?.some((model) => typeof model.recommended === 'boolean')) return this.value({ ...value, models: value.models.map((model) => ({ ...model, recommended: '<recommended>' })) });
    if (typeof value === 'string') return this.text(value);
    if (typeof value === 'number') return Number.isFinite(value) && value > 1e9 && this.near(String(Math.trunc(value))) ? '<time>' : value;
    // A file's time: its seconds and nanoseconds.
    if (Array.isArray(value) && value.length === 2 && value.every(Number.isInteger) && String(value[0]).length === 10 && this.near(String(value[0]))) return '<time>';
    if (Array.isArray(value)) return value.map((item) => this.value(item));
    // The loopback server an Antigravity session gets: its port and its secret, as a list of arguments and variables.
    if (value?.name === 'FABER_AGY_MCP_SECRET') return { name: value.name, value: '<random>' };
    // Faber's own program is one file in Rust; from the sources it is Node on the command line's script.
    const flag = Array.isArray(value?.args) ? value.args.indexOf('--faber-conversation-mcp') : -1;
    const ours = flag === 0 || (flag === 1 && /[\\/]src[\\/]cli[\\/]main\.ts$/.test(value.args[0]));
    if (ours && value.args[flag + 1] !== '<port>') return this.value({ ...value, command: '<engine>', args: [value.args[flag], '<port>', ...value.args.slice(flag + 2)] });
    if (value && typeof value === 'object') {
      if (typeof value.sealed === 'boolean' && value.cursor) value = { ...value, cursor: Object.fromEntries(Object.entries(value.cursor).map(([name, id]) => [name, typeof id === 'string' ? id.replace(UUID, (one) => this.named('cursor', one)) : id])) };
      const marks = [value.grantsEpoch, value.permissionsRevision, value.modeRevision, ...(value.epoch ? [value.epoch, value.revision] : [])];
      for (const mark of marks) if (/^[0-9a-f]{64}$/.test(mark ?? '')) this.digests.add(mark);
      const key = (name) => (this.above.has(path.normalize(name).toLowerCase()) ? '<a folder above the world>' : this.text(name));
      return Object.fromEntries(Object.keys(value).sort().map((name) => [key(name), this.value(value[name], name)]));
    }
    return value;
  }
}

/** Puts together a reply sent in pieces, as the screen does (host/src/feed.rs says what each piece leaves out). */
function whole(before, now) {
  const message = { ...now };
  for (const words of ['text', 'thinking']) {
    const from = now[`${words}From`];
    if (from === undefined) continue;
    const held = before?.[words] ?? '';
    if (held.length < from) throw new Error(`a piece of ${now.id} starts at ${from}, after the ${held.length} characters the screen holds`);
    message[words] = held.slice(0, from) + now[words];
    delete message[`${words}From`];
  }
  if (now.toolsFrom !== undefined) {
    const old = before?.tools ?? [];
    const same = (step) => {
      const found = old.find((other) => other.id === step.id);
      if (!found) throw new Error(`step ${step.id} is said to be the same and the screen never had it`);
      return found;
    };
    message.tools = [...old.slice(0, now.toolsFrom), ...(now.tools ?? []).map((step) => (step.same ? same(step) : step))];
    delete message.toolsFrom;
  }
  return message;
}

const LAST_ONLY = new Set(['usage', 'context', 'list', 'catalog', 'commands', 'sitePictures']);
/** What a row of the running list says that moves with the clock and not with the work; a title comes from another job. */
const PASSING = ['now', 'since', 'settled', 'model', 'effort', 'title'];

/**
 * Events by conversation, in order. Updates of one reply are folded to what the screen ends up with, since how many there are
 * is a matter of time; so are the lists that are sent whole at every change.
 */
export function folded(said) {
  const byPlace = {};
  const messages = new Map();
  const place = (name) => (byPlace[name] ??= []);
  const last = (list, kind, entry) => {
    const at = list.findIndex((other) => other.kind === kind);
    if (at < 0) list.push({ kind, ...entry });
    else list[at] = { kind, ...entry };
  };
  const unlessSame = (list, kind, entry) => {
    const before = list.findLast((other) => other.kind === kind);
    if (JSON.stringify(before) !== JSON.stringify({ kind, ...entry })) list.push({ kind, ...entry });
  };
  for (const { event, order } of said) {
    if (order) {
      // The tray and the PC's sleep follow the running list, folded below.
      if (!['tray', 'awake'].includes(order.kind)) place('orders').push(order);
      continue;
    }
    const { type, conversationId, ...rest } = event;
    // Which build of the engine a PC gets, and so its size, is its graphics card's; how far a download is at each moment is time.
    if (type === 'localDownload' && (rest.download.engine || !['done', 'gone', 'paused'].includes(rest.download.state))) continue;
    // What a shell prints and when it ends is the shell's; the commands' answers are compared.
    if (type === 'terminal' || type === 'terminalExit') continue;
    const list = place(conversationId ?? 'everywhere');
    if (type === 'message') {
      const key = `${conversationId} ${rest.message.id}`;
      const held = messages.get(key);
      const message = whole(held?.message, rest.message);
      if (held) {
        held.message = message;
        if (held.states.at(-1) !== (message.status ?? null)) held.states.push(message.status ?? null);
      } else {
        const entry = { kind: 'message', states: [message.status ?? null], message };
        messages.set(key, entry);
        list.push(entry);
      }
    } else if (type === 'running') {
      const here = new Set(rest.items.map((item) => item.conversationId));
      for (const item of rest.items) {
        const shown = Object.fromEntries(Object.entries(item).filter(([name]) => !PASSING.includes(name)));
        unlessSame(place(item.conversationId), 'running', { item: shown });
      }
      for (const id of Object.keys(byPlace)) if (!here.has(id) && byPlace[id].some((entry) => entry.kind === 'running')) unlessSame(byPlace[id], 'running', { item: null });
    } else if (type === 'quota') last(list, `quota ${rest.vendor} ${rest.window}`, rest);
    else if (type === 'background') for (const item of rest.items) last(place(item.conversationId), `background ${item.id}`, { item });
    else if (LAST_ONLY.has(type)) last(list, type, rest);
    else unlessSame(list, type, rest);
  }
  // Lists sent whole and the running list come from other threads than the replies: their place among those is a matter of
  // time, so each kind keeps its own order and stands apart.
  const apart = ({ kind }) => LAST_ONLY.has(kind) || kind === 'running' || /^(quota|background) /.test(kind);
  // The ids of background commands are made up at each run, so what they run tells them apart.
  const rank = ({ kind, item }) => (kind.startsWith('background ') ? `background ${item.command} ${item.startedAt ?? ''}` : kind);
  for (const [name, list] of Object.entries(byPlace)) {
    byPlace[name] = [...list.filter(apart).sort((a, b) => rank(a).localeCompare(rank(b))), ...list.filter((entry) => !apart(entry))];
  }
  return byPlace;
}
