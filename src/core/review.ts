// Score read-only reviews and decide whether another round is useful.
import { at } from './at.ts';
import { asText, field } from '../lib/json.ts';
import type {
  ReviewDepth,
  ReviewFinding as Finding,
  ReviewHistory as History,
  ReviewRound as Round,
  ReviewRow as Row,
  ReviewVerdict as Verdict,
  WorkRisk,
  WorkSize,
} from '../shared/model.ts';

/**
 * How much independent review a change gets (R604), lightest first so caller-supplied hints can only raise, never go below
 * the engine's assessed depth. `single`: one independent reviewer. `crossMaker`: two (cross-maker and skeptical).
 */
export const REVIEW_DEPTHS: readonly ReviewDepth[] = ['none', 'single', 'crossMaker'];
export type { ReviewDepth };

export function fromRisk(risk: WorkRisk, size: WorkSize): ReviewDepth {
  if (risk === 'high') return 'crossMaker';
  return risk === 'low' && size === 'small' ? 'none' : 'single';
}

export const TOOL = 'Review';
export const NAME = 'review';
export const CLAUDE_NAME = 'mcp__faber__review';
const DESCRIPTION =
  'Score your changes by independent review sized to risk (none on small low-risk changes, one reviewer on medium risk, two cross-maker reviewers on high risk). Fix the problems the result lists as agreed. Those only one reviewer saw can be wrong: read each against the code, fix the ones that hold and say why you leave the rest. Call it again after fixing agreed ones and follow its last line (fix, put back, or stop).';

// Keys in the order the engine writes them (sorted).
const schema = () => ({
  additionalProperties: false,
  properties: {
    files: { items: { type: 'string' }, type: 'array' },
    request: { type: 'string' },
    risk: { enum: ['low', 'medium', 'high'], type: 'string' },
  },
  required: ['request', 'files'],
  type: 'object',
});
export const codexTool = () => ({ description: DESCRIPTION, inputSchema: schema(), name: NAME, type: 'function' });
export const mcpTool = () => ({ description: DESCRIPTION, inputSchema: schema(), name: NAME });

/** Optional risk level supplied by the caller. */
export function parseRisk(input: unknown): WorkRisk | null {
  const risk = asText(field(input, 'risk'))?.trim();
  return risk === 'low' || risk === 'medium' || risk === 'high' ? risk : null;
}

export const LINES = ['review.line.asked', 'review.line.correct', 'review.line.safe', 'review.line.simple', 'review.line.checked'] as const;
/** The same five as the agent reads them. */
export const LINE_NAMES = ['Does what was asked', 'Correct', 'Safe', 'Simple', 'Checked'] as const;
export const TARGET = 21;
export const MAX_ROUNDS = 3;
export const JESTER_GAP = 6;
export const NOISE = 1;
export const MAX_ROWS = 20;
export const MAX_ROW_CHARS = 300;

export type Scores = Verdict['lines'];
export type { Finding, History, Row, Round, Verdict };

/** A row, or a finding: on a finding the line number may be absent. */
type Noted = Omit<Row, 'at'> & { at?: number | null };

/** What the agent must fix: anything a person would notice, and any P0 or P1. A row with no severity blocks. */
export const blocks = (row: Noted): boolean => !!row.visible || row.severity == null || row.severity === 'P0' || row.severity === 'P1';

export type Reason = 'target' | 'noAgreed' | 'limit' | 'flat';

/** The locale key the screen shows for why the rounds stopped. */
export const reasonKey = (reason: Reason): string =>
  ({ target: 'review.stop.target', noAgreed: 'review.stop.agreed', limit: 'review.stop.limit', flat: 'review.stop.flat' })[reason];

export type Next = { stop: Reason } | 'revert' | 'fix';

/** `defects` hunts defects; `skeptic`, a fresh session of the writer's own AI, checks the request part by part (R146). */
export type Role = 'defects' | 'skeptic';

/**
 * What every reviewer is given: the person's request, the real changes, and the writer's own account marked as a claim to
 * check. `diff` is the changes against the copy base, cut to a bound by the engine.
 */
