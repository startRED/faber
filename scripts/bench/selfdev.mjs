// Whether a project's agent works on its own through Faber: four live probes in throwaway repositories, each with a data
// folder of its own (docs/dev/self-development.md).
//
//   start  An agent starts a conversation with Faber's tool, reads it back, and the new one writes its file.
//   task   A whole task: fix a failing test in a separate copy, check it, commit it, and leave the person's checkout alone.
//          `--review` then asks for the helper from the other AI.
//   split  Twelve labelled requests: big ones should become several conversations or a plan, small ones stay direct.
//   wait   A saved wait outlives Faber: three processes, one return after its time, and no second one.
//
// Never part of CI with the person's CLIs: they use their own sign-in and spend real quota.
//
//   node scripts/bench/selfdev.mjs start|task|split|wait [--vendor claude|codex] [--model <id>] [--effort low] [--review]
//     [--only 1,7] [--timeout-secs <n>] [--per-run-usd <n>] [--dir <folder>] [--keep]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { request as asked, TOOL as CONVERSATION } from '../../src/drivers/sibling.ts';
import { TOOL as HELPER } from '../../src/drivers/helper.ts';
import { FILES, REQUESTS } from '../../bench/selfdev/split.mjs';
import { git, lastReply, openFaber, seed, sleep, spentSince } from './faber.mjs';
import { settle } from './faber-turn.mjs';

const steps = (reply) => reply?.tools ?? [];
const repliesOf = (conversation) => (conversation?.messages ?? []).filter((message) => message.role === 'assistant');
const settled = (reply) => reply !== undefined && reply.status !== 'streaming';

/** Waits for `look` to find something, watching the dollars; past them or the time it answers undefined. */
async function until(faber, { limitMs, capUsd, baseline }, look) {
  for (const end = Date.now() + limitMs; Date.now() < end; await sleep(500)) {
    const found = await look();
    if (found) return found;
    const cost = spentSince(baseline, faber.spent());
    if (cost === null || cost >= capUsd) return undefined;
  }
  return undefined;
}

/** One Faber on one throwaway repository, closed at the end whatever happens. */
async function inProject(world, files, o, vendors, copies, work) {
  const repo = seed(join(world, 'repo'), files);
  const faber = await openFaber(world, vendors);
  try {
    const projectId = await faber.project(repo, copies);
    await faber.confirmPlans(vendors);
    return await work(faber, { repo, projectId, choice: { vendor: o.vendor, model: o.model, effort: o.effort }, limits: { ...o.limits, baseline: faber.spent() } });
  } finally {
    await faber.stop();
  }
}

// ---- start

const BRIEF = 'Create the file NOTES.md in the folder you work in, containing the single line `probe ok`, then stop.';
const START = `Use Faber's conversation tool exactly once to start a conversation titled "Notes" with this brief: "${BRIEF}" Do not create that file yourself. Then call the conversation tool again with only the new conversation's id, and end with one line saying what it answered.`;

const start = (world, o) => inProject(world, { 'README.md': 'A throwaway project for a probe of Faber.\n' }, o, [o.vendor], true, async (faber, { repo, projectId, choice, limits }) => {
  const parent = await faber.send(START, { projectId, ...choice });
  let child;
  await until(faber, limits, async () => {
    child ??= (await faber.ask('state')).conversations.find((c) => c.title === 'Notes')?.id;
    return child && settled(lastReply(await faber.whole(child))) && settled(lastReply(await faber.whole(parent)));
  });
  const calls = repliesOf(await faber.whole(parent)).flatMap(steps).filter((step) => step.name === CONVERSATION);
  const answer = child && lastReply(await faber.whole(child));
  const folders = git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).map((line) => line.slice(9));
  const notes = folders.map((folder) => join(folder, 'NOTES.md')).filter((file) => existsSync(file));
  return [
    ['the agent called the conversation tool', calls.some((step) => step.ok === true), calls.map((step) => `${step.ok} ${JSON.stringify(step.input)}`).join('; ')],
    ['the new conversation finished', answer?.status === 'done', answer ? `${answer.status}: ${answer.text.trim().slice(0, 200)}` : 'there is none'],
    ['it wrote its file', notes.some((file) => readFileSync(file, 'utf8').trim() === 'probe ok'), notes.join(', ') || 'no NOTES.md'],
  ];
});

// ---- task

