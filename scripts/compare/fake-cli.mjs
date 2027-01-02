// Stands in for the AI CLIs of both engines: replays a recording of tests/fixtures and writes down how it was started and
// what it was sent, which the comparator compares too. The same rules as the Rust fake (testkit/src/fake.rs, replay.rs),
// in Node so a run needs no Rust program.
//
// With no recording named it answers any words with `<vendor>/chat.jsonl`; a small job (a title, a commit message) always
// gets the fixed answer of `JOBS`.
//
//   node fake-cli.mjs <world folder> <claude|codex|gemini> <the CLI's own arguments>
//
// `<world>/fake/use.json` names the recording of the next process of each vendor: `{"claude":"claude/chat.jsonl"}`, or
// `{"claude":{"file":"claude/chat.jsonl","any":true}}` to answer any words with that recording, again and again.
// With `"hold":true` it answers no turn before the case releases it; with `"credits":true` the account pays past its plan.
// While `<world>/fake/hold-now` is there, a process that already runs holds its next turn too, and says so in `held`.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { eachLine } from './lines.mjs';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../tests/fixtures');
const GUIDE = "Faber's own guide: ";

export function load(file) {
  return readFileSync(path.isAbsolute(file) ? file : path.join(FIXTURES, file), 'utf8')
    .split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
}

/** The line that points to the guide goes ahead of a first input and is not the person's text. */
function personText(content) {
  const strip = (text) => {
    const end = text.startsWith(GUIDE) ? text.indexOf('\n\n') : -1;
    return end < 0 ? text : text.slice(end + 2);
  };
  if (typeof content === 'string') return strip(content);
  return Array.isArray(content) ? content.map((part) => (typeof part.text === 'string' ? { ...part, text: strip(part.text) } : part)) : content;
}

/** Keys in one order, so two writers of the same JSON compare equal. */
const plain = (value) => JSON.stringify(value, (_, held) => (held && typeof held === 'object' && !Array.isArray(held)
  ? Object.fromEntries(Object.entries(held).sort(([a], [b]) => (a < b ? -1 : 1))) : held));

/** What must match between what the engine sends and what was recorded. */
export function key(msg) {
  const { method, id } = msg;
  if (method === 'turn/start') return `turn/start ${id} ${plain(personText(msg.params?.input))}`;
  if (method === 'turn/steer') return `turn/steer ${id} ${plain(msg.params?.input)}`;
  if (method) return id === undefined || id === null ? method : `${method} ${JSON.stringify(id)}`;
  if (id !== undefined && id !== null) return `answer ${JSON.stringify(id)} ${typeof msg.result?.decision === 'string' ? msg.result.decision : ''}`;
  if (msg.type === 'user') return `user ${plain(personText(msg.message?.content))}`;
  if (msg.type === 'control_request') return `control_request ${msg.request?.subtype ?? ''}`;
  if (msg.type === 'control_response') return `control_response ${msg.response?.request_id ?? ''} ${msg.response?.response?.behavior ?? 'ok'}`;
  return msg.type ?? '';
}

const isTurn = (msg) => msg.type === 'user' || msg.method === 'turn/start';
const opensThread = (msg) => msg.method === 'thread/start' || msg.method === 'thread/resume';
const registersHooks = (msg) => msg?.type === 'control_request' && msg.request_id === 'faber-hooks' && msg.request?.subtype === 'initialize';

export class Replay {
  constructor(entries, any = false) {
    this.entries = entries;
    this.any = any;
    this.at = 0;
    this.started = false;
    this.tags = new Map();
    this.mismatches = [];
  }

