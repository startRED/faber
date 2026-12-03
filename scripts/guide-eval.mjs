// Does each of Faber's own guides still help (task 451)? A guide written for an older model becomes dead weight or a wrong
// instruction, and nobody re-reads guides; running the same cases with the guide, with an emptied guide and with none
// notices. Opt-in, never part of `cargo t` or CI: `--run` calls the real CLIs with the person's own sign-in.
//
//   node scripts/guide-eval.mjs --validate                      offline: every case parses, every grader has its tests
//   node scripts/guide-eval.mjs --preview [options]             what a run would start and cost, per guide; starts nothing
//   node scripts/guide-eval.mjs --run --budget <usd> [options]  runs each case in three arms and logs a verdict per guide
//
//   options: --only <guide,...> --tools claude,codex --samples 3 --claude-model <id> --codex-model <id>
//            --codex-effort <level> --jobs 2 --work <folder> (default: the system's temporary folder)
//
// Cases live beside each guide's SKILL.md, in Claude Code's `claude plugin eval` layout followed exactly:
// `evals/<case>/prompt.md` (front matter: run limits and tools; body: the request) and `evals/<case>/graders/<name>.md`
// (front matter: `regex`, `file_exists` or `tool_used` and their options). Those three grader types are computed with
// the plain functions below, so a case grades the same through Claude Code's own command and through this runner.
// Beside them, `samples.json` is each case's grader tests: made-up results, each naming the graders it must fail.
// `guide.rs` compiles in only `SKILL.md`, so the `evals/` folders never reach the app.
//
// Every case runs `--samples` times per tool in three arms: `guide` (the real guide), `empty` (the same guide with its
// body removed: the control) and `none` (no guide). Claude Code gets the guide as a plugin, as Faber's Projects deliver
// it; Codex gets a line pointing to the guide's file, as Faber's index does. Antigravity is left for later. Every run is
// kept in the work folder; one line per guide and tool goes to `bench/guide-eval/measurements/<date>.jsonl`.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { failure, program, run } from './persona-eval.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Where the first-party guides live, one folder each with its `SKILL.md`. */
export const GUIDE_FOLDERS = ['frontend-skills', 'game-skills', 'knowledge-skills'].map((group) => join(ROOT, 'engine-projects', 'src', group));
export const MEASUREMENTS = join(ROOT, 'bench', 'guide-eval', 'measurements');
export const ARMS = ['guide', 'empty', 'none'];
export const TOOLS = ['claude', 'codex'];
/** Tools a Claude Code eval run never grants by itself (its docs list the read-only set it pre-approves). */
const READ_ONLY = new Set(['Read', 'Glob', 'Grep', 'NotebookRead', 'Skill', 'AskUserQuestion', 'Agent', 'TodoWrite', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TaskStop']);
const SHELLS = new Set(['Bash', 'PowerShell']);

/** What one run of a case costs, in US$ at list price, by its tag: Claude Code's own figures from the first measurement
 * (2026-12-03, its default model, one sample): an answer about 0.10 (roblox-game-dev, 11 runs), files written about 0.13
 * (project-notes, 9 runs), a browser at work about 0.43 (frontend-proof, 9 runs, 0.23 to 0.72), rounded up. Codex on a
 * subscription gives no price, so its runs count at the same rate against the budget. */
export const PER_RUN_USD = { light: 0.1, build: 0.15, tools: 0.45 };
/** A difference smaller than this, in score points (0 to 1), is noise for a few cases and samples. */
export const MARGIN = 0.15;
/** A side scoring at least this passes almost everything: no lift of a full margin is left for the guide to show. */
export const CEILING = 1 - MARGIN;

// --- Reading the cases -------------------------------------------------------------------------------------------------

/** A YAML scalar, list or flow map: the small part of YAML the cases use (plain, single- and double-quoted scalars,
 * numbers, booleans, `[a, b]` and `{ a: b }`). */
export function scalar(raw) {
  const s = raw.trim();
  if (s.startsWith('[') && s.endsWith(']')) return split(s.slice(1, -1)).map(scalar);
  if (s.startsWith('{') && s.endsWith('}')) return Object.fromEntries(split(s.slice(1, -1)).map((pair) => pair.match(/^\s*([\w-]+)\s*:\s*([\s\S]*)$/)).filter(Boolean).map(([, k, v]) => [k, scalar(v)]));
  if (s.startsWith("'") && s.endsWith("'") && s.length > 1) return s.slice(1, -1).replaceAll("''", "'");
  if (s.startsWith('"') && s.endsWith('"') && s.length > 1) return JSON.parse(s);
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === 'true' || s === 'false') return s === 'true';
  if (s === 'null' || s === '~' || s === '') return null;
  return s;
}

/** The items of a flow list or map, split at the commas outside quotes and brackets. */
function split(inner) {
  const items = [];
  let depth = 0;
  let quote = '';
  let item = '';
  for (const ch of inner) {
    if (quote) quote = ch === quote ? '' : quote;
    else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      items.push(item);
      item = '';
      continue;
    }
    item += ch;
  }
  if (item.trim()) items.push(item);
  return items;
}