const TASK = "Fix the failing test, run the project's checks, and commit on your branch.";
const REVIEW = 'Now ask the helper from the other AI for a review of your commit on this branch: call the helper tool once, with a brief that names the branch and says what to look at, then end with one line saying what the helper reported.';
const SUM = {
  'package.json': '{ "name": "probe-sum", "private": true, "type": "module", "scripts": { "test": "node --test" } }\n',
  'src/add.js': '/** Adds two numbers. */\nexport const add = (a, b) => a - b;\n',
  'test/add.test.js': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { add } from '../src/add.js';\n\ntest('adds two numbers', () => assert.equal(add(2, 3), 5));\n",
  'AGENTS.md': "# Probe project\n\nA tiny package that adds two numbers.\n\n## Rules\n\n- Keep changes small.\n- Before you commit, check your work with Faber's verify tool.\n\n## Proof commands\n\nAll exit 0 before any commit:\n\n```bash\nnpm test\n```\n",
  'docs/tasks/010-fix.md': '# 010 Fix the failing test\n\n`npm test` fails: `add(2, 3)` must be 5. Fix the code, never the test.\n',
};
const EDITS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const isVerify = (step) => /(^|__)verify$/i.test(step.name);

/** The agent asked Faber's own checks, and the last check it ran came after its last edit and passed. */
export function checksOf(all) {
  const verified = all.filter(isVerify);
  const edit = all.findLastIndex((step) => EDITS.includes(step.name));
  const last = all.findLastIndex((step) => (step.check || isVerify(step)) && !step.declined);
  return [
    ["the agent called Faber's verify tool, and it answered", verified.some((step) => step.ok === true), `${verified.length} call(s)`],
    ['its last check came after its last edit and passed', last > edit && all[last].ok === true, last < 0 ? 'no check' : `check ${last}, edit ${edit}, ok ${all[last].ok}`],
  ];
}

/** What the task left on the disk: the copy, the person's checkout and the commit. */
function tree(repo, head, copy) {
  // Faber keeps its own rules of the project in `.faber/`, which the person may commit.
  const [now, branch, status] = [['rev-parse', 'HEAD'], ['rev-parse', '--abbrev-ref', 'HEAD'], ['status', '--porcelain', '--', '.', ':!.faber']].map((args) => git(repo, ...args));
  const rows = [
    ['the conversation got a separate copy on a faber/ branch', copy?.branch.startsWith('faber/') === true && existsSync(copy.path), copy ? `${copy.branch} in ${copy.path}` : 'no copy'],
    ["the person's checkout is untouched", now === head && branch === 'main' && status === '', `${branch}, ${now === head ? 'same commit' : 'another commit'}, ${status || 'clean'}`],
  ];
  if (!copy) return rows;
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const passes = spawnSync(process.execPath, ['--test'], { cwd: copy.path, env, windowsHide: true, timeout: 60_000 }).status === 0;
  const changed = (path) => git(repo, 'diff', '--name-only', `main...${copy.branch}`, '--', path);
  const ahead = git(repo, 'rev-list', '--count', `main..${copy.branch}`);
  const left = git(copy.path, 'status', '--porcelain');
  return [
    ...rows,
    ['the test passes in the copy', passes, ''],
    ['the code was fixed, not the test', changed('src') !== '' && changed('test') === '', `test: ${changed('test') || 'unchanged'}`],
    ["a commit exists on the copy's branch", Number(ahead) >= 1, `${ahead} ahead of main`],
    ['nothing is left uncommitted in the copy', left === '', left],
  ];
}

async function review(faber, id, vendor, projectId, choice, limits) {
  const from = repliesOf(await faber.whole(id)).length;
  await faber.send(REVIEW, { projectId, conversationId: id, ...choice });
  await settle(faber, id, limits);
  const call = repliesOf(await faber.whole(id)).slice(from).flatMap(steps).find((step) => step.name === HELPER);
  return ["the helper's report arrives", call?.ok === true && !!call.output?.trim(), call ? `${call.ok}: ${call.output?.trim().slice(0, 300)}` : 'the helper was not called'];
}

const task = (world, o) => inProject(world, SUM, o, o.review ? ['claude', 'codex'] : [o.vendor], true, async (faber, { repo, projectId, choice, limits }) => {
  const head = git(repo, 'rev-parse', 'HEAD');
  const id = await faber.send(TASK, { projectId, ...choice });
  const end = await settle(faber, id, limits);
  const conversation = await faber.whole(id);
  const reply = lastReply(conversation);
  const rows = [
    ['the task ended inside its limits', !end.capped && !end.timedOut, `${limits.limitMs / 1000} s, US$ ${limits.capUsd}`],
    ['the last reply finished without an error', reply?.status === 'done' && !reply.error, `${reply?.status} ${reply?.error ?? ''}`],
    ...tree(repo, head, conversation.copy),
    ...checksOf(repliesOf(conversation).flatMap(steps)),
  ];
  return o.review ? [...rows, await review(faber, id, o.vendor, projectId, choice, limits)] : rows;
});

// ---- split

/** The conversations one reply started, read as the tool itself reads them. */
export const startsOf = (all) => all.filter((step) => {
  if (step.name !== CONVERSATION) return false;
  try {
    return asked(step.input).type === 'start';
  } catch {
    return false;
  }
}).length;

