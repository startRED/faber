// "Call a helper": an agent hands one piece of work, a review or a hard question to another AI, which runs it in a short
// session of its own in the same folder and with the same permissions. Both CLIs call the tool in their own way, and both get
// the helper's report back as the tool's result. The words the agents read are here; the sessions are the engine's.
import type { RunsOn, Vendor } from '../shared/model.ts';
import type { Permissions, Subagents } from '../contract/driver.ts';
import { bar, choosePacedScoped, chooseScoped, type FactorOf, KINDS, LEVELS, type Profile, SCOPES, scoped } from '../core/route.ts';
import { asText, field, isRecord } from '../lib/json.ts';
import { charCount, equalsIgnoringAsciiCase, isBlank, takeChars, trim, withoutLast, words } from '../lib/text.ts';
import { Refused } from './progress/common.ts';

/** The name both drivers show for the call. */
export const TOOL = 'Helper';
/** The tool as the CLIs know it. */
export const NAME = 'helper';
/** Helpers one conversation may run at once; each is a CLI process. */
export const MAX_PER_CONVERSATION = 3;
/** How many pieces a model on this PC may hand over for one request: it costs nothing to run, and what it hands over does. */
export const LOCAL_CALLS = 12;

const DESCRIPTION =
  'Hands a piece of work to another AI session, which starts knowing only its brief. It pays for many files, logs or searches you need only the answer from (read), a separate change (build), advice at a hard point (advise) and a review by someone who did not write it (review). Small or closely connected work is faster and safer done yourself. Give title, brief, job, kind, difficulty and scope: Faber picks the model from them. The brief must stand alone: goal, files and what done looks like. Helpers share this folder, so start a dependent piece after its prerequisite reports. Optionally pass skills for the piece, including any enabled tool server it needs. Reports are short; longer reports are saved in a file. helper({to, answer}) answers and waits; {to, tell} instructs immediately; {to, wait:true} waits for a question or report.';
// Keys in the order the engine writes them (sorted).
const schema = (): Record<string, unknown> => ({
  additionalProperties: false,
  properties: {
    answer: { maxLength: 1000, type: 'string' },
    brief: { description: 'Everything the helper needs to do the work on its own.', type: 'string' },
    difficulty: {
      description: 'easy: sort, extract, summarise, find a file, read a log, rename; medium: everyday document, scoped code, routine investigation; hard: cross-file feature, unknown bug, migration, costly subtle mistake. Default medium.',
      enum: ['easy', 'medium', 'hard'],
      type: 'string',
    },
    job: { description: 'Read, change, review, or read-only advice; default review.', enum: ['read', 'build', 'review', 'advise'], type: 'string' },
    kind: {
      description: 'chat: talk/facts; writing: texts, documents, slides, spreadsheets, translation, plans; code: programs, debugging, review; math: calculations/proofs; research: analysis, comparisons, explanations, advice; image: make/edit pictures; other. Default code.',
      enum: ['chat', 'writing', 'code', 'math', 'research', 'image', 'other'],
      type: 'string',
    },
    scope: {
      default: 'tight',
      description: 'tight: named bug/file/function, spec, one deliverable; open: explore and decide, many files/sources, migration, major refactor, architecture, deep research, long unattended run.',
      enum: ['tight', 'open'],
      type: 'string',
    },
    skills: {
      description: 'Optional catalog skill or enabled server ids from your allowed scope for this piece.',
      items: { type: 'string' },
      maxItems: 8,
      type: 'array',
    },
    tell: { maxLength: 1000, type: 'string' },
    title: { description: 'A few words naming the piece of work, shown to the person.', type: 'string' },
    to: { type: 'string' },
    wait: { type: 'boolean' },
  },
  type: 'object',
});
export const codexTool = () => ({ description: DESCRIPTION, inputSchema: schema(), name: NAME, type: 'function' });
export const mcpTool = () => ({ description: DESCRIPTION, inputSchema: schema(), name: NAME });

