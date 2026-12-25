// What a conversation really delivered, next to what it cost (rework W8, "results, not activity"). Pure: it reads the stored
// messages and nothing else, so the sidebar, a project, the AI's closing words and the `faber` command line all show the same
// numbers, and no second copy exists to drift when a conversation is rewound or edited.
//
// Delivered is what a person can point at: a file the agent changed, a check that passed, a commit, a pull request, a file it
// made for the person, an answer to something the person wrote, a closing box that says the work is done. Spent is what the
// CLIs reported: tokens, the price those tokens would have at the API, the time the agent worked. Quota is a share of a window
// Faber learns per vendor over days (`learn.ts`) and is not recorded per conversation, so what is kept here is the API-price
// worth per vendor, which moves with the quota.
// A run of turns that delivered nothing (`Dry`) is what the watchdog (`engine/dry_run.ts`) measures.
import { Marked, type Token } from 'marked';
import type {
  ConversationResults, Conversation, Delivered, Dry, Message, ProjectResultsView, Results, ResultsCost,
} from '../shared/model.ts';
import { command, edited } from './nudge.ts';
import { checkVerdict } from './proof.ts';
import { trim } from '../lib/text.ts';

const nothing = (): Delivered => ({
  files: 0, edits: 0, checksRun: 0, checksPassed: 0, checksFailed: 0, commits: 0, prs: 0, artifacts: 0, answers: 0, concluded: false,
});
const free = (): ResultsCost => ({ turns: 0, workMs: 0, spanMs: 0, usd: 0, inputTokens: 0, outputTokens: 0, unpriced: 0, byVendor: {} });
const notDry = (): Dry => ({ turns: 0, byItself: 0, since: null, workMs: 0, usd: 0 });
export const newResults = (): Results => ({ delivered: nothing(), cost: free(), lastDelivery: null, dry: notDry() });

const latest = (a: number | null | undefined, b: number | null | undefined): number | null =>
  a == null ? (b ?? null) : b == null ? a : Math.max(a, b);

/**
 * Adds another conversation's numbers: the sums of a project. `dry` is the one that spent most, and `concluded` holds only
 * when both are (`Results::add`).
 */
export function add(sum: Results, other: Results): void {
  const a = sum.delivered;
  const b = other.delivered;
  a.files += b.files;
  a.edits += b.edits;
  a.checksRun += b.checksRun;
  a.checksPassed += b.checksPassed;
  a.checksFailed += b.checksFailed;
  a.commits += b.commits;
  a.prs += b.prs;
  a.artifacts += b.artifacts;
  a.answers += b.answers;
  a.concluded &&= b.concluded;
  const c = sum.cost;
  const d = other.cost;
  c.turns += d.turns;
  c.workMs += d.workMs;
  c.spanMs += d.spanMs;
  c.usd += d.usd;
  c.inputTokens += d.inputTokens;
  c.outputTokens += d.outputTokens;
  c.unpriced += d.unpriced;
  for (const [vendor, v] of Object.entries(d.byVendor) as [keyof ResultsCost['byVendor'], NonNullable<ResultsCost['byVendor']['claude']>][]) {
    const mine = (c.byVendor[vendor] ??= { turns: 0, workMs: 0, usd: 0, outputTokens: 0 });
    mine.turns += v.turns;
    mine.workMs += v.workMs;
    mine.usd += v.usd;
    mine.outputTokens += v.outputTokens;
  }
  sum.lastDelivery = latest(sum.lastDelivery, other.lastDelivery);
  // The dry end shown is the one that spent most; among equals, the longest.
  if (other.dry.usd > sum.dry.usd || (other.dry.usd === sum.dry.usd && other.dry.turns > sum.dry.turns)) sum.dry = { ...other.dry };
}

/** A project's numbers from its conversations' (id, title, results), most spent first. One with no reply is left out. */
export function project(rows: Iterable<readonly [string, string, Results]>): ProjectResultsView {
  const total = newResults();
  const conversations: ConversationResults[] = [];
  for (const [id, title, results] of rows) {
    if (results.cost.turns === 0) continue;
    if (conversations.length === 0) total.delivered.concluded = true;
    add(total, results);
    conversations.push({ id, title, results });
  }
  conversations.sort((a, b) => b.results.cost.usd - a.results.cost.usd);
  return { total, conversations };
}