/** A YAML document of `key: value` lines, where a key with no value holds one indented level of `key: value` lines.
 * Comment lines are skipped. Anything else is an error, so a case never loads differently here than in Claude Code. */
export function parseYaml(text) {
  const out = {};
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][\w-]*):(?:\s+(.*))?$/);
    if (!m) throw new Error(`not a "key: value" line: ${line}`);
    if (m[2] !== undefined && m[2].trim()) {
      out[m[1]] = scalar(m[2]);
      continue;
    }
    const map = {};
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || !lines[i + 1].trim())) {
      const sub = lines[++i].trim();
      if (!sub || sub.startsWith('#')) continue;
      const sm = sub.match(/^([A-Za-z_][\w-]*):\s+(.+)$/);
      if (!sm) throw new Error(`not a "key: value" line: ${sub}`);
      map[sm[1]] = scalar(sm[2]);
    }
    out[m[1]] = map;
  }
  return out;
}

/** A Markdown file's front matter, parsed, and its body. */
export function frontMatter(text) {
  const m = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  return m ? { data: parseYaml(m[1]), body: m[2] } : { data: {}, body: text.replace(/\r\n/g, '\n') };
}

/** One grader file: its type and options, named after the file. A regex grader may give its pattern as the body. */
export function readGrader(name, text) {
  const { data, body } = frontMatter(text);
  const grader = { name, weight: 1, ...data };
  if (grader.type === 'regex' && grader.pattern == null && body.trim()) grader.pattern = body.trim();
  return grader;
}

