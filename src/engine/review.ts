// The review an agent asks for before it calls its work done: one or two reviewers read the request and the real changes, each
// in a session of its own that can only read, and what they agree on goes back with what to do next. The writer's own account
// reaches them as a claim to check.
import { randomUUID } from 'node:crypto';
import type { CallAnswerer, LiveSession, Services } from '../contract/ports.ts';
import { candidates } from '../core/route.ts';
import { asked as askedOf } from '../core/proof.ts';
import { blocks, brief, type Finding, fromRisk, MAX_ROUNDS, next, type Next, parse, parseRisk, reasonKey, REVIEW_DEPTHS, type ReviewDepth, type Role, type Row, score, type Verdict } from '../core/review.ts';
import type { OneRead } from '../core/route.ts';
import { asText, field } from '../lib/json.ts';
import { byteLength, charCount, cutBytes, isBlank, takeChars } from '../lib/text.ts';
import { listPage, patch as patchOf } from '../projects/changes.ts';
import type { Conversation, ReviewHistory, Vendor } from '../shared/model.ts';
import type { ChangePatch, FileChange } from '../shared/projects.ts';
import { copyOf, gitOf } from './commit.ts';
import { codexIds } from './helpers/choice.ts';

/** The excerpt a reviewer gets, the most of one file in it, and what is kept free for the paths left out. */
const DIFF_BYTES = 40_000;
const FILE_BYTES = 12_000;
const PATH_BYTES = 2_000;
const REQUEST_CHARS = 4_000;
/** How much the agent reads of each part of a problem only one reviewer saw. */
const NOTE_CHARS = 300;
const CUT = '\n[cut: read the rest in the folder]';
const MORE = '\nMore paths omitted. Check the change list in the folder.';
const VENDORS: readonly Vendor[] = ['claude', 'codex', 'gemini'];

// ---- What the reviewers read ----

const withPaths = (text: string, label: string, paths: readonly string[], limit: number): string => {
  let out = text;
  for (const [i, path] of paths.entries()) {
    if (i === 0) out += label;
    const next = `${i === 0 ? ' ' : ', '}${path}`;
    if (byteLength(out) + byteLength(next) + MORE.length + 1 > limit) return `${out}${MORE}\n`;
    out += next;
  }
  return out === '' || out.endsWith('\n') ? out : `${out}\n`;
};
/** `requested`: the paths the author names. They come first; only what the change scan found is read. */
export const excerpt = async (files: readonly FileChange[], incomplete: boolean, requested: readonly string[], read: (path: string) => Promise<ChangePatch>): Promise<string> => {
  const wanted = new Set(requested);
  const found = new Set(files.map((f) => f.path));
  const left: string[] = [];
  let text = '';
  for (const file of [...files.filter((f) => wanted.has(f.path)), ...files.filter((f) => !wanted.has(f.path))]) {
    const header = `--- ${file.path}\n`;
    const room = DIFF_BYTES - PATH_BYTES - (byteLength(text) + byteLength(header) + 1);
    const patch = room <= CUT.length || file.binary || file.tooLarge ? null : await read(file.path);
    if (!patch || patch.error || patch.binary || patch.tooLarge) left.push(file.path);
    else text += `${header}${byteLength(patch.text) <= Math.min(room, FILE_BYTES) ? patch.text : cutBytes(patch.text, Math.min(FILE_BYTES, room - CUT.length)) + CUT}\n`;
  }
  if (incomplete) {
    text += 'The change scan was incomplete. Check the change list in the folder.\n';
    text = withPaths(text, 'Author-reported paths to check:', [...wanted].filter((path) => !found.has(path)), left.length ? DIFF_BYTES - PATH_BYTES / 2 : DIFF_BYTES);
  }
  return withPaths(text, 'Also changed, read in the folder:', left, DIFF_BYTES);
};
/** The real changes of the conversation's copy against its base; null when there are none to show. */
const diffOf = async (s: Services, conversation: string, requested: readonly string[]): Promise<string | null> => {
  const [copy, git] = [await copyOf(s, conversation), gitOf(s)];
  if (!copy || !git) return null;
  const page = await listPage(git, copy, undefined);
  return page.files.length === 0 && !page.incomplete ? null : excerpt(page.files, page.incomplete, requested, (path) => patchOf(git, copy, path));
};

