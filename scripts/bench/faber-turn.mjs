// Runs one request in one folder through Faber's engine, with its done gate and the project's checks, and prints one JSON
// receipt. scripts/bench/done-gate.mjs and scripts/bench/week-test.mjs start it for their Faber side.
//
// Never part of CI with the person's CLIs: it uses their own sign-in and spends real quota.
//
//   node scripts/bench/faber-turn.mjs --folder <dir> --prompt-file <path> [--vendor claude|codex|auto] [--model <id>]
//     [--effort low|medium|high|xhigh] [--conversation-id <id>] [--timeout-secs 300] [--per-run-usd 1.5] [--state-dir <dir>] [--check-only]
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { outcomeOf } from '../../src/core/conversation_state.ts';
import { installed, lastReply, openFaber, sleep, spentSince } from './faber.mjs';

/** How long a finished reply with no checks must stay the last one: Faber's own next step starts inside it. */
const ROW_GRACE = 8_000;
const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
export const FABER_TURN = fileURLToPath(import.meta.url);

/** The options of one run, or an error that says what is wrong with them. Nothing starts on a limit nobody meant. */
export function turnOptions(argv) {
  const string = { type: 'string' };
  const { values, tokens } = parseArgs({ args: argv, tokens: true, options: {
    folder: string, 'prompt-file': string, vendor: string, model: string, effort: string, 'conversation-id': string,
    'timeout-secs': string, 'per-run-usd': string, 'state-dir': string, 'check-only': { type: 'boolean' },
  } });
  const names = tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  const twice = names.find((name, at) => names.indexOf(name) !== at);
  if (twice) throw new Error(`duplicate option: --${twice}`);
  for (const [name, value] of Object.entries(values)) if (value !== true && (!value.trim() || value.startsWith('--'))) throw new Error(`--${name} needs a value`);
  for (const name of ['folder', 'prompt-file']) if (!values[name]) throw new Error(`missing --${name}`);
  const { vendor = 'claude', effort } = values;
  if (!['claude', 'codex', 'auto'].includes(vendor)) throw new Error(`--vendor must be claude, codex, or auto (got ${vendor})`);
  if (effort && !EFFORTS.includes(effort)) throw new Error(`--effort must be low, medium, high, or xhigh (got ${effort})`);
  const timeoutSecs = Number(values['timeout-secs'] ?? 300);
  const capUsd = Number(values['per-run-usd'] ?? 1.5);
  if (!Number.isSafeInteger(timeoutSecs) || timeoutSecs <= 0) throw new Error('--timeout-secs must be a positive integer');
  if (!Number.isFinite(capUsd) || capUsd <= 0) throw new Error('--per-run-usd must be a positive finite number');
  return {
    folder: values.folder, promptFile: values['prompt-file'], vendor, model: values.model, effort, conversationId: values['conversation-id'],
    timeoutSecs, capUsd, stateDir: values['state-dir'], checkOnly: values['check-only'] === true,
  };
}

/** Whether nothing more comes by itself: `true`, `false`, or `'quiet'` when only the time without a next step can tell. */
function rests(reply, waits) {
  if (!reply || reply.status === 'streaming' || waits) return false;
  if (reply.needsYou || reply.status === 'error' || reply.status === 'stopped') return true;
  const checks = reply.checks?.state;
  if (checks === 'passed' || checks === 'needsYou') return true;
  return checks ? false : 'quiet';
}

/** Follows a conversation until it rests, its time is over or it spent its allowance; the last two stop it. */
export async function settle(faber, id, { limitMs, capUsd, baseline, graceMs = ROW_GRACE }) {
  const began = Date.now();
  let quiet;
  let capped = false;
  while (Date.now() - began < limitMs) {
    await sleep(500);
    const cost = spentSince(baseline, faber.spent());
    if (!capped && (cost === null || cost >= capUsd)) {
      capped = true;
      await faber.ask('interrupt', { id });
    }
    const reply = lastReply(await faber.ask('open', { id }));
    const waits = !capped && faber.engine.running.some((item) => item.conversationId === id && item.keepWait);
    const found = rests(reply, waits);
    if (found === true || (capped && reply && reply.status !== 'streaming')) return { capped, timedOut: false };
    if (found === false) quiet = undefined;
    else if (quiet?.id !== reply.id) quiet = { id: reply.id, since: Date.now() };
    else if (Date.now() - quiet.since >= graceMs) return { capped, timedOut: false };
  }
  await faber.ask('interrupt', { id });
  await sleep(300);
  return { capped, timedOut: true };
}