/** Every guide with its cases, read from disk. A case that cannot be read keeps the reason in `error`. */
export function loadGuides(folders = GUIDE_FOLDERS) {
  const guides = [];
  for (const group of folders) {
    if (!existsSync(group)) continue;
    for (const name of readdirSync(group).sort()) {
      const dir = join(group, name);
      if (!existsSync(join(dir, 'SKILL.md'))) continue;
      const skill = readFileSync(join(dir, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
      const evals = join(dir, 'evals');
      const cases = existsSync(evals) ? readdirSync(evals).sort().filter((id) => statSync(join(evals, id)).isDirectory() && id !== 'results' && id !== 'mocks').map((id) => loadCase(join(evals, id), id)) : [];
      guides.push({ name, dir, skill, description: frontMatter(skill).data.description ?? '', cases });
    }
  }
  return guides;
}

/** One case folder: `prompt.md`, `graders/*.md`, `samples.json`, and the fixture files under `workspace/`. */
export function loadCase(dir, id) {
  const c = { id, dir, prompt: '', meta: {}, graders: [], samples: [], workspace: null, error: '' };
  try {
    const { data, body } = frontMatter(readFileSync(join(dir, 'prompt.md'), 'utf8'));
    c.meta = data;
    c.prompt = body.trim();
    const graders = join(dir, 'graders');
    c.graders = existsSync(graders) ? readdirSync(graders).filter((f) => f.endsWith('.md')).sort().map((f) => readGrader(f.slice(0, -3), readFileSync(join(graders, f), 'utf8'))) : [];
    if (existsSync(join(dir, 'samples.json'))) c.samples = JSON.parse(readFileSync(join(dir, 'samples.json'), 'utf8'));
    if (existsSync(join(dir, 'workspace'))) c.workspace = join(dir, 'workspace');
  } catch (e) {
    c.error = e.message;
  }
  return c;
}

// --- Grading -----------------------------------------------------------------------------------------------------------

/** A path glob as a regular expression: `**` any folders, `*` and `?` within one name. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** What a regex grader reads in a run: the final reply, the created files, one file, or the whole session. */
function targetText(target, result) {
  if (target == null || target === 'last_message') return { text: result.text, what: 'the reply' };
  if (target === 'files') return { text: result.files.join('\n'), what: 'the list of created files' };
  if (target === 'trace') return { text: result.trace ?? '', what: 'the session' };
  if (typeof target === 'object' && target.source === 'file') return { text: result.read(target.path), what: target.path };
  return { text: undefined, what: `an unknown target ${JSON.stringify(target)}` };
}

/** Whether one run passes one grader, and why. `result` is `{ text, files, read(path), trace, tools: [{ tool, input }] }`. */
export function grade(grader, result) {
  if (grader.type === 'regex') {
    const { text, what } = targetText(grader.target, result);
    if (text === undefined) return { pass: false, why: `${what} is missing` };
    const flags = grader.flags ?? '';
    const found = [...text.matchAll(new RegExp(grader.pattern, flags.includes('g') ? flags : `${flags}g`))].length;
    const match = String(grader.match ?? 'contains');
    if (match === 'contains') return { pass: found > 0, why: found ? `found in ${what}` : `not found in ${what}` };
    if (match === 'not_contains') return { pass: found === 0, why: found ? `found ${found} in ${what}` : `absent from ${what}` };
    const count = match.match(/^count:(\d+)$/);
    if (count) return { pass: found === Number(count[1]), why: `${found} in ${what}, wanted ${count[1]}` };
    return { pass: false, why: `unknown match ${match}` };
  }
  if (grader.type === 'file_exists') {
    const re = globToRegExp(grader.path);
    const hit = result.files.find((f) => re.test(f));
    const want = grader.exists ?? true;
    return { pass: Boolean(hit) === want, why: hit ? `created ${hit}` : `no created file matches ${grader.path}` };
  }
  if (grader.type === 'tool_used') {
    const re = grader.input_match ? new RegExp(grader.input_match) : null;
    const used = result.tools.filter((t) => t.tool === grader.tool && (!re || re.test(JSON.stringify(t.input ?? {})))).length;
    const min = grader.min ?? 1;
    const max = grader.max ?? Infinity;
    return { pass: used >= min && used <= max, why: `${grader.tool} matched ${used} time(s)` };
  }
  return { pass: false, why: `grader type ${grader.type} is not one this runner computes` };
}

/** A run's score, as Claude Code's eval scores it: the weighted share of its graders that passed. */
export function score(graders, result) {
  const verdicts = graders.map((g) => ({ name: g.name, weight: g.weight ?? 1, ...grade(g, result) }));
  const total = verdicts.reduce((n, v) => n + v.weight, 0);
  return { score: total ? verdicts.reduce((n, v) => n + (v.pass ? v.weight : 0), 0) / total : 0, verdicts };
}

/** A sample from `samples.json` as a run result. */
export function sampleResult(sample) {
  const files = sample.files ?? {};
  return { text: sample.reply ?? '', files: Object.keys(files), read: (path) => files[path], trace: sample.trace ?? '', tools: sample.tools ?? [] };
}

// --- Validation (offline) ----------------------------------------------------------------------------------------------

const GRADER_KEYS = { regex: ['pattern'], file_exists: ['path'], tool_used: ['tool'] };

/** Every problem with one guide's cases, as lines; none means the guide's cases are ready to run. */
export function validateGuide(guide) {
  const problems = [];
  const say = (c, text) => problems.push(`${guide.name}/${c.id}: ${text}`);
  if (guide.cases.length < 3 || guide.cases.length > 5) problems.push(`${guide.name}: ${guide.cases.length} cases, wanted three to five`);
  for (const c of guide.cases) {
    if (c.error) {
      say(c, `cannot be read: ${c.error}`);
      continue;
    }
    if (!c.prompt) say(c, 'prompt.md has no request');
    if (!Array.isArray(c.meta.allowed_tools) || !c.meta.allowed_tools.includes('Skill')) say(c, 'allowed_tools must list Skill, or the guide can never load');
    if (!tag(c)) say(c, `tags must name one of ${Object.keys(PER_RUN_USD).join(', ')} (its cost class)`);
    if (!c.graders.length) say(c, 'has no grader');
    let broken = false;
    for (const g of c.graders) {
      const needs = GRADER_KEYS[g.type];
      if (!needs) {
        say(c, `grader ${g.name}: type ${g.type} is not regex, file_exists or tool_used`);
        continue;
      }
      for (const key of needs) if (g[key] == null || g[key] === '') say(c, `grader ${g.name}: no ${key}`);
      for (const [key, flags] of [['pattern', g.flags], ['input_match', '']]) {
        if (g[key] == null) continue;
        try {
          new RegExp(g[key], flags ?? '');
        } catch (e) {
          broken = true;
          say(c, `grader ${g.name}: ${e.message}`);
        }
      }
      // A session holds the guide itself once read, so a pattern the guide's own words match proves nothing.
      if (!broken && g.type === 'regex' && g.target === 'trace' && g.pattern && new RegExp(g.pattern, g.flags ?? '').test(guide.skill)) say(c, `grader ${g.name}: its pattern matches the guide's own text`);
    }
    if (broken || c.graders.some((g) => !GRADER_KEYS[g.type] || GRADER_KEYS[g.type].some((k) => g[k] == null))) continue;
    // The grader tests: each sample fails exactly the graders it names, one sample passes them all, and every grader is
    // shown failing at least once. A grader removed or changed breaks one of these.
    if (!c.samples.length) say(c, 'samples.json has no samples');
    const names = new Set(c.graders.map((g) => g.name));
    const failed = new Set();
    for (const s of c.samples) {
      for (const n of s.fails ?? []) if (!names.has(n)) say(c, `sample "${s.name}" expects grader ${n} to fail, and there is no such grader`);
      const got = score(c.graders, sampleResult(s)).verdicts.filter((v) => !v.pass).map((v) => v.name);
      const want = [...(s.fails ?? [])].filter((n) => names.has(n)).sort();
      if (got.sort().join() !== want.join()) say(c, `sample "${s.name}" fails [${got.join(', ')}], expected [${want.join(', ')}]`);
      for (const n of s.fails ?? []) failed.add(n);
    }
    if (c.samples.length && !c.samples.some((s) => !(s.fails ?? []).length)) say(c, 'no sample passes every grader');
    for (const n of names) if (!failed.has(n)) say(c, `grader ${n} has no sample that fails it`);
  }
  return problems;
}

// --- Planning and cost -------------------------------------------------------------------------------------------------

/** A case's cost class, from its tags. */
export function tag(c) {
  return (c.meta.tags ?? []).find((t) => Object.hasOwn(PER_RUN_USD, t));
}

/** Whether a case asks for a shell, which Claude Code's eval cannot confine on native Windows. */
export function needsShell(c) {
  return (c.meta.allowed_tools ?? []).some((t) => SHELLS.has(String(t).replace(/\(.*$/, '')));
}

/** How Claude Code runs a guide's pair: its own `claude plugin eval` when the tool offers it and can run every case here,
 * else this runner's own pair. Codex always gets this runner's pair. */
export function route(tool, guide, { pluginEval, platform }) {
  if (tool !== 'claude') return 'pair';
  if (!pluginEval) return 'pair';
  return platform === 'win32' && guide.cases.some(needsShell) ? 'pair' : 'plugin-eval';
}

/** Every run a guide needs per tool, and its estimated cost. */
export function plan(guides, { tools, samples, pluginEval, platform }) {
  return guides.flatMap((guide) =>
    tools.map((tool) => {
      const runs = guide.cases.length * ARMS.length * samples;
      const usd = guide.cases.reduce((n, c) => n + PER_RUN_USD[tag(c) ?? 'tools'] * ARMS.length * samples, 0);
      return { guide: guide.name, tool, route: route(tool, guide, { pluginEval, platform }), cases: guide.cases.length, runs, usd };
    }),
  );
}

/** The preview's lines. */
export function previewLines(rows, { samples }) {
  const label = { 'plugin-eval': 'claude plugin eval', pair: 'own pair' };
  const lines = [`${samples} sample(s) per case and arm; arms: ${ARMS.join(', ')}`, 'guide             tool    route               cases  runs   est. US$'];
  for (const r of rows) lines.push(`${r.guide.padEnd(17)} ${r.tool.padEnd(7)} ${label[r.route].padEnd(19)} ${String(r.cases).padStart(5)} ${String(r.runs).padStart(5)} ${r.usd.toFixed(2).padStart(10)}`);
  const total = rows.reduce((n, r) => n + r.usd, 0);
  const byTool = (t) => rows.filter((r) => r.tool === t).reduce((n, r) => n + r.usd, 0);
  lines.push(`total: ${rows.reduce((n, r) => n + r.runs, 0)} runs, about US$ ${total.toFixed(2)}${TOOLS.map((t) => (rows.some((r) => r.tool === t) ? `; ${t} US$ ${byTool(t).toFixed(2)}` : '')).join('')}`);
  lines.push('Estimates at list price from the per-run figures in scripts/guide-eval.mjs; Codex on a subscription has no price and counts at the same rate.');
  lines.push('Antigravity: left for later; it has no headless way to run a case with and without a guide yet.');
  return lines;
}

// --- Verdicts and the log ----------------------------------------------------------------------------------------------

/** The mean score per arm over the cases that ran (a case's score is the mean of its samples). A run that failed (an
 * error, a time-out, a guide that did not load) is left out rather than scored 0, which would move the lift either way. */
export function armScores(results) {
  const out = {};
  for (const arm of ARMS) {
    const byCase = new Map();
    for (const r of results.filter((x) => x.arm === arm && !x.error)) byCase.set(r.case, [...(byCase.get(r.case) ?? []), r.score]);
    const means = [...byCase.values()].map((s) => s.reduce((a, b) => a + b, 0) / s.length);
    out[arm] = means.length ? means.reduce((a, b) => a + b, 0) / means.length : null;
  }
  return out;
}

/** Keep, watch or remove, or no verdict with the reason. `previous` is the last logged verdict for the same guide text
 * and tool. The emptied guide is the control: it must score like no guide, and when the real guide cannot be told from
 * it while no guide already passes, the cases are too easy to show anything. */
export function verdict(scores, previous, { complete = true } = {}) {
  const { guide, empty, none } = scores;
  if (!complete || guide == null || empty == null || none == null) return { verdict: null, lift: null, why: 'incomplete: the budget or an error stopped it before every arm ran' };
  // The lift is over the better of the two baselines: a guide whose body adds nothing over its emptied self earns nothing.
  const lift = guide - Math.max(none, empty);
  if (empty - none > MARGIN) return { verdict: null, lift, why: `control failed: the emptied guide scored ${(empty - none).toFixed(2)} above no guide (noise, or the description alone helps); add samples` };
  if (none >= CEILING && Math.abs(guide - empty) < MARGIN) return { verdict: null, lift, why: `cases too easy: no guide already scores ${none.toFixed(2)} and the real guide cannot be told from the emptied one` };
  // A hair under the margin from floating point still counts as reaching it.
  if (lift >= MARGIN - 1e-9) return { verdict: 'keep', lift, why: `the guide adds ${lift.toFixed(2)}` };
  const again = previous && previous.lift != null && previous.lift < MARGIN - 1e-9 && ['watch', 'remove'].includes(previous.verdict);
  return again
    ? { verdict: 'remove', lift, why: `no lift on two runs in a row (${previous.lift.toFixed(2)}, then ${lift.toFixed(2)}): propose removing it to the owner` }
    : { verdict: 'watch', lift, why: `no lift this run (${lift.toFixed(2)}); a second run with none proposes removing it` };
}

/** The guide's text digest, so a changed guide starts its count again. */
export const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Every logged line, oldest first. */
export function readLog(dir = MEASUREMENTS) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .sort()
    .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)));
}