export const TEAM_NAME = 'team';
export const NO_ANSWER = 'No answer: decide yourself and say what you assumed in your report.';
export const TEAM_LIMIT = 6;
export const TEAM_LENGTH = 1000;
/** Only for helpers, which cannot delegate or ask for approval. */
export const teamTool = () => ({
  description: 'who lists the team; ask asks the lead and waits; tell sends a short note to a named teammate, or to lead when a finding should change what it does before your report. Decide yourself whenever possible. At most 6 messages, 1000 characters each.',
  inputSchema: {
    additionalProperties: false,
    properties: { do: { enum: ['who', 'ask', 'tell'], type: 'string' }, text: { maxLength: 1000, type: 'string' }, to: { type: 'string' } },
    required: ['do'],
    type: 'object',
  },
  name: TEAM_NAME,
});
export const teamCodexTool = () => ({ ...teamTool(), type: 'function' });

// ---- A model on this PC, which may name the AI the person named ----

/** An AI by name: its maker, and the part of the model's id that tells it apart (none stands for any of the maker's). */
export type Named = readonly [vendor: Vendor, part: string];
type Name = readonly [name: string, ...Named];
const NAMED: readonly Name[] = [
  ['haiku', 'claude', '-haiku-'],
  ['sonnet', 'claude', '-sonnet-'],
  ['opus', 'claude', '-opus-'],
  ['fable', 'claude', '-fable-'],
  ['codex', 'codex', ''],
  ['antigravity', 'gemini', ''],
];
/** What else people call them. */
const ALSO_NAMED: readonly Name[] = [
  ['claude', 'claude', ''],
  ['chatgpt', 'codex', ''],
  ['gpt', 'codex', ''],
  ['openai', 'codex', ''],
  ['gemini', 'gemini', ''],
];
const ALL_NAMES = [...NAMED, ...ALSO_NAMED];
/** The helper tool as a model on this PC sees it: fewer words to read at its speed, and a field for the AI the person named. */
export const localTool = () => ({
  description: 'Hand one piece of the work to a stronger AI and wait for its report. Give title, brief, job and difficulty. The brief must stand alone: goal, files and what done looks like. It works in this same folder: check what it changed. If it asks you something, answer with {to, answer}.',
  inputSchema: {
    additionalProperties: false,
    properties: {
      answer: { maxLength: 1000, type: 'string' },
      brief: { description: 'Everything the other AI needs to do the piece on its own.', type: 'string' },
      difficulty: { enum: ['easy', 'medium', 'hard'], type: 'string' },
      job: {
        description: 'read: look things up; build: change files; review: judge finished work; advise: advice only.',
        enum: ['read', 'build', 'review', 'advise'],
        type: 'string',
      },
      kind: { description: 'What the piece is about. Default code.', enum: KINDS, type: 'string' },
      model: {
        description: 'Only when the person asked for this AI by name. Without it Faber picks one.',
        enum: NAMED.map(([name]) => name),
        type: 'string',
      },
      title: { description: 'A few words naming the piece, shown to the person.', type: 'string' },
      to: {
        description: 'Only to answer or wait for a helper already at work: the name Faber gave with its question. Never the AI you want.',
        type: 'string',
      },
      wait: { type: 'boolean' },
    },
    type: 'object',
  },
  name: NAME,
});

const isName = (word: string, name: string): boolean => equalsIgnoringAsciiCase(withoutLast(word, '0123456789'), name);
const pieces = (text: string): string[] => text.split(/[^\p{Alphabetic}\p{N}_]/u);
/** A file, a folder, an address or a name in code (`CLAUDE.md`, `src/openai/`) names no AI; `haiku/sonnet` names two. */
const isFile = (word: string): boolean =>
  word.includes('\\') ||
  word.split('.').slice(1).some((after) => /^\p{Alphabetic}/u.test(after)) ||
  (word.includes('/') && !word.split('/').every((part) => pieces(part).some((one) => ALL_NAMES.some(([name]) => isName(one, name)))));
/** Whether `text` has `name` as a word of its own, with or without a version joined to it. */
const says = (text: string, name: string): boolean => words(text).some((word) => !isFile(word) && pieces(word).some((one) => isName(one, name)));

/**
 * The AI a piece names. A model on this PC may name only one the person did in `asked`: a piece one AI refused is not for it
 * to carry to the next. Throws `Refused`.
 */