  feed(msg) {
    const expected = this.entries[this.at];
    const recorded = expected?.dir === 'in' ? expected.msg : undefined;
    const first = !this.started;
    this.started = true;
    if (first && registersHooks(msg) && !registersHooks(recorded)) {
      return [{ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { capabilities: ['mcp_call_check_permissions_v1'] } } }];
    }
    if (msg.method !== recorded?.method) {
      // What the CLI has installed of its own, asked as a thread opens: nothing.
      if (/^faber-outside-(skills|hooks)-/.test(msg.id)) return [{ id: msg.id, result: { data: [] } }];
      if (['skills/list', 'thread/name/set'].includes(msg.method)) return [];
      if (msg.method === 'config/read') return [{ id: msg.id, result: { config: {} } }];
      // Asked of the newer releases only, before a thread at rest is let go.
      if (msg.method === 'thread/goal/get') return [{ id: msg.id, result: { goal: null } }];
      if (msg.method === 'thread/unsubscribe') return [{ id: msg.id, result: { status: 'notLoaded' } }];
    }
    if (this.any && isTurn(msg)) return this.anyTurn(msg);
    // The recording opens a thread; one more, or a conversation that takes its own up again, is answered the same.
    if (this.any && opensThread(msg) && (recorded?.method === 'thread/start' || recorded?.method === msg.method)) {
      this.at += 1;
      return this.outputs().map((out) => (out?.id === recorded.id && !out.method ? { ...out, id: msg.id } : out));
    }
    const wanted = recorded?._faberReportContains;
    const report = msg.result?.contentItems?.[0]?.text ?? msg.response?.response?.mcp_response?.result?.content?.[0]?.text;
    if (wanted && !report?.includes(wanted)) this.mismatches.push('helper report did not contain the recorded text');
    else if (!recorded || key(msg) !== key(recorded)) this.mismatches.push(`sent ${key(msg)}, recorded ${recorded ? key(recorded) : '(no input expected)'}`);
    else {
      if (msg.method === 'turn/steer' && recorded.params?.clientUserMessageId) {
        this.tags.set(`${recorded.params.threadId} ${recorded.params.clientUserMessageId}`, msg.params.clientUserMessageId);
      }
      this.at += 1;
    }
    return this.outputs();
  }

  outputs() {
    const out = [];
    for (; this.entries[this.at]?.dir === 'out'; this.at += 1) {
      const msg = structuredClone(this.entries[this.at].msg);
      const item = msg?.params?.item;
      const tag = item?.type === 'userMessage' && this.tags.get(`${msg.params.threadId} ${item.clientId}`);
      if (tag) item.clientId = tag;
      out.push(msg);
    }
    return out;
  }

  /** Any words get the next recorded turn, from the first again after the last, with the id that was asked. */
  anyTurn(msg) {
    const next = (from) => this.entries.findIndex((entry, i) => i >= from && entry.dir === 'in' && isTurn(entry.msg));
    let at = next(this.at);
    if (at < 0) at = next(0);
    const asked = this.entries[at].msg.id;
    this.at = at + 1;
    return this.outputs().map((out) => (asked !== undefined && out?.id === asked && !out.method ? { ...out, id: msg.id } : out));
  }
}

/**
 * The threads of one Codex process, which answers any words in each. A recording has one thread: each further one, and one
 * that another process opened, plays it again from its opening under an id of its own.
 */
export class Threads {
  constructor(entries, first) {
    this.entries = entries;
    this.opening = entries.findIndex((entry) => entry.dir === 'in' && opensThread(entry.msg));
    this.recorded = entries.find((entry) => entry.dir === 'out' && entry.msg?.result?.thread?.id)?.msg.result.thread.id;
    this.first = first;
    this.open = new Map();
  }

  of(msg) {
    const asked = msg.params?.threadId;
    if (!this.recorded || !opensThread(msg)) return this.open.get(asked) ?? this.first;
    const id = asked ?? (this.open.size === 0 ? this.recorded : randomUUID());
    if (!this.open.has(id)) {
      const its = id === this.recorded && this.open.size === 0 ? this.first : new Replay(JSON.parse(JSON.stringify(this.entries).replaceAll(this.recorded, id)), true);
      if (its !== this.first) Object.assign(its, { at: this.opening, started: true });
      this.open.set(id, its);
    }
    return this.open.get(id);
  }
}