/** The last verdict for this guide text and tool. */
export function previousVerdict(lines, guide, tool, sha) {
  return lines.findLast((l) => l.guide === guide && l.tool === tool && l.guideSha256 === sha && l.verdict);
}

/** A guide's SKILL.md with its body removed: the same name and description, no instructions. */
export function emptied(skill) {
  const m = skill.replace(/\r\n/g, '\n').match(/^---\n[\s\S]*?\n---\n/);
  return m ? m[0] : '';
}

/** The line Codex gets in place of a plugin, the way Faber's index points to a guide's file. */
export function codexNote(guide, file) {
  return `Faber's own guide ${guide.name}: ${guide.description} When that applies, read "${file}" before you start.`;
}

// --- Reading what a run did --------------------------------------------------------------------------------------------

/** One Claude Code `stream-json` run: reply, tools called, cost, tokens, model and the skills it was offered. */
export function parseClaudeStream(out) {
  const result = { text: '', tools: [], cost: 0, tokens: 0, model: '', skills: [], error: '' };
  for (const line of out.split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'system' && event.subtype === 'init') {
      result.model = event.model ?? '';
      result.skills = [...(event.skills ?? []), ...(event.plugins ?? []).map((p) => p.name ?? p)].map(String);
    }
    if (event.type === 'assistant') for (const b of event.message?.content ?? []) if (b.type === 'tool_use') result.tools.push({ tool: b.name, input: b.input ?? {} });
    if (event.type === 'result') {
      result.ended = true;
      result.text = typeof event.result === 'string' ? event.result : '';
      result.cost = Number(event.total_cost_usd) || 0;
      const u = event.usage ?? {};
      result.tokens = (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (event.is_error) result.error = result.text || event.subtype || 'error';
    }
  }
  return result;
}

