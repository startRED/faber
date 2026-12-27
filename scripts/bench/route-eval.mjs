// How often Auto's router reads a request as a person did (src/core/route/labelled.ts). Each router model reads every request
// in a session of its own, asked by the engine exactly as Auto asks it. A label is one person's reading, so a disagreement is
// a question to look at, not a proven mistake.
//
// Never part of CI with the person's CLIs: it uses their own sign-in and spends a little real quota (cheap models, one line).
//
//   node scripts/bench/route-eval.mjs [--runs 1] [--effort low|medium] [--vendor claude|codex] [--all] [--at-once 1]
//
// `--all` asks the project requests too (268 in all). More than one at a time ends sooner and makes each answer look slower.
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { asked, candidates, chooseScoped, ONE_READ_INSTRUCTIONS, PROFILES, question, ROUTER } from '../../src/core/route.ts';
import { HELD_OUT, ROUTED, TUNED } from '../../src/core/route/labelled.ts';
import { startHost } from '../../src/host/run.ts';
import { definitions } from '../../src/host/tools.ts';

const FIELDS = ['kind', 'difficulty', 'check', 'scope'];
const LIMIT = 60_000;

const ROWS = candidates(['claude', 'codex'], PROFILES.map((p) => p.model));
/** The table's row in a project for `[kind, difficulty, check, scope]`, with no quota in it. */
const rowFor = ([kind, difficulty, check, scope], confidence) => chooseScoped(kind, difficulty, check, scope, confidence, true, ROWS).profile;
/** This many points below the label's model is a model too weak for the work. */
const WEAK = 10;

/** The numbers of one router. `answers` holds one `{ request, labels, said, secs }` per question, `said` null without a reply. */
export function score(answers) {
  const right = Object.fromEntries(FIELDS.map((field) => [field, 0]));
  const misses = [];
  let valid = 0;
  let same = 0;
  let weak = 0;
  for (const { request, labels, said } of answers) {
    const verdict = said === null ? null : asked(said);
    if (!verdict) {
      misses.push(`no verdict: ${request}`);
      continue;
    }
    valid += 1;
    const [pick, wanted] = [rowFor(FIELDS.map((field) => verdict[field]), verdict.confidence), rowFor(labels, 1)];
    if (pick.model === wanted.model && pick.effort === wanted.effort) same += 1;
    if (wanted.iq - pick.iq >= WEAK) {
      weak += 1;
      misses.push(`${pick.model} ${pick.effort} is too weak (label ${wanted.model} ${wanted.effort}): ${request}`);
    }
    FIELDS.forEach((field, i) => {
      if (verdict[field] === labels[i]) right[field] += 1;
      else if (field === 'check' || field === 'scope') misses.push(`${field} ${verdict[field]} (label ${labels[i]}): ${request}`);
    });
  }
  const secs = answers.map((answer) => answer.secs).sort((a, b) => a - b);
  return { asked: answers.length, valid, same, weak, right, misses, median: secs[secs.length >> 1], slowest: secs.at(-1) };
}

export function row(model, effort, { asked: count, valid, same, weak, right, median, slowest }) {
  const share = (n) => `${Math.round((n * 100) / count)}%`;
  return `| ${[model, effort, share(valid), ...FIELDS.map((field) => share(right[field])), share(same), share(weak), median.toFixed(1), slowest.toFixed(1)].join(' | ')} |`;
}

async function measure(sessions, [vendor, model], effort, { runs, atOnce, requests }) {
  const answers = [];
  const queue = Array.from({ length: runs }, () => requests).flat();
  const next = async () => {
    const [request, ...labels] = queue.shift();
    const began = performance.now();
    const said = await sessions.ask({ vendor, model, effort, instructions: ONE_READ_INSTRUCTIONS, text: question(request, 0), part: 'router', withinMs: LIMIT });
    answers.push({ request, labels, said, secs: (performance.now() - began) / 1000 });
    return said;
  };
  // The engine asks nobody it may not spend on; the rest would be the same.
  if ((await next()) === null) return null;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (queue.length) await next();
  }));
  return score(answers);
}

async function main(argv) {
  const { values } = parseArgs({ args: argv, options: { runs: { type: 'string', default: '1' }, effort: { type: 'string' }, vendor: { type: 'string' }, all: { type: 'boolean' }, 'at-once': { type: 'string', default: '1' } } });
  const runs = Number(values.runs);
  const atOnce = Number(values['at-once']);
  if (![runs, atOnce].every((n) => Number.isSafeInteger(n) && n > 0)) throw new Error('--runs and --at-once must be positive integers');
  const requests = values.all ? [...ROUTED, ...TUNED, ...HELD_OUT] : ROUTED;
  const routers = ROUTER.filter(([vendor]) => !values.vendor || vendor === values.vendor);
  const efforts = ['medium', 'low'].filter((effort) => !values.effort || effort === values.effort);
  if (!routers.length || !efforts.length) throw new Error('--vendor is claude or codex, and --effort is low or medium');
  const dir = mkdtempSync(join(tmpdir(), 'faber-route-eval-'));
  const quiet = { shell: async () => null, tell: () => {}, show: () => {} };
  const host = await startHost({ dataDir: join(dir, 'data'), test: true, version: '0.0.0', commit: 'unknown', installedDataDir: null }, { claude: { definitions } }, quiet);
  try {
    // A new data folder knows no plan yet, and Faber asks nothing on its own of an AI that may bill per use.
    const { sessions, routing, launcher } = host.engine.services;
    await routing.checkPlans();
    // Codex's list of models is read beside the start, and a model not on it is never asked.
    for (let left = 100; launcher.cli('codex') && routing.codexModels().length === 0 && left > 0; left -= 1) await sleep(200);
    console.log(`| router | effort | valid JSON | ${FIELDS.join(' | ')} | same model | too weak | median s | slowest s |\n|${'---|'.repeat(7 + FIELDS.length)}`);
    for (const router of routers) {
      for (const effort of efforts) {
        const found = await measure(sessions, router, effort, { runs, atOnce, requests });
        if (!found) {
          console.error(`${router[1]} did not answer the first request: ${routing.whyNot(router[0], router[1], false, 'background') ?? 'no reply'}`);
          break;
        }
        console.log(row(router[1], effort, found));
        for (const miss of found.misses) console.error(`  ${router[1]} ${effort}: ${miss}`);
      }
    }
  } finally {
    await host.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Closing waits on timers and threads that hold no process.
  const alive = setInterval(() => {}, 2 ** 30);
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  clearInterval(alive);
  process.exit();
}
