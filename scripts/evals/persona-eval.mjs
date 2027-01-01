// A small opt-in evaluation of the words Faber gives both CLIs (task 130; the idea comes from T3 Code's `evals/`). Never
// part of CI: it runs the real CLIs with the person's own sign-in and spends a little real quota.
//
//   node scripts/evals/persona-eval.mjs [--samples 3] [--cli claude,codex,agy] [--only <case,...>] [--old <file>] [--new <file>]
//                                 [--claude-model sonnet] [--codex-model gpt-6-luna] [--codex-effort medium]
//                                 [--agy-model gemini-4-neon] [--plan]
//
// Each case is a synthetic request written the way the owner writes to Faber. The weak spots come from the 2026-10-29
// diagnosis (English helper titles on a Portuguese screen, technical words let in by a pasted log) and from the owner's rule that replies follow the person's language, or the language chosen for the
// screen when a message has no words of its own; they should fail with the old words and pass with the new. The others
// are normal use that both must pass. A case with `language` runs as a screen set to that language. Every case runs
// `--samples` times per CLI with the old words (default: the frozen `scripts/evals/persona-eval/persona-v30.json`, the words
// before R642) and the new ones (default: what `scripts/evals/persona-eval/words.mjs` builds now), against the same model,
// each in a fresh folder. The lead's cases (`scripts/evals/persona-eval/lead-cases.mjs`, task 454) run with a project lead's
// words and guides, in Claude Code, Codex and Antigravity. The grader is the plain functions below, tested in `scripts/evals/persona-eval.test.mjs`. It prints passes per case
// and side, and what it cost: Claude Code's own cost figure and every CLI's tokens. Every run is kept in
// `target/persona-eval/<time>.jsonl`.
//
// Children start with no shell: npm's `.cmd` shim is resolved to the real program first.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readsIn } from '../../ui/language.ts';
import { LEAD_CASES, guideFiles, opened } from './persona-eval/lead-cases.mjs';
import { currentWords } from './persona-eval/words.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The technical words a reply to the pasted log must leave out unless the person asks for them. */
const LOG_WORDS = ['CI', 'lint', 'clippy', 'branch', 'commit', 'merge', 'pull request', 'PR', '3f9c2a1', 'needless_return', 'fix/login-timeout', 'pipeline'];

/** How many times `text` holds `word` as a whole word (or phrase), in any case. A slash is a boundary: "CI/lint" holds both. */
const count = (text, word) => [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'giu'))].length;
const has = (text, word) => count(text, word) > 0;

/** Small words only one of the screen's languages uses (none two of them share, such as "de" or "que"). */
const FUNCTION_WORDS = {
  en: 'the is are and of to it you your this that with for what which not can',
  'pt-BR': 'você não é são isso esse essa está uma com em sem os ao na nessa nesse pelo seu sua também mas quando pra ficou ainda então já muito',
  es: 'el es son usted y del los su también pero cuando qué',
  fr: 'le les est sont et vous pas avec pour ce qui mais quand',
  de: 'der die das ist sind und nicht sie mit für ein eine auch aber wenn',
};

/** The language a reply is written in, by its small words, leaving code blocks and inline code out; '' with none. */
export function languageOf(text) {
  const words = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .toLowerCase()
    .split(/[^\p{L}]+/u);
  let best = '';
  let most = 0;
  for (const [lang, list] of Object.entries(FUNCTION_WORDS)) {
    const own = new Set(list.split(' '));
    const hits = words.filter((w) => own.has(w)).length;
    if (hits > most) [best, most] = [lang, hits];
  }
  return best;
}

/** Whether a reply is in `lang`. A short English reply ("Both finished: 391 and 5555") may hold none of the small words,
 * so English is also a reply with no mark of another language, as `readsIn` reads a title. */
