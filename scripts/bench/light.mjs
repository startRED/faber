// The light benchmark (docs/dev/benchmark.md): each request of bench/requests runs through Faber with Auto and through the
// plain CLI, in folders of their own; its proof checks both, and a fresh session judges the two blind.
//
// Never part of CI with the person's CLIs: it uses their own sign-in and spends real quota.
//
//   node scripts/bench/light.mjs [--dry-run] [--only id,id] [--plain claude|codex] [--vendors claude[,codex]]
//     [--plain-model m] [--plain-effort e] [--judge-model m] [--judge-effort e] [--cap-usd 8] [--per-run-usd 1.5]
//     [--timeout-secs 1200] [--dir <folder>] [--run-id <name>]
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PROFILES } from '../../src/core/route.ts';
import { run } from '../evals/persona-eval.mjs';
import { cliOf, git, installed, openFaber, spentSince } from './faber.mjs';
import { turn } from './faber-turn.mjs';
import { addUsage, aSide, claudeResult, codexResult, JUDGE, judgePrompt, messagesOf, parseRequest, parseVerdict, tables } from './light-report.mjs';

const BENCH = fileURLToPath(new URL('../../bench', import.meta.url));
const EVERYDAY = { claude: ['claude-sonnet-5-6', 'medium'], codex: ['gpt-6.1-sol', 'medium'] };
const NO_USE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const other = { claude: 'codex', codex: 'claude' };

export function options(argv) {
  const string = { type: 'string' };
  const { values } = parseArgs({ args: argv, options: {
    'dry-run': { type: 'boolean' }, only: string, plain: string, vendors: string, 'plain-model': string, 'plain-effort': string, 'judge-model': string, 'judge-effort': string,
    'cap-usd': string, 'per-run-usd': string, 'timeout-secs': string, dir: string, 'run-id': string,
  } });
  const { plain = 'claude' } = values;
  const vendors = (values.vendors ?? plain).split(',');
  for (const vendor of [plain, ...vendors]) if (!Object.hasOwn(EVERYDAY, vendor)) throw new Error(`${vendor} is not claude or codex`);
  const number = (name, usual) => {
    const n = Number(values[name] ?? usual);
    if (!(n > 0 && Number.isFinite(n))) throw new Error(`--${name} must be a positive number`);
    return n;
  };
  return {
    dryRun: values['dry-run'] === true, only: values.only?.split(','), plain, vendors, plainModel: values['plain-model'] ?? EVERYDAY[plain][0], plainEffort: values['plain-effort'] ?? EVERYDAY[plain][1],
    judgeModel: values['judge-model'], judgeEffort: values['judge-effort'], capUsd: number('cap-usd', 8), perRunUsd: number('per-run-usd', 1.5), limitMs: number('timeout-secs', 1200) * 1000,
    dir: resolve(values.dir ?? join(tmpdir(), 'faber-bench')), runId: values['run-id'] ?? new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'),
  };
}

export function requestsIn(folder, only) {
  const all = readdirSync(folder).filter((name) => name.endsWith('.md')).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).map((name) => parseRequest(readFileSync(join(folder, name), 'utf8')));
  const missing = only?.filter((id) => !all.some((request) => request.id === id));
  if (missing?.length) throw new Error(`no such request: ${missing.join(', ')}`);
  return only ? all.filter((request) => only.includes(request.id)) : all;
}

/** The starting folder, once as it was and once for each side; a project's is a repository. */
async function prepare(request, root, inputs) {
  const [pristine, plain, faber] = ['pristine', 'plain', 'faber/repo'].map((name) => join(root, request.id, name));
  for (const folder of [pristine, plain, faber]) mkdirSync(folder, { recursive: true });
  if (request.kind === 'chat') return { pristine, plain, faber };
  if (request.fixture) {
    const made = await run([process.execPath], [join(inputs, 'fixtures', `${request.fixture}.mjs`), pristine], { cwd: root, input: '' });
    if (made.code !== 0) throw new Error(`the fixture ${request.fixture} failed: ${made.err}`);
  } else writeFileSync(join(pristine, 'README.md'), '# Project\n');
  for (const folder of [plain, faber]) {
    cpSync(pristine, folder, { recursive: true });
    git(folder, 'init', '-q', '-b', 'main');
    git(folder, 'add', '--', '.');
    git(folder, '-c', 'user.name=Bench', '-c', 'user.email=bench@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start');
  }
  return { pristine, plain, faber };
}

