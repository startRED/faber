// Stands in for an AI CLI in a screen scenario: the rules of testkit/src/fake.rs, in Node, so a run needs no Rust program.
// The replay itself is the comparator's (scripts/compare/fake-cli.mjs), which has the same rules as testkit/src/replay.rs.
//
//   node fake-cli.ts [--faber-recording <file>] <the CLI's own arguments>
//
// Without the option it reads FABER_FAKE_RECORDING. A `*.setup.json` recording plays a whole first run (version, account
// status, sign-in, chat) and notes each call in FABER_FAKE_STATE_DIR/commands.jsonl, which the audit reads.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { load, Replay } from '../../../scripts/compare/fake-cli.mjs';

type Message = Record<string, unknown> & { method?: string; id?: unknown; params?: Record<string, unknown> };
type Entry = { dir: string; msg: Message };
type Setup = { vendor: string; version: string; chat: string; models?: string };

let args = process.argv.slice(2);
let recording = process.env.FABER_FAKE_RECORDING;
if (args[0] === '--faber-recording') {
  recording = args[1];
  args = args.slice(2);
}
const state = process.env.FABER_FAKE_STATE_DIR;
const say = (value: unknown) => process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
const is = (...expected: string[]) => args.length === expected.length && expected.every((arg, i) => args[i] === arg);
const entriesOf = (file: string): Entry[] => load(path.resolve(file)) as Entry[];

/** Replays the input lines. `strict` makes a mismatch a failure, as the setup replays do. */
async function session(entries: Entry[], options: { models?: string; waits: boolean; connected: boolean; strict: boolean }): Promise<number> {
  let replay = new Replay(entries);
  let selected = !options.waits;
  let all = entries;
  // The app keeps what a CLI says to itself and ends it at will, so a failed scenario reads this instead: what came in,
  // what was not expected and how much went back.
  const trace = (line: string) => { if (state) appendFileSync(path.join(state, 'cli.log'), `${process.pid} ${line.slice(0, 400)}\n`); };
  trace(`started ${args.join(' ').slice(0, 80)}`);
  let told = 0;
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line) as Message;
    let out: Message[] = [];
    if (msg.method === 'account/read') {
      out = [{ id: msg.id, result: { account: options.connected ? { type: 'chatgpt', planType: 'pro' } : null } }];
    } else if (msg.method === 'account/rateLimits/read') {
      const limits = all.find((entry) => entry.dir === 'out' && entry.msg.method === 'account/rateLimits/updated');
      out = [{ id: msg.id, result: { rateLimits: options.connected ? (limits?.msg.params?.rateLimits ?? null) : null } }];
    } else if (selected) {
      out = replay.feed(msg) as Message[];
    } else if (msg.method === 'initialize') {
      out = [{ id: msg.id, result: { userAgent: 'faber-setup-replay', platformFamily: 'windows', platformOs: 'windows' } }];
    } else if (msg.method !== 'initialized') {
      if (msg.method === 'model/list' && options.models) {
        const listed = entriesOf(options.models);
        const answer = listed.find((entry) => entry.dir === 'out' && Array.isArray((entry.msg.result as { data?: unknown })?.data));
        if (answer) {
          say({ id: msg.id, result: answer.msg.result });
          continue;
        }
        all = listed;
      }
      const start = all.findIndex((entry) => entry.dir === 'in' && entry.msg.method === 'initialized');
      replay = new Replay(all.slice(start + 1));
      selected = true;
      out = replay.feed(msg) as Message[];
    }
    trace(`in ${line}`);
    for (; told < replay.mismatches.length; told++) trace(`MISMATCH ${replay.mismatches[told]}`);
    trace(`out ${out.length}: ${out.map((o) => (o as { type?: string; method?: string }).type ?? (o as { method?: string }).method ?? 'answer').join(' ')}`);
    for (const answer of out) {
      if ('faber_hold' in answer) {
        // The scenario writes `release` in the state folder; a minute at most.
        for (let tries = 0; state && tries < 1200 && !existsSync(path.join(state, 'release')); tries++) await new Promise((done) => setTimeout(done, 50));
      } else if ('faber_pause' in answer) await new Promise((done) => setTimeout(done, Number(answer.faber_pause)));
      else say(answer);
    }
  }
  if (replay.mismatches.length) console.error(replay.mismatches.join('\n'));
  return options.strict && replay.mismatches.length ? 1 : 0;
}

async function setup(file: string): Promise<number> {
  const spec = JSON.parse(readFileSync(file, 'utf8')) as Setup;
  if (!state) throw new Error('Setup replay requires an isolated FABER_FAKE_STATE_DIR');
  const claude = spec.vendor === 'claude';
  const marker = path.join(state, `${spec.vendor}.signed-in`);
  const note = (record: unknown) => appendFileSync(path.join(state, 'commands.jsonl'), `${JSON.stringify(record)}\n`);
  const born = Math.round(performance.timeOrigin * 1000);
  const login = claude ? ['auth', 'login'] : ['login'];
  const targets = [path.join(state, 'commands.jsonl'), ...(is(...login) ? [marker] : [])];
  note({ pid: process.pid, born, cwd: process.cwd(), vendor: spec.vendor, args, targets });
  try {
    if (args[0] === '--version') return say(spec.version), 0;
    if (is(...(claude ? ['auth', 'status'] : ['login', 'status']))) {
      const connected = existsSync(marker);
      if (claude) say({ loggedIn: connected, subscriptionType: connected ? 'max' : null, authMethod: 'claude.ai' });
      else console.error(connected ? 'Logged in using ChatGPT' : 'Not logged in');
      return connected ? 0 : 1;
    }
    if (is(...login)) {
      writeFileSync(marker, 'true');
      return say('Fake sign-in complete'), 0;
    }
    const folder = path.dirname(file);
    return await session(entriesOf(path.resolve(folder, spec.chat)), {
      ...(spec.models ? { models: path.resolve(folder, spec.models) } : {}), waits: !claude, connected: existsSync(marker), strict: true,
    });
  } finally {
    note({ exited: process.pid, born });
  }
}

async function main(): Promise<number> {
  if (!recording) throw new Error('set FABER_FAKE_RECORDING to a recording under tests/fixtures');
  if (recording.endsWith('.setup.json')) return setup(recording);
  if (is('auth', 'status')) return say({ loggedIn: true, subscriptionType: 'max', authMethod: 'claude.ai' }), 0;
  if (is('--help')) return say('Usage: claude [options] [prompt]\n\nOptions:\n  -p, --print   Print the response and exit'), 0;
  // Antigravity recordings are not ported yet; the scenarios that use them say so.
  if (args[0] === 'acp' || path.basename(path.dirname(recording)) === 'agy') throw new Error('this fake does not replay Antigravity yet');
  let entries = entriesOf(recording);
  // A second recording in a file belongs to a process started with these arguments.
  const at = entries.findIndex((entry) => entry.dir === 'in' && entry.msg._faberStart);
  if (at >= 0) {
    const flags = Object.entries(entries[at]?.msg._faberStart as Record<string, string>);
    const matches = flags.every(([flag, value]) => args.some((arg, i) => arg === flag && args[i + 1] === value));
    entries = matches ? entries.slice(at) : entries.slice(0, at);
  }
  return session(entries, { waits: false, connected: true, strict: false });
}

main().then((code) => { process.exitCode = code; }, (error: Error) => {
  console.error(`fake-cli: ${error.message}`);
  process.exitCode = 1;
});