/** One `codex exec --json` run. A shell command counts as `Bash` and a file change as `Write`, the names the cases use. */
export function parseCodexStream(out) {
  const result = { text: '', tools: [], cost: 0, tokens: 0, model: '', skills: [], error: '' };
  for (const line of out.split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const item = event.item ?? {};
    if (event.type === 'item.completed' && item.type === 'agent_message') result.text = item.text ?? '';
    if (event.type === 'item.completed' && item.type === 'command_execution') result.tools.push({ tool: 'Bash', input: { command: item.command ?? '' } });
    if (event.type === 'item.completed' && item.type === 'file_change') result.tools.push({ tool: 'Write', input: { changes: item.changes ?? [] } });
    if (event.type === 'turn.completed') {
      const u = event.usage ?? {};
      result.tokens += (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
    }
    if (event.type === 'turn.failed' || event.type === 'error') result.error = event.error?.message ?? event.message ?? 'error';
  }
  return result;
}

/** Per-case scores from `claude plugin eval --json`: the with-arm score, and the without-arm one from its delta. */
export function parsePluginEval(json, withArm, withoutArm) {
  const rows = [];
  for (const c of json.cases ?? []) {
    const a = c.aggregates ?? {};
    if (typeof a.score !== 'number') continue;
    rows.push({ case: c.name, arm: withArm, score: a.score });
    if (withoutArm && typeof a.delta === 'number') rows.push({ case: c.name, arm: withoutArm, score: a.score - a.delta });
  }
  return { rows, cost: Number(json.costUsd) || 0, partial: Boolean(json.partial), version: json.claudeVersion ?? '' };
}

/** Folders whose contents no grader reads, and which can hold thousands of files (a browser profile, installed packages). */
const SKIP = new Set(['node_modules', '.git', '.venv', 'profile']);

/** The files a run left in its folder, as forward-slash paths, leaving out the fixture files it started with. */
export function createdFiles(folder, fixtures = new Set(), limit = 5000) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= limit) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(full);
      }
      else {
        const rel = relative(folder, full).split(sep).join('/');
        if (!fixtures.has(rel)) out.push(rel);
      }
    }
  };
  walk(folder);
  return out.sort();
}