const plainArgs = (o, request, allowance, session, folder) => (o.plain === 'codex'
  ? ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '-s', 'danger-full-access', '-m', o.plainModel, '-c', `model_reasoning_effort="${o.plainEffort}"`, '-C', folder, '-']
  : ['-p', '--output-format', 'json', ...(request.later.length ? [] : ['--no-session-persistence']), ...(session ? ['--resume', session] : []),
    '--permission-mode', 'bypassPermissions', '--model', o.plainModel, '--effort', o.plainEffort, '--max-budget-usd', allowance.toFixed(2)]);
const read = (vendor, model, { out, err, code }) => {
  try {
    return vendor === 'codex' ? codexResult(out, model) : claudeResult(out);
  } catch (error) {
    return { text: '', ok: false, error: `${error.message}; exit ${code}; ${err.slice(-300)}`, usage: NO_USE, partial: true, usd: null, models: [] };
  }
};

async function plainSide(o, request, folder, allowance) {
  const side = { secs: 0, usage: NO_USE, partial: false, usd: 0, models: [], timedOut: false };
  let session;
  for (const message of messagesOf(request)) {
    const began = Date.now();
    const ended = await run(cliOf(o.plain), plainArgs(o, request, allowance, session, folder), { cwd: folder, input: message, timeout: o.limitMs });
    const said = read(o.plain, o.plainModel, ended);
    side.secs += (Date.now() - began) / 1000;
    // A resumed session tells its dollars from its first message on.
    Object.assign(side, { usage: addUsage(side.usage, said.usage), partial: side.partial || said.partial, usd: said.usd, models: said.models, timedOut: ended.timedOut, ok: said.ok && !ended.timedOut, error: said.error, reply: said.text, folder });
    ({ session } = said);
    if (!side.ok) break;
  }
  return side;
}

async function faberSide(o, request, repo, allowance) {
  const faber = await openFaber(join(repo, '..'), o.vendors);
  try {
    const project = request.kind === 'project';
    await faber.confirmPlans(o.vendors);
    if (!project) await faber.ask('save_settings', { patch: { permissions: 'dontAsk' } });
    const projectId = project ? await faber.project(repo, true) : undefined;
    const before = faber.spent();
    const side = { secs: 0, usage: NO_USE, partial: false, timedOut: false };
    let id;
    let conversation;
    for (const text of messagesOf(request)) {
      const left = allowance - (spentSince(before, faber.spent()) ?? Infinity);
      if (left <= 0) break;
      const done = await turn(faber, text, { projectId, conversationId: id, vendor: 'auto', limitMs: o.limitMs, capUsd: left });
      const { receipt } = done;
      ({ conversation } = done);
      id = receipt.conversationId;
      side.secs += (receipt.replyMs ?? receipt.tookMs) / 1000;
      side.usage = addUsage(side.usage, { input: receipt.inputTokens ?? 0, output: receipt.outputTokens ?? 0, cacheRead: receipt.cacheReadTokens ?? 0, cacheWrite: receipt.cacheWriteTokens ?? 0 });
      Object.assign(side, { partial: side.partial || receipt.incompleteUsage, timedOut: receipt.timedOut, ok: receipt.status === 'done' && !receipt.timedOut && !receipt.capped, error: receipt.error ?? (receipt.capped ? 'its dollars ran out' : null) });
      if (!side.ok) break;
    }
    const replies = conversation.messages.filter((m) => m.role === 'assistant');
    // The last costs are written when the engine closes.
    await faber.stop();
    return {
      ...side, usd: spentSince(before, faber.spent()), reply: replies.at(-1)?.text ?? '', folder: project ? conversation.copy?.path ?? repo : null,
      models: [...new Set(replies.map((m) => [m.model, m.effort].filter(Boolean).join('@')))], authors: [...new Set(replies.map((m) => m.vendor))],
      // Whom a helper or another conversation asked is not in this one.
      delegated: replies.some((m) => (m.tools ?? []).some((step) => ['Helper', 'Conversation'].includes(step.name))),
    };
  } finally {
    await faber.stop();
  }
}