export const named = (input: unknown, asked: string): Named | null => {
  const wanted = trim(asText(field(input, 'model')) ?? '');
  if (wanted === '') return null;
  const found = ALL_NAMES.find(([own]) => says(wanted, own));
  if (!found) throw new Refused('model is haiku, sonnet, opus, fable, codex or antigravity, only when the person asked for it by name; leave out model and to, and Faber picks one');
  const [, vendor, part] = found;
  const askedFor = NAMED.filter(([own, maker]) => maker === vendor && says(asked, own)).map(([, , one]) => one);
  const [only] = askedFor;
  if (askedFor.includes(part)) return [vendor, part];
  if (only !== undefined && part === '') return [vendor, only];
  if (only === undefined && ALSO_NAMED.some(([own, maker]) => maker === vendor && says(asked, own))) return [vendor, part];
  throw new Refused('the person did not ask for that AI by name; leave out model and to, and Faber picks one');
};
/**
 * A call a small model filled in the wrong way, read for what it plainly asks: a piece with a brief is a new piece, and what it
 * puts in `to` is the AI it wants. `working` says whether a name is a helper at work: what is for that one stays as it came.
 */
export const localCall = (input: unknown, working: (name: string) => boolean): unknown => {
  if (!isRecord(input)) return input;
  const call = Object.fromEntries(Object.entries(input).filter(([, value]) => typeof value !== 'string' || !isBlank(value)));
  const to = asText(call.to) ?? '';
  const wants = ALL_NAMES.some(([name]) => says(to, name));
  if (working(to) || !('brief' in call || (wants && 'tell' in call))) return call;
  const { to: _to, answer: _answer, wait: _wait, tell, ...rest } = call;
  return { ...(tell === undefined ? {} : { brief: tell }), ...(to === '' || says(to, 'helper') ? {} : { model: to }), ...rest };
};

// ---- Skills ----

const SKILLS_ERROR = 'skills must be at most 8 nonempty names';
/** The names, trimmed and each once. Throws `Refused`. */
export const validateSkillNames = (names: unknown): string[] => {
  if (!Array.isArray(names) || names.length > 8) throw new Refused(SKILLS_ERROR);
  return [
    ...new Set(
      names.map((name: unknown) => {
        if (typeof name !== 'string' || isBlank(name)) throw new Refused(SKILLS_ERROR);
        return trim(name);
      }),
    ),
  ];
};
/** Null when the call names none. */
export const requestedSkills = (input: unknown): string[] | null => {
  const skills = field(input, 'skills') ?? null;
  const found = skills === null ? [] : validateSkillNames(skills);
  return found.length ? found : null;
};

// ---- Which model does a piece ----

/** The other vendor, for an independent look. */
export const other = (vendor: Vendor): Vendor => (vendor === 'claude' ? 'codex' : 'claude');

/** Auto's own pick for hard project code on that vendor, or for medium code in economy: one set of bars, so a new table of models never leaves reviews on an old floor. */
export const profile = (candidates: readonly Profile[], vendor: Vendor, economy: boolean): Profile | null =>
  chooseScoped('code', economy ? 'medium' : 'hard', 'machine', 'tight', 1, true, candidates.filter((p) => p.vendor === vendor))?.profile ?? null;

const JOBS = ['read', 'build', 'review', 'advise'] as const;
export type Job = (typeof JOBS)[number];
export interface Piece {
  readonly job: Job;
  readonly kind: (typeof KINDS)[number];
  readonly difficulty: (typeof LEVELS)[number];
  readonly scope: (typeof SCOPES)[number];
}
const known = <T extends string>(value: unknown, list: readonly T[], usual: T): T => list.find((one) => one === value) ?? usual;
/** What a call asks for; a word that is not one of the known ones reads as the usual one. */
export const pieceOf = (input: unknown): Piece => ({
  job: known(field(input, 'job'), JOBS, 'review'),
  kind: known(field(input, 'kind'), KINDS, 'code'),
  difficulty: known(field(input, 'difficulty'), LEVELS, 'medium'),
  scope: known(field(input, 'scope'), SCOPES, 'tight'),
});
export const readOnly = ({ job }: Piece): boolean => job === 'read' || job === 'advise';

export const NO_ADVISER = 'No connected AI can add to your own judgment here; decide yourself.';