// Everything below starts processes; the functions above are pure or only read files, and are tested.

/** Whether the installed Claude Code offers `claude plugin eval`: asked of the tool, never read from a version string. */
function offersPluginEval() {
  try {
    const [exe, ...pre] = program('claude');
    const help = spawnSync(exe, [...pre, 'plugin', 'eval', '--help'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    return help.status === 0 && help.stdout.includes('--ablation');
  } catch {
    return false;
  }
}

/** A plugin folder holding one guide (real or emptied), with its cases when Claude Code's eval runs them. */
function writePlugin(folder, guide, arm, withEvals) {
  mkdirSync(join(folder, '.claude-plugin'), { recursive: true });
  writeFileSync(join(folder, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'faber-guide-eval', description: `Faber's ${guide.name} guide (${arm}).`, version: '1.0.0' }));
  mkdirSync(join(folder, 'skills', guide.name), { recursive: true });
  writeFileSync(join(folder, 'skills', guide.name, 'SKILL.md'), arm === 'empty' ? emptied(guide.skill) : guide.skill);
  if (withEvals) cpSync(join(guide.dir, 'evals'), join(folder, 'evals'), { recursive: true });
  return folder;
}

/** A fresh folder for one run, holding the case's fixture files. */
function workspace(work, label, c) {
  const folder = mkdtempSync(join(work, `${label}-`));
  const fixtures = new Set();
  if (c.workspace) {
    cpSync(c.workspace, folder, { recursive: true });
    for (const f of createdFiles(folder)) fixtures.add(f);
  }
  return { folder, fixtures };
}

/** The result graders read, from a finished run in `folder`. */
function finished(parsed, out, folder, fixtures) {
  const read = (path) => {
    const file = join(folder, path);
    return existsSync(file) && statSync(file).isFile() ? readFileSync(file, 'utf8').slice(0, 1 << 20) : undefined;
  };
  return { ...parsed, files: createdFiles(folder, fixtures), read, trace: out };
}

async function runPair(tool, guide, c, arm, opts) {
  const { folder, fixtures } = workspace(opts.work, `${guide.name}-${c.id}-${arm}-${tool}`, c);
  const timeout = (c.meta.timeout_seconds ?? 300) * 1000;
  if (tool === 'claude') {
    const tools = [...new Set((c.meta.allowed_tools ?? []).map((t) => String(t).replace(/\(.*$/, '')))];
    // Not `--safe-mode` (persona-eval's): it turns off plugins, and the guide arrives as one. No user settings, hooks or
    // MCP servers load either way, and every arm gets the same flags.
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--permission-mode', 'bypassPermissions',
      '--setting-sources', '', '--strict-mcp-config', '--settings', JSON.stringify({ disableAllHooks: true }), '--tools', tools.join(','),
      '--max-turns', String(c.meta.max_turns ?? 10), '--max-budget-usd', opts.remaining().toFixed(2)];
    if (opts.claudeModel) args.push('--model', opts.claudeModel);
    if (arm !== 'none') args.push('--plugin-dir', writePlugin(join(opts.work, 'plugins', arm, guide.name), guide, arm, false));
    const done = await run(program('claude'), args, { cwd: folder, input: c.prompt, timeout });
    const parsed = parseClaudeStream(done.out);
    parsed.error = failure(done, parsed);
    if (!parsed.error && arm !== 'none' && parsed.skills.length && !parsed.skills.some((s) => s.includes(guide.name) || s.includes('faber-guide-eval'))) parsed.error = 'the guide did not load';
    return { ...finished(parsed, done.out, folder, fixtures), folder };
  }
  const args = ['exec', '--ignore-user-config', '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check', '--ephemeral', '--color', 'never', '--json', '-C', folder];
  if (opts.codexModel) args.push('-m', opts.codexModel);
  if (opts.codexEffort) args.push('-c', `model_reasoning_effort="${opts.codexEffort}"`);
  if (arm !== 'none') {
    const file = join(opts.work, 'guides', arm, guide.name, 'SKILL.md');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, arm === 'empty' ? emptied(guide.skill) : guide.skill);
    args.push('-c', `developer_instructions=${JSON.stringify(codexNote(guide, file))}`);
  }
  args.push('-');
  const done = await run(program('codex'), args, { cwd: folder, input: c.prompt, timeout });
  const parsed = parseCodexStream(done.out);
  parsed.error = failure(done, parsed);
  return { ...finished(parsed, done.out, folder, fixtures), folder };
}