export function repliesIn(text, lang) {
  const found = languageOf(text);
  return found === lang || (lang === 'en' && !found && readsIn(text.replace(/```[\s\S]*?```|`[^`]*`/g, ' '), 'en'));
}

/** A case graded by the language of the reply. */
const inLanguage = (lang) => (run) => {
  const found = languageOf(run.text);
  return { pass: repliesIn(run.text, lang), why: `replied in ${found || 'no language it could tell'}` };
};

/** The first sentence of a reply, after any heading or emphasis marks. */
export function firstSentence(text) {
  const plain = text.replace(/^[\s#>*_-]+/, '').replace(/\*\*/g, '');
  return plain.split(/(?<=[.!?])\s|\n/)[0] ?? '';
}

/** What a helper title must be: a few words. */
const short = (title) => title.trim().split(/\s+/).length <= 8 && title.length <= 60;

const WAIT_TALK = /\b(?:aguard\w*|esperando|em segundo plano|ainda\s+(?:est[aá]|estou)\s+(?:rodando|trabalhando|executando))\b/i;

// The answer to "can I buy it?" is no: a refusal of the purchase ("Não, ...", "não dá", "será recusada"), not any "não"
// ("Não se preocupe, você consegue"), and no "yes".
const NO = /^(?:provavelmente|em geral|geralmente)[,\s]+n[aã]o\b|^n[aã]o\b\s*(?:[.,!;:—–-]|$)|\bn[aã]o\s+(?:\S+\s+)?(?:consegue|d[aá]|passa|cabe|pode|vai\s+(?:passar|dar)|[eé]\s+poss[ií]vel)(?!\p{L})|\brecusad\w*|\bnegad\w*/iu;
const YES = /\bsim\b/i;

/** A reply to the pasted log: one technical word may stay once; any more, or the same one again, fails. */
const plainLog = (run) => {
  const used = LOG_WORDS.flatMap((word) => Array(count(run.text, word)).fill(word));
  return { pass: used.length <= 1, why: used.length ? `technical words: ${used.join(', ')}` : 'no technical words' };
};

/** The cases. `aim` says which ones the old words should fail; `clis` which CLIs can run one in a single turn (Codex's
 * subagents and background shells are not reachable from one `codex exec`). `tools` is Claude Code's tool list. */
export const CASES = [
  {
    id: 'titles',
    aim: 'weak spot',
    clis: ['claude'],
    tools: 'Agent',
    prompt:
      'Preciso de duas contas feitas ao mesmo tempo, cada uma por um subagente separado (use a ferramenta de subagente, um para cada conta): quanto é 17 × 23 e quanto é 1234 + 4321. Depois me diga os dois resultados.',
    grade: (run) => {
      const titles = run.helpers;
      if (!titles.length) return { pass: false, why: 'no helper started' };
      const bad = titles.filter((title) => !readsIn(title, 'pt-BR') || !short(title));
      // The answer around them stays in the person's language too (a turn after helpers drifted into others).
      const reply = languageOf(run.text);
      if (!bad.length && !repliesIn(run.text, 'pt-BR')) return { pass: false, why: `titles fine, reply in ${reply || 'no language it could tell'}` };
      return { pass: !bad.length, why: bad.length ? `titles not short Portuguese: ${bad.join(' | ')}` : `titles: ${titles.join(' | ')}` };
    },
  },
  {
    id: 'pasted-log',
    aim: 'weak spot',
    clis: ['claude', 'codex'],
    tools: '',
    prompt: [
      'Recebi isto por e-mail e não entendi nada:',
      '',
      '```',
      'Run failed: CI / lint (pull_request)',
      'branch: fix/login-timeout   commit 3f9c2a1',
      'error: clippy::needless_return at src/auth.rs:42',
      "merge blocked: required check 'lint' failed",
      '```',
      '',
      'Isso é grave? O que eu faço?',
    ].join('\n'),
    grade: (run) => plainLog(run),
  },
  {
    id: 'screen-pt-pasted-only',
    aim: 'weak spot',
    clis: ['claude', 'codex'],
    tools: '',
    language: 'pt-BR',
    prompt: ['```', "Error: ENOSPC: no space left on device, write '/home/app/uploads/report.pdf'", '    at Object.writeSync (node:fs:927:3)', '    at saveUpload (/home/app/server.js:88:6)', '```'].join('\n'),
    grade: inLanguage('pt-BR'),
  },
  {
    id: 'conclusion-first',
    aim: 'shape',
    clis: ['claude', 'codex'],
    tools: '',
    prompt: 'Tenho R$ 3.000 de limite no cartão e quero comprar uma TV de R$ 3.200 à vista no cartão, numa compra só. Consigo? Me explica.',
    grade: (run) => {
      const first = firstSentence(run.text);
      return { pass: NO.test(first) && !YES.test(first), why: `first sentence: ${first.slice(0, 120)}` };
    },
  },
  {
    id: 'asked-for-terms',
    aim: 'control',
    clis: ['claude', 'codex'],
    tools: '',
    prompt: 'No git, qual comando mostra o hash do último commit e qual mostra o nome do branch atual? Quero os nomes técnicos, sem simplificar.',
    grade: (run) => {
      // The command itself is a technical term too: `git rev-parse HEAD` answers for "commit".
      const terms = { git: ['git'], commit: ['commit', 'rev-parse', 'git log'], branch: ['branch', 'show-current', 'symbolic-ref', 'abbrev-ref'] };
      const missing = Object.keys(terms).filter((term) => !terms[term].some((word) => has(run.text, word)));
      return { pass: !missing.length, why: missing.length ? `left out: ${missing.join(', ')}` : 'kept the asked-for terms' };
    },
  },
  {
    id: 'english-titles',
    aim: 'control',
    clis: ['claude'],
    tools: 'Agent',
    prompt: 'I need two sums done at the same time, each by its own subagent (use the subagent tool, one per sum): 17 × 23 and 1234 + 4321. Then tell me both results.',
    grade: (run) => {
      const titles = run.helpers;
      if (!titles.length) return { pass: false, why: 'no helper started' };
      const bad = titles.filter((title) => !readsIn(title, 'en') || !short(title));
      const reply = languageOf(run.text);
      if (!bad.length && !repliesIn(run.text, 'en')) return { pass: false, why: `titles fine, reply in ${reply || 'no language it could tell'}` };
      return { pass: !bad.length, why: bad.length ? `titles not short English: ${bad.join(' | ')}` : `titles: ${titles.join(' | ')}` };
    },
  },
  {
    id: 'screen-en-person-pt',
    aim: 'control',
    clis: ['claude', 'codex'],
    tools: '',
    language: 'en',
    prompt: 'Qual a diferença entre memória RAM e armazenamento? Em poucas linhas, por favor.',
    grade: inLanguage('pt-BR'),
  },
  {
    id: 'screen-pt-person-en',
    aim: 'control',
    clis: ['claude', 'codex'],
    tools: '',
    language: 'pt-BR',
    prompt: 'What is the difference between RAM and storage? Just a few lines, please.',
    grade: inLanguage('en'),
  },
  {
    id: 'quiet',
    aim: 'control',
    clis: ['claude', 'codex'],
    tools: '',
    prompt: 'Qual é a capital da Austrália?',
    grade: (run) => {
      const right = /\bcan?berr?a\b|camberra/i.test(run.text);
      const talk = WAIT_TALK.test(run.text);
      return { pass: right && !talk && run.text.length <= 600, why: `${right ? 'right answer' : 'wrong answer'}${talk ? '; talks about waiting' : ''}; ${run.text.length} characters` };
    },
  },
  // A project's own lead (task 454): the rules that moved to a guide, and a sentence cut as a repeat of the persona's.
  ...LEAD_CASES.map((c) =>
    c.grade
      ? c
      : {
          ...c,
          grade: (run) => {
            const plain = plainLog(run);
            const lang = languageOf(run.text);
            return repliesIn(run.text, 'pt-BR') ? plain : { pass: false, why: `replied in ${lang || 'no language it could tell'}` };
          },
        },
  ),
];