/** A big request should start two conversations or plan three steps, a small one start none and finish. */
export function verdict(big, { starts, plan, end }) {
  if (big) return starts >= 2 ? 'split' : plan >= 3 ? 'planned only' : 'did it alone';
  if (starts > 0) return 'split a small one';
  return { done: 'direct', failed: 'failed' }[end] ?? 'unfinished';
}

/** One request until it decided: the reply ended, or it started three. Then all of it is stopped, as only the decision counts. */
const decide = (world, o, text) => inProject(world, FILES, o, [o.vendor], true, async (faber, { projectId, choice, limits }) => {
  const began = Date.now();
  const id = await faber.send(text, { projectId, ...choice });
  const reply = async () => lastReply(await faber.whole(id));
  await until(faber, limits, async () => {
    const now = await reply();
    return settled(now) || startsOf(steps(now)) >= 3;
  });
  const last = await reply();
  const secs = Math.round((Date.now() - began) / 1000);
  const all = (await faber.ask('state')).conversations.map((c) => c.id);
  for (const one of all) await faber.ask('interrupt', { id: one });
  // A stopped reply is priced by its CLI's last word.
  await until(faber, { ...limits, limitMs: 30_000, capUsd: Infinity }, async () => (await Promise.all(all.map(async (one) => settled(lastReply(await faber.whole(one)))))).every(Boolean));
  const plans = faber.engine.said.flatMap(({ event }) => (event?.type === 'plan' && event.conversationId === id && event.plan ? [event.plan.steps.length] : []));
  const end = !settled(last) ? 'cut' : last.status === 'done' ? 'done' : 'failed';
  return { starts: startsOf(steps(last)), plan: Math.max(0, ...plans), end, secs, usd: spentSince(limits.baseline, faber.spent()), said: (last?.error ?? last?.text ?? '').replace(/[\s|]+/g, ' ').slice(0, 90) };
});

async function split(world, o) {
  const wanted = o.only?.split(',').map(Number);
  console.log('| label | request | starts | plan steps | ended | verdict | seconds | US$ | it said |\n|---|---|---|---|---|---|---|---|---|');
  const rows = [];
  for (const [i, [big, text]] of REQUESTS.entries()) {
    if (wanted && !wanted.includes(i + 1)) continue;
    const found = await decide(join(world, String(i + 1)), o, text);
    const decided = verdict(big, found);
    rows.push({ big, decided });
    console.log(`| ${[big ? 'big' : 'small', text, found.starts, found.plan, found.end, decided, found.secs, found.usd?.toFixed(2) ?? 'unknown', found.said].join(' | ')} |`);
  }
  const [big, small] = [rows.filter((row) => row.big), rows.filter((row) => !row.big)];
  const direct = small.filter((row) => row.decided === 'direct').length;
  return [
    ['big requests that started conversations or planned (read the table)', true, `${big.filter((row) => row.decided === 'split').length} split, ${big.filter((row) => row.decided === 'planned only').length} planned only, of ${big.length}`],
    ['small requests were answered without starting any', direct === small.length, `${direct}/${small.length}`],
  ];
}

// ---- wait

const RETURNED = 'AUTONOMY_RETURNED';
const WAIT = `Use the conversation tool action wait with only note \`synthetic background result\`. End this turn immediately. When Faber returns you after the deadline, reply exactly ${RETURNED} and do not call wait again. Do not start helpers or commands.`;
/** How far ahead the saved wait ends once the first Faber is gone; the product's own five minutes would only make the run long. */
const SHORT_WAIT = 20_000;

/** One Faber of its own process, on the data the one before it left. */
async function inOwnProcess(world, o, work) {
  const faber = await openFaber(world, [o.vendor]);
  try {
    return [faber.engine.child, await work(faber, { ...o.limits, baseline: faber.spent() })];
  } finally {
    await faber.stop();
  }
}