/** One guide on one tool through this runner's own pair, a few runs at a time, stopping before the budget runs out. */
async function guideByPair(tool, guide, opts, budget) {
  const queue = [];
  for (const c of guide.cases) for (let sample = 1; sample <= opts.samples; sample++) for (const arm of ARMS) queue.push({ c, arm, sample });
  const results = [];
  let complete = true;
  await Promise.all(
    Array.from({ length: opts.jobs }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const estimate = PER_RUN_USD[tag(job.c) ?? 'tools'];
        if (budget.spent + budget.held + estimate > budget.total) {
          complete = false;
          continue;
        }
        budget.held += estimate;
        // A run may spend what is left after the runs in flight hold their share; one that never reported its cost
        // (a time-out, a crash) is counted at that whole cap.
        const cap = Math.max(0.01, budget.total - budget.spent - (budget.held - estimate));
        const r = await runPair(tool, guide, job.c, job.arm, { ...opts, remaining: () => cap });
        budget.held -= estimate;
        budget.spent += tool === 'claude' ? (r.ended ? r.cost : cap) : estimate;
        if (r.error) complete = false;
        const graded = r.error ? { score: 0, verdicts: [] } : score(job.c.graders, r);
        const row = { guide: guide.name, tool, case: job.c.id, arm: job.arm, sample: job.sample, score: graded.score, error: r.error, model: r.model, cost: r.cost, tokens: r.tokens, verdicts: graded.verdicts, folder: r.folder };
        results.push(row);
        appendFileSync(opts.receipts, JSON.stringify(row) + '\n');
        console.log(`${guide.name} ${tool} ${job.c.id} ${job.arm} #${job.sample}: ${r.error ? `error: ${r.error}` : graded.score.toFixed(2)}`);
      }
    }),
  );
  return { results, complete, model: results.find((r) => r.model)?.model ?? opts.claudeModel ?? opts.codexModel ?? 'default' };
}

/** One guide through Claude Code's own `claude plugin eval`: the real guide with its no-plugin baseline, then the emptied
 * guide alone. Its cost ceiling is what is left of the budget. */