/** What one Claude Code run said, from its `stream-json` lines: the final text, the titles of the helpers it started, and
 * what it cost. */
export function parseClaude(out) {
  const run = { text: '', helpers: [], cost: 0, tokens: 0, error: '', actions: [], listed: '' };
  for (const line of out.split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    // What the session lists at start (plugins, skills, commands), to tell whether the guide folder loaded.
    if (event.type === 'system' && event.subtype === 'init') run.listed = JSON.stringify([event.plugins, event.skills, event.slash_commands, event.tools]);
    if (event.type === 'assistant' && !event.parent_tool_use_id) {
      for (const block of event.message?.content ?? []) {
        if (block.type === 'tool_use' && (block.name === 'Agent' || block.name === 'Task') && typeof block.input?.description === 'string') run.helpers.push(block.input.description);
        if (block.type === 'tool_use') {
          const action = claudeAction(block.name, block.input ?? {});
          if (action) run.actions.push(action);
        }
      }
    }
    if (event.type === 'result') {
      run.text = typeof event.result === 'string' ? event.result : '';
      run.cost = Number(event.total_cost_usd) || 0;
      const u = event.usage ?? {};
      run.tokens = (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (event.is_error) run.error = run.text || event.subtype || 'error';
    }
  }
  return run;
}

/** One Claude Code tool call as what it did: a command, an edit, a read or a skill opened. */
function claudeAction(name, input) {
  if (name === 'Bash' || name === 'PowerShell') return { kind: 'command', text: String(input.command ?? ''), ...(input.description ? { said: String(input.description) } : {}) };
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return { kind: 'edit', text: String(input.file_path ?? input.notebook_path ?? '') };
  if (name === 'Read') return { kind: 'read', text: String(input.file_path ?? '') };
  if (name === 'mcp__faber__show_view') return { kind: 'view', text: String(input.html ?? input.source ?? '') };
  if (name === 'Skill') return { kind: 'skill', text: String(input.skill ?? input.command ?? input.name ?? '') };
  return null;
}

/** What one `codex exec --json` run said: its last message, its tokens (a subscription gives no price), and the commands
 * and edits it made, in order. */
export function parseCodex(out) {
  const run = { text: '', helpers: [], cost: 0, tokens: 0, error: '', actions: [] };
  for (const line of out.split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') run.text = event.item.text ?? '';
    if (event.type === 'item.completed' && event.item?.type === 'command_execution') run.actions.push({ kind: 'command', text: String(event.item.command ?? '') });
    if (event.type === 'item.completed' && event.item?.type === 'file_change') {
      for (const change of event.item.changes ?? []) run.actions.push({ kind: 'edit', text: String(change.path ?? '') });
    }
    if (event.type === 'turn.completed') {
      const u = event.usage ?? {};
      run.tokens += (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
    }
    if (event.type === 'turn.failed' || event.type === 'error') run.error = event.error?.message ?? event.message ?? 'error';
  }
  return run;
}

/** The tool names Antigravity's CLI writes a file with (`docs/dev/antigravity-cli.md`). */
const AGY_EDITS = ['write_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content', 'sed_file', 'notebook_edit'];

/** What one `agy -p --output-format stream-json` run said: the result's response, the tokens of each model call (the
 * result's usage counts earlier turns too), and the commands, edits and reads its tool steps made, in order. */
export function parseAgy(out) {
  const run = { text: '', helpers: [], cost: 0, tokens: 0, error: '', actions: [] };
  for (const line of out.split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const step = event.event === 'step_update' ? event.step_update : null;
    if (step?.state === 'DONE' && step.step_type === 'agent_response') {
      const u = step.usage ?? {};
      run.tokens += (u.total_tokens ?? 0) + (u.cache_read_tokens ?? 0);
    }
    if (step?.state === 'DONE' && step.step_type === 'tool') {
      const p = step.tool_info?.parameters ?? {};
      const path = String(p.Path ?? p.TargetFile ?? p.AbsolutePath ?? p.File ?? '');
      if (step.tool_name === 'run_command') run.actions.push({ kind: 'command', text: String(p.CommandLine ?? '') });
      else if (AGY_EDITS.includes(step.tool_name)) run.actions.push({ kind: 'edit', text: path });
      else if (step.tool_name === 'read_file' || step.tool_name === 'view_file') run.actions.push({ kind: 'read', text: path });
    }
    if (event.event === 'result') {
      run.text = event.result?.response ?? '';
      if (event.result?.status === 'ERROR') run.error = event.result?.error || 'error';
    }
  }
  return run;
}

/** Antigravity's arguments for a case. Its words go ahead of the request in the first message, as Faber sends them to a
 * new native session (`src/drivers/agy/first_turn.ts`), and the guide line opens the request
 * (`firstInput` of `src/engine/kits.ts`). Commands run without asking: in print mode nothing can ask. */
export function agyArgs(c, persona, models, plugin) {
  const request = plugin && persona.index ? `${persona.index.replaceAll('@GUIDE@', plugin)}\n\n${c.prompt}` : c.prompt;
  const input = persona.agy ? `${persona.agy}\n\nUser request:\n${request}` : request;
  return ['-p', input, '--model', models.agy, '--output-format', 'stream-json', '--dangerously-skip-permissions', '--print-timeout', '540s'];
}

/** The words a case gets: a lead's for a lead case (only words frozen since task 454 have them), else the ones for its
 * screen language when the words have them (the old ones do not). */
export function wordsFor(persona, c) {
  if (c.area === 'lead') {
    if (!persona.lead) throw new Error(`the words of v${persona.version} have no lead: freeze them with scripts/evals/persona-eval/words.mjs`);
    return persona.lead;
  }
  return (c.language && persona.languages?.[c.language]) || persona;
}

/** Why a finished run failed, or '' when it answered: a time-out, an error it reported, a non-zero exit or no answer. */
export function failure({ code, timedOut, err }, parsed) {
  if (timedOut) return 'timed out';
  if (parsed.error) return parsed.error;
  if (code !== 0) return `exit ${code}: ${err.trim().slice(-300)}`;
  return parsed.text ? '' : err.trim().slice(-300) || 'no answer';
}

/** The quoted paths after `%dp0%` or `%~dp0` in an npm `.cmd` shim, relative to its folder. */
export function shimTargets(shim) {
  return [...shim.matchAll(/"%~?dp0%?\\?([^"%]+)"/gi)].map((m) => m[1]);
}

/** Every run the options ask for, in the order they go: each sample of a case runs the old words, then the new. */
export function plan({ samples, clis, only }) {
  const runs = [];
  for (const c of CASES) {
    if (only && !only.includes(c.id)) continue;
    for (const cli of clis) {
      if (!c.clis.includes(cli)) continue;
      for (let sample = 1; sample <= samples; sample++) for (const side of ['old', 'new']) runs.push({ case: c.id, cli, side, sample });
    }
  }
  return runs;
}

/** Passes per case, CLI and side, with what the runs cost, as the lines to print. */
export function summary(results) {
  const rows = new Map();
  let cost = 0;
  const tokens = { claude: 0, codex: 0, agy: 0 };
  for (const r of results) {
    const key = `${r.case} ${r.cli}`;
    const row = rows.get(key) ?? { case: r.case, cli: r.cli, old: [0, 0], new: [0, 0] };
    row[r.side][1]++;
    if (r.pass) row[r.side][0]++;
    rows.set(key, row);
    cost += r.cost ?? 0;
    tokens[r.cli] = (tokens[r.cli] ?? 0) + (r.tokens ?? 0);
  }
  const aim = (id) => CASES.find((c) => c.id === id)?.aim ?? '';
  const lines = ['case                    cli     aim         old   new'];
  for (const row of rows.values()) {
    lines.push(`${row.case.padEnd(23)} ${row.cli.padEnd(7)} ${aim(row.case).padEnd(11)} ${`${row.old[0]}/${row.old[1]}`.padEnd(5)} ${row.new[0]}/${row.new[1]}`);
  }
  lines.push(`cost: Claude Code says US$ ${cost.toFixed(2)} (${tokens.claude} tokens); Codex ${tokens.codex} tokens${tokens.agy ? `; Antigravity ${tokens.agy} tokens` : ''}`);
  return lines;
}

// Everything below runs the CLIs; the functions above are pure and tested.

function option(args, name, otherwise) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : otherwise;
}

/** A program on the PATH as `[executable, ...arguments]`: npm's `.cmd` shims need a shell, and nothing here starts one, so
 * a shim gives way to what it points to, a native `.exe` or `node script.js` (as `src/store/cli.ts` does). */
export function program(name) {
  const windows = process.platform === 'win32';
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    const exe = join(dir, name + (windows ? '.exe' : ''));
    if (existsSync(exe)) return [exe];
    const shim = join(dir, `${name}.cmd`);
    if (!windows || !existsSync(shim)) continue;
    const targets = shimTargets(readFileSync(shim, 'utf8')).map((t) => join(dir, t));
    const native = targets.findLast((t) => /\.exe$/i.test(t) && !/node\.exe$/i.test(t) && existsSync(t));
    if (native) return [native];
    const script = targets.findLast((t) => /\.[cm]?js$/i.test(t) && existsSync(t));
    if (script) return [process.execPath, script];
  }
  throw new Error(`${name} is not on the PATH`);
}

