// What the light benchmark reads and writes without starting anything: a request file, the blind pair, what a CLI reported and
// the tables. The runner is light.mjs.
import { apiPriceForPrompt } from '../../src/core/usage.ts';

/** A request file: `key: value` lines between two `---` lines, then the prompt as the person types it. `then:` is a later message. */
export function parseRequest(text) {
  const [, head, prompt] = /^---\n(.*?)\n---\n(.*)$/s.exec(text.replaceAll('\r\n', '\n')) ?? [];
  if (!prompt?.trim()) throw new Error('a request is a header between two --- lines and a prompt');
  const request = { prompt: prompt.trim(), later: [] };
  for (const line of head.split('\n').filter((l) => l.trim())) {
    const [, key, value] = /^(id|title|kind|fixture|proof|then):\s*(.*\S)\s*$/.exec(line) ?? [];
    if (!key) throw new Error(`not a line of a request's header: ${line}`);
    if (key === 'then') request.later.push(value);
    else if (value !== 'none') request[key] = value;
  }
  if (!/^[a-z0-9-]+$/.test(request.id ?? '')) throw new Error('the id is lowercase words with dashes');
  if (!['project', 'chat'].includes(request.kind)) throw new Error('kind is project or chat');
  return { title: request.id, ...request };
}
export const messagesOf = ({ prompt, later }) => [prompt, ...later];

/** Who is shown as A: the run's id picks the first request's side, then the sides alternate, as a judge leans to the first. */
export const aSide = (runId, index) => ([...runId].reduce((sum, letter) => sum + letter.charCodeAt(0), index) % 2 ? 'plain' : 'faber');

// ---- the judge

export const JUDGE = `You judge two answers, A and B, to the same request from a person. You do not know who or what wrote either, and names that appear inside an answer say nothing about it. Judge what the person receives: does it do what was asked, is it correct, complete and clear, without padding or invented facts. When work was done in a folder, the files matter more than the words about them. An automatic check is a fact: a failed check is a real defect, and a passed one does not make the work good. A longer answer is not a better one. A file marked [cut] is longer than what you were shown: never count the part you cannot see as missing or broken. Think briefly, then end with one line of JSON and nothing after it: {"winner":"A" or "B" or "tie","a":<1-10>,"b":<1-10>,"reason":"one or two plain sentences"}. Say tie only when you cannot tell them apart.`;