/** The request's proof on one side: its last JSON line, and only from a program that ended well. */
async function prove(request, side, name, { pristine, plain }, root, inputs) {
  if (!request.proof) return undefined;
  const answer = join(root, request.id, `answer-${name}.txt`);
  writeFileSync(answer, side.reply);
  const { out, err, code } = await run([process.execPath], [join(inputs, 'proofs', `${request.proof}.mjs`), side.folder ?? plain, pristine, answer], { cwd: root, input: '', timeout: 180_000 });
  const last = out.trim().split('\n').at(-1);
  const checks = code === 0 && last.startsWith('{') ? JSON.parse(last).checks : [{ name: 'the proof ran', ok: false, detail: `exit ${code}: ${err.slice(0, 300)}` }];
  return { pass: checks.length > 0 && checks.every((c) => c.ok), checks };
}

/** What the judge may read of a folder: every path, and the text of each file that is text. */
function filesOf(folder, below = '') {
  if (!folder) return [];
  const names = readdirSync(join(folder, below)).filter((name) => !name.startsWith('.') && name !== 'node_modules').sort();
  return names.flatMap((name) => {
    const path = below ? `${below}/${name}` : name;
    if (statSync(join(folder, path)).isDirectory()) return filesOf(folder, path);
    const text = readFileSync(join(folder, path), 'utf8');
    return [[path, /[\0\uFFFD]/.test(text) ? null : text]];
  }).slice(0, 200);
}