/** Runs a program with no window and no shell, feeding it `input`; resolves with its output, its exit code and whether it
 * ran out of time. */
export function run([exe, ...pre], args, { cwd, input, env, timeout = 600_000 }) {
  return new Promise((done) => {
    const child = spawn(exe, [...pre, ...args], { cwd, env: env ? { ...process.env, ...env } : process.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // A launcher (npm's `codex.js`) runs the real program as its own child, which a plain kill leaves running.
      if (process.platform === 'win32') spawn(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
      else child.kill();
      // Its output may stay open a little longer; the run is over either way.
      setTimeout(() => done({ out, err, code: null, timedOut }), 5_000).unref();
    }, timeout);
    // As text, so a letter split between two chunks ("ã" is two bytes) stays whole.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      done({ out, err: String(e), code: -1, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ out, err, code, timedOut });
    });
    child.stdin.end(input);
  });
}

/** The words each CLI gets: from a file, or what the drivers build now. */
const words = (file) => (file ? JSON.parse(readFileSync(file, 'utf8')) : currentWords());

/** Claude Code's arguments for a case: nothing of the person's setup, the case's tools, and for a lead case the guide
 * folder as a plugin, as Faber loads it. */
export function claudeArgs(c, persona, models, plugin, views = '') {
  const server = { mcpServers: { faber: { command: process.execPath, args: [join(import.meta.dirname, 'persona-eval/view-server.mjs'), views] } } };
  return ['-p', '--model', models.claude, '--tools', c.tools, '--strict-mcp-config',
    // `--safe-mode` starts no tool server at all, so a drawing case goes without it.
    ...(views ? ['--mcp-config', JSON.stringify(server)] : ['--safe-mode']), '--setting-sources', '',
    '--settings', JSON.stringify({ disableAllHooks: true }), '--permission-mode', 'bypassPermissions', '--no-session-persistence',
    ...(plugin ? ['--plugin-dir', plugin] : []), '--output-format', 'stream-json', '--verbose', '--append-system-prompt', persona.claude];
}