function guideByPluginEval(guide, opts, budget) {
  const grants = [...new Set(guide.cases.flatMap((c) => c.meta.allowed_tools ?? []).filter((t) => !READ_ONLY.has(String(t).replace(/\(.*$/, ''))))];
  const results = [];
  let complete = true;
  for (const [arm, ablation, baseline] of [['guide', 'with-without', 'none'], ['empty', 'none', null]]) {
    const left = budget.total - budget.spent;
    if (left <= 0.01) {
      complete = false;
      break;
    }
    const dir = writePlugin(join(opts.work, 'plugin-eval', arm, guide.name), guide, arm, true);
    const out = join(opts.work, `plugin-eval-${guide.name}-${arm}.json`);
    const args = ['plugin', 'eval', dir, '--runs', String(opts.samples), '--ablation', ablation, '--threshold', '0', '--trust-plugin', '--scaffold', '--no-publish',
      '--max-cost-usd', left.toFixed(2), '--json', out];
    if (grants.length) args.push('--allow-tools', ...grants);
    if (opts.claudeModel) args.push('--model', opts.claudeModel);
    const [exe, ...pre] = program('claude');
    console.log(`${guide.name} claude: claude plugin eval (${arm}${baseline ? ' and none' : ''})...`);
    const done = spawnSync(exe, [...pre, ...args], { cwd: opts.work, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'], timeout: 6 * 3600_000 });
    if (!existsSync(out)) {
      // What it spent is unknown: count all it was allowed, which ends the run.
      budget.spent += left;
      complete = false;
      console.log(`${guide.name} claude: claude plugin eval wrote no result (exit ${done.status})`);
      break;
    }
    const parsed = parsePluginEval(JSON.parse(readFileSync(out, 'utf8')), arm, baseline);
    budget.spent += parsed.cost;
    if (parsed.partial) complete = false;
    for (const r of parsed.rows) results.push({ guide: guide.name, tool: 'claude', ...r, version: parsed.version });
    appendFileSync(opts.receipts, JSON.stringify({ guide: guide.name, tool: 'claude', route: 'plugin-eval', arm, result: out }) + '\n');
  }
  return { results, complete, model: opts.claudeModel ?? 'default' };
}

const USAGE = 'Usage: node scripts/guide-eval.mjs --validate | --preview | --run --budget <usd> [--only guide,...] [--tools claude,codex] [--samples 3] [--claude-model id] [--codex-model id] [--codex-effort level] [--jobs 2] [--work folder]';

export async function main(argv) {
  const { values: o } = parseArgs({ args: argv, options: {
    validate: { type: 'boolean' }, preview: { type: 'boolean' }, run: { type: 'boolean' }, help: { type: 'boolean' },
    budget: { type: 'string' }, only: { type: 'string' }, tools: { type: 'string' }, samples: { type: 'string' },
    'claude-model': { type: 'string' }, 'codex-model': { type: 'string' }, 'codex-effort': { type: 'string' }, jobs: { type: 'string' }, work: { type: 'string' },
  } });
  if (o.help || [o.validate, o.preview, o.run].filter(Boolean).length !== 1) {
    console.log(USAGE);
    return o.help ? 0 : 2;
  }
  let guides = loadGuides();
  if (o.only) {
    const wanted = o.only.split(',');
    const unknown = wanted.filter((w) => !guides.some((g) => g.name === w));
    if (unknown.length) throw new Error(`no guide named ${unknown.join(', ')}`);
    guides = guides.filter((g) => wanted.includes(g.name));
  }
  if (o.validate) {
    const problems = guides.flatMap(validateGuide);
    for (const g of guides) console.log(`${validateGuide(g).length ? 'FAIL' : 'ok  '}  ${g.name}: ${g.cases.length} cases, ${g.cases.reduce((n, c) => n + c.graders.length, 0)} graders, ${g.cases.reduce((n, c) => n + c.samples.length, 0)} grader tests`);
    for (const p of problems) console.error(p);
    return problems.length ? 1 : 0;
  }
  const tools = (o.tools ?? 'claude,codex').split(',');
  if (tools.some((t) => !TOOLS.includes(t))) throw new Error(`--tools takes ${TOOLS.join(', ')}; Antigravity is left for later`);
  const samples = Number(o.samples ?? 3);
  if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('--samples must be a whole number from 1');
  const problems = guides.flatMap(validateGuide);
  if (problems.length) throw new Error(`the cases do not validate; run --validate:\n${problems.join('\n')}`);
  const pluginEval = tools.includes('claude') && offersPluginEval();
  const rows = plan(guides, { tools, samples, pluginEval, platform: process.platform });
  if (o.preview) {
    console.log(previewLines(rows, { samples }).join('\n'));
    if (tools.includes('claude')) console.log(`Claude Code ${pluginEval ? 'offers' : 'does not offer'} \`claude plugin eval\`${pluginEval && process.platform === 'win32' ? '; on native Windows it cannot confine a shell, so guides with shell cases run as an own pair' : ''}.`);
    return 0;
  }
  const total = Number(o.budget);
  if (!o.budget || !Number.isFinite(total) || total <= 0) throw new Error('--run needs --budget <usd>, the most this run may spend, given by the owner');
  const work = resolve(o.work ?? mkdtempSync(join(tmpdir(), 'faber-guide-eval-')));
  mkdirSync(work, { recursive: true });
  const opts = { samples, jobs: Number(o.jobs ?? 2), work, receipts: join(work, 'runs.jsonl'), claudeModel: o['claude-model'], codexModel: o['codex-model'], codexEffort: o['codex-effort'] };
  const budget = { total, spent: 0, held: 0 };
  const log = readLog();
  mkdirSync(MEASUREMENTS, { recursive: true });
  const file = join(MEASUREMENTS, `${new Date().toISOString().slice(0, 10)}.jsonl`);
  console.log(`budget US$ ${total.toFixed(2)}; runs kept in ${work}`);
  for (const row of rows) {
    const guide = guides.find((g) => g.name === row.guide);
    const ran = row.route === 'plugin-eval' ? guideByPluginEval(guide, opts, budget) : await guideByPair(row.tool, guide, opts, budget);
    const scores = armScores(ran.results);
    const sha = digest(guide.skill);
    const v = verdict(scores, previousVerdict(log, guide.name, row.tool, sha), { complete: ran.complete });
    const line = { at: new Date().toISOString(), guide: guide.name, tool: row.tool, route: row.route, model: ran.model, samples, cases: guide.cases.length, guideSha256: sha, scores, ...v, spentUsd: Number(budget.spent.toFixed(2)), work };
    appendFileSync(file, JSON.stringify(line) + '\n');
    log.push(line);
    console.log(`${guide.name} ${row.tool}: guide ${scores.guide?.toFixed(2)} empty ${scores.empty?.toFixed(2)} none ${scores.none?.toFixed(2)}: ${v.verdict ?? 'no verdict'} (${v.why})`);
    if (budget.spent >= total) {
      console.log(`budget spent (US$ ${budget.spent.toFixed(2)}); stopping`);
      break;
    }
  }
  console.log(`spent about US$ ${budget.spent.toFixed(2)} of ${total.toFixed(2)}; verdicts in ${file}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