export function brief(role: Role, request: string, claim: string, diff: string): string {
  const task =
    role === 'defects'
      ? 'Find the defects the author missed.'
      : 'You did not write this change and its author may be wrong. Trust nothing it claims: take each part of the request in turn and check it against the changes, then look for what the change breaks.';
  return `Review the changes against the copy base. Work read-only and change nothing. ${task}
Score each line from 0 to 5 (5 is best): 1. Does what was asked; 2. Correct; 3. Safe; 4. Simple; 5. Checked.
Under line 4 (Simple), flag out-of-scope edits or unnecessary over-engineering, but never penalize necessary validation, error handling, or tests.
For every lost point give a row with its line number, file, optional line number, what is there, what it should be, and evidence: the code as it stands, the sentence of the request it breaks, or a run that fails. A row without evidence is dropped. Give severity P0 (breaks or loses data), P1 (wrong result), P2 (worse but works) or P3 (polish), and visible: true when a person using the result would notice it on a first pass. Nothing to report (all fives and no rows) is a correct answer. Never guess at a problem you cannot point to. Write what, should and evidence in the language of the person's request, with the names in the code as they are.
Answer with one JSON object and nothing else: {"lines":[5 ints],"rows":[{"line":1-5,"file":"path","at":int|null,"what":"...","should":"...","evidence":"...","severity":"P0-P3","visible":bool}]}

The person's request:
${request}

The author's claim (check it, do not trust it):
${claim}

Changes against the copy base:
${diff}`;
}

/** The first balanced object of `text`. */
function firstObject(text: string): string | null {
  const from = text.indexOf('{');
  if (from < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(from, i + 1);
  }
  return null;
}

const uint = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null);
const clip = (v: unknown): string => Array.from(asText(v) ?? '').slice(0, MAX_ROW_CHARS).join('');

const SEVERITIES = ['P0', 'P1', 'P2', 'P3'] as const;

function rowOf(v: unknown): Row[] {
  const line = uint(field(v, 'line'), 5);
  const file = asText(field(v, 'file'));
  const what = asText(field(v, 'what')) ?? '';
  if (line === null || line < 1 || file === null || file.trim() === '' || what.trim() === '') return [];
  const said = asText(field(v, 'severity'))?.trim().toUpperCase();
  const severity = SEVERITIES.find((s) => s === said);
  return [
    {
      line,
      file,
      at: uint(field(v, 'at'), 0xffffffff),
      what: clip(what),
      should: clip(field(v, 'should')),
      evidence: clip((asText(field(v, 'evidence')) ?? '').trim()),
      ...(severity && { severity }),
      visible: field(v, 'visible') === true,
    },
  ];
}

/** Read the first balanced object and reject scores without an explanation. */
export function parse(text: string): { ok: Verdict } | { error: 'error.review.no_json' | 'error.review.bad_lines' } {
  let value: unknown;
  try {
    // Only a number written as an integer is one: serde's `as_u64` refuses `4.0` and `4e0`.
    value = JSON.parse(firstObject(text) ?? '', (_, v: unknown, context?: { source?: string }) =>
      typeof v === 'number' && !/^\d+$/.test(context?.source ?? '') ? Number.NaN : v,
    );
  } catch {
    return { error: 'error.review.no_json' };
  }
  const lines = field(value, 'lines');
  if (!Array.isArray(lines) || lines.length !== 5 || lines.some((v) => uint(v, 5) === null)) return { error: 'error.review.bad_lines' };
  const list = field(value, 'rows');
  const rows = Array.isArray(list) ? list.flatMap(rowOf) : [];
  // A point taken without a row is given back instead of throwing the whole verdict away (A3).
  const given = (i: number): number => {
    const score = uint(lines[i], 5) ?? 5;
    return rows.some((r) => r.line === i + 1) ? score : 5;
  };
  const scores: Scores = [given(0), given(1), given(2), given(3), given(4)];
  return { ok: { lines: scores, rows } };
}

/** Lines this far apart in one file can be one problem described by two reviewers. */
const NEAR = 5;
/** This close, two reviewers that lower the same line of the score mean one problem, whatever words or language they use. */
const SAME_PLACE = 1;
/** Share of meaningful words two descriptions must have in common to be one problem. */
const SAME_MEANING = 0.25;