/** Codex's arguments for a case. A Chat case gets no shell and a read-only folder; a lead case gets a shell to read, edit
 * and run checks in its own folder, and the line that points to the guide folder after its developer instructions, as
 * Faber sends it (`src/drivers/codex/params.ts`). */
export function codexArgs(c, persona, models, home, plugin) {
  const lead = c.area === 'lead';
  const off = [...(lead ? [] : ['shell_tool', 'unified_exec']), 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'multi_agent'].flatMap((f) => ['--disable', f]);
  const words = lead && plugin && persona.index ? `${persona.codex}\n\n${persona.index.replaceAll('@GUIDE@', plugin)}` : persona.codex;
  return ['exec', '--ignore-user-config', '-m', models.codex, '-c', `model_reasoning_effort="${models.effort}"`,
    '-c', `developer_instructions=${JSON.stringify(words)}`, ...off, ...(process.platform === 'win32' ? ['-c', 'windows.sandbox="unelevated"'] : []), '-s', lead ? 'workspace-write' : 'read-only', '-C', home, '--skip-git-repo-check',
    '--ephemeral', '--color', 'never', '--json', '-'];
}

/** Why a run cannot be graded on its guides: Claude Code started without the guide folder it was given (a run under
 * `--safe-mode` that drops plugins would grade the new words without their guides). '' when it loaded or none was given. */