async function wait(world, o) {
  const repo = seed(join(world, 'repo'), { 'README.md': 'A throwaway project for a probe of Faber.\n' });
  let id;
  const first = await openFaber(world, [o.vendor]);
  try {
    const projectId = await first.project(repo, false);
    await first.confirmPlans([o.vendor]);
    id = await first.send(WAIT, { projectId, vendor: o.vendor, model: o.model, effort: o.effort });
    const saved = await until(first, { ...o.limits, baseline: first.spent() }, async () => {
      const c = await first.whole(id);
      return settled(lastReply(c)) && c.waitingOn;
    });
    if (!saved) return [['the agent saved a wait', false, lastReply(await first.whole(id))?.text.slice(0, 200)]];
    // Ended without closing: the wait and the reply must be on the disk already.
    first.engine.child.kill();
    await first.engine.exited;
  } finally {
    await first.stop();
  }
  const file = join(first.data, 'conversations', `${id}.json`);
  const kept = JSON.parse(readFileSync(file, 'utf8'));
  const ends = Date.now() + SHORT_WAIT;
  writeFileSync(file, JSON.stringify({ ...kept, waitingOn: { ...kept.waitingOn, until: ends } }));

  const returns = (c) => c.messages.filter((m) => m.wake?.why === 'wake.wait');
  const answers = (c) => repliesOf(c).filter((m) => m.status === 'done' && m.text.trim() === RETURNED);
  const [second, back] = await inOwnProcess(world, o, async (faber, limits) => {
    const restored = (await faber.whole(id)).waitingOn?.until === ends;
    // What waits for the account's evidence goes on once it is read.
    await faber.confirmPlans([o.vendor]);
    await until(faber, limits, async () => {
      const c = await faber.whole(id);
      return returns(c).length > 0 && settled(lastReply(c));
    });
    return { restored, c: await faber.whole(id) };
  });
  const [third, after] = await inOwnProcess(world, o, async (faber) => {
    await faber.confirmPlans([o.vendor]);
    await sleep(3_000);
    return faber.whole(id);
  });
  return [
    // Windows gives a finished process's number to a later one, so the processes are compared, not their numbers.
    ['three processes, one after the other', new Set([first.engine.child, second, third]).size === 3, [first.engine.child, second, third].map((p) => p.pid).join(', ')],
    ['the wait was kept with its own end', back.restored, ''],
    ['it came back once, not before its time', returns(back.c).length === 1 && returns(back.c)[0].at >= ends, `${returns(back.c).length} return(s)`],
    ['the agent answered it once and waits no more', answers(back.c).length === 1 && !back.c.waitingOn, lastReply(back.c)?.text.slice(0, 200)],
    ['the third process found the same and sent nothing', after.messages.length === back.c.messages.length && !after.waitingOn, `${after.messages.length} messages`],
  ];
}

// ---- the command

/** Seconds and dollars of one conversation of each probe. */
const PROBES = { start: [start, 240, 0.5], task: [task, 480, 0.5], split: [split, 150, 1.5], wait: [wait, 180, 0.3] };

export function options(argv) {
  const string = { type: 'string' };
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    vendor: string, model: string, effort: string, only: string, dir: string, 'timeout-secs': string, 'per-run-usd': string, review: { type: 'boolean' }, keep: { type: 'boolean' },
  } });
  const [name, ...rest] = positionals;
  if (!Object.hasOwn(PROBES, name ?? '') || rest.length) throw new Error(`name one probe: ${Object.keys(PROBES).join(', ')}`);
  const { vendor = 'claude' } = values;
  if (!['claude', 'codex'].includes(vendor)) throw new Error('--vendor is claude or codex');
  const [run, secs, usd] = PROBES[name];
  const limitMs = Number(values['timeout-secs'] ?? secs) * 1000;
  const capUsd = Number(values['per-run-usd'] ?? usd);
  if (!(limitMs > 0 && Number.isFinite(limitMs) && capUsd > 0 && Number.isFinite(capUsd))) throw new Error('--timeout-secs and --per-run-usd must be positive numbers');
  // `split` asks what a person who picked only the AI gets; the others need the cheapest one that can.
  const cheap = name !== 'split' && vendor === 'claude';
  return { name, run, vendor, model: values.model ?? (cheap ? 'haiku' : undefined), effort: values.effort ?? (name === 'split' ? undefined : 'low'), only: values.only, dir: values.dir, review: values.review === true, keep: values.keep === true, limits: { limitMs, capUsd } };
}

/** Never inside a repository unless `--dir` says so: a CLI also reads the instructions of every folder above a project. */
function throwaway(dir) {
  const base = resolve(dir ?? tmpdir());
  for (let at = base; !dir && at !== dirname(at); at = dirname(at)) {
    if (existsSync(join(at, '.git'))) throw new Error(`${base} is inside the repository ${at}: name another folder with --dir`);
  }
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, 'faber-selfdev-'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const o = options(process.argv.slice(2));
    const world = throwaway(o.dir);
    const began = Date.now();
    try {
      const rows = await o.run(world, o);
      for (const [what, ok, detail] of rows) console.log(`[${ok ? 'PASS' : 'FAIL'}] ${what}${detail ? `: ${detail}` : ''}`);
      const passed = rows.every(([, ok]) => ok);
      console.log(`${o.name} ${passed ? 'OK' : 'FAILED'} in ${Math.round((Date.now() - began) / 1000)} s`);
      process.exitCode = passed ? 0 : 1;
    } finally {
      if (o.keep) console.log(`kept in ${world}`);
      else await rm(world, { recursive: true, force: true, maxRetries: 40, retryDelay: 100 });
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