export interface Choosing {
  /** The lead's own model, when it is one of the table's. */
  readonly lead: Profile | null;
  readonly leadVendor: Vendor;
  readonly candidates: readonly Profile[];
  /** The makers that already worked on this, the lead's included: the first helper mixes. */
  readonly makers: readonly Vendor[];
  readonly factor: FactorOf;
  readonly economy: boolean;
}
const levelIn = (economy: boolean, difficulty: Piece['difficulty']): Piece['difficulty'] => (!economy ? difficulty : difficulty === 'hard' ? 'medium' : 'easy');
const within = (p: Profile, lead: Profile): boolean => p.iq <= lead.iq && p.agent <= lead.agent;
const above = (p: Profile, lead: Profile): boolean => p.iq >= lead.iq && p.agent >= lead.agent && (p.iq > lead.iq || p.agent > lead.agent);

/** The model for a piece, by the bars and the quota factors Auto uses. Null when no model may do it. */
export const select = ({ job, kind, difficulty, scope: asked }: Piece, { lead, leadVendor, candidates, makers, factor, economy }: Choosing): Profile | null => {
  const otherVendor = other(leadVendor);
  if (job === 'review') return profile(candidates, candidates.some((p) => p.vendor === otherVendor) ? otherVendor : leadVendor, economy);
  const level = levelIn(economy, difficulty);
  // Economy already lowered the level, so an open scope raises nothing there.
  const scope = economy ? 'tight' : asked;
  const rung = job !== 'advise' ? scoped(kind, level, scope) : economy ? 'hard' : 'expert';
  const [iq, agent] = job === 'read' ? bar('code', 'easy', true) : bar(kind, rung, true);
  const clearing = candidates.filter((p) => p.iq >= iq && p.agent >= agent);
  const may = (p: Profile): boolean => {
    if (job === 'build') return !lead || within(p, lead);
    // Every account's model is stronger than one that fits on this PC.
    if (job === 'advise') return leadVendor === 'local' || (lead !== null && above(p, lead));
    return true;
  };
  const allowed = clearing.filter(may);
  // A build above the lead's own level still gets a model that can do it: the cap only orders the choice.
  const eligible = job === 'build' && allowed.length === 0 ? clearing : allowed;
  const mixed = eligible.filter((p) => p.vendor === otherVendor);
  const pool = !economy && !makers.includes(otherVendor) && mixed.length ? mixed : eligible;
  if (job === 'build') return choosePacedScoped(kind, level, 'machine', scope, 1, true, pool, factor)?.profile ?? null;
  const price = (p: Profile): number => {
    const f = factor(p);
    return (Math.fround(p.cost) + f.read) * f.w * (job === 'read' ? Math.max(f.m, 1) : f.m);
  };
  return pool.reduce<Profile | null>((best, p) => (best && price(best) <= price(p) ? best : p), null);
};

/** The models of a CLI's own subagents under this lead, from that vendor's alone. Null when it has none that may. */
export const subagents = (lead: Profile | null, vendor: Vendor, candidates: readonly Profile[], factor: FactorOf, economy: boolean): Subagents | null => {
  const own = candidates.filter((p) => p.vendor === vendor);
  const pick = (job: Job, difficulty: Piece['difficulty']): RunsOn | null => {
    const found = select({ job, kind: 'code', difficulty, scope: 'tight' }, { lead, leadVendor: vendor, candidates: own, makers: [vendor], factor, economy });
    return found && { model: found.model, effort: found.effort };
  };
  const built = pick('build', 'medium');
  if (!built) return null;
  // Claude Code's default for its subagents carries no effort, so none is claimed.
  const build: RunsOn = vendor === 'claude' ? { model: built.model } : built;
  // Codex takes one default for every agent it starts.
  const read = vendor === 'codex' ? { ...build } : pick('read', 'easy');
  return read && { read, build };
};
/**
 * What a subagent's call starts on: the model the call names, else its role's. A person's own agent may name a model in its
 * definition, which Faber does not read, so its call claims none.
 */
export const ofCall = ({ read, build }: Subagents, input: unknown): RunsOn | null => {
  const model = asText(field(input, 'model'));
  if (model !== null && model !== '' && model !== 'inherit') return { model };
  const kind = (asText(field(input, 'subagent_type')) ?? asText(field(input, 'agent_type')) ?? '').toLowerCase();
  if (kind === 'explore' || kind === 'explorer') return { ...read };
  return ['', 'general-purpose', 'default', 'worker'].includes(kind) ? { ...build } : null;
};