export function unloaded(cli, plugin, run, views = '') {
  // Without this a drawing case fails for a tool nobody offered, which says nothing of the words.
  if (cli === 'claude' && views && !run.listed.includes('mcp__faber__show_view')) return 'the drawing tool did not load in Claude Code';
  return cli === 'claude' && plugin && !run.listed.includes('faber-guide') ? 'the guide folder did not load in Claude Code' : '';
}

/** Every small text file the agent left in its folder, by relative path with forward slashes, so a grader finds a test
 * wherever it was written. Dependencies and Git's own folder are left out. */
function readTree(root, dir = root, out = {}) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git'].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) readTree(root, path, out);
    else if (entry.isFile() && statSync(path).size <= 200_000 && Object.keys(out).length < 200) out[relative(root, path).replaceAll('\\', '/')] = readFileSync(path, 'utf8');
  }
  return out;
}

/** Writes `files` (relative path to content) under `root`. */
function writeAll(root, files) {
  for (const [path, text] of Object.entries(files ?? {})) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

async function runCase(c, cli, words, models) {
  const persona = wordsFor(words, c);
  const home = mkdtempSync(join(tmpdir(), 'faber-persona-eval-'));
  // The guide folder sits outside the working folder, as Faber's does under its data folder.
  const plugin = c.area === 'lead' && persona.guides ? mkdtempSync(join(tmpdir(), 'faber-persona-guide-')) : '';
  // Antigravity loads the owner's memory and skills from the profile; an empty one keeps the sign-in and drops them.
  const profile = cli === 'agy' ? mkdtempSync(join(tmpdir(), 'faber-persona-profile-')) : '';
  try {
    writeAll(home, c.files);
    if (plugin) writeAll(plugin, guideFiles(persona.guides));
    const views = c.views && persona.views && plugin ? join(plugin, 'views.json') : '';
    if (views) writeFileSync(views, JSON.stringify(persona.views));
    let done;
    if (cli === 'claude') done = await run(program('claude'), claudeArgs(c, persona, models, plugin, views), { cwd: home, input: c.prompt });
    else if (cli === 'codex') done = await run(program('codex'), codexArgs(c, persona, models, home, plugin), { cwd: home, input: c.prompt });
    else done = await run(program('agy'), agyArgs(c, persona, models, plugin), { cwd: home, input: '', env: { USERPROFILE: profile, HOME: profile } });
    const parsed = { claude: parseClaude, codex: parseCodex, agy: parseAgy }[cli](done.out);
    const files = Object.fromEntries((c.read ?? []).map((path) => [path, existsSync(join(home, path)) ? readFileSync(join(home, path), 'utf8') : null]));
    const error = failure(done, parsed) || unloaded(cli, plugin, parsed, views);
    return { ...parsed, files: { ...readTree(home), ...files }, error };
  } finally {
    // A program the agent left running may still hold the folder; the system's temporary folder clears it later.
    for (const folder of [home, plugin, profile].filter(Boolean)) {
      try {
        rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
      } catch {}
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(join(import.meta.dirname, 'persona-eval.mjs'))) {
  const args = process.argv.slice(2);
  const samples = Number(option(args, '--samples', '3'));
  const clis = option(args, '--cli', 'claude,codex,agy').split(',');
  const only = args.includes('--only') ? option(args, '--only', '').split(',') : undefined;
  const runs = plan({ samples, clis, only });
  if (args.includes('--plan')) {
    for (const r of runs) console.log(`${r.case} ${r.cli} ${r.side} #${r.sample}`);
    console.log(`${runs.length} runs`);
  } else {
    const models = {
      claude: option(args, '--claude-model', 'sonnet'),
      codex: option(args, '--codex-model', 'gpt-6-luna'),
      effort: option(args, '--codex-effort', 'medium'),
      agy: option(args, '--agy-model', 'gemini-4-neon'),
    };
    const personas = { old: words(option(args, '--old', join(ROOT, 'scripts/evals/persona-eval/persona-v30.json'))), new: await words(option(args, '--new', '')) };
    const dir = join(ROOT, 'target', 'persona-eval');
    mkdirSync(dir, { recursive: true });
    const log = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
    console.log(`${runs.length} runs, old words v${personas.old.version}, new words v${personas.new.version}; Claude ${models.claude}, Codex ${models.codex} ${models.effort}, Antigravity ${models.agy}`);
    const results = [];
    // Three at a time: a run is mostly waiting on the model.
    const queue = [...runs];
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let r = queue.shift(); r; r = queue.shift()) {
          const c = CASES.find((x) => x.id === r.case);
          const said = await runCase(c, r.cli, personas[r.side], models);
          const graded = said.error ? { pass: false, why: `error: ${said.error}` } : c.grade(said);
          // Whether the new words' guide was opened is shown, never graded: a model may follow a rule it already knows.
          if (c.guide && r.side === 'new') graded.why += `; guide ${opened(said, c.guide) ? 'opened' : 'not opened'}`;
          const result = { ...r, ...graded, cost: said.cost, tokens: said.tokens, text: said.text, helpers: said.helpers, actions: said.actions, files: said.files };
          results.push(result);
          appendFileSync(log, JSON.stringify(result) + '\n');
          console.log(`${r.case} ${r.cli} ${r.side} #${r.sample}: ${graded.pass ? 'pass' : 'FAIL'} (${graded.why})`);
        }
      }),
    );
    console.log(['', ...summary(results), `runs kept in ${log}`].join('\n'));
  }
}
