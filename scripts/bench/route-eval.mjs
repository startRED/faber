// How often Auto's router reads a request as a person did (src/core/route/labelled.ts). Each router model reads every request
// in a session of its own, asked by the engine exactly as Auto asks it. A label is one person's reading, so a disagreement is
// a question to look at, not a proven mistake.
//
// Never part of CI with the person's CLIs: it uses their own sign-in and spends a little real quota (cheap models, one line).
//
//   node scripts/bench/route-eval.mjs [--runs 1] [--effort low|medium] [--vendor claude|codex]
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { asked, ONE_READ_INSTRUCTIONS, question, ROUTER } from '../../src/core/route.ts';
import { ROUTED } from '../../src/core/route/labelled.ts';
import { startHost } from '../../src/host/run.ts';
import { definitions } from '../../src/host/tools.ts';

const FIELDS = ['kind', 'difficulty', 'check', 'scope'];
const LIMIT = 60_000;

/** The numbers of one router. `answers` holds one `{ request, labels, said, secs }` per question, `said` null without a reply. */
export function score(answers) {
  const right = Object.fromEntries(FIELDS.map((field) => [field, 0]));
  const misses = [];
  let valid = 0;
  for (const { request, labels, said } of answers) {
    const verdict = said === null ? null : asked(said);
    if (!verdict) {
      misses.push(`no verdict: ${request}`);
      continue;
    }
    valid += 1;
    FIELDS.forEach((field, i) => {
      if (verdict[field] === labels[i]) right[field] += 1;
      else if (field === 'check' || field === 'scope') misses.push(`${field} ${verdict[field]} (label ${labels[i]}): ${request}`);
    });
  }
  const secs = answers.map((answer) => answer.secs).sort((a, b) => a - b);
  return { asked: answers.length, valid, right, misses, median: secs[secs.length >> 1], slowest: secs.at(-1) };
}

export function row(model, effort, { asked: count, valid, right, median, slowest }) {
  const share = (n) => `${Math.round((n * 100) / count)}%`;
  return `| ${[model, effort, share(valid), ...FIELDS.map((field) => share(right[field])), median.toFixed(1), slowest.toFixed(1)].join(' | ')} |`;
}

async function measure(sessions, [vendor, model], effort, runs) {
  const answers = [];
  for (let run = 0; run < runs; run++) {
    for (const [request, ...labels] of ROUTED) {
      const began = performance.now();
      const said = await sessions.ask({ vendor, model, effort, instructions: ONE_READ_INSTRUCTIONS, text: question(request, 0), part: 'router', withinMs: LIMIT });
      answers.push({ request, labels, said, secs: (performance.now() - began) / 1000 });
      // The engine asks nobody it may not spend on; the rest would be the same.
      if (answers.length === 1 && said === null) return null;
    }
  }
  return score(answers);
}

async function main(argv) {
  const { values } = parseArgs({ args: argv, options: { runs: { type: 'string', default: '1' }, effort: { type: 'string' }, vendor: { type: 'string' } } });
  const runs = Number(values.runs);
  if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer');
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
    console.log(`| router | effort | valid JSON | ${FIELDS.join(' | ')} | median s | slowest s |\n|${'---|'.repeat(5 + FIELDS.length)}`);
    for (const router of routers) {
      for (const effort of efforts) {
        const found = await measure(sessions, router, effort, runs);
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