/** The small jobs Faber gives the cheapest model, told by the first words of their instructions, and what the fake answers. */
const READ = { kind: 'code', difficulty: 'medium', check: 'machine', scope: 'tight', best: false, confidence: 0.9 };
/** The name every chat gets when its title is asked for. */
export const TITLE = 'A short title';
const JOBS = [
  ['Name the conversation', TITLE],
  ["You classify a user's request once", JSON.stringify({ ...READ, size: 'small', risk: 'low', new_subject: false, clarify: 'clear', question: '', title: 'A read title' })],
  ["You classify a user's request for a router", JSON.stringify(READ)],
  ['You read the first request', '{"verdict":"clear","question":""}'],
  ['Write a git commit message', 'feat: change the site\n\nThe page says hello.'],
  ['You read one finished piece of work', JSON.stringify({ topic: 'tests', when: 'changing the page', how: ['run node --test'], say: 'Faber will run the tests.', example: 'The tests found it.', sort: 'way', command: null, path: null, changes: false, everywhere: false, conflicts: false })],
  ['You answer a quick side question', 'A side answer.'],
];
const jobFor = (instructions) => JOBS.find(([start]) => instructions?.startsWith(start))?.[1];

/** A recorded answer with its words replaced by `text`: said in one piece, and without the quota it told of. */
function reworded(outputs, text) {
  const say = (item) => (item?.type === 'agentMessage' ? { ...item, text } : item);
  let said = false;
  return outputs.filter((msg) => msg.type !== 'rate_limit_event' && msg.method !== 'item/agentMessage/delta' && !(msg.event?.delta?.type === 'text_delta' && (said || !(said = true)))).map((msg) => {
    if (msg.event?.delta?.type === 'text_delta') return { ...msg, event: { ...msg.event, delta: { ...msg.event.delta, text } } };
    if (msg.type === 'assistant') return { ...msg, message: { ...msg.message, content: [{ type: 'text', text }] } };
    if (msg.type === 'result') return { ...msg, result: text };
    if (msg.params?.item) return { ...msg, params: { ...msg.params, item: say(msg.params.item) } };
    if (msg.params?.turn?.items) return { ...msg, params: { ...msg.params, turn: { ...msg.params.turn, items: msg.params.turn.items.map(say) } } };
    return msg;
  });
}

/** What Claude Code answers about its background commands and the server of an MCP app, which no recording holds. */
const TOOLS = [
  { name: 'show', annotations: { readOnly: true }, _meta: { ui: { resourceUri: 'ui://maps/view' } } },
  { name: 'add', annotations: { readOnly: false } },
  { name: 'inner', annotations: { readOnly: true }, _meta: { ui: { visibility: ['model'] } } },
];
const CONTROL = {
  stop_task: () => ({}),
  mcp_status: () => ({ mcpServers: [{ name: 'maps', status: 'connected', tools: TOOLS }] }),
  mcp_read_resource: ({ uri }) => ({ contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: '<p>A map</p>', _meta: { ui: { csp: { connectDomains: ['https://example.com'] } } } }] }),
  mcp_call: ({ tool, arguments: given }) => ({ content: [{ type: 'text', text: `${tool} ${JSON.stringify(given)}` }] }),
};
function claudeControl(msg) {
  const answer = msg.type === 'control_request' && CONTROL[msg.request?.subtype];
  return answer ? [{ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: answer(msg.request) } }] : undefined;
}

/** Codex's account questions and its model list, answered the same in every process. */
function codexAccount(msg, entries) {
  const answer = (result) => [{ id: msg.id, result }];
  if (msg.method === 'account/read') return answer({ account: { type: 'chatgpt', planType: 'pro' } });
  if (msg.method === 'account/rateLimits/read') {
    const limits = entries.find((entry) => entry.dir === 'out' && entry.msg.method === 'account/rateLimits/updated');
    return answer({ rateLimits: limits?.msg.params.rateLimits ?? null });
  }
  if (msg.method === 'model/list') return answer(load('codex/models.jsonl').find((entry) => entry.dir === 'out' && Array.isArray(entry.msg.result?.data)).msg.result);
  return undefined;
}