/**
 * Whether a helper of this vendor may run with these permissions. Antigravity helps only by reading: it writes inside its
 * folder without asking, and a helper cannot ask the person.
 */
export const mayHelp = (vendor: Vendor, permissions: Permissions): boolean => vendor !== 'gemini' || permissions === 'plan';

// ---- What a helper reads, and what its lead hears ----

/** What every review helper is told before its brief: the point before the polish, whatever the work is. */
export const SUBSTANCE =
  'Judge substance before craft. First say in one sentence what was asked and for whom (the person, or the audience the request names), then meet the result the way they will: open, run, watch or read it, not only its source. List first anything that leaves out what was asked, would not be clear to them on a first pass, or contradicts its own point (a picture, example, number or wording that says otherwise), even when everything else is polished; then craft. A fine finish never makes up for a missed point. Grade by what they would notice, not by kind: anything they would see or hear on a first pass (the main subject, a face, the key moment, a voice, the first screen) is a problem to fix, never optional polish. Something you cannot check yourself that has a safer known way (a step known to degrade the result) is a problem to fix too, not a note for a person to check.';

/** The piece as its helper reads it, or null for an empty brief. `team`: it may talk to its lead and the other helpers. */
export const workerPrompt = (input: unknown, team: boolean): string | null => {
  const brief = trim(asText(field(input, 'brief')) ?? '');
  if (brief === '') return null;
  const title = trim(asText(field(input, 'title')) ?? '') || 'A piece of work';
  const { job } = pieceOf(input);
  const decisions = team
    ? 'Decide whatever you reasonably can yourself; ask the lead with team only for a choice that is not yours and costly to get wrong. Tell a teammate directly when your work changes what it must do; team who lists them.'
    : 'Decide yourself and state any assumptions in your report.';
  const report =
    job === 'advise'
      ? 'Finish with a report of about 1,200 characters at most. Give advice only; change no file. Report the approach you recommend, the main risk, and what to check.'
      : 'Finish with a report of about 1,200 characters at most, in this order: the outcome in one or two sentences; files changed; checks run and their results; anything you could not do or assumed.';
  return `You are a helper. Another AI agent working in this folder handed you the piece of work below. You cannot see its conversation. ${job === 'review' ? `${SUBSTANCE} ` : ''}${decisions} ${report}\n\nTask: ${title}\n\n${brief}`;
};
/** The brief of a model on this PC with the person's own words after it: the other AI judges the whole request, not a piece of it. */
export const withRequest = (asked: string, prompt: string): string => {
  const room = 24_000;
  const over = charCount(asked) - room;
  const kept = over > 0 ? `[earlier words left out]\n${asked.slice(takeChars(asked, over).length)}` : asked;
  return (
    `${prompt}\n\nThe agent that wrote this brief is a model running on the person's PC. Faber adds what the person asked for, word for word, oldest first. ` +
    `Judge the piece by it, and if the brief and the person's words disagree, follow the person's words:\n<person_request>\n${kept}\n</person_request>`
  );
};
/**
 * The brief of a model on this PC when the person keeps their own words out of it: the other AI is told whose brief it is and
 * what it did not get, so it can say what is missing instead of guessing.
 */
export const withoutRequest = (prompt: string): string =>
  `${prompt}\n\nThe agent that wrote this brief is a model running on the person's PC. By the person's own setting, their ` +
  'messages were not sent with it: the brief is all you have. Judge the piece by what it says. If you need to know what the ' +
  'person asked for, ask the agent when you have a way to, and otherwise say so in your report instead of guessing.';
/** Ahead of an Antigravity helper's prompt: its folder is empty, and only reading is allowed in the project. */
export const fromOutside = (project: string, prompt: string): string =>
  `Your working folder is empty on purpose. The project is at ${project}: read its files by their full path there. You can only read files in the project, and the skill files listed above by their full path when there are any. ` +
  `Writing a file, running a command and reading anywhere else are refused, and there is no folder listing, so open the files the task names and the files they lead to. Change no file.\n\n${prompt}`;