// ---- Who reviews ----

/** The AI that did not write the change when it may work now, and a fresh sceptical session of the writer's own as the second. */
export const reviewersFor = (depth: ReviewDepth, own: Vendor, alternates: readonly Vendor[]): readonly (readonly [Vendor, Role])[] => {
  const [first, second] = alternates;
  if (depth === 'none') return [];
  if (depth === 'single') return [first === undefined ? [own, 'skeptic'] : [first, 'defects']];
  const one = first ?? own;
  // Antigravity and the model on this PC write, and are no reviewers of their own work.
  return [[one, 'defects'], [own === 'gemini' || own === 'local' ? (second ?? one) : own, 'skeptic']];
};
const deeper = (a: ReviewDepth, b: ReviewDepth): ReviewDepth => (REVIEW_DEPTHS.indexOf(a) >= REVIEW_DEPTHS.indexOf(b) ? a : b);

// ---- What the agent hears ----

const cut = (text: string, most: number): string => (charCount(text) > most ? `${takeChars(text, most)}…` : text);
const told = (r: Omit<Row, 'at'> & { readonly at?: number | null }, most = Infinity): string => {
  const words = (text: string): string => (most === Infinity ? text : cut(text, most));
  return `line ${r.line}, ${r.file}${r.at == null ? '' : `:${r.at}`}: ${words(r.what)}; should: ${words(r.should)}; evidence: ${words(r.evidence ?? '')}`;
};
/** What the reviewers did not agree on, the gravest first: two of them seldom word one problem alike, so the agent judges each. */
export const notesText = (notes: readonly Finding[]): string => {
  const rank = (f: Finding): string => `${blocks(f) ? 0 : 1}${f.severity ?? 'P2'}`;
  const shown = notes.filter((f) => f.evidence).sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0));
  const list = shown.length ? `\nNot agreed, seen by one reviewer: judge each against the code, fix the ones that hold.${shown.map((f) => `\n- ${told(f, NOTE_CHARS)}`).join('')}` : '';
  return notes.length > shown.length ? `${list}\nNotes without evidence: ${notes.length - shown.length}` : list;
};
const STOPS = { target: 'target', noAgreed: 'no agreed problems', limit: 'round limit', flat: 'no improvement' } as const;
export const instruction = (then: Next): string => {
  if (then === 'fix') return 'Next: fix the rows marked Agreed, fix, then call review again';
  if (then === 'revert') return 'Next: the last round made it worse; put back your edits since the previous review, then stop';
  return `Next: stop reviewing (${STOPS[then.stop]})`;
};

// ---- A review under way ----

interface Review {
  readonly conversation: string;
  readonly live: LiveSession;
  readonly call: string;
  /** The reviewers still at work, by their own call: the name each shows. */
  readonly pending: Map<string, string>;
  readonly answers: [string, Verdict][];
  readonly omitted: string[];
  quotaOnly: boolean;
  readonly sameVendor: boolean;
}
export interface ReviewParts {
  /** Any helper of the conversation at work or getting ready. */
  readonly busy: (conversation: string) => boolean;
  /** Opens one; it answers through `ended`, or `failed` here with whether the account refused it. */
  readonly open: (asking: { readonly conversation: string; readonly call: string; readonly input: unknown; readonly review: Vendor }) => Promise<{ readonly quota: boolean } | null>;
}
// contract-request: `Routing.lastRead(conversation)`: the router's one read of the request just sent, whose risk and size say how
// deep its review goes. Without it every request counts as unread.
type WithRead = { lastRead?(conversation: string): OneRead | undefined };