/** One process of an Antigravity ACP recording, with the ids the engine used. */
function* antigravity(entries) {
  const ids = new Map();
  let reply = [];
  let at = 0;
  while (at < entries.length) {
    const entry = entries[at];
    if (entry.dir === 'in') {
      let msg = yield reply;
      reply = [];
      if (['session/set_mode', 'session/set_config_option'].includes(msg.method) && entry.msg.method !== msg.method) {
        reply = [{ jsonrpc: '2.0', id: msg.id, result: {} }];
        continue;
      }
      let expected = entry.msg;
      if (expected.method === 'session/set_model' && msg.method !== 'session/set_model') {
        // The recording picked a model; an engine on the CLI's default leaves the exchange out.
        at += 2;
        expected = entries[at].msg;
      }
      if (msg.method !== expected.method) throw new Error(`ACP request differs from the recording: sent ${msg.method}, recorded ${expected.method}`);
      if (expected.method && expected.id !== undefined) ids.set(JSON.stringify(expected.id), msg.id);
    } else if (entry.dir === 'stdout') {
      const msg = JSON.parse(entry.msg);
      if (!msg.method && ids.has(JSON.stringify(msg.id))) msg.id = ids.get(JSON.stringify(msg.id));
      reply.push(msg);
    } else if (entry.dir === 'exit') break;
    at += 1;
  }
  yield reply;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function main([world, vendor, ...args]) {
  const folder = path.join(world, 'fake');
  mkdirSync(path.join(folder, 'calls'), { recursive: true });
  const log = path.join(folder, 'calls', `${process.hrtime.bigint()}-${process.pid}.jsonl`);
  const note = (record) => appendFileSync(log, `${JSON.stringify(record)}\n`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(FABER_|CLAUDE|CODEX|ANTHROPIC|OPENAI|GEMINI|DISABLE_|MCP_|MAX_)/i.test(name)));
  note({ vendor, pid: process.pid, args, cwd: process.cwd(), env });
  process.on('exit', () => note({ rests: true }));
  const say = (value) => process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
  const is = (...expected) => args.length === expected.length && expected.every((arg, i) => args[i] === arg);
  const leave = (code) => { process.exitCode = code; };

  if (is('--version')) return say(vendor === 'claude' ? '2.1.200 (Claude Code)' : 'codex-cli 0.140.0');
  if (is('--help')) return say('Usage: claude [options] [prompt]\n\nOptions:\n  -p, --print   Print the response and exit');
  if (is('auth', 'status')) return say({ loggedIn: true, subscriptionType: 'max', authMethod: 'claude.ai' });
  if (is('login', 'status')) return process.stderr.write('Logged in using ChatGPT\n');

  const chosen = existsSync(path.join(folder, 'use.json')) ? JSON.parse(readFileSync(path.join(folder, 'use.json'), 'utf8'))[vendor] : undefined;
  const { file, any, hold, credits } = typeof chosen === 'string' ? { file: chosen, any: false } : chosen ?? {};
  const held = async () => {
    writeFileSync(path.join(folder, 'held'), '');
    while (!existsSync(path.join(folder, 'release'))) await sleep(20);
  };
  const chat = vendor === 'gemini' ? undefined : `${vendor}/chat.jsonl`;
  let job = jobFor(args[args.indexOf('--system-prompt') + 1]);
  let entries = file && !job ? load(file) : chat && !file || job ? load(chat) : [];
  // A second recording in a file belongs to a process started with these arguments.
  const gated = entries.findIndex((entry) => entry.dir === 'in' && entry.msg?._faberStart);
  if (gated >= 0) {
    const flags = Object.entries(entries[gated].msg._faberStart);
    entries = flags.every(([flag, value]) => args.some((arg, i) => arg === flag && args[i + 1] === value)) ? entries.slice(gated) : entries.slice(0, gated);
  }
  let replay = new Replay(entries, any || !!job || !file);
  const threads = vendor === 'codex' && any && !job ? new Threads(entries, replay) : undefined;
  const acp = vendor === 'gemini' && entries.length ? antigravity(entries) : undefined;
  acp?.next();

  // A case ends it by a file, never by its process id, which may be another program's by then.
  const began = Date.now();
  setInterval(() => { if (statSync(path.join(folder, `die-${vendor}`), { throwIfNoEntry: false })?.mtimeMs > began) process.exit(1); }, 40).unref();

  // The control questions are answered at once, also while a recording is held; the rest waits for its turn.
  const waiting = [];
  let wake = () => {};
  let closed = false;
  let busy = false;
  eachLine(process.stdin, (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    note({ in: msg, at: Date.now() });
    const answer = vendor === 'claude' && claudeControl(msg);
    if (answer) {
      answer.forEach(say);
      if (!busy) note({ rests: true });
    } else {
      waiting.push(msg);
      wake();
    }
  }, () => { closed = true; wake(); });

  for (;;) {
    while (!waiting.length && !closed) await new Promise((done) => { wake = done; });
    if (!waiting.length) break;
    const msg = waiting.shift();
    busy = true;
    let out;
    let plays = replay;
    try {
      // The process that only reads the plan's limits.
      if (msg.request_id === 'limits-init') replay = new Replay(credits ? JSON.parse(JSON.stringify(load('claude/usage-control.jsonl')).replaceAll('"is_enabled":false', '"is_enabled":true')) : load('claude/usage-control.jsonl'));
      if (msg.method === 'thread/start' && !job && (job = jobFor(msg.params?.baseInstructions))) {
        const at = replay.at;
        replay = new Replay(load(chat), true);
        replay.at = at;
      }
      if (vendor === 'gemini') out = acp ? acp.next(msg).value ?? [] : accountOnly(msg);
      else out = (vendor === 'codex' && codexAccount(msg, entries)) || (plays = (!job && threads?.of(msg)) || replay).feed(msg);
      if (job && isTurn(msg)) out = reworded(out, job);
    } catch (error) {
      note({ mismatch: String(error.message), at: Date.now() });
      return leave(1);
    }
    for (const mismatch of plays.mismatches.splice(0)) note({ mismatch, at: Date.now() });
    if ((hold || existsSync(path.join(folder, 'hold-now'))) && !job && isTurn(msg)) await held();
    for (const answer of out) {
      // What a CLI should never say goes out too, as it was written.
      if (answer === null || typeof answer !== 'object') say(JSON.stringify(answer));
      else if ('faber_hold' in answer) await held();
      else if ('faber_pause' in answer) await sleep(Number(answer.faber_pause) || 0);
      // It says why on its error output and ends, as a CLI does with a session it no longer has.
      else if ('faber_die' in answer) return process.stderr.write(`${answer.faber_die}\n`, () => process.exit(1));
      else say(answer);
    }
    // Everything asked so far is answered: the comparator waits for this before it looks.
    busy = waiting.length > 0;
    note({ rests: true });
  }
}

/** Antigravity with no recording answers the account check: signed in, with one model. */
function accountOnly(msg) {
  const answer = (result) => [{ jsonrpc: '2.0', id: msg.id, result }];
  if (msg.method === 'initialize') return answer({ protocolVersion: 1, agentInfo: { name: 'Antigravity ACP Server' } });
  if (msg.method === 'session/new') {
    return answer({ sessionId: '00000000-0000-4000-8000-000000000001', models: { currentModelId: 'gemini-4-neon-high', availableModels: [{ modelId: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' }] } });
  }
  return [{ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } }];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