/** A name, or the folder a failed check tells, would show the judge which side it reads. */
export function scrub(text, folder) {
  const path = folder?.split(/[\\/]+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+');
  return (path ? text.replace(new RegExp(path, 'gi'), 'the-folder') : text).replace(/faber/gi, 'the app');
}
/** A page in one file is often 8 to 30 KB; half a script would be taken for broken work. */
const FILE_CHARS = 48_000;
const ALL_CHARS = 120_000;
const cut = (text, most) => (text.length <= most ? text : `${text.slice(0, most)}\n[cut]`);

/** One side's work as the judge reads it. `files` holds `[path, text or null]`, null for one that is not text. */
export function entry({ reply, files, proof, folder }) {
  let left = ALL_CHARS;
  const parts = [`### Final reply\n${cut(reply, 12_000)}`];
  if (files.length) parts.push(`### Files in the folder\n${files.map(([path]) => `- ${path}`).join('\n')}`);
  for (const [path, text] of files) {
    if (!text) continue;
    if (left <= 0) {
      parts.push('[more files exist than are shown]');
      break;
    }
    parts.push(`#### ${path}\n\`\`\`\n${cut(text, Math.min(FILE_CHARS, left))}\n\`\`\``);
    left -= Math.min(text.length, FILE_CHARS);
  }
  if (proof) parts.push(`### Automatic check: ${proof.pass ? 'passed' : 'FAILED'}\n${proof.checks.map(({ ok, name, detail }) => `- ${ok ? 'ok' : 'FAILED'}: ${name}${detail ? ` (${scrub(detail, folder).slice(0, 300)})` : ''}`).join('\n')}`);
  return scrub(parts.join('\n\n'), folder);
}
export const judgePrompt = (request, a, b) => `## The request\n${messagesOf(request).join('\n\nThen, after an answer to that:\n')}\n\n## Answer A\n${entry(a)}\n\n## Answer B\n${entry(b)}\n`;

/** The judge's last JSON object that names a winner: `{ winner: 'A' | 'B' | 'tie', a, b, reason }`. */
export function parseVerdict(text) {
  for (const [found] of [...text.matchAll(/\{[^{}]*\}/g)].reverse()) {
    try {
      const said = JSON.parse(found);
      const winner = { a: 'A', b: 'B', tie: 'tie' }[String(said.winner).toLowerCase()];
      if (winner) return { winner, a: said.a, b: said.b, reason: String(said.reason ?? '') };
    } catch { /* words in braces before the verdict */ }
  }
  return null;
}

// ---- what a CLI reported

const NOTHING = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
export const addUsage = (a, b) => Object.fromEntries(Object.keys(NOTHING).map((key) => [key, a[key] + (b[key] ?? 0)]));
/** What the model read or wrote for the first time. */
export const fresh = ({ input, output, cacheWrite }) => input + output + cacheWrite;

/** `claude -p --output-format json`. The dollars are those of its whole session. */
export function claudeResult(out) {
  const said = JSON.parse(out);
  const result = Array.isArray(said) ? said.findLast((event) => event.type === 'result') : said;
  const u = result.usage ?? {};
  const counts = [u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens];
  return {
    text: result.result ?? '', session: result.session_id, ok: !result.is_error && (result.subtype ?? 'success') === 'success', error: result.is_error || result.subtype !== 'success' ? result.subtype : null,
    usage: addUsage(NOTHING, { input: counts[0], output: counts[1], cacheRead: counts[2], cacheWrite: counts[3] }), partial: counts.some((n) => n === undefined),
    usd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null, models: Object.keys(result.modelUsage ?? {}),
  };
}

/** `codex exec --json`. It names no price: the shared table gives one, when one turn told every count of a short context. */
export function codexResult(out, model) {
  const events = out.split('\n').filter((line) => line.trimStart().startsWith('{')).map((line) => JSON.parse(line));
  const turns = events.filter((event) => event.type === 'turn.completed');
  const text = events.findLast((event) => event.type === 'item.completed' && event.item?.type === 'agent_message')?.item.text ?? '';
  const failed = events.find((event) => event.type === 'turn.failed' || event.type === 'error');
  let usage = NOTHING;
  let partial = turns.length === 0;
  for (const { usage: u = {} } of turns) {
    const { input_tokens: all, output_tokens: output, cached_input_tokens: cacheRead, cache_write_input_tokens: cacheWrite } = u;
    partial ||= [all, output, cacheRead, cacheWrite].some((n) => n === undefined);
    usage = addUsage(usage, { input: Math.max(0, (all ?? 0) - (cacheRead ?? 0) - (cacheWrite ?? 0)), output, cacheRead, cacheWrite });
  }
  const context = usage.input + usage.cacheRead + usage.cacheWrite;
  const usd = !partial && turns.length === 1 && context <= 272_000 ? apiPriceForPrompt(model, context, usage.output, usage.cacheRead, usage.cacheWrite, 0, context) : null;
  return { text, session: undefined, ok: !failed && text !== '', error: failed ? JSON.stringify(failed).slice(0, 300) : null, usage, partial, usd, models: [model] };
}

// ---- the tables

const usd = (n) => (n === null || n === undefined ? 'unknown' : n.toFixed(2));
const SIDES = [['Faber', 'faber'], ['Plain', 'plain']];

/** One side's totals: a request counts as solved when its proof passed inside the time. Every run's dollars count. */
export function solved(rows, side) {
  const runs = rows.flatMap((row) => row[side] ?? []);
  const good = runs.filter((run) => run.proof?.pass && !run.timedOut).length;
  const spent = runs.reduce((sum, run) => (sum === null || run.usd === null ? null : sum + run.usd), 0);
  return { runs: runs.length, proved: runs.filter((run) => run.proof).length, solved: good, timedOut: runs.filter((run) => run.timedOut).length, usd: spent, usdPerSolved: good && spent !== null ? spent / good : null, fresh: runs.reduce((sum, run) => sum + fresh(run.usage), 0) };
}

export function tables(rows) {
  const proof = ({ proof: p } = {}) => (p ? `${p.pass ? 'pass' : 'FAIL'} (${p.checks.filter((c) => c.ok).length}/${p.checks.length})` : 'none');
  const both = (row, read) => SIDES.map(([, side]) => (row[side] ? read(row[side]) : '-'));
  const line = (cells) => `| ${cells.join(' | ')} |`;
  const judged = rows.filter((row) => row.verdict);
  const wins = (side) => judged.filter((row) => row.winner === side).length;
  const independent = judged.filter((row) => row.judge.independent).length;
  return [
    line(['Request', 'Kind', 'Judge (blind)', 'Faber proof', 'Plain proof', 'Faber s', 'Plain s', 'Faber tokens', 'Plain tokens', 'Faber US$', 'Plain US$']),
    `|${' --- |'.repeat(11)}`,
    ...rows.map((row) => line([row.id, row.kind, row.verdict ? row.winner ?? 'tie' : 'no verdict', ...both(row, proof), ...both(row, (s) => s.secs.toFixed(0)), ...both(row, (s) => `${fresh(s.usage)}${s.partial ? ' partial' : ''}`), ...both(row, (s) => usd(s.usd))])),
    '', `Verdicts: Faber ${wins('faber')}, plain ${wins('plain')}, ties ${wins(null)}; ${independent} of ${judged.length} by a judge of neither side's vendor.`,
    '', '## Cost per solved request', '',
    line(['Side', 'Runs', 'With a proof', 'Solved', 'Timed out', 'US$ in all', 'US$ per solved', 'First-time tokens']), `|${' --- |'.repeat(8)}`,
    ...SIDES.map(([name, side]) => {
      const s = solved(rows, side);
      return line([name, s.runs, s.proved, s.solved, s.timedOut, usd(s.usd), usd(s.usdPerSolved), s.fresh]);
    }),
    '', "Faber's tokens leave out its router and other side calls; its dollars hold them.",
    ...rows.filter((row) => row.skipped).map((row) => `\nNot run: ${row.id} (${row.skipped}).`), '',
  ].join('\n');
}