/** What one reply delivered. */
interface Reply {
  files: string[];
  edits: number;
  checks: number;
  passed: number;
  failed: number;
  commits: number;
  pr: string | null;
  artifacts: string[];
  answer: boolean;
  concluded: boolean;
}

/**
 * A turn Faber sent by itself (`after`, the person-side message before it, carries a `wake`) cannot be an answer. A reply
 * still streaming counts what it already did, never an answer or a conclusion.
 */
function replyOf(m: Message, after: Message | null): Reply {
  const r: Reply = {
    files: [],
    edits: 0,
    checks: 0,
    passed: 0,
    failed: 0,
    commits: m.commits?.length ?? 0,
    pr: m.follow?.url ?? null,
    artifacts: [...(m.files ?? []), ...(m.visualFiles ?? [])].map((f) => f.path),
    answer: m.status === 'done' && trim(m.text) !== '' && after !== null && !after.wake,
    concluded: m.status !== 'streaming' && (m.wrapUp?.done ?? false),
  };
  for (const t of m.tools ?? []) {
    if (t.declined || t.interrupted) continue;
    const paths = edited(t);
    // An edit counts once the CLI said it worked: a call with no outcome changed nothing anyone saw.
    if (t.ok === true && paths.length) {
      r.edits++;
      r.files.push(...paths);
    }
    if (t.check) {
      r.checks++;
      if (t.ok === true) r.passed++;
      else if (t.ok === false) r.failed++;
    }
  }
  return r;
}

/** Something a person can point at. A failed check, a plan that did not move and a closing box that is not done are not. */
const delivered = (r: Reply): boolean =>
  r.edits > 0 || r.passed > 0 || r.commits > 0 || r.pr !== null || r.artifacts.length > 0 || r.answer || r.concluded;

const markdown = new Marked({ gfm: false });
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const entities = (s: string): string =>
  s.replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]+);/g, (all, name: string) => {
    if (name[0] !== '#') return ENTITIES[name] ?? all;
    const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\uFFFD';
  });

/** Explicit file links in a finished answer also cover outputs written by renderers and other commands. */
export function localOutputLinks(text: string): string[] {
  const found: string[] = [];
  markdown.walkTokens(markdown.lexer(text), (token: Token) => {
    if (token.type !== 'link' && token.type !== 'image') return;
    let dest = entities(String(token['href']));
    // An e-mail between `<>` is kept as written, as the Rust reader keeps it.
    if (token.raw.startsWith('<') && !token.raw.startsWith('<mailto:')) dest = dest.replace(/^mailto:/, '');
    const url = dest.startsWith('sandbox:/mnt/data/') ? dest.slice('sandbox:/mnt/data/'.length) : dest;
    if ((!url.includes('://') || url.startsWith('file://')) && !url.startsWith('#')) found.push(url);
  });
  return found;
}

/**
 * Everything a conversation's stored messages say about what it delivered and what that cost. Messages a rewind took away are
 * not here, and neither is what they cost.
 */