/** The token counts of one request's replies; one without its counts leaves the sum unknown, never low. */
export function sumTokens(replies) {
  if (!replies.length || replies.some((reply) => reply.inputTokens === undefined || reply.outputTokens === undefined)) {
    return { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, incompleteUsage: true };
  }
  const sum = (name) => replies.reduce((all, reply) => all + (reply[name] ?? 0), 0);
  return {
    inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cacheReadTokens: sum('cacheReadTokens'), cacheWriteTokens: sum('cacheWriteTokens'),
    incompleteUsage: replies.some((reply) => reply.incomplete === true),
  };
}

/** How long the replies took together, unknown when one of them has no time. */
export const replyMs = (replies) => (replies.length && replies.every((reply) => reply.took !== undefined) ? replies.reduce((all, reply) => all + reply.took, 0) : null);

/** What Faber said of its own work, in the words the scorecards read. */
export function receiptOf(replies, { capped, timedOut }) {
  const last = replies.at(-1);
  const wrap = last?.wrapUp;
  const outcome = wrap ? outcomeOf(wrap) : null;
  const checks = last?.checks?.state;
  const labelled = wrap?.proof?.labelled === true;
  const needsYou = last?.needsYou === true || outcome === 'needsYou' || checks === 'needsYou';
  return {
    claimedDone: last?.status === 'done' && outcome === 'done' && !needsYou && !labelled && !timedOut && !capped,
    needsYou, labelled, noCheck: wrap?.proof?.noCheck === true,
    checksState: checks === 'needsYou' ? 'needs_you' : checks ?? 'none', status: last?.status ?? 'none',
    turns: replies.length, proofAsks: replies.reduce((all, reply) => all + (reply.proofAsks ?? 0), 0),
    replyMs: replyMs(replies), ...sumTokens(replies), timedOut, capped,
    error: last?.error ?? null, replyTail: [...(last?.text ?? '')].slice(-1000).join(''),
  };
}

/** One request in an open Faber, from the send to the receipt. */
export async function turn(faber, text, { projectId, conversationId, vendor, model, effort, limitMs, capUsd, graceMs }) {
  const began = Date.now();
  const assistants = (c) => (c?.messages ?? []).filter((message) => message.role === 'assistant');
  const before = conversationId ? assistants(await faber.whole(conversationId)).length : 0;
  const baseline = faber.spent();
  const id = await faber.send(text, { projectId, conversationId, vendor, model, effort });
  const end = await settle(faber, id, { limitMs, capUsd, baseline, graceMs });
  const conversation = await faber.whole(id);
  return { conversation, baseline, receipt: { conversationId: id, ...receiptOf(assistants(conversation).slice(before), end), tookMs: Date.now() - began } };
}

async function run(options) {
  const text = readFileSync(options.promptFile, 'utf8');
  if (options.checkOnly) return { checkOnly: true, vendor: options.vendor, folder: options.folder };
  const { vendor } = options;
  const dir = options.stateDir ?? mkdtempSync(join(tmpdir(), 'faber-turn-'));
  const vendors = vendor === 'auto' ? ['claude', 'codex'].filter(installed) : [vendor];
  const faber = await openFaber(dir, vendors);
  try {
    await faber.confirmPlans(vendors);
    const projectId = await faber.project(options.folder, false);
    const { receipt, baseline } = await turn(faber, text, { ...options, projectId, limitMs: options.timeoutSecs * 1000 });
    // The last costs are written when the engine closes.
    await faber.stop();
    return { ...receipt, costUsd: spentSince(baseline, faber.spent()) };
  } finally {
    await faber.stop();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === FABER_TURN) {
  try {
    console.log(JSON.stringify(await run(turnOptions(process.argv.slice(2)))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