export const reviews = (s: Services, { busy, open }: ReviewParts) => {
  const under = new Map<string, Review>();
  /** How deep the review of each conversation's present request goes, by its reply. */
  const depths = new Map<string, { readonly reply: string; readonly depth: ReviewDepth }>();

  s.news.on('turnStarted', ({ conversation, reply }) => {
    const c = s.conversations.get(conversation);
    const at = c?.messages.findIndex((m) => m.id === reply) ?? -1;
    const request = c?.messages[at - 1];
    // Only a new request of the person sizes it; what goes on by itself keeps the one it had.
    if (!c || request?.role !== 'user' || request.wake !== undefined) return;
    const read = (s.routing as WithRead).lastRead?.(conversation);
    depths.set(conversation, { reply, depth: c.area !== 'project' ? 'none' : read ? fromRisk(read.risk, read.size) : 'crossMaker' });
  });
  s.news.on('gone', ({ conversation }) => void depths.delete(conversation));

  /** What the reply's own history says, without a reviewer. Null: a round may start. */
  const settled = (history: ReviewHistory | undefined): string | null => {
    if (history?.stop !== undefined) return `Next: stop (${history.stop})`;
    const rounds = history?.rounds ?? [];
    if (rounds.length === 0) return null;
    const then = next(rounds);
    if (then !== 'fix') return instruction(then);
    return rounds.length >= MAX_ROUNDS ? 'Next: stop (round limit)' : null;
  };
  /** Never less than Faber found, whatever risk the caller names; a check that failed on this request earns at least one. */
  const depthOf = (conversation: string, input: unknown, files: number): ReviewDepth => {
    const messages = s.conversations.get(conversation)?.messages ?? [];
    const from = messages.findLastIndex((m) => m.role === 'user' && m.wake === undefined);
    const failed = messages.slice(from + 1).some((m) => m.checks?.state === 'failed' || m.checks?.state === 'needsYou');
    const found = deeper(depths.get(conversation)?.depth ?? 'crossMaker', failed ? 'single' : 'none');
    const risk = parseRisk(input);
    return risk === null ? found : deeper(found, fromRisk(risk, files <= 2 ? 'small' : 'medium'));
  };
  const hasQuota = (vendor: Vendor): boolean =>
    candidates(s.routing.vendors(), codexIds(s)).some((p) => p.vendor === vendor && s.routing.whyNot(vendor, p.model, false, 'turn') === null);
  const show = (conversation: string, reply: string, change: (history: ReviewHistory) => ReviewHistory): void => {
    s.conversations.message(conversation, reply, (m) => void (m.review = change(m.review ?? { rounds: [] })));
    s.turns.show(conversation, reply, true);
  };

  const concluded = (review: Review): void => {
    const { conversation, live, call, answers, omitted, quotaOnly, sameVendor } = review;
    under.delete(call);
    if (s.sessions.live(conversation)?.sid !== live.sid) return;
    const reply = s.turns.current(conversation)?.reply;
    if (answers.length === 0) {
      const stop = quotaOnly ? 'review.stop.quota' : 'review.stop.invalid';
      if (reply !== undefined) show(conversation, reply, (history) => ({ ...history, stop }));
      return live.session.helperReply(call, true, `Reviewers left out: ${omitted.join(', ')}.\nNext: stop (${stop})`);
    }
    if (reply === undefined) return;
    const round = { ...score(answers), ...(omitted.length ? { omitted: [...omitted] } : {}), call };
    const [asWanted, correct, safe, simple, checked] = round.lines;
    const rounds = [...(s.conversations.get(conversation)?.messages.find((m) => m.id === reply)?.review?.rounds ?? []), round];
    const then = next(rounds);
    const stop = then === 'revert' ? 'review.stop.worse' : then === 'fix' ? undefined : reasonKey(then.stop);
    show(conversation, reply, (history) => ({ ...history, rounds, ...(stop === undefined ? {} : { stop }) }));
    const text = [
      `Score: ${round.total} out of 25\nDoes what was asked: ${asWanted}\nCorrect: ${correct}\nSafe: ${safe}\nSimple: ${simple}\nChecked: ${checked}`,
      ...round.agreed.map((f) => `\n${blocks(f) ? 'Agreed, fix' : 'Agreed, optional'}: ${told(f)}`),
      notesText(round.notes),
      round.reviewers.length === 1 ? '\nOnly one reviewer answered: its findings with evidence count as agreed.' : '',
      sameVendor ? '\nBoth reviews used the same AI.' : '',
      omitted.length ? `\nReviewers left out: ${omitted.join(', ')}` : '',
      `\n${instruction(then)}`,
    ];
    live.session.helperReply(call, true, text.join(''));
  };
  /** A reviewer of a review under way is over. False when it is none of them. */
  const ended = (conversation: string, id: string, answer: string | null, quota = false): boolean => {
    const review = [...under.values()].find((one) => one.conversation === conversation && one.pending.has(id));
    const name = review?.pending.get(id);
    if (!review || name === undefined) return false;
    review.pending.delete(id);
    review.quotaOnly &&= quota;
    const read = answer === null ? null : parse(answer);
    if (read && 'ok' in read) review.answers.push([name, read.ok]);
    else review.omitted.push(name);
    if (review.pending.size === 0) concluded(review);
    return true;
  };

  const run = async (review: Review, jobs: readonly (readonly [string, Vendor, Role])[], words: { readonly asked: string; readonly claim: string }, files: readonly string[]): Promise<void> => {
    const { conversation, live, call } = review;
    const diff = await diffOf(s, conversation, files).catch(() => null);
    // A reply that was stopped or replaced meanwhile has no reviewers.
    if (under.get(call) !== review) return;
    if (s.turns.current(conversation)?.sid !== live.sid) return void under.delete(call);
    const changes = diff ?? withPaths('Compare with the copy base.\n', 'Author-reported paths to check:', files, DIFF_BYTES);
    for (const [id, vendor, role] of jobs) {
      s.turns.heard(conversation, live.sid, { type: 'tool', id, name: 'Helper', input: { title: 'Review' }, parent: call });
      const input = { title: 'Review', brief: brief(role, words.asked, words.claim, changes) };
      void open({ conversation, call: id, input, review: vendor }).then((failed) => {
        if (!failed || !under.has(call)) return;
        s.turns.heard(conversation, live.sid, { type: 'toolResult', id, ok: false, declined: false, text: failed.quota ? 'error.review.quota' : 'error.review.failed', parts: [] });
        ended(conversation, id, null, failed.quota);
      });
    }
  };
  const call: CallAnswerer = ({ conversation, reply: message }, { id, input }) => {
    const live = s.sessions.live(conversation);
    if (!live) return;
    const reply = (text: string, ok = true): void => live.session.helperReply(id, ok, text);
    const c = s.conversations.get(conversation);
    if (s.switches.off('review') || c?.area !== 'project') return reply('Next: stop (unavailable)');
    const over = settled(c.messages.find((m) => m.id === message)?.review);
    if (over !== null) return reply(over);
    if (busy(conversation) || [...under.values()].some((one) => one.conversation === conversation)) return reply('error.review.busy', false);
    const claim = asText(field(input, 'request'));
    if (claim === null || isBlank(claim)) return reply('error.review.request', false);
    const files = field(input, 'files');
    if (!Array.isArray(files) || !files.every((file): file is string => typeof file === 'string')) return reply('error.review.files', false);
    const depth = depthOf(conversation, input, files.length);
    if (depth === 'none') return reply('Next: stop (not needed for small low-risk work)');
    const words = takeChars(askedOf(c as Conversation), REQUEST_CHARS);
    const picked = reviewersFor(depth, live.vendor, VENDORS.filter((v) => v !== live.vendor && hasQuota(v)));
    const jobs = picked.map(([vendor, role]) => [`review-${randomUUID().replaceAll('-', '')}`, vendor, role] as const);
    const review: Review = {
      conversation, live, call: id, answers: [], omitted: [], quotaOnly: true,
      pending: new Map(jobs.map(([job, vendor], i) => [job, `${vendor} ${i + 1}`])),
      sameVendor: picked.length >= 2 && picked.every(([vendor]) => vendor === picked[0]?.[0]),
    };
    under.set(id, review);
    return run(review, jobs, { asked: isBlank(words) ? claim : words, claim }, files);
  };
  return {
    call,
    ended,
    /** The turn stopped: nobody waits for its review. */
    stop(conversation: string): void {
      for (const [id, one] of under) if (one.conversation === conversation) under.delete(id);
    },
  };
};
export type Reviews = ReturnType<typeof reviews>;