function sameFile(a: string, b: string): boolean {
  const norm = (p: string) => p.replaceAll('\\', '/').replace(/^(\.\/)+/, '').toLowerCase();
  const x = norm(a);
  const y = norm(b);
  return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

const COMMON = new Set('the and for with that this when from into not should must but are was has have its then than which will can instead'.split(' '));

/** The meaningful words of a description, without their endings and cut to four letters. */
function words(row: Noted): Set<string> {
  const all = `${row.what} ${row.should}`.toLowerCase().split(/[^\p{Alphabetic}\p{N}]/u);
  return new Set(
    all
      .filter((w) => Array.from(w).length >= 3 && !COMMON.has(w))
      .map((w) => {
        // The stem's length is in bytes, as Rust measures it.
        const end = ['ing', 'ed', 'es', 's'].find((e) => w.endsWith(e) && Buffer.byteLength(w.slice(0, -e.length)) >= 3);
        return Array.from(end ? w.slice(0, -end.length) : w).slice(0, 4).join('');
      }),
  );
}

const sameRow = (a: Noted, b: Noted): boolean =>
  a.line === b.line &&
  a.file === b.file &&
  (a.at ?? null) === (b.at ?? null) &&
  a.what === b.what &&
  a.should === b.should &&
  (a.evidence ?? '') === (b.evidence ?? '') &&
  (a.severity ?? null) === (b.severity ?? null) &&
  !!a.visible === !!b.visible;

/** The same file, nearby lines, and descriptions that share enough meaningful words. A shared location alone is not. */
export function sameProblem(a: Noted, b: Noted): boolean {
  if (sameRow(a, b)) return true;
  if (!sameFile(a.file, b.file) || (a.at != null && b.at != null && Math.abs(a.at - b.at) > NEAR)) return false;
  const x = words(a);
  const y = words(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  const union = x.size + y.size - shared;
  return union > 0 && shared / union >= SAME_MEANING;
}

const samePlace = (a: Noted, b: Noted): boolean =>
  a.line === b.line && a.at != null && b.at != null && Math.abs(a.at - b.at) <= SAME_PLACE && sameFile(a.file, b.file);
const both = (a = '', b = ''): string => (a === b || b === '' ? a : a === '' ? b : `${a} / ${b}`);

function median(values: number[]): number {
  if (values.length === 0) return 0;
  return at([...values].sort((a, b) => a - b), Math.floor((values.length - 1) / 2));
}

const totalOf = (lines: Scores): number => lines.reduce((a, b) => a + b, 0);

/** Combine reviewers, leaving out extreme totals when two remain. */
export function score(by: readonly [string, Verdict][]): Round {
  const totals = by.map(([, v]) => totalOf(v.lines));
  const middle = median(totals);
  let excluded = totals.map((n) => by.length >= 3 && Math.abs(n - middle) > JESTER_GAP);
  if (excluded.filter((out) => !out).length < 2) excluded = excluded.map(() => false);
  const counted = by.filter((_, i) => !excluded[i]);
  const middleOf = (i: number) => median(counted.map(([, v]) => at(v.lines, i)));
  const lines: Scores = [middleOf(0), middleOf(1), middleOf(2), middleOf(3), middleOf(4)];
  const findings: Finding[] = [];
  for (const [name, verdict] of counted) {
    for (const row of verdict.rows) {
      const worded = findings.find((f) => sameProblem(f, row));
      const finding = worded ?? findings.find((f) => !f.reviewers.includes(name) && samePlace(f, row));
      if (!finding) {
        findings.push({ ...row, reviewers: [name] });
        continue;
      }
      // One place in words that differ may still be two problems: the agent reads both.
      if (!worded) for (const part of ['what', 'should', 'evidence'] as const) finding[part] = both(finding[part], row[part]);
      if (!finding.reviewers.includes(name)) finding.reviewers.push(name);
      // The agreed row carries evidence when either reviewer gave it, and the graver judgment.
      if (!finding.evidence && row.evidence !== undefined) finding.evidence = row.evidence;
      finding.visible = !!finding.visible || !!row.visible;
      // A reviewer that gave no severity keeps the row blocking (`blocks`); otherwise the graver one.
      const [a, b] = [finding.severity, row.severity];
      if (a == null || b == null) delete finding.severity;
      else finding.severity = a < b ? a : b;
    }
  }
  // Two reviewers must agree; when only one answered, its findings with evidence still go back to the agent.
  const needed = Math.min(2, Math.max(1, counted.length));
  const isAgreed = (f: Finding) => f.reviewers.length >= needed && !!f.evidence;
  const agreed = findings.filter(isAgreed).slice(0, MAX_ROWS);
  const notes = findings.filter((f) => !isAgreed(f)).slice(0, MAX_ROWS - agreed.length);
  return {
    lines,
    total: totalOf(lines),
    reviewers: counted.map(([name]) => name),
    scores: counted.map(([name, v]) => [name, v.lines]),
    omitted: [],
    jesters: by.filter((_, i) => excluded[i]).map(([name]) => name),
    agreed,
    notes,
  };
}

/** A round is kept unless its total or any line fell below the last kept round. */
export function next(rounds: readonly Round[]): Next {
  const newest = rounds.at(-1);
  if (!newest) return 'fix';
  let kept: Round | null = null;
  let flat = 0;
  let reverted = false;
  for (const round of rounds) {
    reverted = kept !== null && (round.total < kept.total || round.lines.some((a, i) => a < at(kept!.lines, i)));
    if (reverted) {
      flat++;
      continue;
    }
    flat = kept !== null && round.total < kept.total + NOISE ? flat + 1 : 0;
    kept = round;
  }
  if (reverted) return 'revert';
  if (newest.total >= TARGET) return { stop: 'target' };
  if (!newest.agreed.some(blocks)) return { stop: 'noAgreed' };
  if (flat >= 2) return { stop: 'flat' };
  return rounds.length >= MAX_ROUNDS ? { stop: 'limit' } : 'fix';
}