const judgeArgs = (vendor, model, effort, allowance) => (vendor === 'codex'
  ? ['exec', '--json', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check', '-s', 'read-only', '-m', model, ...[`model_reasoning_effort="${effort}"`, 'approval_policy="never"', 'mcp_servers={}', 'features.shell_tool=false', 'web_search="disabled"', 'project_doc_max_bytes=0'].flatMap((set) => ['-c', set]),
    ...['hooks', 'apps', 'plugins', 'computer_use', 'browser_use'].flatMap((part) => ['--disable', part]), '-']
  : ['-p', '--output-format', 'json', '--no-session-persistence', '--permission-mode', 'dontAsk', '--model', model, '--effort', effort, '--max-budget-usd', allowance.toFixed(2), '--tools', '',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--safe-mode', '--setting-sources', '', '--system-prompt', JUDGE]);

/** The strongest model of a vendor that wrote neither side, when there is one. A named model goes to the vendor plain is not. */
async function judge(o, request, row, folder, allowance) {
  const { authors, delegated } = row.faber;
  const order = [other[o.plain], o.plain];
  if (!o.judgeModel && !o.judgeEffort) order.sort((a, b) => authors.includes(a) - authors.includes(b));
  const vendor = order.find(installed);
  const best = PROFILES.filter((p) => p.vendor === vendor).reduce((a, b) => (b.iq > a.iq || (b.iq === a.iq && b.agent > a.agent) ? b : a));
  const [model, effort] = [o.judgeModel ?? best.model, o.judgeEffort ?? best.effort];
  const sides = [row.a, row.a === 'faber' ? 'plain' : 'faber'].map((name) => ({ ...row[name], files: filesOf(row[name].folder) }));
  const prompt = judgePrompt(request, ...sides);
  const said = read(vendor, model, await run(cliOf(vendor), judgeArgs(vendor, model, effort, allowance), { cwd: folder, input: vendor === 'codex' ? `${JUDGE}\n\n${prompt}` : prompt, timeout: 600_000 }));
  const verdict = said.ok ? parseVerdict(said.text) : null;
  const winner = verdict && { A: row.a, B: row.a === 'faber' ? 'plain' : 'faber', tie: null }[verdict.winner];
  return { verdict, winner, judge: { vendor, model, effort, independent: vendor !== o.plain && !authors.includes(vendor) && !delegated, usd: said.usd, error: verdict ? null : said.error ?? said.text.slice(0, 300) } };
}

async function measure(o, request, index, root, inputs, spent) {
  const row = { id: request.id, title: request.title, kind: request.kind, a: aSide(o.runId, index) };
  /** What the next piece may spend, or why it may not start: an unknown cost is never free work. */
  const allowance = () => {
    const known = spent.reduce((sum, usd) => (sum === null || usd === null ? null : sum + usd), 0);
    if (known === null) row.skipped = 'a cost is unknown, so nothing more is paid for';
    else if (known >= o.capUsd) row.skipped = `US$ ${known.toFixed(2)} spent of ${o.capUsd}`;
    return row.skipped ? 0 : Math.min(o.perRunUsd, o.capUsd - known);
  };
  // Its session is not kept, so it has nothing to go on from.
  if (o.plain === 'codex' && request.later.length) return { ...row, skipped: 'its later messages need --plain claude' };
  if (!allowance()) return row;
  const work = await prepare(request, root, inputs);
  row.plain = await plainSide(o, request, work.plain, allowance());
  spent.push(row.plain.usd);
  row.plain.proof = await prove(request, row.plain, 'plain', work, root, inputs);
  if (!allowance()) return row;
  row.faber = await faberSide(o, request, work.faber, allowance());
  spent.push(row.faber.usd);
  row.faber.proof = await prove(request, row.faber, 'faber', work, root, inputs);
  if (!row.plain.reply || !row.faber.reply || !allowance()) return row;
  const folder = join(root, 'judge');
  mkdirSync(folder, { recursive: true });
  Object.assign(row, await judge(o, request, row, folder, allowance()));
  spent.push(row.judge.usd);
  return row;
}

async function main(argv) {
  const o = options(argv);
  const root = join(o.dir, o.runId);
  if (existsSync(root)) throw new Error(`${root} exists already`);
  const inputs = o.dryRun ? BENCH : join(root, 'inputs');
  // A copy, so an edit of the checkout changes no run under way.
  if (!o.dryRun) for (const name of ['requests', 'fixtures', 'proofs']) cpSync(join(BENCH, name), join(inputs, name), { recursive: true });
  const requests = requestsIn(join(inputs, 'requests'), o.only);
  console.log(`run ${o.runId}: Faber on ${o.vendors.join(' and ')} (Auto) against plain ${o.plain} (${o.plainModel} ${o.plainEffort}), cap US$ ${o.capUsd}`);
  requests.forEach((r, i) => console.log(`  ${r.id} [${r.kind}, ${messagesOf(r).length} message(s)] proof ${r.proof ?? 'none'}, A is ${aSide(o.runId, i)}`));
  if (o.dryRun) return;
  const rows = [];
  const spent = [];
  for (const [i, request] of requests.entries()) {
    const row = await measure(o, request, i, root, inputs, spent);
    rows.push(row);
    console.log(`${request.id}: ${row.skipped ?? `${row.winner ?? (row.verdict ? 'tie' : 'no verdict')}. ${row.verdict?.reason ?? row.judge?.error ?? ''}`}`);
    // After each one: a run that is cut keeps what it paid for.
    writeFileSync(join(root, 'results.json'), JSON.stringify({ options: o, spent, rows }, null, 2));
    writeFileSync(join(root, 'tables.md'), tables(rows));
  }
  console.log(`\n${tables(rows)}\nresults: ${join(root, 'results.json')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