/** After the brief of a reviewer that can run no command: git would show it nothing. */
export const withChanges = (file: string): string =>
  `\n\nYou can run no command, so Faber wrote what this conversation changed so far, removed lines included, to ${file}. It may hold more than the piece you review: keep to the brief.`;
/** A message the person wrote to a helper at work: it still reports to the agent. */
export const fromPerson = (text: string): string =>
  `The person following your work writes to you:\n\n${trim(text)}\n\nTake it into account, and still finish with your short report for the agent.`;
/** Said once to a helper close to its time limit. */
export const TIME_ALMOST_UP =
  'Faber ends this helper in five minutes. Start nothing new and do not wait for a long command. Leave the files in a state that works and finish now with your whole report, even if you just gave it: what is done, what is left, and any command still running with where its result will be.';
/** The same for a reviewer, whose verdict is read by Faber: prose in its place would lose it. */
export const REVIEW_ALMOST_UP = 'Faber ends this review in five minutes. Start nothing new. Give your verdict now, on what you have checked so far, in exactly the form you were asked for and with nothing else.';
/** Under the report when the person wrote to the helper: words the agent itself never saw. */
export const toldNote = (told: readonly string[]): string => `\n\nWhile it worked, the person wrote to the helper: ${told.map((one) => `"${trim(one)}"`).join('; ')}.`;

/** What a helper told its lead before its report, when nothing could reach it. */
export const leftNotes = (notes: readonly string[]): string => `\n\nWhile it worked, the helper noted for you: ${notes.map((one) => `"${trim(one)}"`).join('; ')}.`;

export interface Report {
  readonly ok: boolean;
  readonly text: string;
}
const SERVICE = "that AI's service answered with an error, which is not about the brief; start it once more or do the piece yourself";
const TURNS = 'it used all the turns its CLI allows; hand out a smaller piece, or go on from what it did';
/** A CLI's own ending word in words the agent can act on. The word itself stays beside them. */
const ENDED: Readonly<Record<string, string>> = {
  api_error: SERVICE, model_error: SERVICE, error_max_turns: TURNS, max_turns: TURNS,
  error_during_execution: 'its CLI failed while it worked', failed: 'its CLI failed while it worked', 'error.quotaOut': 'that AI has no quota left right now',
};
export const because = (error: string): string => (Object.hasOwn(ENDED, error) ? `${ENDED[error]} (${error})` : error);
/** What goes back to the agent when the helper ends, with what it was not allowed to do: the agent can, where the person approves. */
export const report = (ok: boolean, text: string, refused: readonly string[], error: string | null): Report => {
  const said = trim(text);
  const why = error ? because(error).replace(/\.$/, '') : 'it ended without a report';
  const ended = ok && said !== '' ? said : said === '' ? `The helper stopped: ${why}.` : `${said}\n\nThe helper stopped before it finished: ${why}.`;
  const denied = refused.length ? `\n\nThe helper was not allowed to use these without the person's approval, so it did not: ${refused.join(', ')}.` : '';
  return { ok: ok && said !== '', text: ended + denied };
};

const QUOTES = '`\'"';
const BARE_FILES = ['Makefile', 'Dockerfile', 'Justfile', 'README', 'LICENSE'];
/** The paths a brief names, without reading the folder. */
export const briefFiles = (brief: string): string[] => {
  const files = new Set<string>();
  for (const word of words(brief)) {
    const path = withoutLast(word.replace(/^[`'"()[\],;]+/, ''), '`\'"()[],;.').replace(/:[0-9]+$/, '');
    const named = QUOTES.includes(word[0] ?? ' ') || /[/\\]/.test(path) || path.startsWith('.') || BARE_FILES.includes(path);
    const extension = /\.[\p{Alphabetic}\p{N}]{1,8}$/u.test(path);
    if ((named || extension) && path.replace(/[./\\]/g, '') !== '' && !path.includes('://')) files.add(path);
  }
  return [...files];
};
/** A fatal error closes a helper before its separate word that every process ended. */
export const writerExitDetail = (helper: 'off' | 'offers' | 'is' | 'reviewer' | 'aside', confirmed: boolean): string =>
  helper !== 'is' ? '' : confirmed ? "The helper's writer exit was confirmed. The CLI stop cause is unknown. " : "The helper's writer exit is unconfirmed. ";
export { shortReport } from './helper/short_report.ts';