export function tally(c: Conversation): Results {
  const r = newResults();
  const files = new Set<string>();
  const prs = new Set<string>();
  const artifacts = new Set<string>();
  let first: number | null = null;
  let lastEnd = 0;
  let personSide: Message | null = null;
  for (const m of c.messages) {
    if (m.role === 'user') {
      personSide = m;
      continue;
    }
    const running = m.status === 'streaming';
    const reply = replyOf(m, personSide);
    const took = m.took ?? 0;
    const usd = m.costUsd ?? 0;
    r.cost.workMs += took;
    r.cost.usd += usd;
    r.cost.inputTokens += m.inputTokens ?? 0;
    r.cost.outputTokens += m.outputTokens ?? 0;
    if (!running) {
      r.cost.turns++;
      // A turn that reported neither a price nor tokens (cut short, or a CLI that said nothing): the total is then "at least".
      if (m.costUsd === undefined && m.inputTokens === undefined && m.outputTokens === undefined) r.cost.unpriced++;
      first = first === null ? m.at : Math.min(first, m.at);
      lastEnd = Math.max(lastEnd, m.at + took);
    }
    if (m.vendor !== undefined) {
      const v = (r.cost.byVendor[m.vendor] ??= { turns: 0, workMs: 0, usd: 0, outputTokens: 0 });
      if (!running) v.turns++;
      v.workMs += took;
      v.usd += usd;
      v.outputTokens += m.outputTokens ?? 0;
    }
    const d = r.delivered;
    d.edits += reply.edits;
    d.checksRun += reply.checks;
    d.checksPassed += reply.passed;
    d.checksFailed += reply.failed;
    d.commits += reply.commits;
    if (reply.answer) d.answers++;
    for (const path of reply.files) files.add(path);
    for (const path of reply.artifacts) artifacts.add(path);
    if (reply.pr !== null) prs.add(reply.pr);
    if (delivered(reply)) {
      r.lastDelivery = latest(r.lastDelivery, m.at);
      r.dry = notDry();
    } else if (!running) {
      r.dry.turns++;
      if (personSide?.wake) r.dry.byItself++;
      r.dry.since = r.dry.since == null ? m.at : Math.min(r.dry.since, m.at);
      r.dry.workMs += took;
      r.dry.usd += usd;
    }
  }
  r.delivered.files = files.size;
  r.delivered.prs = prs.size;
  r.delivered.artifacts = artifacts.size;
  r.delivered.concluded = c.messages.findLast((m) => m.role === 'assistant' && m.status !== 'streaming')?.wrapUp?.done ?? false;
  r.cost.spanMs = first === null ? 0 : Math.max(lastEnd - first, 0);
  return r;
}

/**
 * Faber's own record of a conversation, in one line, for the agent that started it (D4): which files it changed and whether a
 * check ran after its last edit. A report otherwise repeats only what the agent said of itself ("all tests pass"), and a test
 * run before the final edit proves nothing about it. Read from the stored steps in order, like `tally`; null for a
 * conversation that neither changed a file nor ran a check (a plain answer).
 */
export function recordLine(c: Conversation): string | null {
  const files = new Set<string>();
  let run = 0;
  let passed = 0;
  let failed = 0;
  // The outcome of the latest check that came after the latest edit; undefined once an edit follows every check.
  let afterEdit: boolean | null | undefined;
  const replies = c.messages.filter((m) => m.role === 'assistant');
  for (const m of replies) {
    for (const t of m.tools ?? []) {
      if (t.declined || t.interrupted) continue;
      const paths = edited(t);
      if (t.ok === true && paths.length) {
        for (const path of paths) files.add(path);
        afterEdit = undefined;
      }
      if (t.check) {
        // Read as the proof gate reads it: a shell exit that does not cover the check (`npm test | tail`) is no result.
        const outcome = command(t) !== null ? checkVerdict(t) : (t.ok ?? null);
        run++;
        if (outcome === true) passed++;
        if (outcome === false) failed++;
        afterEdit = outcome;
      }
    }
  }
  // The closing box Faber let through after asking for proof: the lead must not read it as confirmed work, even when nothing
  // Faber reads as an edit or a check ran (`cat > src/app.js`).
  const proof = replies.at(-1)?.wrapUp?.proof;
  const unconfirmed = proof?.labelled
    ? ` Its conclusion is not confirmed: ${proof.confirmed} of ${proof.total} requirements had a proof.`
    : '';
  if (files.size === 0 && run === 0 && unconfirmed === '') return null;
  const changed = files.size === 0 ? 'changed no file' : `changed ${files.size} file${files.size === 1 ? '' : 's'}`;
  const checks = run === 0 ? 'ran no check' : `ran ${run} check${run === 1 ? '' : 's'} (${passed} passed, ${failed} failed)`;
  let ending = '';
  if (files.size > 0) {
    if (afterEdit === true) ending = '; the last check passed after the last edit';
    else if (afterEdit === false) ending = '; the last check after the last edit FAILED';
    else if (afterEdit === null) ending = '; the last check after the last edit has no result';
    else ending = '; no check ran after the last edit';
  }
  return `Faber's own record of it: ${changed}, ${checks}${ending}.${unconfirmed}`;
}
